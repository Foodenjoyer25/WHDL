// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
import type { Engine, EngineOptions } from './index.js';
export * from './index.js';

export interface NodeEngineOptions extends Omit<EngineOptions, 'worker'> {
  /** Directory with nvc.mjs, nvc.wasm and libs-*.pack (default: @whdl/engine's dist/). */
  dist?: string;
  /** Path of @whdl/engine's node-worker.js. */
  workerPath?: string;
}

/** The client API with the engine in a worker_threads worker. */
export function createNodeEngine(options?: NodeEngineOptions): Engine;
