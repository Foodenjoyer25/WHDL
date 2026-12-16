#!/usr/bin/env node
/*
 * Phase 0 spike: run the CodeLab cases with nvc-wasm inside Chromium (module Web Worker, files over HTTP)
 * and compare every VCD with the in-Node engine's output from warm.mjs's native check.
 *
 *   node spike/browser-bench.mjs <dir with nvc.mjs, nvc.wasm, libs-08.pack> <cases.json> [repeats=3]
 *     [--native /path/nvc] [--json out.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const native = opt('--native'), jsonOut = opt('--json');
const [buildDir, casesFile, rep = '3'] = args;
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));

const files = {
  '/': ['text/html', '<!doctype html><title>whdl spike</title>'],
  '/worker.mjs': ['text/javascript', path.join(here, 'browser/worker.mjs')],
  '/engine.mjs': ['text/javascript', path.join(here, 'engine.mjs')],
  '/nvc.mjs': ['text/javascript', path.join(buildDir, 'nvc.mjs')],
  '/nvc.wasm': ['application/wasm', path.join(buildDir, 'nvc.wasm')],
  '/libs-08.pack': ['application/octet-stream', path.join(buildDir, 'libs-08.pack')]
};
const server = http.createServer((req, res) => {
  const f = files[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f[0] });
  res.end(f[1].startsWith('<') ? f[1] : fs.readFileSync(f[1]));
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(url);
const ua = await page.evaluate(() => navigator.userAgent);
const result = await page.evaluate(({ cases, repeats }) => new Promise((resolve, reject) => {
  const w = new Worker('./worker.mjs', { type: 'module' });
  w.onmessage = e => resolve(e.data);
  w.onerror = e => reject(new Error(e.message));
  w.postMessage({ cases, repeats });
}), { cases, repeats: Number(rep) });
await browser.close();
server.close();

const cleanVcd = v => (v || '').split('\n').filter(l => !/^\s*(\$date|\$version|\$attrbegin misc 03|nvc )/.test(l) && !/^\s+\w{3} \w{3} /.test(l)).join('\n');
let same = 0;
for (const r of result.rows) {
  if (native) {
    const c = cases.find(x => x.name === r.name);
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-br-'));
    fs.writeFileSync(path.join(d, 'all.vhd'), c.src);
    spawnSync(native, ['--std=2008', '-a', '--relaxed', 'all.vhd', '-e', c.top, '-r', `--stop-time=${c.stopArg}`,
      '--exit-severity=error', '--wave=out.vcd', '--format=vcd'], { cwd: d });
    const ref = fs.existsSync(path.join(d, 'out.vcd')) ? cleanVcd(fs.readFileSync(path.join(d, 'out.vcd'), 'utf8')) : null;
    r.sameAsNative = (ref === null && !r.vcd) || cleanVcd(r.vcd) === ref;
    if (r.sameAsNative) same++;
  }
  console.log(`${r.name.padEnd(36)} first ${r.first.toFixed(0).padStart(5)} ms  warm ${r.warm.toFixed(0).padStart(5)} ms  exit ${r.code}${native ? (r.sameAsNative ? '  vcd = native' : '  VCD DIFFERS') : ''}`);
  delete r.vcd;
}
const med = a => { a = [...a].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const summary = {
  browser: ua, fetchMs: result.fetchMs, engineReadyMs: result.readyMs, cases: result.rows.length,
  firstCaseMs: result.rows[0].first, firstMedian: med(result.rows.map(r => r.first)),
  warmMedian: med(result.rows.map(r => r.warm)), warmMax: Math.max(...result.rows.map(r => r.warm)),
  vcdSameAsNative: native ? same : null
};
console.log('\n' + JSON.stringify(summary, null, 1));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ summary, rows: result.rows }, null, 1));
