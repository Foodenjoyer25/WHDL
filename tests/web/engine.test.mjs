#!/usr/bin/env node
/*
 * web/engine.mjs under Node: the same module factory and library packs the browser worker uses.
 *
 *   node tests/web/engine.test.mjs [dist dir, default _build/dist]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEngine } from '../../web/engine.mjs';

const dist = path.resolve(process.argv[2] || '_build/dist');
const mod = path.join(dist, 'mod');
const { default: factory } = await import(pathToFileURL(path.join(mod, 'nvc.mjs')).href);
const engine = await createEngine({
  factory,
  wasm: fs.readFileSync(path.join(mod, 'nvc.wasm')),
  loadLibs: async std => fs.readFileSync(path.join(mod, `libs-${std.slice(2)}.pack`)),
});

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n${e.message}`); }
}

const counter = `
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal q : unsigned(3 downto 0) := (others => '0');
begin
  clk <= not clk after 5 ns;
  process (clk) begin
    if rising_edge(clk) then q <= q + 1; end if;
  end process;
  process begin
    wait for 52 ns;
    report "q = " & integer'image(to_integer(q));
    assert q = 5 report "wrong count" severity error;
    wait;
  end process;
end;`;

await check('version', async () => assert.match(await engine.version(), /^nvc 1\.\d+/));

for (const std of ['1993', '2008', '2019']) {
  await check(`counter runs with --std=${std}`, async () => {
    const r = await engine.run({ std, files: { 'tb.vhd': counter }, top: 'tb', stopTime: '100 ns' });
    assert.equal(r.code, 0, r.log);
    assert.match(r.log, /q = 5/);
    assert.ok(!r.log.includes('\x1b'), 'terminal escape codes in the log');
    assert.match(r.files['wave.vcd'], /\$var logic 4 \S+ q\[3:0\]/);
  });
}

await check('a failing assertion gives a non-zero exit status', async () => {
  const r = await engine.run({ files: { 'tb.vhd': counter.replace('q = 5 report', 'q = 6 report') }, top: 'tb',
    stopTime: '100 ns' });
  assert.notEqual(r.code, 0);
  assert.match(r.log, /wrong count/);
});

await check('mixed logical operators are rejected', async () => {
  const src = 'entity e is end;\narchitecture a of e is\n  signal x, y, z, w : bit;\nbegin\n  w <= x or y and z;\nend;\n';
  const r = await engine.run({ files: { 'e.vhd': src }, top: 'e' });
  assert.equal(r.code, 1);
  assert.match(r.log, /logical operators "or" and "and" cannot be mixed without parentheses/);
});

await check('runs are independent (fresh instance each time)', async () => {
  const a = await engine.run({ files: { 'tb.vhd': counter }, top: 'tb', stopTime: '100 ns' });
  const b = await engine.run({ files: { 'tb.vhd': counter }, top: 'tb', stopTime: '100 ns' });
  assert.equal(a.log, b.log);
  assert.equal(a.files['wave.vcd'].replace(/\$date[\s\S]*?\$end/, ''), b.files['wave.vcd'].replace(/\$date[\s\S]*?\$end/, ''));
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
