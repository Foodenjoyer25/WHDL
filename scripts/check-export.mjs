#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * Smoke test of an export (scripts/export.mjs): load the exported client in Node, run a design with the exported
 * engine, and explain its messages. Catches a file the export left out.
 *
 *   node scripts/check-export.mjs <dest>
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dest = process.argv[2];
if (!dest) { console.error('usage: node scripts/check-export.mjs <dest>'); process.exit(2); }
const load = f => import(pathToFileURL(path.resolve(dest, f)).href);
const { createNodeEngine } = await load('client/src/node.js');
const { explain } = await load('client/src/messages.js');
const engine = createNodeEngine({ dist: path.resolve(dest, 'engine/dist') });
try {
  const ok = await engine.simulate({ files: { 'tb.vhd': 'entity tb is end;\narchitecture a of tb is begin process begin report "hello"; wait; end process; end;\n' }, top: 'tb', std: '2008' }).result;
  if (ok.status !== 'finished' || ok.reports[0]?.message !== 'hello') throw new Error(`run: ${ok.status} ${ok.log.join('\n')}`);
  const bad = await engine.simulate({ files: { 'tb.vhd': 'entity tb is end;\narchitecture a of tb is begin x <= 1; end;\n' }, top: 'tb', std: '2008' }).result;
  const x = explain(bad.diagnostics[0]);
  if (bad.status !== 'error' || x.id !== 'undeclared') throw new Error(`messages: ${bad.status} ${JSON.stringify(x)}`);
  console.log(`export ok: ${dest}`);
} finally {
  engine.terminate();
}
