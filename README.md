# WHDL

**A full VHDL simulator that runs in the web page.** WHDL is [NVC](https://github.com/nickg/nvc) compiled to
WebAssembly, with a worker that runs it and a small JavaScript client for applications. VHDL code is analysed,
elaborated and simulated on the user's machine, in a Web Worker: no server, no install, and it works offline once
loaded. The same engine also runs in Node, in a worker thread.

It accepts the VHDL that NVC accepts: VHDL-1993, 2002, 2008 and 2019, the IEEE and standard libraries, several files
and libraries, packages, records, generics, `std.textio`, assertions and reports. A run gives back the messages
(with file, line and simulation time), how the run ended, and the waveforms as a VCD.

WHDL was made for [CodeLab](https://github.com/Foodenjoyer25/codelab), a course site where students write and
simulate VHDL. CodeLab's lessons and its Labo VHDL use it as their "full simulator".

## Contents

- [Quick start](#quick-start)
- [Using it in an application](#using-it-in-an-application)
- [What is in this repository](#what-is-in-this-repository)
- [How it works](#how-it-works)
- [Tests](#tests)
- [Limits](#limits)
- [Status](#status)
- [Licence and credits](#licence-and-credits)

## Quick start

You need git, Node 22 or later, and either Docker or the build tools listed in [build/README.md](build/README.md).

```sh
git clone https://github.com/Foodenjoyer25/WHDL && cd WHDL
git submodule update --init third_party/nvc
npm ci
build/build.sh        # NVC to WebAssembly, about 1.5 min once Emscripten is installed (build.sh installs it)
npm run serve         # then open http://localhost:8080/examples/minimal/
```

The built engine goes to `packages/engine/dist/` (it is not committed). Without the build tools, the same build runs
in Docker:

```sh
docker build -t whdl-build build/
docker run --rm -v "$PWD":/src whdl-build build/build.sh
```

CI also uploads the built engine as the `whdl-engine-dist` artifact of every run.

The demo page (`examples/minimal/`) is an editor with a few examples, a choice of VHDL standard, the run's messages with a hint for each
error, the run time and a download of the VCD. Its interface is in English, or in French from its language menu.

## Using it in an application

Copy the engine and the client into the application:

```sh
npm run export -- ../myapp/public/vendor/whdl                # all VHDL standards (6.4 MB on disk)
npm run export -- ../myapp/public/vendor/whdl --std 2008     # only the libraries of one standard
```

A page downloads only what it uses: the engine (0.8 MB compressed) and the libraries of its VHDL standard
(0.7–1.5 MB), once. Then, in the page:

```js
import { createEngine } from './vendor/whdl/client/src/index.js';

const engine = createEngine({
  worker: () => new Worker(new URL('./vendor/whdl/engine/src/worker.js', import.meta.url), { type: 'module' }),
  onProgress: ({ file, loaded, total }) => { /* first visit: download progress */ },
});

const job = engine.simulate({
  files: { 'counter.vhd': counterText, 'tb.vhd': testbenchText },
  top: 'tb',
  stopTime: '1 us',
  onEvent: ev => { if (ev.kind === 'progress') showTime(ev.time); },   // "Running… 6.47 ms"
});
const r = await job.result;

r.status;        // 'finished' | 'stopped' | 'failure' | 'error' | 'timeout' | 'aborted'
r.diagnostics;   // analysis and elaboration messages: { severity, message, file, line, col }
r.reports;       // reports and assertions during the run, with their time: { time: '12 ns', ... }
r.waves?.data;   // the VCD (waves is null when the design did not run, or after a timeout or Stop)
engine.abort();  // a Stop button: the worker is terminated, the next job starts a new one in milliseconds
```

Messages in plain words, in English or French: the 44 most common NVC messages come with a hint on how to fix
them; others keep NVC's text, with `id` and `hint` null.

```js
import { explain } from './vendor/whdl/client/src/messages.js';
explain(r.diagnostics[0]);
// { id: 'undeclared', message: 'no visible declaration for EN', hint: 'Check the spelling…', severity: 'error' }
```

The server should send `nvc.wasm` as `application/wasm`, compressed (2.7 MB, 0.8 MB with gzip), and its
Content-Security-Policy must allow `'wasm-unsafe-eval'` and `worker-src 'self'`. No `SharedArrayBuffer` and no
COOP/COEP headers are needed. In Node, `createNodeEngine` from `client/src/node.js` gives the same API.

The full API, the step-by-step mode (`analyze`, `elaborate`, `run`), the VCD parser and the worker protocol are in
[packages/README.md](packages/README.md); every type is in
[packages/client/src/index.d.ts](packages/client/src/index.d.ts).

## What is in this repository

| Path | What |
|---|---|
| [`packages/engine`](packages/) | `@whdl/engine`: the worker (browser and Node) that loads and runs `nvc.wasm` |
| [`packages/client`](packages/) | `@whdl/client`: the API for applications (queue, timeouts, abort, VCD and message parsing, messages in plain words) |
| [`build/`](build/README.md) | the build: `build.sh`, the Dockerfile that pins the toolchain, and the six patches applied to NVC |
| `third_party/nvc` | NVC, as a git submodule pinned at commit `2e35844` |
| [`examples/minimal`](examples/minimal/index.html) | the demo page; `examples/serve.mjs` serves it |
| [`scripts/export.mjs`](scripts/export.mjs) | copies the engine and the client into an application, with the licences and the exact versions |
| [`tests/`](#tests) | unit, Node, browser, type, conformance and NVC regression tests |
| [`upstream/`](upstream/nvc-issues.md) | NVC bugs found while building WHDL, written up for NVC's issue tracker |
| [`spike/`](spike/REPORT.md) | the first study: nvc-wasm compared with native NVC and GHDL, sizes and timings |
| [`PLAN.md`](PLAN.md) | the plan: the options studied, each phase, what is done and what is left |

## How it works

```
web page ── @whdl/client ── postMessage ──► @whdl/engine worker ── nvc.wasm
             job queue, libraries                  /lib  standard libraries (one pack per VHDL standard)
             timeouts, abort                       /work the job's files
```

- **NVC's interpreter.** NVC normally generates machine code through LLVM. WHDL builds it without LLVM, so NVC runs
  the design in its own bytecode interpreter, single-threaded. That is what makes it portable to WebAssembly.
- **Six patches** on NVC ([build/README.md](build/README.md#the-patches)): one makes NVC build and run on
  WebAssembly (from [nvc-wasm](https://github.com/fpgator/nvc-wasm), rebased and extended); three fix NVC bugs found
  on the way (two in the VCD output, one in the parser); two let a page follow a run (the simulation time during
  the run, and how it ended).
- **A fresh instance per step.** Each step of a job (analyse, elaborate, run) gets a new WebAssembly instance of the
  module compiled once. The analysed libraries are kept by the client and sent with each job, so a timeout or a Stop
  loses nothing.
- **Cached once.** The engine files go into the browser's Cache API, keyed on the build: later visits download
  nothing, and a new build replaces the old cache.

Speed: a course-sized testbench simulates in about 40 ms in Chromium once the engine is loaded. Running the NEORV32
RISC-V processor for 160 µs takes 12.2 s, against 10.6 s for native NVC built the same way.

## Tests

```sh
npm test                    # unit, Node and browser tests (the browser tests need: npx playwright install chromium)
npm run test:types          # the TypeScript types
npm run test:conformance    # 39 designs: WHDL against native NVC and GHDL
npm run test:regress        # NVC's own 1002 regression tests, WebAssembly against native (after build/build-native.sh)
```

- **Conformance** ([tests/conformance](tests/conformance/README.md)): 39 designs, from a multiplexer to access
  types and VHDL-2019. WHDL, in Node and in Chromium, must give exactly what native NVC gives: status, every message,
  the VCD. GHDL must agree on the status, the messages from the design and the history of every signal.
- **NVC's regression tests**: 995 of 1002 give the same output as native NVC. The 7 others are expected (they need
  calls into the host system, or print a pointer).
- **Messages**: 60 typical beginner mistakes are run through the engine, and every diagnostic must be explained.

[CI](.github/workflows/ci.yml) builds the engine in the pinned Docker image and runs all of these on every push and
pull request.

## Limits

- The VHDL-2019 functions that read the host system (`STD.ENV`: directories, environment variables, the clock)
  do not work: they need calls outside WebAssembly.
- Recursion depth: about 2,000 nested subprogram calls in a browser worker, 14,000 in Node. Past that the run ends
  with a clear `stack overflow` message.
- The waveforms come at the end of a run, as a VCD in memory, so very long runs of very big designs are limited by
  the browser's memory.
- Character values in the VCD are in lower case (NVC writes them so).
- No VHPI and no foreign subprograms.

Bugs found in NVC itself are listed in [upstream/nvc-issues.md](upstream/nvc-issues.md).

## Status

Phases 0 to 5 of the [plan](PLAN.md) are done: the WebAssembly build, the engine and its client, conformance testing,
messages in plain words and live progress. CodeLab uses WHDL in production since 2026-12-22. What is left is in
[PLAN.md](PLAN.md).

## Licence and credits

WHDL is free software under the **GNU General Public License, version 3 or later** ([LICENSE](LICENSE)), like
NVC. Copyright (C) 2026 Foodenjoyer25. An application that ships the engine must make this source available to its
users; `scripts/export.mjs` copies the licences and a `WHDL.md` naming the exact commits.

The compiled VHDL libraries (`libs-*.pack`) are NVC's, under the Apache License 2.0
([LICENSE-APACHE-2.0](LICENSE-APACHE-2.0)).

Credits:
- [NVC](https://github.com/nickg/nvc), by Nick Gasson, the simulator itself.
- [nvc-wasm](https://github.com/fpgator/nvc-wasm), by UnsignedChad and fpgator, the first WebAssembly port of NVC,
  on which WHDL's port is based; and nvc_wasm, by Zhukov Georgiy, before it.
- [GHDL](https://github.com/ghdl/ghdl), the second reference simulator in the conformance tests.

[COPYRIGHT](COPYRIGHT) lists who wrote what.
