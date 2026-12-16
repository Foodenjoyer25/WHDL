// Phase 0 spike: nvc-wasm in a module Web Worker. Messages: {cases} -> results.
import createNvc from './nvc.mjs';
import { createEngine } from './engine.mjs';

self.onmessage = async ({ data }) => {
  const t0 = performance.now();
  const [wasmBytes, libPack] = await Promise.all([
    fetch('./nvc.wasm').then(r => r.arrayBuffer()),
    fetch('./libs-08.pack').then(r => r.arrayBuffer())
  ]);
  const tFetched = performance.now();
  const eng = await createEngine({ factory: createNvc, wasmBytes, libPack });
  const tReady = performance.now();
  const rows = [];
  for (const c of data.cases) {
    const args = ['--std=2008', '-a', '--relaxed', 'all.vhd', '-e', c.top, '-r', `--stop-time=${c.stopArg}`,
      '--exit-severity=error', '--wave=out.vcd', '--format=vcd'];
    const runs = [];
    let vcd = null, code = null, log = '';
    for (let k = 0; k < data.repeats; k++) {
      const r = await eng.run(args, { 'all.vhd': c.src }, ['out.vcd']);
      runs.push(r.ms.total);
      if (k === 0) { vcd = r.files['out.vcd'] || null; code = r.code; log = r.log; }
    }
    rows.push({ name: c.name, first: runs[0], warm: runs.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, runs.length - 1), code, vcd, log: log.slice(0, 400) });
  }
  self.postMessage({ fetchMs: tFetched - t0, readyMs: tReady - tFetched, compileMs: eng.compileMs, rows });
};
