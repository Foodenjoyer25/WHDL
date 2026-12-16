import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseVcd, toTrace, valueAt } from '../../packages/client/src/vcd.js';

// tests/fixtures/types.vcd: NVC's dump of tests/fixtures/types.vhd (every kind of signal, a record, an instance)
const vcd = parseVcd(fs.readFileSync(new URL('../fixtures/types.vcd', import.meta.url), 'utf8'));
const sig = path => vcd.signals.find(s => s.path === path);

test('header', () => {
  assert.equal(vcd.timescaleFs, 1);
  assert.equal(vcd.end, 2e6);
  assert.deepEqual(vcd.signals.map(s => s.path), ['st', 'b', 'i', 'n', 'sl', 'v', 'u', 'bt', 'bv', 'r.f1', 'r.f2', 't', 're', 'ch', 'y', 'dut.a', 'dut.y', 'dut.inner']);
});

test('kinds and VHDL types', () => {
  const k = Object.fromEntries(vcd.signals.map(s => [s.path, `${s.kind}:${s.type}`]));
  assert.equal(k.st, 'enum:state_t');
  assert.equal(k.b, 'bool:boolean');
  assert.equal(k.i, 'int:integer');
  assert.equal(k.sl, 'bit:std_logic');
  assert.equal(k.v, 'vec:std_logic_vector');
  assert.equal(k.t, 'time:time');
  assert.equal(k.re, 'real:real');
  assert.equal(k.ch, 'enum:character');
  assert.deepEqual(sig('v').range, { left: 7, right: 0 });
  assert.deepEqual(sig('bv').range, { left: 0, right: 2 });
});

test('values are normalised like CodeLab shows them', () => {
  assert.deepEqual(sig('st').changes, [[0, 'idle'], [1e6, 'busy'], [2e6, 'done']]);
  assert.deepEqual(sig('b').changes, [[0, 'false'], [1e6, 'true']]);
  assert.deepEqual(sig('i').changes, [[0, '-3'], [1e6, '7'], [2e6, '-100']]);
  assert.deepEqual(sig('sl').changes, [[0, 'U'], [1e6, '1']]);
  assert.deepEqual(sig('v').changes, [[0, 'ZZZZZZZZ'], [1e6, '1X0-ZW01'], [2e6, '00000011']]);
  assert.deepEqual(sig('t').changes, [[0, '0 ns'], [1e6, '3 ns']]);
  assert.deepEqual(sig('re').changes, [[0, '1.5'], [1e6, '-2.25']]);
  assert.equal(sig('ch').changes[0][1], 'a');
});

test('an instance port bound to an outer signal shares its changes', () => {
  assert.deepEqual(sig('dut.a').changes, sig('sl').changes);
});

test('delta cycles at one instant keep the final value; a glitch back is dropped', () => {
  const v = parseVcd(`$timescale 1 ns $end
$scope module top $end
$var logic 1 ! a $end
$var logic 4 " q[3:0] $end
$upscope $end
$enddefinitions $end
#0
0!
b0 "
#5
1!
0!
b1 "
#7
b10 "
bx "
#9
1!
`);
  const [a, q] = v.signals;
  assert.equal(v.timescaleFs, 1e6);
  assert.deepEqual(a.changes, [[0, '0'], [9e6, '1']]);
  assert.deepEqual(q.changes, [[0, '0000'], [5e6, '0001'], [7e6, 'XXXX']]);   // left-extension: 0 pads with 0, x with x
});

test('toTrace gives CodeLab traces of the top scope', () => {
  const tr = toTrace(vcd, { end: 5e6, ports: { sl: 'in' } });
  assert.equal(tr.end, 5e6);
  assert.deepEqual(tr.signals.map(s => s.name), ['st', 'b', 'i', 'n', 'sl', 'v', 'u', 'bt', 'bv', 't', 're', 'ch', 'y']);
  const v = tr.signals.find(s => s.name === 'v');
  assert.deepEqual({ type: v.type, kind: v.kind, width: v.width, port: v.port }, { type: 'std_logic_vector(7 downto 0)', kind: 'vec', width: 8, port: null });
  assert.equal(tr.signals.find(s => s.name === 'sl').port, 'in');
  assert.equal(toTrace(vcd, { depth: Infinity }).signals.length, 18);
});

test('valueAt', () => {
  const ch = sig('i').changes;
  assert.equal(valueAt(ch, -1), null);
  assert.equal(valueAt(ch, 0), '-3');
  assert.equal(valueAt(ch, 1.5e6), '7');
  assert.equal(valueAt(ch, 1e9), '-100');
});
