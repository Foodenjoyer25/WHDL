#!/usr/bin/env node
// Static server for the examples: the repository root, plus /dist/ -> the build output.
//   node examples/serve.mjs [port=8080] [dist=_build/dist]      then open http://localhost:8080/examples/minimal/
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] || 8080);
const dist = path.resolve(root, process.argv[3] || '_build/dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.wasm': 'application/wasm', '.css': 'text/css', '.vhd': 'text/plain; charset=utf-8', '.pack': 'application/octet-stream' };

export function createServer() {
  return http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = p.startsWith('/dist/') ? path.join(dist, p.slice(6)) : path.join(root, p);
    if (!file.startsWith(root) && !file.startsWith(dist)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer().listen(port, () => console.log(`http://localhost:${port}/examples/minimal/  (dist: ${dist})`));
}
