#!/usr/bin/env node
/*
 * Phase 0 spike: warm, in-process timing of nvc-wasm (module compiled once, fresh instance per job).
 *
 *   node spike/warm.mjs <nvc.mjs> <libs.pack> <cases.json> [repeats=3] [--native /path/nvc] [--json out.json]
 *
 * Each case runs as ONE job: analyse + elaborate + run in a single callMain. With --native, the VCD of every
 * run is compared with native NVC's (header lines that hold dates or paths are ignored).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createEngine } from './engine.mjs';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const native = opt('--native'), jsonOut = opt('--json');
const [mjs, pack, casesFile, rep = '3'] = args;
const repeats = Number(rep);

const factory = (await import(path.resolve(mjs))).default;
const wasmBytes = fs.readFileSync(mjs.replace(/\.mjs$/, '.wasm'));
const eng = await createEngine({ factory, wasmBytes, libPack: fs.readFileSync(pack) });
console.log(`compile ${eng.compileMs.toFixed(0)} ms`);
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
const cleanVcd = v => (v || '').split('\n').filter(l => !/^\s*(\$date|\$version|\$attrbegin misc 03|nvc |\w{3} \w{3} )/.test(l) && !/^\s+\w{3} \w{3} /.test(l)).join('\n');

const rows = [];
for (const c of cases) {
  const jobArgs = ['--std=2008', '-a', '--relaxed', 'all.vhd', '-e', c.top, '-r', `--stop-time=${c.stopArg}`,
    '--exit-severity=error', '--wave=out.vcd', '--format=vcd'];
  let ref = null;
  if (native) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-warm-'));
    fs.writeFileSync(path.join(d, 'all.vhd'), c.src);
    spawnSync(native, jobArgs, { cwd: d });
    ref = fs.existsSync(path.join(d, 'out.vcd')) ? cleanVcd(fs.readFileSync(path.join(d, 'out.vcd'), 'utf8')) : null;
  }
  const runs = [];
  let same = null;
  for (let k = 0; k < repeats; k++) {
    const r = await eng.run(jobArgs, { 'all.vhd': c.src }, ['out.vcd']);
    runs.push(r.ms);
    if (native && k === 0) same = (ref === null && !r.files['out.vcd']) || cleanVcd(r.files['out.vcd']) === ref;
    if (k === 0 && r.code !== 0 && !/\*\* (Error|Failure)/.test(r.log)) console.log(`  ${c.name}: exit ${r.code}\n    ${r.log.split('\n').slice(0, 3).join('\n    ')}`);
  }
  const first = runs[0], warm = runs.slice(1);
  const avg = k => warm.length ? warm.reduce((a, m) => a + m[k], 0) / warm.length : first[k];
  rows.push({ name: c.name, first: first.total, warmTotal: avg('total'), warmInstantiate: avg('instantiate'), warmMount: avg('mount'), warmMain: avg('main'), sameAsNative: same });
  console.log(`${c.name.padEnd(36)} first ${first.total.toFixed(0).padStart(5)} ms  warm ${avg('total').toFixed(0).padStart(5)} ms (inst ${avg('instantiate').toFixed(0)}, mount ${avg('mount').toFixed(0)}, main ${avg('main').toFixed(0)})${native ? (same ? '  vcd = native' : '  VCD DIFFERS') : ''}`);
}
const med = a => { a = [...a].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const summary = {
  compileMs: eng.compileMs, cases: rows.length,
  firstMedian: med(rows.map(r => r.first)), warmMedian: med(rows.map(r => r.warmTotal)), warmMax: Math.max(...rows.map(r => r.warmTotal)),
  warmInstantiateMedian: med(rows.map(r => r.warmInstantiate)), warmMountMedian: med(rows.map(r => r.warmMount)), warmMainMedian: med(rows.map(r => r.warmMain)),
  vcdSameAsNative: native ? rows.filter(r => r.sameAsNative).length : null
};
console.log('\n' + JSON.stringify(summary, null, 1));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ summary, rows }, null, 1));
