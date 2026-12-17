#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
// Pack an nvc library directory into one file for the spike engine.
//   node spike/pack-libs.mjs <nvc lib dir> <out.pack> [dirs...]   (default dirs: std.08 ieee.08 nvc.08)
import fs from 'node:fs';
import path from 'node:path';

const [libDir, out, ...dirs] = process.argv.slice(2);
const want = dirs.length ? dirs : ['std.08', 'ieee.08', 'nvc.08'];
const enc = new TextEncoder();
const parts = [];
let n = 0;
for (const d of want) {
  for (const f of fs.readdirSync(path.join(libDir, d)).sort()) {
    const p = enc.encode(`${d}/${f}`);
    const data = fs.readFileSync(path.join(libDir, d, f));
    const h = Buffer.alloc(4); h.writeUInt32LE(p.length);
    const h2 = Buffer.alloc(4); h2.writeUInt32LE(data.length);
    parts.push(h, p, h2, data);
    n++;
  }
}
fs.writeFileSync(out, Buffer.concat(parts));
console.log(`${n} files from ${want.join(', ')} -> ${out} (${fs.statSync(out).size} bytes)`);
