#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * Copy the ES module build into packages/engine/dist and write manifest.json.
 *
 *   node packages/engine/scripts/stage.mjs [build output, default _build/dist]
 *
 * manifest.json: { build, nvc, emscripten, patches, files: { name: { size, sha256 } } }. `build` is a short hash of
 * all the files: the browser loader keys its cache on it, so a new build is never served from an old cache.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const src = path.join(path.resolve(root, process.argv[2] || '_build/dist'), 'mod');
const out = path.resolve(here, '../dist');
const FILES = ['nvc.mjs', 'nvc.wasm', 'libs-93.pack', 'libs-08.pack', 'libs-19.pack'];

for (const f of FILES) if (!fs.existsSync(path.join(src, f))) {
  console.error(`missing ${path.join(src, f)}: run build/build.sh first`);
  process.exit(1);
}
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const files = {};
const all = crypto.createHash('sha256');
for (const f of FILES) {
  const data = fs.readFileSync(path.join(src, f));
  fs.writeFileSync(path.join(out, f), data);
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  files[f] = { size: data.length, sha256 };
  all.update(`${f}:${sha256}\n`);
}
let info = {};
try { info = JSON.parse(fs.readFileSync(path.join(src, 'build.json'), 'utf8')); } catch { /* older build */ }
const manifest = { build: all.digest('hex').slice(0, 16), ...info, files };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(`staged ${FILES.length} files in ${path.relative(root, out)} (build ${manifest.build})`);
