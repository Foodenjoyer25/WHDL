// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * WHDL worker for Node (worker_threads). The engine files are read from workerData.dist, by default ../dist/ next
 * to this file. Same protocol as the browser worker (host.js); @whdl/client/node starts it.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serve } from './host.js';

const dist = path.resolve((workerData && workerData.dist) || fileURLToPath(new URL('../dist/', import.meta.url)));
const file = name => path.join(dist, name);

const loader = {
  async manifest() {
    try { return JSON.parse(await fs.readFile(file('manifest.json'), 'utf8')); } catch { return null; }
  },
  async loadModule() {
    return WebAssembly.compile(await fs.readFile(file('nvc.wasm')));
  },
  async loadFactory() {
    return (await import(pathToFileURL(file('nvc.mjs')).href)).default;
  },
  async loadLibs(std) {
    return new Uint8Array(await fs.readFile(file(`libs-${std.slice(2)}.pack`)));
  }
};

const handle = serve({ post: (msg, transfer) => parentPort.postMessage(msg, transfer || []), loader });
parentPort.on('message', handle);
