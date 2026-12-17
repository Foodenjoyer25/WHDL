// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * WHDL engine core: NVC compiled to WebAssembly, driven in-process. Used by the browser worker (worker.js) and the
 * Node worker (node-worker.js); it knows nothing about messages or transport.
 *
 *   const core = createCore({ factory, module, loadLibs });
 *   const r = await core.job({ std: '2008', files: { 'tb.vhd': src },
 *                              steps: [['-a', 'tb.vhd'], ['-e', 'tb'], ['-r', 'tb', '--stop-time=1us']],
 *                              outputs: ['wave.vcd'], onLine: (stream, text) => {} });
 *   r.code, r.steps, r.files   // files: the work libraries after the last step, plus the outputs that exist
 *
 * factory   the default export of nvc.mjs (Emscripten ES module factory)
 * module    nvc.wasm compiled once (WebAssembly.Module)
 * loadLibs  async (std) => bytes of the library pack for that standard ('1993', '2008' or '2019'; 2002 uses 1993's)
 *
 * NVC is written as a process that exits, so every step gets a fresh WebAssembly instance with an in-memory
 * filesystem: the standard libraries under /lib (read-only by convention) and the job's files under /work, which is
 * also the current directory. /work is carried over from one step to the next.
 */

export const STANDARDS = ['1993', '2002', '2008', '2019'];
// VHDL-2002 is its own language mode in NVC but uses the 1993 libraries
const PACK = { 1993: '1993', 2002: '1993', 2008: '2008', 2019: '2019' };

// Library pack: repeated [u32 pathLen][path utf8][u32 dataLen][data], little-endian (build/pack-libs.mjs).
export function unpackLibs(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const dec = new TextDecoder();
  const files = [];
  for (let o = 0; o < u8.length;) {
    const pl = dv.getUint32(o, true); o += 4;
    const p = dec.decode(u8.subarray(o, o + pl)); o += pl;
    const dl = dv.getUint32(o, true); o += 4;
    files.push([p, u8.subarray(o, o + dl)]); o += dl;
  }
  return files;
}

// Emscripten presents stdout and stderr as terminals: NVC_COLORS=never turns colours off, and this drops the
// OSC-8 hyperlinks NVC puts around source locations (keeping their text) and any colour code left.
export const plain = s => s.replace(/\x1b\]8;;[^\x07]*\x07/g, '').replace(/\x1b\[[0-9;]*m/g, '');

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/*
 * NVC's interpreter recurses for each VHDL subprogram call, on two stacks: the JavaScript engine's (a browser worker
 * runs out first, at about 2,000 levels: RangeError) and the 4 MB WebAssembly stack in linear memory (Node runs out
 * of it at about 14,000 levels). The module is linked with -sSTACK_OVERFLOW_CHECK=2, so overflowing the latter
 * aborts ("Aborted(stack overflow ...") instead of writing over the static data below the stack.
 */
function isStackOverflow(e) {
  return (e instanceof RangeError && /call stack/i.test(e.message)) || /^Aborted\(stack overflow/.test(String(e && e.message));
}

export function createCore({ factory, module, loadLibs }) {
  if (!(module instanceof WebAssembly.Module)) throw new TypeError('module must be a compiled WebAssembly.Module');
  const libCache = new Map();
  const libsFor = std => {
    if (!STANDARDS.includes(std)) throw new Error(`unknown VHDL standard ${std} (expected ${STANDARDS.join(', ')})`);
    const pack = PACK[std];
    if (!libCache.has(pack)) {
      const p = Promise.resolve(loadLibs(pack)).then(unpackLibs);
      p.catch(() => libCache.delete(pack));   // retry on the next job
      libCache.set(pack, p);
    }
    return libCache.get(pack);
  };

  // One nvc process: write libs and files, run main(args), read /work back.
  async function step(args, { libs, files, env, onLine }) {
    const out = stream => raw => onLine(stream, plain(raw));
    const inst = await factory({
      noInitialRun: true,
      print: out('stdout'),
      printErr: out('stderr'),
      quit: (status, toThrow) => { throw toThrow; },
      preRun: [m => { Object.assign(m.ENV, { NVC_COLORS: 'never' }, env); }],
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then(i => done(i, module));
        return {};
      }
    });
    const FS = inst.FS;
    const mkdirs = p => {
      let cur = '';
      for (const part of p.split('/').filter(Boolean)) {
        cur += '/' + part;
        if (!FS.analyzePath(cur).exists) FS.mkdir(cur);
      }
    };
    const write = (full, data) => { mkdirs(full.slice(0, full.lastIndexOf('/'))); FS.writeFile(full, data); };
    for (const [p, data] of libs) write('/lib/' + p, data);
    mkdirs('/work');
    for (const [name, data] of Object.entries(files)) write('/work/' + checkPath(name), data);
    FS.chdir('/work');
    let code;
    try {
      code = inst.callMain(['-L', '/lib', '-L', '/work', ...args]);
    } catch (e) {
      if (e && e.name === 'ExitStatus') code = e.status;
      else if (isStackOverflow(e)) {
        onLine('stderr', 'fatal: stack overflow: subprogram calls nested too deeply (WHDL allows about 2,000 levels in a browser, 14,000 in Node)');
        code = -1;
      } else { onLine('stderr', `fatal: ${(e && e.message) || e}`); code = -1; }
    }
    try { inst.FS.chdir('/'); } catch { /* instance aborted */ }
    return { code, files: readTree(FS, '/work') };
  }

  /*
   * Run steps (each an nvc argument list) one after another, stopping at the first that fails.
   * files: { relative path: string | Uint8Array } placed under /work before the first step.
   * keep: 'libraries' (default) returns only the library directories under /work plus `outputs`;
   *       'all' returns every file under /work.
   * env: extra environment variables for every step.
   */
  async function job({ std = '2008', files = {}, steps, outputs = [], keep = 'libraries', env = {}, onLine = () => {} }) {
    if (!Array.isArray(steps) || steps.length === 0) throw new Error('job needs at least one step');
    const t0 = now();
    const libs = await libsFor(std);
    const t1 = now();
    let work = { ...files };
    const results = [];
    let code = 0;
    for (const args of steps) {
      const s0 = now();
      const r = await step(args.map(String), { libs, files: work, env, onLine });
      work = r.files;
      code = r.code;
      results.push({ code, ms: now() - s0 });
      if (code !== 0) break;
    }
    return {
      code,
      steps: results,
      files: keep === 'all' ? work : pick(work, outputs),
      ms: { libs: t1 - t0, total: now() - t0 }
    };
  }

  async function version() {
    let first = '';
    await job({ steps: [['--version']], onLine: (s, t) => { if (!first) first = t; } });
    return first;
  }

  return { job, version };
}

function checkPath(name) {
  const parts = String(name).split('/');
  if (!name || name.startsWith('/') || parts.some(p => p === '' || p === '.' || p === '..'))
    throw new Error(`invalid file name ${JSON.stringify(name)}: use a relative path without . or ..`);
  return name;
}

function readTree(FS, root) {
  const out = {};
  const walk = dir => {
    for (const name of FS.readdir(dir)) {
      if (name === '.' || name === '..') continue;
      const p = dir + '/' + name;
      if (FS.isDir(FS.stat(p).mode)) walk(p);
      else out[p.slice(root.length + 1)] = FS.readFile(p);
    }
  };
  walk(root);
  return out;
}

// Library directories (they hold an _NVC_LIB marker) and the named outputs.
function pick(files, outputs) {
  const libDirs = Object.keys(files).filter(p => p.endsWith('/_NVC_LIB')).map(p => p.slice(0, -'_NVC_LIB'.length));
  const out = {};
  for (const [p, data] of Object.entries(files))
    if (outputs.includes(p) || libDirs.some(d => p.startsWith(d))) out[p] = data;
  return out;
}
