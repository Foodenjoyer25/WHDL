// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * The worker side of the WHDL protocol, independent of the transport (Web Worker or Node worker_threads).
 *
 * Requests (each has an id; replies carry the same id):
 *   { type: 'init', id, module? }        module: a compiled WebAssembly.Module to reuse (no download, no compile)
 *     -> { type: 'progress', id, file, loaded, total, cached }* while files download (or load from the cache)
 *     -> { type: 'ready', id, version, build, standards, module?, ms }
 *        module is sent back when this worker compiled it, so the client can hand it to the next worker
 *   { type: 'job', id, std, files, steps, outputs, keep, env, maxLines }
 *     -> { type: 'progress', id, file, loaded, total, cached }* if this standard's libraries are not loaded yet
 *     -> { type: 'line', id, stream, text }*                   stdout/stderr lines, as they are printed
 *     -> { type: 'result', id, code, steps, files, ms, dropped }
 *   any request -> { type: 'error', id, message } if it cannot be done
 *
 * A job cannot be interrupted from inside (NVC runs synchronously): the client terminates the worker instead.
 */
import { createCore, STANDARDS } from './core.js';

const MAX_LINES = 10000;

export function serve({ post, loader }) {
  let core = null;
  let info = null;
  let progressId = null;   // the request that should receive download progress
  const progress = (file, loaded, total, cached = false) =>
    post({ type: 'progress', id: progressId, file, loaded, total, cached });

  async function init(msg) {
    const t0 = Date.now();
    progressId = msg.id;
    const given = msg.module instanceof WebAssembly.Module ? msg.module : null;
    const [module, factory, manifest] = await Promise.all([
      given || loader.loadModule(progress),
      loader.loadFactory(),
      loader.manifest ? loader.manifest() : null
    ]);
    core = createCore({ factory, module, loadLibs: std => loader.loadLibs(std, progress) });
    info = {
      version: await core.version(),
      build: manifest && manifest.build,
      standards: STANDARDS
    };
    post({ type: 'ready', id: msg.id, ...info, module: given ? undefined : module, ms: Date.now() - t0 });
  }

  async function job(msg) {
    if (!core) throw new Error('engine not initialised: send init first');
    progressId = msg.id;
    const maxLines = msg.maxLines ?? MAX_LINES;
    let lines = 0, dropped = 0;
    const r = await core.job({
      std: msg.std, files: msg.files, steps: msg.steps, outputs: msg.outputs, keep: msg.keep, env: msg.env,
      onLine: (stream, text) => {
        // #run-summary and #run-progress always go through and do not count: the client needs them to report how
        // the run goes and ends
        if (text.startsWith('#run-')) post({ type: 'line', id: msg.id, stream, text });
        else if (lines < maxLines) { lines++; post({ type: 'line', id: msg.id, stream, text }); }
        else dropped++;
      }
    });
    const transfer = Object.values(r.files).filter(d => d instanceof Uint8Array).map(d => d.buffer);
    post({ type: 'result', id: msg.id, code: r.code, steps: r.steps, files: r.files, ms: r.ms, dropped }, transfer);
  }

  // Requests are handled one at a time, in order.
  let chain = Promise.resolve();
  return function onMessage(msg) {
    chain = chain.then(async () => {
      try {
        if (msg.type === 'init') await init(msg);
        else if (msg.type === 'job') await job(msg);
        else throw new Error(`unknown request type ${msg.type}`);
      } catch (e) {
        post({ type: 'error', id: msg.id, message: String((e && e.message) || e) });
      }
    });
  };
}
