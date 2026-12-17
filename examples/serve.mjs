#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
// Static server for the examples: the repository root (the demo loads packages/client and packages/engine from it).
//   node examples/serve.mjs [port=8080]          then open http://localhost:8080/examples/minimal/
// localhost counts as a secure origin, so the engine can use the Cache API.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css', '.vhd': 'text/plain; charset=utf-8',
  '.pack': 'application/octet-stream' };

// onRequest(pathname) is called for every request (the tests count downloads with it).
export function createServer({ onRequest } = {}) {
  return http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (onRequest) onRequest(p);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, p);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8080);
  createServer().listen(port, () => console.log(`http://localhost:${port}/examples/minimal/`));
}
