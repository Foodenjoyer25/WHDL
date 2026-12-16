#!/usr/bin/env node
// Phase 0 spike: run many jobs in one process and watch memory, to check that discarded instances are freed.
//   node --expose-gc spike/leak.mjs <nvc.mjs> <libs.pack> <cases.json> [jobs=200]
import fs from 'node:fs';
import path from 'node:path';
import { createEngine } from './engine.mjs';

const [mjs, pack, casesFile, n = '200'] = process.argv.slice(2);
const factory = (await import(path.resolve(mjs))).default;
const eng = await createEngine({ factory, wasmBytes: fs.readFileSync(mjs.replace(/\.mjs$/, '.wasm')), libPack: fs.readFileSync(pack) });
const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
const mb = x => (x / 1048576).toFixed(0);
for (let i = 1; i <= Number(n); i++) {
  const c = cases[i % cases.length];
  await eng.run(['--std=2008', '-a', 'all.vhd', '-e', c.top, '-r', `--stop-time=${c.stopArg}`, '--wave=out.vcd', '--format=vcd'], { 'all.vhd': c.src }, ['out.vcd']);
  if (i % 25 === 0) {
    globalThis.gc && globalThis.gc();
    const m = process.memoryUsage();
    console.log(`job ${String(i).padStart(4)}: rss ${mb(m.rss)} MB, external+arrayBuffers ${mb(m.external + m.arrayBuffers)} MB`);
  }
}
