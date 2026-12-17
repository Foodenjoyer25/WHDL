// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * WHDL browser worker. Start it as a module worker; the engine files (nvc.mjs, nvc.wasm, libs-*.pack,
 * manifest.json) are loaded from `base`, by default ../dist/ next to this file:
 *
 *   const w = new Worker(new URL('@whdl/engine/src/worker.js', import.meta.url), { type: 'module' });
 *   w.postMessage({ type: 'init', id: 1, base: '/whdl/' });
 *
 * The protocol is described in host.js; @whdl/client speaks it.
 */
import { serve } from './host.js';
import { createFetchLoader } from './loader.js';

let handle = null;

self.onmessage = ({ data }) => {
  if (!handle) {
    const base = new URL(data.base || '../dist/', self.location.href);
    handle = serve({ post: (msg, transfer) => self.postMessage(msg, transfer || []), loader: createFetchLoader(base) });
  }
  handle(data);
};
