/*
 * WHDL engine: NVC compiled to WebAssembly, driven in-process. Runs in a browser worker and in Node.
 *
 *   const engine = await createEngine({ factory, wasm, loadLibs });
 *   const r = await engine.run({ std: '2008', files: { 'tb.vhd': src }, top: 'tb', stopTime: '1 us' });
 *   r.code, r.log, r.files['wave.vcd'], r.ms
 *
 * factory   the default export of nvc.mjs (Emscripten ES module factory)
 * wasm      nvc.wasm as an ArrayBuffer, a Uint8Array or a fetch() Response (compiled once, streaming if possible)
 * loadLibs  async (std) => bytes of the library pack for that standard ('1993', '2008' or '2019')
 *
 * Each run gets a fresh WebAssembly instance (NVC is written as a process that exits) with an in-memory
 * filesystem: the standard libraries under /lib, the given files under /work.
 */

export const STANDARDS = ['1993', '2008', '2019'];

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

async function compile(wasm) {
  if (typeof Response !== 'undefined' && wasm instanceof Response) {
    if (WebAssembly.compileStreaming && /application\/wasm/.test(wasm.headers.get('content-type') || ''))
      return WebAssembly.compileStreaming(wasm);
    return WebAssembly.compile(await wasm.arrayBuffer());
  }
  return WebAssembly.compile(wasm);
}

// Drop terminal escapes: OSC-8 hyperlinks keep their text, SGR colour codes go.
const plain = s => s.replace(/\x1b\]8;;[^\x07]*\x07/g, '').replace(/\x1b\[[0-9;]*m/g, '');

export async function createEngine({ factory, wasm, loadLibs }) {
  const module = await compile(wasm);
  const libCache = new Map();
  const libsFor = std => {
    if (!STANDARDS.includes(std)) throw new Error(`unknown VHDL standard ${std}`);
    if (!libCache.has(std)) libCache.set(std, Promise.resolve(loadLibs(std)).then(unpackLibs));
    return libCache.get(std);
  };

  // Low level: run nvc with these arguments (after -L /lib) in a fresh instance.
  async function exec(args, { std = '2008', files = {}, outputs = [], onOutput } = {}) {
    const libs = await libsFor(std);
    const lines = [];
    const out = raw => { const s = plain(raw); lines.push(s); if (onOutput) onOutput(s); };
    const t0 = performance.now();
    const inst = await factory({
      noInitialRun: true,
      print: out,
      printErr: out,
      quit: (status, toThrow) => { throw toThrow; },
      // Emscripten reports stdout/stderr as TTYs, so NVC emits ANSI colours
      // (turned off here) and OSC-8 hyperlinks (stripped by plain()).
      preRun: [m => { m.ENV.NVC_COLORS = 'never'; }],
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then(i => done(i, module));
        return {};
      }
    });
    const FS = inst.FS;
    const mkdirs = p => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += '/' + part; try { FS.mkdir(cur); } catch { /* exists */ } } };
    for (const [p, data] of libs) {
      const full = '/lib/' + p;
      mkdirs(full.slice(0, full.lastIndexOf('/')));
      FS.writeFile(full, data);
    }
    mkdirs('/work');
    FS.chdir('/work');
    for (const [name, text] of Object.entries(files)) {
      if (name.includes('/')) mkdirs('/work/' + name.slice(0, name.lastIndexOf('/')));
      FS.writeFile('/work/' + name, text);
    }
    const t1 = performance.now();
    let code;
    try {
      code = inst.callMain(['-L', '/lib', ...args]);
    } catch (e) {
      if (e && e.name === 'ExitStatus') code = e.status;
      else { out(String((e && e.message) || e)); code = -1; }
    }
    const t2 = performance.now();
    const result = {};
    for (const name of outputs) {
      try { result[name] = FS.readFile('/work/' + name, { encoding: 'utf8' }); } catch { /* not written */ }
    }
    return { code, log: lines.join('\n'), files: result, ms: { setup: t1 - t0, run: t2 - t1, total: t2 - t0 } };
  }

  // High level: analyse every file (in the given order), elaborate top, run until stopTime, dump waves.
  function run({ std = '2008', files, top, stopTime = '1 ms', waves = true, relaxed = false, extraRunArgs = [], onOutput }) {
    if (!top) throw new Error('top is required');
    const names = Object.keys(files);
    const args = [`--std=${std}`, '-a', ...(relaxed ? ['--relaxed'] : []), ...names, '-e', top, '-r',
      `--stop-time=${String(stopTime).replace(/\s+/g, '')}`, '--exit-severity=error',
      ...(waves ? ['--wave=wave.vcd', '--format=vcd'] : []), ...extraRunArgs];
    return exec(args, { std, files, outputs: waves ? ['wave.vcd'] : [], onOutput });
  }

  async function version() {
    const r = await exec(['--version']);
    return r.log.split('\n')[0];
  }

  return { exec, run, version };
}
