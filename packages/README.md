# packages: the engine and its client

| Package | What | Licence |
|---|---|---|
| [`@whdl/engine`](engine/) | NVC compiled to WebAssembly (`dist/`, staged by `build/build.sh`), and the workers that run it: `src/worker.js` (browser) and `src/node-worker.js` (Node `worker_threads`) | GPL-3.0-or-later, like NVC |
| [`@whdl/client`](client/) | The API a web app uses: a job queue, timeouts, abort, diagnostics, VCD parsing. It talks to the worker only through messages and contains no NVC code | GPL-3.0-or-later, with the rest of WHDL |

```
web app ── @whdl/client ── postMessage ──► @whdl/engine worker ── nvc.wasm (compiled once, fresh instance per step)
             session libraries                                   └─ /lib (standard libraries), /work (job files)
```

## Using it

```js
import { createEngine } from '@whdl/client';

const engine = createEngine({
  worker: () => new Worker(new URL('@whdl/engine/src/worker.js', import.meta.url), { type: 'module' }),
  onProgress: ({ file, loaded, total, cached }) => { /* download progress, first visit only */ },
});

// one job: analyse, elaborate, run
const r = await engine.simulate({ files: { 'tb.vhd': text }, top: 'tb', stopTime: '1 us' }).result;
r.status;        // 'finished' | 'stopped' | 'failure' | 'error' | 'timeout' | 'aborted'
r.reports;       // [{ time: '12 ns', timeFs, severity, message, file, line, col }]
r.diagnostics;   // analysis/elaboration messages, same shape without the time
r.waves.data;    // the VCD (Uint8Array)

// or step by step, keeping the analysed libraries between calls
await engine.analyze([{ name: 'pkg.vhd', text: pkg, library: 'mylib' }, { name: 'tb.vhd', text: tb }]);
await engine.elaborate('tb', { generics: { N: 8 } });
for await (const ev of engine.run('tb', { stopTime: '100 ns' })) { /* report, stdout, progress, waves, done */ }

engine.abort();  // Stop button: terminates the worker; the next call starts a new one in milliseconds
```

In Node, `import { createNodeEngine } from '@whdl/client/node'` gives the same API with the engine in a
worker thread. Turning a VCD into CodeLab's trace format is `toTrace(parseVcd(text), { end: r.endFs })`.
All types are in [`client/src/index.d.ts`](client/src/index.d.ts).

**Messages in plain words.** `@whdl/client/messages` explains NVC's diagnostics, in French or English, with a hint
on how to fix each one:

```js
import { explain, explainStatus } from '@whdl/client/messages';
explain(d, { lang: 'en' });        // { id: 'undeclared', message: 'no visible declaration for EN', hint: 'Check the spelling…', severity: 'error' }
explainStatus(r, { lang: 'en' });  // { message: 'Simulation finished at 30 ns.', hint: null }
```

Without `lang`, the message, hint and severity come back in French. In English, `message` is NVC's own text.

It knows 44 messages, matched on NVC's text (NVC has no message ids; the ids are WHDL's). Others come back with
`id: null` and NVC's text. `tests/fixtures/mistakes.mjs` holds 60 typical beginner mistakes; the Node tests run each
through the engine and check that every diagnostic is explained, so an NVC update that rewords one is caught.

## How it works

- **One worker, one job at a time.** Jobs queue in the client. Each NVC step (analyse, elaborate, run) gets a fresh
  WebAssembly instance, because NVC is a program that exits; `/work` is carried from step to step inside a job.
- **Session libraries live in the client.** After `analyze` and `elaborate`, the worker sends back the library
  directories (`work/`, `mylib/`, …); the client sends them with the next job. That is why a timeout or `abort()`
  (which terminate the worker) lose nothing: the next job starts a new worker and gets the libraries again.
- **Restarts are cheap.** The first worker sends its compiled `WebAssembly.Module` back to the client, which hands
  it to every later worker: no download and no compilation after a timeout or abort.
- **Loading** (browser): `manifest.json` (always revalidated) names the build and the size of each file. Files
  go into the Cache API under `whdl-engine-<build>`, so later visits download nothing, a new build gets a new cache,
  and old caches are deleted. `nvc.wasm` is compiled while it downloads (`compileStreaming`). Progress is reported
  in uncompressed bytes. The libraries of each standard are fetched on first use (VHDL-2008: 1.4 MB).
- **Messages.** NVC runs with `--messages=compact` (`file:line:col: severity: message`), and with
  `NVC_RUN_SUMMARY` set so that it prints one line at the end of a run: the final time and the next pending event.
  That line gives `status` (`stopped` when events remain past the stop time) and `endFs`.
- **Live output.** Reports, stdout and diagnostics reach the page as NVC prints them, not at the end of the job. With
  the same variable, NVC prints the simulation time about four times a second during a run: `progress` events
  (`{ kind: 'progress', nowFs, time }`, `time` rounded like "6.47 ms"), for a "Running… 6.47 ms" display.
- **Output limit.** A job sends at most `maxLines` lines (default 10000); the rest are counted in `droppedLines`,
  so a report in a tight loop cannot flood the page.
- **Recursion depth.** NVC's interpreter recurses for each VHDL subprogram call. A browser worker allows about 2,000
  nested calls, Node about 14,000. Past that the run ends with status `failure`, code -1 and a diagnostic
  `stack overflow: subprogram calls nested too deeply ...`; the next job is unaffected.

## Vendoring into an application

```sh
npm run export -- ../myapp/public/vendor/whdl              # all standards
npm run export -- dest --std 1993,2008                     # only some library packs
```

[`scripts/export.mjs`](../scripts/export.mjs) copies the engine (`engine/dist`, `engine/src`, the GPL text) and the
client (`client/src`) into one directory with the same layout as `packages/`, so the relative paths between the
files still hold, plus a `package.json` (`"type": "module"`, for Node inside a CommonJS project) and `WHDL.md`
(WHDL commit, NVC commit, patches, build id, licences). The destination is replaced, but only if it is empty or a
previous export. The server should send `nvc.wasm` as `application/wasm` (compressed: 2.7 MB → 0.8 MB; the
`.pack` files are already compressed) and allow `'wasm-unsafe-eval'` and `worker-src 'self'` in its CSP.

## Protocol (worker side)

Described in [`engine/src/host.js`](engine/src/host.js): `init` → `progress`* → `ready`; `job` → `progress`* →
`line`* → `result`; `error` for either. A job is a list of NVC argument lists plus the files to put in `/work`.
`@whdl/client` builds those from the API above; other clients can speak the protocol directly.

## Tests

```sh
npm test                         # all of the below except types and regress
npm run test:unit                # parsers (node:test)
npm run test:node                # the client and messages against the real engine in Node; CodeLab traces if ../codelab exists
npm run test:web                 # Chromium (Playwright): caching, progress, timeout, the demo page
npm run test:types               # index.d.ts against tests/types/usage.ts
npm run test:conformance         # 39 designs: WHDL vs native NVC and GHDL (add --engines ...,browser for Chromium)
npm run test:regress             # NVC's regression tests, wasm vs native (after build/build-native.sh)
```

Playwright is a pinned devDependency; `npx playwright install chromium` fetches its browser. CI runs all of these:
see [build/README.md](../build/README.md#ci).
