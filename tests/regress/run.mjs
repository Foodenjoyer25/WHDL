#!/usr/bin/env node
/*
 * Run NVC's own regression tests (test/regress) on nvc-wasm and on a native NVC built from the same commit,
 * and compare them: same exit status and same output (after normalising temporary paths).
 *
 *   node tests/regress/run.mjs --nvc-src <nvc checkout> --native <native nvc> --wasm <dist dir>
 *        [--jobs 4] [--only name,name] [--json out.json] [--keep] [--baseline results/regress-<commit>.json]
 *
 * Selection: the tests whose flags are only normal / gold / fail / 2008 / 2019 / stop=T (the same subset as
 * the nvc-wasm README). Commands follow test/run_regr.c:
 *   nvc --std=S -a <name>.vhd -e <name> -O0 -r [--stop-time=T] <name>
 * and, for "fail" tests, analysis and elaboration first, then the run alone (which must fail).
 * A test is also checked against its gold file when it has one (every gold line must appear in the output).
 *
 * With --baseline, the exit status is 1 unless the result matches that earlier run: the same tests, the same set of
 * tests that differ from native, and no gold file newly failing. CI runs it against the results of the pinned commit.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const NVC_SRC = path.resolve(opt('--nvc-src'));
const NATIVE = /[\\/]/.test(opt('--native', '')) ? path.resolve(opt('--native')) : opt('--native');   // a path, or a name on PATH
const WASM = path.resolve(opt('--wasm'));
const JOBS = Number(opt('--jobs', os.cpus().length));
const ONLY = opt('--only') ? new Set(opt('--only').split(',')) : null;
const JSON_OUT = opt('--json');
const KEEP = argv.includes('--keep');
const BASELINE = opt('--baseline');
const TIMEOUT = Number(opt('--timeout', 300)) * 1000;
const REGRESS = path.join(NVC_SRC, 'test', 'regress');
const ALLOWED = new Set(['normal', 'gold', 'fail', '2008', '2019', 'stop']);

function loadTests() {
  const tests = [];
  for (const line of fs.readFileSync(path.join(REGRESS, 'testlist.txt'), 'utf8').split('\n')) {
    const m = /^(\S+)\s+(\S+)/.exec(line.trim());
    if (!m || line.trim().startsWith('#')) continue;
    const [, name, flagStr] = m;
    const flags = {};
    let ok = true;
    for (const f of flagStr.split(',')) {
      const [k, v] = f.split('=');
      if (!ALLOWED.has(k)) { ok = false; break; }
      flags[k] = v ?? true;
    }
    if (!ok || !fs.existsSync(path.join(REGRESS, name + '.vhd'))) continue;
    if (ONLY && !ONLY.has(name)) continue;
    tests.push({ name, flags });
  }
  return tests;
}

function run(cmd, args, cwd) {
  return new Promise(resolve => {
    // stderr goes into the stdout pipe (2>&1), so the output keeps the order it was written in: two pipes read
    // separately interleave at random (issue106 prints to both).
    const p = spawn('sh', ['-c', 'exec "$@" 2>&1', 'sh', cmd, ...args], { cwd, env: { ...process.env, NVC_COLORS: 'never' } });
    // Keep raw bytes and decode once: decoding chunk by chunk breaks UTF-8 sequences split across chunks
    // (NVC prints NUL as U+2400), and native and wasm write in different chunk sizes.
    const chunks = [];
    p.stdout.on('data', d => chunks.push(d));
    const t = setTimeout(() => p.kill('SIGKILL'), TIMEOUT);
    const t0 = Date.now();
    p.on('close', (code, sig) => {
      clearTimeout(t);
      resolve({ code: sig ? `signal ${sig}` : code, out: Buffer.concat(chunks).toString('utf8'), ms: Date.now() - t0 });
    });
  });
}

const ENGINES = {
  native: a => [NATIVE, a],
  wasm: a => [process.execPath, [path.join(WASM, 'nvc'), '-L', path.join(WASM, 'lib'), ...a]]
};

async function runTest(t, engine, root) {
  const dir = path.join(root, engine, t.name);
  fs.mkdirSync(dir, { recursive: true });
  const std = t.flags['2008'] ? '--std=2008' : t.flags['2019'] ? '--std=2019' : '--std=1993';
  const src = path.join(REGRESS, t.name + '.vhd');
  const runOpts = ['-r', ...(t.flags.stop ? [`--stop-time=${t.flags.stop}`] : []), t.name];
  const steps = t.flags.fail
    ? [[std, '-a', src, '-e', t.name, '-O0'], [std, ...runOpts]]
    : [[std, '-a', src, '-e', t.name, '-O0', ...runOpts]];
  let out = '', code = 0, ms = 0;
  for (const a of steps) {
    const [cmd, args] = ENGINES[engine](a);
    const r = await run(cmd, args, dir);
    out += r.out; code = r.code; ms += r.ms;
    if (r.code !== 0) break;
  }
  if (!KEEP) fs.rmSync(dir, { recursive: true, force: true });
  const norm = out.split(dir).join('<dir>').split(REGRESS).join('<regress>').split(WASM).join('<dist>');
  return { code, out: norm, ms };
}

function goldOk(t, out) {
  const g = path.join(REGRESS, 'gold', t.name + '.txt');
  if (!t.flags.gold || !fs.existsSync(g)) return null;
  return fs.readFileSync(g, 'utf8').split('\n').filter(Boolean).every(l => out.includes(l.trim()));
}

const tests = loadTests();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-regress-'));
console.log(`${tests.length} tests, ${JOBS} jobs, work dir ${root}`);
const results = [];
let next = 0, done = 0;
async function worker() {
  while (next < tests.length) {
    const t = tests[next++];
    const [n, w] = await Promise.all([runTest(t, 'native', root), runTest(t, 'wasm', root)]);
    const expectFail = !!t.flags.fail;
    const pass = e => (expectFail ? e.code !== 0 : e.code === 0);
    const same = n.code === w.code && n.out === w.out;
    const r = { name: t.name, flags: Object.keys(t.flags).join(','), same, nativeCode: n.code, wasmCode: w.code,
      nativePass: pass(n), wasmPass: pass(w), nativeGold: goldOk(t, n.out), wasmGold: goldOk(t, w.out),
      nativeMs: n.ms, wasmMs: w.ms };
    if (!same) { r.nativeOut = n.out.slice(0, 3000); r.wasmOut = w.out.slice(0, 3000); }
    results.push(r);
    done++;
    const head = s => s.split('\n').slice(0, 4).map(l => l.slice(0, 160)).join('\n          ');
    if (!same) console.log(`DIFF ${t.name} [${r.flags}] native=${n.code} wasm=${w.code}\n  native: ${head(n.out)}\n  wasm:   ${head(w.out)}`);
    if (done % 100 === 0) console.log(`... ${done}/${tests.length}`);
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: JOBS }, worker));
results.sort((a, b) => a.name.localeCompare(b.name));
const count = f => results.filter(f).length;
const summary = {
  tests: results.length,
  identical: count(r => r.same),
  differ: count(r => !r.same),
  nativePass: count(r => r.nativePass), wasmPass: count(r => r.wasmPass),
  goldChecked: count(r => r.nativeGold !== null),
  nativeGoldOk: count(r => r.nativeGold === true), wasmGoldOk: count(r => r.wasmGold === true),
  minutes: ((Date.now() - t0) / 60000).toFixed(1)
};
console.log('\n' + JSON.stringify(summary, null, 1));
console.log('different: ' + results.filter(r => !r.same).map(r => r.name).join(' '));
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ summary, results }, null, 1));

if (BASELINE) {
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  if (ONLY) base.results = base.results.filter(r => ONLY.has(r.name));
  const names = rs => new Set(rs.map(r => r.name));
  const minus = (a, b) => [...a].filter(x => !b.has(x));
  const was = new Map(base.results.map(r => [r.name, r]));
  const problems = [];
  const added = minus(names(results), names(base.results)), removed = minus(names(base.results), names(results));
  if (added.length || removed.length) problems.push(`test list changed: +[${added.join(' ')}] -[${removed.join(' ')}]`);
  const diffNow = names(results.filter(r => !r.same)), diffBefore = names(base.results.filter(r => !r.same));
  const newDiff = minus(diffNow, diffBefore), fixed = minus(diffBefore, diffNow).filter(n => was.has(n) && !removed.includes(n));
  if (newDiff.length) problems.push(`newly different from native: ${newDiff.join(' ')}`);
  if (fixed.length) problems.push(`now identical (update the baseline): ${fixed.join(' ')}`);
  const goldLost = results.filter(r => r.wasmGold === false && was.get(r.name)?.wasmGold === true).map(r => r.name);
  if (goldLost.length) problems.push(`gold file no longer matched: ${goldLost.join(' ')}`);
  console.log(problems.length ? `\nbaseline ${BASELINE}: MISMATCH\n  ${problems.join('\n  ')}` : `\nbaseline ${BASELINE}: ok`);
  if (problems.length) process.exitCode = 1;
}
