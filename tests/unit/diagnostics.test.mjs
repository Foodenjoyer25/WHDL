import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parseDiagnostics, timeToFs, nvcTime, formatFs, formatFsShort, isError } from '../../packages/client/src/diagnostics.js';

test('analysis diagnostic with a location', () => {
  assert.deepEqual(parseLine('tb.vhd:6:14: error: no visible declaration for X'),
    { kind: 'diagnostic', severity: 'error', message: 'no visible declaration for X', file: 'tb.vhd', line: 6, col: 14 });
});

test('diagnostic without a location', () => {
  const d = parseLine('fatal: cannot find unit WORK.NOSUCH in library WORK');
  assert.equal(d.kind, 'diagnostic');
  assert.equal(d.severity, 'fatal');
  assert.equal(d.file, null);
  assert.equal(d.line, 0);
});

test('reports carry the simulation time', () => {
  const r = parseLine('tb.vhd:11:5: note: 12ns+3: count = 5: done');
  assert.equal(r.kind, 'report');
  assert.equal(r.message, 'count = 5: done');
  assert.equal(r.timeFs, 12e6);
  assert.equal(r.delta, 3);
  assert.equal(r.time, '12 ns');
  assert.equal(parseLine('x.vhd:1:1: failure: 2ms+0: boom').timeFs, 2e12);
  assert.equal(parseLine('lib/std.08/env-body.vhd:42:9: note: 0ms+0: FINISH called').timeFs, 0);
});

test('a message that only looks like a time is not split', () => {
  const d = parseLine('ub.vhd:5:2: warning: (init): cannot find entity for component C');
  assert.equal(d.kind, 'diagnostic');
  assert.equal(d.message, '(init): cannot find entity for component C');
});

test('run summary', () => {
  assert.deepEqual(parseLine('#run-summary now=30000000 deltas=1 next=none'), { kind: 'summary', nowFs: 3e7, deltas: 1, nextFs: null });
  assert.equal(parseLine('#run-summary now=1 deltas=0 next=35').nextFs, 35);
});

test('other lines are not diagnostics', () => {
  assert.equal(parseLine('out line'), null);
  assert.equal(parseLine('   Process :tb:_p1 at tb.vhd:9'), null);
  assert.equal(parseDiagnostics(['a', 'x.vhd:1:2: warning: w', '#run-summary now=0 deltas=0 next=none']).length, 1);
});

test('times', () => {
  assert.equal(timeToFs('1.5 us'), 1500000000n);
  assert.equal(timeToFs('10ns'), 10000000n);
  assert.equal(timeToFs(42), 42n);
  assert.throws(() => timeToFs('1.0000001 fs'));
  assert.throws(() => timeToFs('ten ns'));
  assert.equal(nvcTime('1000 sec'), '1000sec');
  assert.equal(nvcTime('1.5 us'), '1500ns');
  assert.equal(nvcTime('7 fs'), '7fs');
  assert.equal(nvcTime(4294967295), '4294967295fs');
  assert.equal(nvcTime(4294967295000), '4294967295ps');
  assert.equal(nvcTime(10n ** 18n), '1000sec');
  assert.throws(() => nvcTime(4294967297));        // 4294967297 fs: not exact in any unit that fits
  assert.equal(formatFs(12000000n), '12 ns');
  assert.equal(formatFs(1500), '1500 fs');
  assert.equal(formatFs(0), '0 fs');
});

test('isError', () => {
  assert.ok(isError({ severity: 'error' }) && isError({ severity: 'fatal' }) && isError({ severity: 'failure' }));
  assert.ok(!isError({ severity: 'warning' }) && !isError({ severity: 'note' }));
});

test('formatFsShort rounds for display', () => {
  assert.equal(formatFsShort(6473740000000n), '6.47 ms');
  assert.equal(formatFsShort(588620000000n), '589 us');
  assert.equal(formatFsShort(1500000000000n), '1.5 ms');
  assert.equal(formatFsShort(12000000n), '12 ns');
  assert.equal(formatFsShort(999600000000n), '1 ms');          // rounds up into the next unit
  assert.equal(formatFsShort(0), '0 fs');
  assert.equal(formatFsShort(750), '750 fs');
  assert.equal(formatFsShort(3600n * 10n ** 15n), '3600 sec');  // no unit past sec
  assert.equal(formatFsShort(6473740000000n, 5), '6.4737 ms');
});
