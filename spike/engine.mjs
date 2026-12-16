/*
 * Phase 0 spike: minimal in-process engine around nvc-wasm built as an ES module factory
 * (emcc ... -sMODULARIZE -sEXPORT_ES6 -sEXPORT_NAME=createNvc -sINVOKE_RUN=0 -sEXIT_RUNTIME=0
 *  -sFORCE_FILESYSTEM -sENVIRONMENT=web,worker,node -sEXPORTED_RUNTIME_METHODS=callMain,FS).
 *
 * The same code runs in Node and in a browser worker:
 *   const eng = await createEngine({ factory, wasmBytes, libPack });
 *   const r = await eng.run(['--std=2008', '-a', 'all.vhd', '-e', 'top', '-r'], { 'all.vhd': src }, ['out.vcd']);
 *
 * The WebAssembly.Module is compiled once; each job gets a fresh instance (no state leaks between jobs),
 * an in-memory filesystem with the standard libraries mounted under /lib and the user's files under /work.
 */

// Library pack: repeated [u32 pathLen][path utf8][u32 dataLen][data], little-endian.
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

export async function createEngine({ factory, wasmBytes, libPack }) {
  const t0 = performance.now();
  const module = await WebAssembly.compile(wasmBytes);
  const compileMs = performance.now() - t0;
  const libs = unpackLibs(libPack);

  async function run(args, inputs = {}, outputs = []) {
    const out = [];
    const t = { start: performance.now() };
    const inst = await factory({
      noInitialRun: true,
      print: s => out.push(s),
      printErr: s => out.push(s),
      quit: (status, toThrow) => { throw toThrow; },
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then(i => done(i, module));
        return {};
      }
    });
    t.instantiated = performance.now();
    const FS = inst.FS;
    const mk = p => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += '/' + part; try { FS.mkdir(cur); } catch (e) { /* exists */ } } };
    for (const [p, data] of libs) {
      const full = '/lib/' + p;
      mk(full.slice(0, full.lastIndexOf('/')));
      FS.writeFile(full, data);
    }
    mk('/work');
    FS.chdir('/work');
    for (const [name, text] of Object.entries(inputs)) FS.writeFile('/work/' + name, text);
    t.mounted = performance.now();
    let code = 0;
    try {
      code = inst.callMain(['-L', '/lib', ...args]);
    } catch (e) {
      if (e && e.name === 'ExitStatus') code = e.status;
      else { out.push(String(e && e.stack || e)); code = -1; }
    }
    t.done = performance.now();
    const files = {};
    for (const name of outputs) { try { files[name] = FS.readFile('/work/' + name, { encoding: 'utf8' }); } catch (e) { /* not written */ } }
    return {
      code, log: out.join('\n'), files,
      ms: { instantiate: t.instantiated - t.start, mount: t.mounted - t.instantiated, main: t.done - t.mounted, total: t.done - t.start }
    };
  }
  return { run, compileMs };
}
