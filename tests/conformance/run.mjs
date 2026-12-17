#!/usr/bin/env node
/*
 * Conformance: run every case in tests/conformance/cases through WHDL and compare it with native NVC and GHDL.
 *
 *   node tests/conformance/run.mjs [--engines whdl,nvc,ghdl,browser] [--nvc <native nvc>] [--ghdl <ghdl>]
 *        [--only name,name] [--json out.json] [-v]
 *
 * Engines (whdl always runs; the others run when listed, or by default when they are found):
 *   whdl     @whdl/client/node with packages/engine/dist: the path an application uses.
 *   nvc      native NVC built from the same patched tree (build/build-native.sh), run with exactly the command lines
 *            the client gives the engine (packages/client/src/commands.js). WHDL must be identical to it: status,
 *            end time, every message (text, file, line, column, time, delta), stdout and the VCD.
 *   ghdl     GHDL (mcode). WHDL must agree with it: status, report and assertion messages (time, severity, line,
 *            text), the first error line when analysis fails, and the history of every signal both dump.
 *   browser  the same client in headless Chromium (Playwright), with the browser worker. Must be identical to whdl.
 *
 * A case is one .vhd file with a header of "-- @key value" lines:
 *   @top tb                  top-level entity (required)
 *   @std 2008                1993, 2002, 2008 (default) or 2019
 *   @stop 1 us               stop time (default: run until no events are left)
 *   @expect finished         WHDL's status: finished (default), stopped, failure or error
 *   @generics N=4 W=8        top-level generics
 *   @ghdl skip <why>         do not compare with GHDL at all
 *   @ghdl no-messages <why>  do not compare messages with GHDL (e.g. runtime errors, worded differently)
 *   @ghdl no-waves <why>     do not compare signal histories with GHDL
 *   @ghdl no-lines <why>     when analysis fails, do not compare the line of the first error with GHDL's
 *   @ghdl differs <why>      a known difference (an NVC bug, say): the check passes while WHDL and GHDL disagree, and
 *                            fails once they agree, so that a fix upstream is noticed
 *   @file name.vhd [lib]     starts another source file (in library lib, default work); text before the first
 *                            @file is <case>.vhd in work
 * Exit status 1 if any check fails.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createNodeEngine, parseLine, parseVcd } from '../../packages/client/src/node.js';
import { simulateSteps, chain } from '../../packages/client/src/commands.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CASES = path.join(ROOT, 'tests/conformance/cases');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const VERBOSE = argv.includes('-v');
const ONLY = opt('--only') ? new Set(opt('--only').split(',')) : null;
const JSON_OUT = opt('--json');
const which = cmd => spawnSync('sh', ['-c', `command -v "${cmd}"`], { encoding: 'utf8' }).stdout.trim() || null;
const NVC = opt('--nvc', process.env.NVC_NATIVE || (fs.existsSync(path.join(ROOT, '_build/native/install/bin/nvc'))
  ? path.join(ROOT, '_build/native/install/bin/nvc') : null));
const GHDL = opt('--ghdl', which('ghdl'));
const ENGINES = new Set(opt('--engines', ['whdl', NVC && 'nvc', GHDL && 'ghdl'].filter(Boolean).join(',')).split(','));
ENGINES.add('whdl');
if (ENGINES.has('nvc') && !NVC) die('no native NVC: run build/build-native.sh or pass --nvc');
if (ENGINES.has('ghdl') && !GHDL) die('no ghdl on PATH: install it or pass --ghdl');

function die(msg) { console.error(`error: ${msg}`); process.exit(2); }

/* ------------------------------------------------------------------ cases */

const hasCode = f => f.lines.some(l => l.trim() && !l.trim().startsWith('--'));

function loadCase(file) {
  const name = path.basename(file, '.vhd');
  const text = fs.readFileSync(file, 'utf8');
  const c = { name, std: '2008', stop: null, expect: 'finished', generics: {}, ghdl: {}, files: [] };
  let cur = { name: `${name}.vhd`, library: 'work', lines: [] };
  for (const line of text.split('\n')) {
    const m = /^\s*--\s*@(\w[\w-]*)\s*(.*?)\s*$/.exec(line);
    if (m && m[1] === 'file') {
      if (hasCode(cur)) c.files.push(cur);
      const [fname, lib = 'work'] = m[2].split(/\s+/);
      cur = { name: fname, library: lib, lines: [] };
      continue;
    }
    if (m) {
      const [k, v] = [m[1], m[2]];
      if (k === 'top') c.top = v;
      else if (k === 'std') c.std = v;
      else if (k === 'stop') c.stop = v;
      else if (k === 'expect') c.expect = v;
      else if (k === 'generics') for (const g of v.split(/\s+/).filter(Boolean)) { const [a, b] = g.split('='); c.generics[a] = b; }
      else if (k === 'ghdl') { const [what, ...why] = v.split(/\s+/); c.ghdl[what.replace(/:$/, '')] = why.join(' ') || true; }
      else if (k !== 'why') throw new Error(`${name}: unknown header @${k}`);
    }
    cur.lines.push(line);
  }
  if (hasCode(cur)) c.files.push(cur);
  c.files = c.files.map(f => ({ name: f.name, library: f.library, text: f.lines.join('\n') }));
  if (!c.top) throw new Error(`${name}: no @top`);
  return c;
}

/* ------------------------------------------------------------------ engines */

function exec(cmd, args, { cwd, env } = {}) {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 120000);
    p.on('close', code => { clearTimeout(timer); resolve({ code: code === null ? -1 : code, out, err }); });
  });
}
const lines = s => s.split('\n').filter((l, i, a) => l !== '' || i < a.length - 1).filter(l => l !== '');
const caseDir = (root, c, engine) => {
  const d = path.join(root, c.name, engine);
  fs.mkdirSync(d, { recursive: true });
  for (const f of c.files) fs.writeFileSync(path.join(d, f.name), f.text);
  return d;
};
const decode = data => (data ? new TextDecoder().decode(data) : '');
const simOpts = c => ({ top: c.top, std: c.std, stopTime: c.stop || undefined, generics: c.generics });

async function runWhdl(engine, c) {
  const other = [];
  const r = await engine.simulate({ files: c.files.map(f => ({ name: f.name, library: f.library, text: f.text })),
    ...simOpts(c), timeoutMs: 120000, onEvent: ev => { if (ev.kind === 'stderr') other.push(ev.text); } }).result;
  return { status: r.status, code: r.code, endFs: r.endFs, nextFs: r.nextFs, reports: r.reports,
    diagnostics: r.diagnostics, stdout: r.stdout, other, vcd: decode(r.waves && r.waves.data) };
}

// Native NVC with the command lines of simulate(), and the client's rules for the status.
async function runNvc(root, c) {
  const dir = caseDir(root, c, 'nvc');
  const { steps } = simulateSteps(c.std, c.files, simOpts(c));
  const res = { code: 0, reports: [], diagnostics: [], stdout: [], other: [], summary: null };
  for (const args of chain(steps)) {
    // the engine runs NVC with -L /lib -L /work, /work being where the job's libraries are: here, the case directory
    const r = await exec(NVC, ['-L', '.', ...args], { cwd: dir, env: { NVC_RUN_SUMMARY: '1' } });
    res.stdout.push(...lines(r.out));
    for (const l of lines(r.err)) {
      const p = parseLine(l);
      if (!p) res.other.push(l);
      else if (p.kind === 'summary') res.summary = p;
      else if (p.kind === 'progress') continue;
      else (p.kind === 'report' ? res.reports : res.diagnostics).push(p);
    }
    res.code = r.code;
    if (r.code !== 0) break;
  }
  const s = res.summary;
  const stopFs = c.stop ? timeFs(c.stop) : null;
  res.status = !s ? 'error' : res.code !== 0 ? 'failure' : s.nextFs !== null && stopFs !== null && s.nextFs > stopFs ? 'stopped' : 'finished';
  res.endFs = s ? s.nowFs : (res.reports.length ? res.reports.at(-1).timeFs : 0);
  res.nextFs = s ? s.nextFs : null;
  const vcd = path.join(dir, 'wave.vcd');
  // NVC records the absolute path of each source file in the VCD; the engine's are relative to /work
  res.vcd = fs.existsSync(vcd) ? fs.readFileSync(vcd, 'utf8').split(dir + path.sep).join('') : '';
  return res;
}

const GHDL_STD = { 1993: '93', 2002: '02', 2008: '08', 2019: '19' };
async function runGhdl(root, c) {
  const dir = caseDir(root, c, 'ghdl');
  const g = [`--std=${GHDL_STD[c.std]}`, '-fsynopsys'];
  const res = { status: 'finished', code: 0, log: [] };
  const step = async args => { const r = await exec(GHDL, args, { cwd: dir }); res.log.push(...lines(r.out + r.err)); res.code = r.code; return r.code === 0; };
  for (const f of c.files) {
    if (!await step(['-a', ...g, ...(f.library !== 'work' ? [`--work=${f.library}`] : []), f.name])) { res.status = 'error'; break; }
  }
  if (res.status !== 'error' && !await step(['-e', ...g, c.top])) res.status = 'error';
  if (res.status !== 'error') {
    const gen = Object.entries(c.generics).map(([k, v]) => `-g${k}=${v}`);
    const ok = await step(['-r', ...g, c.top, ...gen, '--vcd=wave.vcd', '--assert-level=error',
      ...(c.stop ? [`--stop-time=${c.stop.replace(/\s+/g, '')}`] : [])]);
    res.status = !ok ? 'failure' : res.log.some(l => /simulation stopped by --stop-time/.test(l)) ? 'stopped' : 'finished';
  }
  const vcd = path.join(dir, 'wave.vcd');
  res.vcd = fs.existsSync(vcd) ? fs.readFileSync(vcd, 'utf8') : '';
  return res;
}

// The same client in Chromium, with the browser worker, on one page for all cases.
async function openBrowser() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const { createServer } = await import(path.join(ROOT, 'examples/serve.mjs'));
  const server = createServer().listen(0);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/tests/web/harness.html`);
  await page.evaluate(async () => {
    const { createEngine } = await import('/packages/client/src/index.js');
    window.engine = createEngine({ worker: () => new Worker('/packages/engine/src/worker.js', { type: 'module' }) });
    await window.engine.ready();
  });
  return {
    run: c => page.evaluate(async ([files, o]) => {
      const other = [];
      const r = await window.engine.simulate({ files, ...o, timeoutMs: 120000,
        onEvent: ev => { if (ev.kind === 'stderr') other.push(ev.text); } }).result;
      return { status: r.status, code: r.code, endFs: r.endFs, nextFs: r.nextFs, reports: r.reports,
        diagnostics: r.diagnostics, stdout: r.stdout, other,
        vcd: r.waves ? new TextDecoder().decode(r.waves.data) : '' };
    }, [c.files.map(f => ({ name: f.name, library: f.library, text: f.text })), simOpts(c)]),
    close: async () => { await browser.close(); server.close(); }
  };
}

/* ------------------------------------------------------------------ comparisons */

const UNIT = { fs: 1n, ps: 1000n, ns: 1000000n, us: 1000000000n, ms: 1000000000000n, sec: 1000000000000000n, s: 1000000000000000n };
function timeFs(t) {
  const m = /^\s*([0-9.]+)\s*(fs|ps|ns|us|ms|sec|s)\s*$/i.exec(t);
  const [int, frac = ''] = m[1].split('.');
  const u = UNIT[m[2].toLowerCase()];
  return Number(BigInt(int) * u + (frac ? BigInt(frac.padEnd(15, '0').slice(0, 15)) * u / 1000000000000000n : 0n));
}

// Files outside the case (the standard libraries) are shown by base name: their directory depends on the install.
const msgKey = (m, own) => JSON.stringify({ ...m, file: m.file && !own.has(m.file) ? path.basename(m.file) : m.file });
const stripVcdHeader = v => v.replace(/\$date[\s\S]*?\$end/, '').replace(/\$version[\s\S]*?\$end/, '');

function sameAs(a, b, c) {
  const own = new Set(c.files.map(f => f.name));
  const problems = [];
  for (const k of ['status', 'code', 'endFs', 'nextFs']) if (a[k] !== b[k]) problems.push(`${k}: ${a[k]} vs ${b[k]}`);
  for (const k of ['reports', 'diagnostics']) {
    const x = a[k].map(m => msgKey(m, own)), y = b[k].map(m => msgKey(m, own));
    if (x.join('\n') !== y.join('\n')) problems.push(`${k} differ:\n      ${x.join('\n      ')}\n    vs\n      ${y.join('\n      ')}`);
  }
  for (const k of ['stdout', 'other']) if (a[k].join('\n') !== b[k].join('\n')) problems.push(`${k} differ:\n      ${a[k].join('\n      ')}\n    vs\n      ${b[k].join('\n      ')}`);
  if (stripVcdHeader(a.vcd) !== stripVcdHeader(b.vcd)) problems.push('VCD differs');
  return problems;
}

// GHDL's messages: "file:line:col:@12ns:(assertion error): text"; errors: "file:line:col:error: text".
function ghdlMessages(log) {
  const out = [];
  for (const l of log) {
    const m = /^(.+?):(\d+):\d+:@([0-9.]+)(fs|ps|ns|us|ms|sec):\((report|assertion) (note|warning|error|failure)\): (.*)$/.exec(l);
    if (m) out.push({ file: m[1], line: Number(m[2]), timeFs: timeFs(m[3] + m[4]), severity: m[6], message: m[7] });
  }
  return out;
}
const firstErrorLine = log => { for (const l of log) { const m = /^[^:\s]+:(\d+):\d+:\s*error:/.exec(l); if (m) return Number(m[1]); } return null; };

// GHDL's VCD, as { path -> { width, changes: [[fs, raw]] } } for the variables below the top-level scope.
function ghdlVcd(text, top) {
  const vars = new Map(), byId = new Map(), scope = [];
  const ls = text.split('\n');
  let i = 0, scale = 1;
  for (; i < ls.length; i++) {
    const l = ls[i].trim();
    if (l.startsWith('$timescale')) {
      const m = /(\d+)\s*(fs|ps|ns|us|ms|s)\b/.exec(l + ' ' + ls[i + 1]);
      scale = Number(m[1]) * Number(UNIT[m[2]]);
    } else if (l.startsWith('$scope')) scope.push(l.split(/\s+/)[2].toLowerCase());
    else if (l.startsWith('$upscope')) scope.pop();
    else if (l.startsWith('$var')) {
      const p = l.split(/\s+/);
      // the first scope is the top-level design unit (its name is the entity's, even when the top is a
      // configuration); package scopes have no variables
      const v = { width: Number(p[2]), vcdType: p[1], changes: [] };
      vars.set([...scope.slice(1), p[4].replace(/\[.*$/, '').toLowerCase()].join('.'), v);
      if (!byId.has(p[3])) byId.set(p[3], []);
      byId.get(p[3]).push(v);
    } else if (l.startsWith('$enddefinitions')) { i++; break; }
  }
  let t = 0;
  for (; i < ls.length; i++) {
    const l = ls[i].trim();
    if (!l || l[0] === '$') continue;
    if (l[0] === '#') { t = Number(l.slice(1)) * scale; continue; }
    let v, id;
    if ('bBrR'.includes(l[0])) { const sp = l.indexOf(' '); v = l.slice(1, sp); id = l.slice(sp + 1); } else { v = l[0]; id = l.slice(1); }
    for (const s of byId.get(id) || []) s.changes.push([t, v]);
  }
  return vars;
}

// A GHDL raw value in the form @whdl/client's parseVcd gives for the same NVC signal, or undefined if not comparable.
function ghdlValue(raw, sig) {
  const ext = (v, w) => v.length >= w ? v : (/[01]/.test(v[0]) ? '0' : v[0]).repeat(w - v.length) + v;
  switch (sig.kind) {
    case 'bit': case 'vec': return ext(raw.toUpperCase(), sig.width);
    case 'bool': return raw === '1' ? 'true' : raw === '0' ? 'false' : undefined;
    case 'int': { const b = ext(raw, 32); return String(b[0] === '1' ? Number(BigInt('0b' + b) - (1n << 32n)) : Number(BigInt('0b' + b))); }
    case 'real': return String(Number(raw));
    default: return undefined;
  }
}
const normVal = (v, sig) => (sig.kind === 'real' ? String(Number(v)) : v);
function compact(changes, lim) {
  const out = [];
  for (const [t, v] of changes) {
    if (t > lim) break;
    if (out.length && out.at(-1)[0] === t) out.at(-1)[1] = v; else out.push([t, v]);
  }
  return out.filter((x, k) => k === 0 || x[1] !== out[k - 1][1]);
}

function agreesWithGhdl(w, g, c) {
  const problems = [];
  const cls = s => (s === 'stopped' || s === 'finished' ? s : s);
  if (cls(w.status) !== cls(g.status)) {
    problems.push(`status: whdl ${w.status}, ghdl ${g.status}\n      ${g.log.slice(0, 6).join('\n      ')}`);
    return { problems, signals: 0, messages: 0 };
  }
  if (w.status === 'error') {
    const a = (w.diagnostics.find(d => d.severity === 'error' || d.severity === 'fatal') || {}).line ?? null;
    const b = firstErrorLine(g.log);
    if (!c.ghdl['no-lines'] && a !== b) problems.push(`first error line: whdl ${a}, ghdl ${b}`);
    return { problems, signals: 0, messages: 0 };
  }
  const own = new Set(c.files.map(f => f.name));
  let messages = 0;
  if (!c.ghdl['no-messages']) {
    const wm = w.reports.filter(r => own.has(r.file) && r.severity !== 'fatal')
      .map(r => `${r.timeFs} ${r.severity} line ${r.line}: ${r.message}`);
    const gm = ghdlMessages(g.log).filter(r => own.has(r.file)).map(r => `${r.timeFs} ${r.severity} line ${r.line}: ${r.message}`);
    messages = wm.length;
    if (wm.join('\n') !== gm.join('\n')) problems.push(`messages differ\n      whdl: ${wm.join('\n            ')}\n      ghdl: ${gm.join('\n            ')}`);
  }
  let signals = 0;
  if (!c.ghdl['no-waves']) {
    const nv = parseVcd(w.vcd), gv = ghdlVcd(g.vcd, c.top);
    let gend = 0;
    for (const s of gv.values()) if (s.changes.length) gend = Math.max(gend, s.changes.at(-1)[0]);
    const lim = Math.min(nv.end, gend);
    for (const sig of nv.signals) {
      const gs = gv.get(sig.path.toLowerCase());
      if (!gs || !gs.changes.length) continue;
      const theirs = gs.changes.map(([t, v]) => [t, ghdlValue(v, sig)]);
      if (theirs.some(x => x[1] === undefined)) continue;
      signals++;
      const a = compact(sig.changes.map(([t, v]) => [t, normVal(v, sig)]), lim), b = compact(theirs, lim);
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        let k = 0; while (k < a.length && k < b.length && a[k][0] === b[k][0] && a[k][1] === b[k][1]) k++;
        problems.push(`signal ${sig.path}: first difference at change ${k}: whdl ${JSON.stringify(a[k] || null)}, ghdl ${JSON.stringify(b[k] || null)}`);
      }
    }
    if (nv.signals.length && !signals) problems.push('no signal in common with GHDL\'s VCD (add @ghdl no-waves if that is expected)');
  }
  return { problems, signals, messages };
}

/* ------------------------------------------------------------------ main */

let cases = fs.readdirSync(CASES).filter(f => f.endsWith('.vhd')).sort().map(f => loadCase(path.join(CASES, f)));
if (ONLY) cases = cases.filter(c => ONLY.has(c.name));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-conformance-'));
const engines = [...ENGINES];
console.log(`${cases.length} cases; engines: ${engines.join(', ')}${NVC && ENGINES.has('nvc') ? `; nvc ${NVC}` : ''}${GHDL && ENGINES.has('ghdl') ? `; ghdl ${GHDL}` : ''}\n`);

const engine = createNodeEngine({ dist: path.join(ROOT, 'packages/engine/dist') });
const browser = ENGINES.has('browser') ? await openBrowser() : null;
const rows = [];
let failed = 0;
for (const c of cases) {
  const t0 = Date.now();
  const [w, n, g, b] = await Promise.all([
    runWhdl(engine, c),
    ENGINES.has('nvc') ? runNvc(root, c) : null,
    ENGINES.has('ghdl') && !c.ghdl.skip ? runGhdl(root, c) : null,
    browser ? browser.run(c) : null
  ]);
  const row = { name: c.name, std: c.std, status: w.status, checks: {} };
  const problems = [];
  const check = (k, ps, note = '') => { row.checks[k] = { ok: !ps.length, note, problems: ps }; problems.push(...ps.map(p => `${k}: ${p}`)); };
  check('expect', w.status === c.expect ? [] : [`status ${w.status}, expected ${c.expect}`]);
  if (n) check('nvc', sameAs(w, n, c));
  if (b) check('browser', sameAs(w, b, c));
  if (g) {
    const r = agreesWithGhdl(w, g, c);
    const parts = [r.signals && `${r.signals} signals`, r.messages && `${r.messages} msgs`,
      c.ghdl['no-messages'] && 'no messages', c.ghdl['no-waves'] && 'no waves', c.ghdl['no-lines'] && 'no lines'].filter(Boolean);
    if (c.ghdl.differs) check('ghdl', r.problems.length ? [] : ['WHDL now agrees with GHDL: remove @ghdl differs'], `differs as expected: ${r.problems.length} differences`);
    else check('ghdl', r.problems, parts.join(', '));
  } else if (ENGINES.has('ghdl')) row.checks.ghdl = { ok: true, skipped: c.ghdl.skip };
  if (problems.length) failed++;
  rows.push(row);
  const marks = Object.entries(row.checks).map(([k, v]) => `${k} ${v.skipped ? '–' : v.ok ? '✓' : '✗'}${v.note ? ` (${v.note})` : ''}`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${c.name.padEnd(28)} ${w.status.padEnd(9)} ${marks.join('  ')}  ${Date.now() - t0} ms`);
  if (problems.length) console.log('     ' + problems.join('\n     ').split('\n').slice(0, VERBOSE ? 200 : 24).join('\n'));
}
engine.terminate();
if (browser) await browser.close();
if (!VERBOSE) fs.rmSync(root, { recursive: true, force: true });

const LIMITS = ['differs', 'skip', 'no-messages', 'no-waves', 'no-lines'];
const skipped = cases.filter(c => LIMITS.some(k => c.ghdl[k]));
if (skipped.length && ENGINES.has('ghdl')) {
  console.log('\nNot compared with GHDL:');
  for (const c of skipped) for (const k of LIMITS) if (c.ghdl[k]) console.log(`  ${c.name}: ${k} — ${c.ghdl[k]}`);
}
console.log(`\n${cases.length - failed}/${cases.length} cases pass`);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ engines, cases: rows }, null, 1));
process.exitCode = failed ? 1 : 0;
