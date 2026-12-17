#!/usr/bin/env node
/*
 * @whdl/client and the browser worker in headless Chromium (Playwright): download progress, the Cache API (a second
 * page downloads nothing), a timeout and restart without re-downloading, cache invalidation by a new build.
 *
 *   node tests/web/client.test.mjs          (after build/build.sh)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages/engine/dist/manifest.json'), 'utf8'));
const { createServer } = await import(path.join(root, 'examples/serve.mjs'));

const hits = {};
const server = createServer({ onRequest: p => { const f = path.basename(p); hits[f] = (hits[f] || 0) + 1; } }).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const context = await browser.newContext();
let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failures++; console.log(`FAIL ${name}\n     ${e.message.split('\n').join('\n     ')}`); }
}

const counter = `library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal q : unsigned(3 downto 0) := (others => '0');
begin
  clk <= not clk after 5 ns;
  process (clk) begin if rising_edge(clk) then q <= q + 1; end if; end process;
  process begin wait for 52 ns; report "q = " & integer'image(to_integer(q)); wait; end process;
end;`;
const forever = 'entity forever is end;\narchitecture a of forever is signal c : bit; begin c <= not c after 1 ns; end;\n';

// A page with an engine on window.engine and its progress events on window.progress.
async function open() {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${origin}/tests/web/harness.html`);
  const info = await page.evaluate(async () => {
    const { createEngine } = await import('/packages/client/src/index.js');
    window.progress = [];
    window.engine = createEngine({
      worker: () => new Worker('/packages/engine/src/worker.js', { type: 'module' }),
      onProgress: p => window.progress.push(p),
      timeoutMs: 3000
    });
    return window.engine.ready();
  });
  return { page, info, errors };
}
const progressOf = (page, file) => page.evaluate(f => window.progress.filter(p => p.file === f), file);
const simulate = (page, files, top, stopTime) => page.evaluate(async ([files, top, stopTime]) => {
  const r = await window.engine.simulate({ files, top, stopTime }).result;
  return { status: r.status, endTime: r.endTime, reports: r.reports.map(x => x.message), vcd: r.waves && r.waves.data.length };
}, [files, top, stopTime]);

let first;
await check('first page: the engine downloads with progress, in uncompressed bytes from the manifest', async () => {
  first = await open();
  assert.match(first.info.version, /^nvc 1\./);
  assert.equal(first.info.build, manifest.build);
  const p = await progressOf(first.page, 'nvc.wasm');
  assert.ok(p.length >= 2, 'progress events for nvc.wasm');
  assert.equal(p.at(-1).loaded, manifest.files['nvc.wasm'].size);
  assert.ok(p.every(x => x.total === manifest.files['nvc.wasm'].size && x.cached === false));
  assert.equal(hits['nvc.wasm'], 1);
});

await check('a run loads the standard libraries once', async () => {
  const r = await simulate(first.page, { 'tb.vhd': counter }, 'tb', '100 ns');
  assert.deepEqual(r, { status: 'stopped', endTime: '100 ns', reports: ['q = 5'], vcd: r.vcd });
  assert.ok(r.vcd > 100);
  const p = await progressOf(first.page, 'libs-08.pack');
  assert.equal(p.at(-1).loaded, manifest.files['libs-08.pack'].size);
  await simulate(first.page, { 'tb.vhd': counter }, 'tb', '100 ns');
  assert.equal(hits['libs-08.pack'], 1);
});

await check('second page: everything comes from the Cache API', async () => {
  const second = await open();
  const r = await simulate(second.page, { 'tb.vhd': counter }, 'tb', '100 ns');
  assert.equal(r.status, 'stopped');
  assert.equal(hits['nvc.wasm'], 1, 'nvc.wasm downloaded again');
  assert.equal(hits['libs-08.pack'], 1, 'libs-08.pack downloaded again');
  const p = await progressOf(second.page, 'nvc.wasm');
  assert.ok(p.length && p.every(x => x.cached));
  await second.page.close();
});

await check('timeout: the worker is replaced, reusing the compiled module', async () => {
  const r = await simulate(first.page, { 'f.vhd': forever }, 'forever', '1000 sec');
  assert.equal(r.status, 'timeout');
  const info = await first.page.evaluate(() => window.engine.ready());
  assert.ok(info.ms < 1000, `restart took ${info.ms} ms`);
  const again = await simulate(first.page, { 'tb.vhd': counter }, 'tb', '100 ns');
  assert.deepEqual(again.reports, ['q = 5']);
  assert.equal(hits['nvc.wasm'], 1);
});

await check('deep recursion: about 2,000 nested calls work; a stack overflow is a failure with a clear message', async () => {
  const deep = n => `entity deep is end;
architecture a of deep is
  function depth(n : natural) return natural is begin if n = 0 then return 0; end if; return 1 + depth(n - 1); end;
begin
  process begin report "start"; wait for 1 ns; report "depth = " & integer'image(depth(${n})); wait; end process;
end;
`;
  const ok = await simulate(first.page, { 'deep.vhd': deep(2000) }, 'deep');
  assert.equal(ok.status, 'finished');
  assert.deepEqual(ok.reports, ['start', 'depth = 2000']);
  const r = await first.page.evaluate(async src => {
    const r = await window.engine.simulate({ files: { 'deep.vhd': src }, top: 'deep' }).result;
    return { status: r.status, reports: r.reports.map(x => x.message), last: r.diagnostics.at(-1).message };
  }, deep(100000));
  assert.equal(r.status, 'failure');
  assert.deepEqual(r.reports, ['start']);
  assert.match(r.last, /^stack overflow: subprogram calls nested too deeply/);
});

await check('a new build gets a new cache and the old one is deleted', async () => {
  await context.route('**/packages/engine/dist/manifest.json', async route => {
    const res = await route.fetch();
    const m = await res.json();
    await route.fulfill({ response: res, json: { ...m, build: 'feedfacefeedface' } });
  });
  const third = await open();
  assert.equal(third.info.build, 'feedfacefeedface');
  assert.equal(hits['nvc.wasm'], 2);
  const keys = await third.page.evaluate(() => caches.keys());
  assert.deepEqual(keys, ['whdl-engine-feedfacefeedface']);
  await context.unroute('**/packages/engine/dist/manifest.json');
  await third.page.close();
});

await check('no page errors', async () => assert.deepEqual(first.errors, []));

await browser.close();
server.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
