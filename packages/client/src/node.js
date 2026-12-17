// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * @whdl/client for Node: the same API, with the engine in a worker_threads worker.
 *
 *   import { createNodeEngine } from '@whdl/client/node';
 *   const engine = createNodeEngine();                       // engine files from @whdl/engine's dist/
 *   const r = await engine.simulate({ files: { 'tb.vhd': src }, top: 'tb', stopTime: '1 us' }).result;
 *
 * options: everything createEngine takes, plus `dist` (directory with nvc.mjs, nvc.wasm, libs-*.pack) and
 * `workerPath` (the engine's node-worker.js).
 */
import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createEngine } from './index.js';

export * from './index.js';

function defaultWorkerPath() {
  try {
    return createRequire(import.meta.url).resolve('@whdl/engine/node-worker');
  } catch {
    // in the WHDL repository, without npm install
    return fileURLToPath(new URL('../../engine/src/node-worker.js', import.meta.url));
  }
}

export function createNodeEngine({ dist, workerPath = defaultWorkerPath(), ...options } = {}) {
  return createEngine({
    ...options,
    worker() {
      const w = new Worker(workerPath, { workerData: { dist } });
      // Keep the process alive while a request is outstanding, not while the engine is idle.
      let outstanding = 0;
      w.unref();
      w.on('message', m => {
        if (m.type === 'ready' || m.type === 'result' || m.type === 'error') if (--outstanding === 0) w.unref();
      });
      return {
        postMessage(msg, transfer) {
          if (outstanding++ === 0) w.ref();
          w.postMessage(msg, transfer);
        },
        addEventListener(type, fn) {
          if (type === 'message') w.on('message', data => fn({ data }));
          else if (type === 'error') w.on('error', fn);
        },
        terminate: () => { w.terminate(); }
      };
    }
  });
}
