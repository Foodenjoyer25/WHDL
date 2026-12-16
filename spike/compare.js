#!/usr/bin/env node
/*
 * Phase 0 spike: run CodeLab's VHDL cases through GHDL, native NVC and nvc-wasm, compare and time them.
 *
 *   CODELAB=/path/to/codelab NVC_NATIVE=/path/bin/nvc NVC_WASM=/path/bin/nvc NVC_WASM_LIB=/path/lib \
 *     node spike/compare.js [-v] [--only substr] [--json out.json]
 *
 * Cases: every course design with a testbench (or CodeLab's automatic stimuli) and scripts/vhdl-cases/*.vhd,
 * built exactly as CodeLab's scripts/vhdl-ghdl-compare.js builds them.
 * For each case and engine: analyse, elaborate and run as three separate processes (timed separately),
 * VCD of the top-level signals, report/assert messages.
 * Checks: nvc-wasm == native NVC (log and VCD history), nvc-wasm == GHDL (messages and top-level histories).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CODELAB = process.env.CODELAB || path.resolve(__dirname, '../../codelab');
const S = require(path.join(CODELAB, 'public/js/vhdl-sim.js'));
const NVC_NATIVE = process.env.NVC_NATIVE || 'nvc';
const NVC_WASM = process.env.NVC_WASM;
const NVC_WASM_LIB = process.env.NVC_WASM_LIB;
const NODE = process.execPath;
const VERBOSE = process.argv.includes('-v');
const ONLY = (i => i > 0 ? process.argv[i + 1] : null)(process.argv.indexOf('--only'));
const JSON_OUT = (i => i > 0 ? process.argv[i + 1] : null)(process.argv.indexOf('--json'));

/* ------------------------------------------------------------ cases (same as CodeLab) */
function courseCases() {
  const course = JSON.parse(fs.readFileSync(path.join(CODELAB, 'courses/fpga-vhdl.json'), 'utf8'));
  const cases = [];
  for (const m of course.modules) for (const l of m.lessons) {
    const e = l.exercise;
    if (!e || e.type !== 'code' || (e.language || course.language) !== 'vhdl' || !e.solution) continue;
    if (!/\bentity\b/i.test(e.solution)) continue;
    if (e.testbench) { cases.push({ name: l.id, src: e.solution + '\n' + e.testbench, top: e.tbEntity }); continue; }
    if (l.id === 'vhdl-tb') continue;
    const gen = autoBench(e.solution);
    if (gen) cases.push({ name: l.id + ' (auto stimuli)', src: e.solution + '\n' + gen.src, top: 'tb_auto', stop: gen.stop });
  }
  return cases;
}
function fileCases() {
  const dir = path.join(CODELAB, 'scripts/vhdl-cases');
  return fs.readdirSync(dir).filter(f => f.endsWith('.vhd')).sort().map(f => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const top = (/--\s*top\s*:\s*(\w+)/i.exec(src) || [])[1];
    const stop = (/--\s*stop\s*:\s*(\d+)\s*ns/i.exec(src) || [])[1];
    return { name: f, src, top, stop: stop ? Number(stop) * 1e6 : undefined };
  });
}
function autoBench(design) {
  const info = S.design(design);
  if (!info.ok) return null;
  const st = S.autoStimulus(info, { cycles: 40, vectors: 200 });
  const vt = p => p.type === 'std_logic' ? 'std_logic' : p.kind === 'vec' ? `${p.type}(${p.width - 1} downto 0)` : p.type;
  const lit = (p, v) => p.kind === 'bit' ? `'${v}'` : p.kind === 'vec' ? `"${v}"` : String(v);
  const byT = new Map();
  for (const ev of st.events) { if (!byT.has(ev.t)) byT.set(ev.t, []); byT.get(ev.t).push(ev); }
  const times = [...byT.keys()].sort((a, b) => a - b);
  let body = '', now = 0;
  for (const t of times) {
    if (t > now) { body += `    wait for ${t - now} fs;\n`; now = t; }
    for (const ev of byT.get(t)) { const p = info.ports.find(x => x.name === ev.port); body += `    ${p.name} <= ${lit(p, ev.v)};\n`; }
  }
  const src = `library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb_auto is end tb_auto;
architecture a of tb_auto is
${info.ports.map(p => `  signal ${p.name} : ${vt(p)};`).join('\n')}
begin
  uut : entity work.${info.top} port map (${info.ports.map(p => `${p.name} => ${p.name}`).join(', ')});
  process begin
${body}    wait;
  end process;
end a;
`;
  return { src, stop: st.stop + 1e6 };
}

/* ------------------------------------------------------------ engines */
const stopArg = c => c.stop ? `${Math.round(c.stop / 1e3)}ps` : '10ms';
function run(cmd, args, cwd) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 600000 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { code: r.status === null ? -1 : r.status, out: (r.stdout || '') + (r.stderr || ''), ms };
}
// each engine: list of phases [name, cmd, args]
const ENGINES = {
  ghdl: c => {
    const o = ['--std=08', '-fsynopsys'];
    return [['analyse', 'ghdl', ['-a', ...o, 'all.vhd']], ['elaborate', 'ghdl', ['-e', ...o, c.top]],
      ['run', 'ghdl', ['-r', ...o, c.top, '--vcd=out.vcd', `--stop-time=${stopArg(c)}`, '--assert-level=error']]];
  },
  'nvc-native': c => nvcPhases(NVC_NATIVE, [], c),
  'nvc-wasm': c => nvcPhases(NODE, [NVC_WASM, '-L', NVC_WASM_LIB], c)
};
function nvcPhases(cmd, pre, c) {
  const g = [...pre, '--std=2008'];
  return [['analyse', cmd, [...g, '-a', '--relaxed', 'all.vhd']],
    ['elaborate', cmd, [...g, '-e', c.top]],
    ['run', cmd, [...g, '-r', c.top, `--stop-time=${stopArg(c)}`, '--exit-severity=error', '--wave=out.vcd', '--format=vcd']]];
}

function runEngine(name, c, dir) {
  const d = path.join(dir, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'all.vhd'), c.src);
  const res = { phases: {}, log: '', code: 0 };
  for (const [ph, cmd, args] of ENGINES[name](c)) {
    const r = run(cmd, args, d);
    res.phases[ph] = r.ms;
    res.log += r.out;
    res.code = r.code;
    if (r.code !== 0) { res.failedAt = ph; break; }
  }
  res.vcd = fs.existsSync(path.join(d, 'out.vcd')) ? fs.readFileSync(path.join(d, 'out.vcd'), 'utf8') : '';
  return res;
}

/* ------------------------------------------------------------ parsing */
function parseVcd(text) {
  const ids = new Map();
  const scope = [];
  const lines = text.split('\n');
  let i = 0, scale = 1;
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith('$timescale')) {
      const m = /(\d+)\s*(fs|ps|ns|us|ms|s)/.exec(l + ' ' + (lines[i + 1] || ''));
      if (m) scale = Number(m[1]) * { fs: 1, ps: 1e3, ns: 1e6, us: 1e9, ms: 1e12, s: 1e15 }[m[2]];
    } else if (l.startsWith('$scope')) scope.push(l.split(/\s+/)[2]);
    else if (l.startsWith('$upscope')) scope.pop();
    else if (l.startsWith('$var')) {
      const p = l.split(/\s+/);
      const width = Number(p[2]), id = p[3], name = p[4].replace(/\[.*$/, '').toLowerCase();
      if (scope.length === 1 && !ids.has(id)) ids.set(id, { name, width, changes: [] });
    } else if (l.startsWith('$enddefinitions')) { i++; break; }
  }
  let t = 0;
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.startsWith('$')) continue;
    if (l[0] === '#') { t = Number(l.slice(1)) * scale; continue; }
    let v, id;
    if (l[0] === 'b' || l[0] === 'B') { const sp = l.indexOf(' '); v = l.slice(1, sp); id = l.slice(sp + 1); }
    else if (l[0] === 'r' || l[0] === 'R' || l[0] === 's' || l[0] === 'S') { const sp = l.indexOf(' '); v = l.slice(1, sp); id = l.slice(sp + 1); }
    else { v = l[0]; id = l.slice(1); }
    const s = ids.get(id);
    if (!s) continue;
    v = v.toUpperCase();
    if (v === 'TRUE') v = '1'; else if (v === 'FALSE') v = '0'; // NVC dumps booleans as strings, GHDL as bits
    if (s.width > 1) v = v.padStart(s.width, v[0] === '1' ? '0' : v[0]);
    const ch = s.changes;
    if (ch.length && ch[ch.length - 1][0] === t) ch[ch.length - 1][1] = v;
    else if (!ch.length || ch[ch.length - 1][1] !== v) ch.push([t, v]);
  }
  // drop a leading change identical to nothing (initial dump) is kept: both simulators dump at #0
  return new Map([...ids.values()].map(s => [s.name, s]));
}
const UNIT = { fs: 1, ps: 1e3, ns: 1e6, us: 1e9, ms: 1e12, sec: 1e15, s: 1e15 };
const toFs = (n, u) => Math.round(Number(n) * UNIT[u]);
function ghdlMessages(log) {
  const out = [];
  for (const line of log.split('\n')) {
    const m = /@([0-9.]+)(fs|ps|ns|us|ms):\((report|assertion) (note|warning|error|failure)\): (.*)$/.exec(line);
    if (m && m[4] !== 'warning') out.push(`${toFs(m[1], m[2])} ${m[4]} ${m[5].trim()}`);
  }
  return out;
}
// nvc 1.x: "** Note: 10ns+0: text" (older) or "** Note: 10ns+0\n   text" ; also "** Error: ..." for assertions
function nvcMessages(log) {
  const out = [];
  const lines = log.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^\*\* (Note|Warning|Error|Failure|Fatal): ([0-9.]+)(fs|ps|ns|us|ms|sec)\+\d+(?:: (.*))?$/.exec(lines[i]);
    if (!m) continue;
    const sev = m[1].toLowerCase();
    if (sev === 'warning' || sev === 'fatal') continue;
    let text = m[4];
    if (text === undefined) { // message on the following indented line(s)
      text = (lines[i + 1] || '').trim();
      // nvc prints "Report Note: msg" / "Assertion Error: msg" in some versions
    }
    text = text.replace(/^(Report|Assertion) (Note|Warning|Error|Failure): /, '');
    if (/^(STOP|FINISH) called$/.test(text.trim())) continue; // std.env.stop/finish: GHDL prints "simulation stopped"
    out.push(`${toFs(m[2], m[3])} ${sev} ${text.trim()}`);
  }
  return out;
}
const messagesOf = (engine, log) => engine === 'ghdl' ? ghdlMessages(log) : nvcMessages(log);
const failedHard = (engine, r) => r.failedAt && r.failedAt !== 'run' ? true :
  r.code !== 0 && !(engine === 'ghdl' ? /\((report|assertion) (error|failure)\)/.test(r.log) : /\*\* (Error|Failure):/.test(r.log));

/* ------------------------------------------------------------ comparison */
function compareHistories(a, b, onlyNames) {
  const problems = [];
  let compared = 0;
  const endOf = m => Math.max(0, ...[...m.values()].map(s => s.changes.length ? s.changes[s.changes.length - 1][0] : 0));
  const lim = Math.min(endOf(a), endOf(b));
  for (const [name, sa] of a) {
    if (onlyNames && !onlyNames.has(name)) continue;
    const sb = b.get(name);
    if (!sb) continue;
    compared++;
    const fa = sa.changes.filter(x => x[0] <= lim), fb = sb.changes.filter(x => x[0] <= lim);
    if (JSON.stringify(fa) !== JSON.stringify(fb)) {
      let k = 0; while (k < fa.length && k < fb.length && fa[k][0] === fb[k][0] && fa[k][1] === fb[k][1]) k++;
      problems.push(`signal ${name}: first difference at change ${k}: ${JSON.stringify(fa[k] || null)} vs ${JSON.stringify(fb[k] || null)}`);
    }
  }
  return { problems, compared };
}
function compare(engA, ra, engB, rb) {
  const fa = failedHard(engA, ra), fb = failedHard(engB, rb);
  if (fa || fb) {
    if (fa && fb) return { ok: true, both: true, problems: [] };
    const who = fa ? engA : engB, r = fa ? ra : rb;
    return { ok: false, problems: [`${who} rejects the design (${r.failedAt || 'run'}):\n` + r.log.split('\n').slice(0, 8).join('\n')] };
  }
  const ma = messagesOf(engA, ra.log), mb = messagesOf(engB, rb.log);
  const problems = [];
  if (ma.join('\n') !== mb.join('\n')) problems.push(`messages differ\n   ${engA}: ${ma.join('\n      ')}\n   ${engB}: ${mb.join('\n      ')}`);
  const h = compareHistories(parseVcd(ra.vcd), parseVcd(rb.vcd));
  problems.push(...h.problems);
  return { ok: problems.length === 0, problems, compared: h.compared, msgs: ma.length };
}

/* ------------------------------------------------------------ main */
function main() {
  let cases = courseCases().concat(fileCases());
  if (ONLY) cases = cases.filter(c => c.name.includes(ONLY));
  const dump = (i => i > 0 ? process.argv[i + 1] : null)(process.argv.indexOf('--dump-cases'));
  if (dump) { fs.writeFileSync(dump, JSON.stringify(cases.map(c => ({ ...c, stopArg: stopArg(c) })))); console.log(`${cases.length} cases -> ${dump}`); return; }
  const engines = ['ghdl', 'nvc-native'].concat(NVC_WASM ? ['nvc-wasm'] : []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-spike-'));
  console.log(`${cases.length} cases, engines: ${engines.join(', ')}, work dir ${root}\n`);
  const rows = [];
  const pairs = NVC_WASM ? [['nvc-wasm', 'nvc-native'], ['nvc-wasm', 'ghdl']] : [['nvc-native', 'ghdl']];
  const tally = Object.fromEntries(pairs.map(p => [p.join(' vs '), 0]));
  cases.forEach((c, i) => {
    const dir = path.join(root, String(i).padStart(2, '0'));
    const res = {};
    for (const e of engines) res[e] = runEngine(e, c, dir);
    const row = { name: c.name, top: c.top, results: {}, timing: {} };
    for (const e of engines) row.timing[e] = res[e].phases;
    const marks = [];
    for (const [a, b] of pairs) {
      const r = compare(a, res[a], b, res[b]);
      const key = `${a} vs ${b}`;
      row.results[key] = r;
      if (r.ok) tally[key]++;
      marks.push(`${r.ok ? '✓' : '✗'} ${key}${r.both ? ' (both reject)' : r.ok ? ` (${r.compared} signals, ${r.msgs} msgs)` : ''}`);
    }
    rows.push(row);
    const t = engines.map(e => `${e} ${Object.values(res[e].phases).reduce((x, y) => x + y, 0).toFixed(0)}ms`).join(', ');
    console.log(`${c.name}\n   ${marks.join('\n   ')}\n   ${t}`);
    for (const key of Object.keys(row.results)) if (!row.results[key].ok) console.log('   ' + row.results[key].problems.join('\n   ').slice(0, VERBOSE ? 20000 : 600));
  });
  console.log('\nSummary:');
  for (const [k, n] of Object.entries(tally)) console.log(`  ${k}: ${n}/${cases.length} identical`);
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ cases: rows.map(r => ({ ...r, results: Object.fromEntries(Object.entries(r.results).map(([k, v]) => [k, { ok: v.ok, both: !!v.both, compared: v.compared, msgs: v.msgs, problems: v.problems }])) })) }, null, 1));
}
main();
