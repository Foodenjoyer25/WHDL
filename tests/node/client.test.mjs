/*
 * @whdl/client in Node against the real engine (packages/engine/dist, staged by build/build.sh).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createNodeEngine, parseVcd, toTrace, valueAt, AbortError } from '../../packages/client/src/node.js';

const progress = [];
const engine = createNodeEngine({ onProgress: p => progress.push(p) });
after(() => engine.terminate());

const counter = `library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity counter is
  generic (W : positive := 4);
  port (clk, rst : in std_logic; q : out unsigned(W - 1 downto 0));
end;
architecture rtl of counter is
  signal c : unsigned(W - 1 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then
      if rst = '1' then c <= (others => '0'); else c <= c + 1; end if;
    end if;
  end process;
  q <= c;
end;
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is generic (N : natural := 5); end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal rst : std_logic := '1';
  signal q : unsigned(3 downto 0);
begin
  dut : entity work.counter port map (clk, rst, q);
  clk <= not clk after 5 ns;
  process begin
    wait for 12 ns; rst <= '0';
    wait for 10 ns * N;
    report "q = " & integer'image(to_integer(q));
    wait;
  end process;
end;
architecture other of tb is
begin
  process begin report "other architecture"; wait; end process;
end;`;
const forever = 'entity forever is end;\narchitecture a of forever is signal c : bit; begin c <= not c after 1 ns; end;\n';
const quiet = 'entity quiet is end;\narchitecture a of quiet is begin process begin report "hello"; wait; end process; end;\n';

test('ready() reports the engine', async () => {
  const info = await engine.ready();
  assert.match(info.version, /^nvc 1\.\d+/);
  assert.deepEqual(info.standards, ['1993', '2002', '2008', '2019']);
  assert.match(info.build, /^[0-9a-f]{16}$/);
});

test('analyze, elaborate with generics, run', async () => {
  const a = await engine.analyze([{ name: 'counter.vhd', text: counter }]);
  assert.equal(a.ok, true, a.log.join('\n'));
  assert.ok(engine.libraries.includes('work/WORK.TB'));
  const e = await engine.elaborate('tb', { generics: { N: 3 }, arch: 'sim' });
  assert.equal(e.ok, true, e.log.join('\n'));
  const run = engine.run('tb', { stopTime: '100 ns' });
  const kinds = [];
  for await (const ev of run) kinds.push(ev.kind);
  const r = await run.result;
  assert.equal(r.status, 'stopped');       // the clock keeps going past 100 ns
  assert.equal(r.endFs, 100e6);
  assert.equal(r.nextFs, 105e6);
  assert.deepEqual(r.reports.map(x => [x.time, x.message]), [['42 ns', 'q = 3']]);
  assert.deepEqual(kinds, ['report', 'waves', 'done']);
  const tr = toTrace(parseVcd(new TextDecoder().decode(r.waves.data)), { end: r.endFs });
  const q = tr.signals.find(s => s.name === 'q');
  assert.equal(q.type, 'unsigned(3 downto 0)');
  assert.equal(valueAt(q.changes, 50e6), '0100');
});

test('run elaborates by itself, with another architecture', async () => {
  const r = await engine.run('tb', { arch: 'other', waves: false }).result;
  assert.equal(r.status, 'finished');
  assert.equal(r.waves, null);
  assert.deepEqual(r.reports.map(x => x.message), ['other architecture']);
});

test('analysis errors come back as diagnostics', async () => {
  const a = await engine.analyze({ 'bad.vhd': 'entity bad is end;\narchitecture a of bad is\n  signal x, y, z, w : bit;\nbegin\n  w <= x or y and z;\n  w <= nope;\nend;\n' });
  assert.equal(a.ok, false);
  assert.deepEqual(a.diagnostics.map(d => [d.file, d.line, d.severity]), [['bad.vhd', 5, 'error'], ['bad.vhd', 6, 'error']]);
  assert.match(a.diagnostics[0].message, /cannot be mixed without parentheses/);
});

test('libraries: a package in its own library', async () => {
  engine.reset();
  const a = await engine.analyze([
    { name: 'p.vhd', library: 'mylib', text: 'package p is constant K : integer := 42; end;\n' },
    { name: 'm.vhd', text: 'library mylib; use mylib.p.all;\nentity m is end;\narchitecture a of m is begin process begin report integer\'image(K); wait; end process; end;\n' }
  ]);
  assert.equal(a.ok, true, a.log.join('\n'));
  assert.ok(engine.libraries.includes('mylib/MYLIB.P'));
  const r = await engine.run('m').result;
  assert.deepEqual(r.reports.map(x => x.message), ['42']);
});

test('statuses: finished, failure, error', async () => {
  const fin = await engine.simulate({ files: { 'f.vhd': 'entity f is end;\narchitecture a of f is signal c : bit; begin c <= not c after 5 ns;\nprocess begin wait for 30 ns; std.env.finish; end process; end;\n' }, top: 'f', stopTime: '1 us' }).result;
  assert.equal(fin.status, 'finished');
  assert.equal(fin.endTime, '30 ns');
  const fail = await engine.simulate({ files: { 'x.vhd': 'entity x is end;\narchitecture a of x is begin process begin wait for 3 ns; assert false report "boom" severity error; wait; end process; end;\n' }, top: 'x' }).result;
  assert.equal(fail.status, 'failure');
  assert.equal(fail.ok, false);
  assert.deepEqual(fail.reports.map(x => [x.severity, x.time, x.message]), [['error', '3 ns', 'boom']]);
  const rt = await engine.simulate({ files: { 'r.vhd': 'entity r is end;\narchitecture a of r is type t is array (0 to 3) of integer; signal s : t; signal i : integer := 5; begin\nprocess begin wait for 1 ns; s(i) <= 1; wait; end process; end;\n' }, top: 'r' }).result;
  assert.equal(rt.status, 'failure');
  assert.equal(rt.reports[0].severity, 'fatal');
  const err = await engine.simulate({ files: { 'q.vhd': quiet }, top: 'nosuch' }).result;
  assert.equal(err.status, 'error');
  assert.match(err.diagnostics[0].message, /cannot find unit WORK.NOSUCH/);
});

const deep = n => `entity deep is end;
architecture a of deep is
  function depth(n : natural) return natural is begin if n = 0 then return 0; end if; return 1 + depth(n - 1); end;
begin
  process begin report "start"; wait for 1 ns; report "depth = " & integer'image(depth(${n})); wait; end process;
end;
`;
test('a stack overflow from deep recursion ends the run in failure, with a clear message', async () => {
  const r = await engine.simulate({ files: { 'deep.vhd': deep(1000000) }, top: 'deep' }).result;
  assert.equal(r.status, 'failure');
  assert.equal(r.code, -1);
  assert.deepEqual(r.reports.map(x => x.message), ['start']);
  assert.match(r.diagnostics.at(-1).message, /^stack overflow: subprogram calls nested too deeply/);
  const ok = await engine.simulate({ files: { 'deep.vhd': deep(1000) }, top: 'deep' }).result;
  assert.equal(ok.status, 'finished');
  assert.equal(ok.reports[1].message, 'depth = 1000');
});

test('a design without signals still gets a (empty) VCD', async () => {
  const r = await engine.simulate({ files: { 'q.vhd': quiet }, top: 'quiet' }).result;
  assert.equal(r.status, 'finished');
  assert.deepEqual(parseVcd(new TextDecoder().decode(r.waves.data)).signals, []);
});

test('standards: 1993, 2002 and 2019', async () => {
  for (const std of ['1993', '2002', '2019']) {
    const r = await engine.simulate({ std, files: { 'q.vhd': quiet }, top: 'quiet' }).result;
    assert.equal(r.status, 'finished', `${std}: ${r.log.join('\n')}`);
  }
  // protected types exist from VHDL-2002 on: the language mode really changes
  const pt = { 'p.vhd': 'entity p is end;\narchitecture a of p is\n  type pt is protected procedure inc; end protected;\nbegin\nend;\n' };
  const r93 = await engine.simulate({ std: '1993', files: pt, top: 'p' }).result;
  const r02 = await engine.simulate({ std: '2002', files: pt, top: 'p' }).result;
  assert.match(r93.diagnostics.find(d => d.severity === 'error').message, /unexpected identifier/);
  assert.match(r02.diagnostics[0].message, /missing body for protected type PT/);
});

test('stdout from textio, line limit', async () => {
  const src = 'use std.textio.all;\nentity w is end;\narchitecture a of w is begin process variable l : line; begin\n' +
    'for i in 1 to 30 loop write(l, string\'("line ") & integer\'image(i)); writeline(output, l); end loop; wait; end process; end;\n';
  const small = createNodeEngine({ maxLines: 10 });
  const r = await small.simulate({ files: { 'w.vhd': src }, top: 'w' }).result;
  small.terminate();
  assert.equal(r.status, 'finished');
  assert.deepEqual(r.stdout.slice(0, 2), ['line 1', 'line 2']);
  assert.equal(r.stdout.length, 10);
  assert.equal(r.droppedLines, 20);
});

test('timeout terminates the worker; the next job restarts it without recompiling', async () => {
  const t0 = Date.now();
  const r = await engine.simulate({ files: { 'f.vhd': forever }, top: 'forever', stopTime: '1000 sec', timeoutMs: 1000 }).result;
  assert.equal(r.status, 'timeout');
  assert.ok(Date.now() - t0 < 5000);
  const info = await engine.ready();
  assert.ok(info.ms < 1000, `restart took ${info.ms} ms`);
  const ok = await engine.simulate({ files: { 'q.vhd': quiet }, top: 'quiet' }).result;
  assert.equal(ok.status, 'finished');
});

test('abort stops the run and cancels queued jobs; the session libraries survive', async () => {
  engine.reset();
  assert.equal((await engine.analyze({ 'q.vhd': quiet })).ok, true);
  const run = engine.simulate({ files: { 'f.vhd': forever }, top: 'forever', stopTime: '1000 sec' });
  const queued = engine.analyze({ 'q.vhd': quiet });
  setTimeout(() => engine.abort('stop button'), 300);
  assert.equal((await run.result).status, 'aborted');
  await assert.rejects(queued, AbortError);
  const r = await engine.run('quiet').result;    // libraries kept in the client: no re-analysis needed
  assert.deepEqual(r.reports.map(x => x.message), ['hello']);
});

test('dumpArrays puts arrays of vectors in the VCD', async () => {
  const src = 'entity mem is end;\narchitecture a of mem is type t is array (0 to 1) of bit_vector(1 downto 0); signal m : t; begin m(1) <= "11" after 1 ns; end;\n';
  const vars = async o => {
    const r = await engine.simulate({ files: { 'mem.vhd': src }, top: 'mem', ...o }).result;
    return { notes: r.diagnostics.length, vars: parseVcd(new TextDecoder().decode(r.waves.data)).signals.length };
  };
  const without = await vars({}), withArrays = await vars({ dumpArrays: true });
  assert.equal(without.notes, 1);    // "arrays of composite types such as T are not dumped by default, ..."
  assert.equal(withArrays.notes, 0);
  assert.ok(withArrays.vars > without.vars, JSON.stringify({ without, withArrays }));
});

test('a long run streams its reports and the simulation time as it goes', async () => {
  const src = `entity long is end;
architecture a of long is signal clk : bit := '0'; signal n : natural := 0;
begin
  clk <= not clk after 5 ns;
  process (clk) begin
    if clk = '1' then n <= n + 1; if n mod 100000 = 0 then report "tick"; end if; end if;
  end process;
end;`;
  const t0 = Date.now();
  const run = engine.simulate({ files: { 'long.vhd': src }, top: 'long', stopTime: '10 ms', waves: false });
  const seen = [];
  for await (const ev of run) if (ev.kind === 'report' || ev.kind === 'progress') seen.push({ ev, at: Date.now() - t0 });
  const r = await run.result;
  assert.equal(r.status, 'stopped');
  const progress = seen.filter(s => s.ev.kind === 'progress').map(s => s.ev);
  assert.ok(progress.length >= 1, `no progress in a ${r.ms} ms run`);
  for (let i = 0; i < progress.length; i++) {
    assert.ok(progress[i].nowFs > (i ? progress[i - 1].nowFs : 0) && progress[i].nowFs <= r.endFs);
    assert.match(progress[i].time, /^\d+(\.\d+)? (fs|ps|ns|us|ms|sec)$/);
  }
  // the first report arrived while the run was still going, not with the result
  assert.ok(seen[0].ev.kind === 'report' && seen[0].at < r.ms - 200, `first report at ${seen[0].at} ms of ${r.ms}`);
  assert.ok(!r.log.some(l => l.startsWith('#run-')));
});

test('no download progress in Node (files are read from disk)', () => {
  assert.deepEqual(progress, []);
});
