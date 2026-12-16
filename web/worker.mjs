/*
 * WHDL worker: owns one engine, answers run requests. Start it as a module worker next to nvc.mjs and the
 * library packs:
 *
 *   const w = new Worker(new URL('worker.mjs', import.meta.url), { type: 'module' });
 *   w.postMessage({ type: 'init', base: '/dist/mod/' });          // -> { type: 'ready', version, ms }
 *   w.postMessage({ type: 'run', id: 1, std: '2008', files, top, stopTime });
 *     // -> { type: 'output', id, line } while it runs, then { type: 'result', id, code, log, vcd, ms }
 *
 * To stop a run that takes too long, terminate the worker and start a new one.
 */
import { createEngine } from './engine.mjs';

let engine = null;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      const t0 = performance.now();
      const base = new URL(data.base, self.location.href);
      const { default: factory } = await import(new URL('nvc.mjs', base).href);
      engine = await createEngine({
        factory,
        wasm: await fetch(new URL('nvc.wasm', base)),
        loadLibs: async std => {
          const r = await fetch(new URL(`libs-${std.slice(2)}.pack`, base));
          if (!r.ok) throw new Error(`cannot load the VHDL-${std} libraries (${r.status})`);
          return new Uint8Array(await r.arrayBuffer());
        }
      });
      const version = await engine.version();
      self.postMessage({ type: 'ready', version, ms: performance.now() - t0 });
    } else if (data.type === 'run') {
      if (!engine) throw new Error('engine not initialised');
      const { id } = data;
      const r = await engine.run({ ...data, onOutput: line => self.postMessage({ type: 'output', id, line }) });
      self.postMessage({ type: 'result', id, code: r.code, log: r.log, vcd: r.files['wave.vcd'] || null, ms: r.ms });
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: data.id, message: String((e && e.message) || e) });
  }
};
