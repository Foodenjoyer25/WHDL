# web/: running NVC in a page

Two small modules on top of the ES module build (`_build/dist/mod`, see [build/README.md](../build/README.md)):

| File | What |
|---|---|
| `engine.mjs` | `createEngine({ factory, wasm, loadLibs })` → `{ run, exec, version }`. Compiles `nvc.wasm` once and gives every job a fresh instance with an in-memory filesystem (libraries under `/lib`, the job's files under `/work`). Works in a worker and in Node. |
| `worker.mjs` | A module worker that owns one engine: `init` loads it, `run` analyses, elaborates and runs, streaming `output` lines and ending with a `result` (exit status, log, VCD, timings). |

```js
const w = new Worker(new URL('web/worker.mjs', location.href), { type: 'module' });
w.postMessage({ type: 'init', base: '/dist/mod/' });         // -> { type: 'ready', version, ms }
w.postMessage({ type: 'run', id: 1, std: '2008', files: { 'tb.vhd': src }, top: 'tb', stopTime: '1 us' });
// -> { type: 'output', id, line } ..., then { type: 'result', id, code, log, vcd, ms } or { type: 'error', id, message }
```

A run cannot be interrupted from inside: to stop one, terminate the worker and start a new one (the demo's Stop
button does this). Serve `nvc.wasm` as `application/wasm` so it compiles while it downloads. No cross-origin
isolation headers are needed.

Output is plain text: Emscripten presents stdout and stderr as terminals, so the engine sets `NVC_COLORS=never` and
strips the OSC-8 hyperlinks NVC adds to source locations.

## Demo

```sh
build/build.sh
node examples/serve.mjs 8080          # then open http://localhost:8080/examples/minimal/
```

[`examples/minimal/index.html`](../examples/minimal/index.html) is one page with no dependencies: a source editor,
the standard, the top entity and the stop time, Run and Stop buttons, the simulator output and a VCD download.
It starts with a counter and its testbench.

## Tests

```sh
node tests/web/engine.test.mjs        # the engine in Node: 3 standards, failing asserts, parse errors, isolation
node tests/web/demo.test.mjs          # the demo page in Chromium (Playwright): run, errors, Stop, VHDL-1993
```
