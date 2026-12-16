# WHDL — plan for a client-side VHDL simulator

Goal: compile and simulate real VHDL (analysis, elaboration, run, waveforms) **entirely in the browser**, with
GHDL-level language coverage, so that a web app (first user: CodeLab) needs no server to run student designs.

## 1. Where we start

CodeLab already ships a hand-written JavaScript VHDL simulator (`public/js/vhdl-parse.js`, 928 lines;
`public/js/vhdl-sim.js`, 2,224 lines). It runs in the browser and in Node, uses delta cycles, drivers and
std_logic resolution, and supports std_logic_1164, numeric_std and std_logic_unsigned. `scripts/vhdl-ghdl-compare.js`
shows it matches GHDL on the 20 course designs and 13 test cases. It is a **course subset**: it rejects
multi-dimensional arrays, `math_real`, `numeric_bit`, extended identifiers, `?=` / `??`, partial port association and
`inout` ports bound to expressions, and it has no user packages with bodies, records, access types, files or
configurations. Bringing it to GHDL coverage means writing a full VHDL front end: overload resolution, the
IEEE packages, and 2008 generics and contexts. That is years of work, so the plan does not take this route.

Prior art for running a real simulator in WebAssembly (as of December 2026):

| Project | Approach | State |
|---|---|---|
| [nvc-wasm](https://github.com/fpgator/nvc-wasm) (fork of UnsignedChad/nvc-wasm) | [NVC](https://github.com/nickg/nvc) (C) built with Emscripten, LLVM/x86 JIT off, NVC's **bytecode interpreter** (`jit-interp.c`) runs the design | Runs in **Node**; 956 of 963 upstream regression tests match native. Fails: STD.ENV 2019 foreign calls (no libffi/dlopen). Browser build not provided (links with `NODERAWFS`). IEEE 93/08/19 libraries. |
| [ghdl-wasm](https://github.com/UnsignedChad/ghdl-wasm) | New GHDL `ortho` back end in Ada that emits WAT per design | WAT emission works on 8 circuits (10–86 KB each); **no scheduler yet**: "in-browser execution is blocked", VHDL-2008 untested |
| vhdl.ai / VHDLive | Closed product built on the GHDL port above | Claims NEORV32 runs in the browser; beta, no technical details |

## 2. Decision

**Core engine: NVC compiled to WebAssembly, running its interpreter in a Web Worker.** It has a proven path
(about 99% of NVC's own regression suite), covers VHDL-93/2002/2008/2019 with the IEEE libraries, needs no
code generation at run time, and the same `.wasm` runs in Node, so server-side grading can use the exact same
engine. NVC accepts the same sources as GHDL for everything CodeLab teaches. Its command-line model
(`-a`, `-e`, `-r`, `--stop-time`, `--wave`) maps one-to-one onto the API below.

**Keep the CodeLab JS simulator as the fast path.** It starts instantly (no download), gives French
error messages and drives the existing auto-stimulus and equivalence grading. The app tries it first and switches
to the WASM engine when the design is outside its subset (`VhdlError.kind === 'unsupported'`) or when the user asks.

**Track GHDL-wasm, don't build on it now.** If it gets a working scheduler, it could become a second back end
behind the same interface. Its per-design compiled WASM should eventually run faster than an interpreter.

Rejected for now: writing a full simulator in JS/TS (see §1); building GHDL with GNAT-LLVM for wasm32 (no maintained
Ada→wasm toolchain); running a server-side GHDL behind an API (not client-side, which is the point).

### Licence (decide before writing code)

NVC is **GPL-3.0**. CodeLab is MIT. The plan is:
- WHDL (this repo) is **GPL-3.0**: the build scripts, the NVC patches and the engine package that wraps the wasm.
- The web app loads the engine as a separate file and talks to it only through `postMessage` (aggregation, not
  linking). Each deployment links to WHDL's source and to the exact NVC commit it was built from.
- If that is not acceptable, the only alternatives are the GPL-2.0+ GHDL port (same issue) or the from-scratch JS route.

## 3. Architecture

```
web app (CodeLab, MIT)
  └─ @whdl/client (TS, tiny)  ── postMessage ──►  whdl-worker.js (Web Worker)
                                                    ├─ nvc.wasm (WebAssembly.Module compiled once, cached)
                                                    ├─ ieee+std libraries  (prebuilt, packed, loaded into MEMFS)
                                                    └─ fresh instance per job  → MEMFS work/ dir → VCD/FST → events
```

- **One instance per job.** NVC is written as a process that exits, so the worker keeps the compiled
  `WebAssembly.Module` and instantiates a fresh one for each analyse/elaborate/run. That avoids leftover global
  state, and instantiating is cheap once the module is compiled.
- **Libraries.** `std`, `ieee` (and later `vital`, `ieee.math_*`, `nvc` helpers) are analysed at **build time**
  by the native build of the same NVC commit (or the wasm build under Node) and shipped as one packed archive.
  They are mounted read-only in MEMFS. The user's `work` library lives in MEMFS and can be saved to IndexedDB (IDBFS)
  for multi-file projects.
- **Filesystem.** Replace `NODERAWFS` with `MEMFS` (browser) and `NODEFS` (Node), selected at start-up. Build with
  `-sMODULARIZE -sEXPORT_ES6 -sALLOW_MEMORY_GROWTH -sEXIT_RUNTIME=0`, and set `-sMAXIMUM_MEMORY` to a deliberate cap.
- **Threads.** Start **single-threaded** (`NVC_WASM_THREADS=0`), so there is no `SharedArrayBuffer` and
  no COOP/COEP headers to configure. Add a pthreads build later only if profiling shows it helps.
- **Stopping.** Enforce `--stop-time` and a step limit, use a wall-clock timeout, and stop with `worker.terminate()`.
  A runaway simulation then never freezes the page.

### Engine API (`@whdl/client`)

Built in phase 2; the full types are in [`packages/client/src/index.d.ts`](packages/client/src/index.d.ts) and an
overview in [packages/README.md](packages/README.md). In short:

```ts
interface Engine {
  ready(): Promise<{ version: string; build: string | null; standards: Std[]; ms: number }>;
  analyze(files: SourceFile[] | Record<string, string>, opts?: { std?: Std; relaxed?: boolean }): Promise<StepResult>;
  elaborate(top: string, opts?: { generics?: Record<string, string | number | boolean>; arch?: string }): Promise<StepResult>;
  run(top: string, opts?: { stopTime?: string | number; waves?: 'vcd' | 'fst' | false; signals?: string[];
                            timeoutMs?: number }): AsyncIterable<RunEvent> & { result: Promise<RunResult> };
  simulate(opts: { files; top; stopTime?; std?; generics?; ... }): same as run   // all three steps in one job
  abort(): void;  reset(): void;  terminate(): void;
}
// StepResult: { ok, diagnostics: Diagnostic[], log, ms }
// RunEvent: report | diagnostic | stdout | stderr | waves | done
// RunResult: { status: 'finished' | 'stopped' | 'failure' | 'error' | 'timeout' | 'aborted', endFs, endTime,
//              reports, diagnostics, stdout, waves: { format, data } | null, ... }
```

Changes from the first sketch: results are objects (`ok` plus diagnostics) rather than bare lists; `simulate()`
does a whole job at once; `run()` elaborates by itself when needed; run status adds `error` and `aborted`. Diagnostics
come from NVC's `--messages=compact` output, and how a run ended from a one-line summary NVC prints on request
(a small WHDL patch). `toTrace(parseVcd(vcd))` gives the `{ end, signals: [{ name, kind, changes: [[t, v]] }] }`
traces that CodeLab's `vhdl-wave.js` and `equivalence()` use: on CodeLab's 53 cases that its own simulator runs,
the traces are identical.

## 4. Phases

Estimates assume one developer who knows the web stack but not the NVC internals.

### Phase 0: spike, go/no-go — **done 2026-12-16: go** ([spike/REPORT.md](spike/REPORT.md))
Result: nvc-wasm matches native NVC on all 55 CodeLab cases (also inside a Chromium worker) and GHDL on 54/55;
it downloads 2.05 MB brotli; a warm course job takes 64 ms median in Chromium; NEORV32 runs to 160 µs in
11–14 s (native NVC 9–12 s). Carried into phase 1: rebase the patch on NVC master (15/154 hunks fail), smaller
or lazily grown arenas (`-M 4m`), report and lint `a or b and c` (NVC accepts it silently).

Original scope:
- Build nvc-wasm from **current upstream NVC** (UnsignedChad's JIT signature fixes were merged as PR #1549).
  Keep our own copy of `nvc-wasm.patch` and rebase it.
- Run it under Node on CodeLab's 20 course designs and 13 `scripts/vhdl-cases`, and compare the results with GHDL
  using the existing `vhdl-ghdl-compare.js` logic.
- Measure: `.wasm` size (raw/brotli), library bundle size, cold start, warm start, and run time of the course
  designs and of one large design (e.g. NEORV32 to 160 µs). Compare with native NVC and the JS simulator.
- **Go** if all CodeLab cases match, the brotli download (wasm plus libraries) is a few MB at most, and a course
  testbench finishes in under 1 s warm on a mid-range laptop. **No-go** otherwise: re-plan around the JS-simulator
  extension or the GHDL back end.

### Phase 1: browser build (≈2 weeks) — **done 2026-12-16**
- **Build.** NVC master `2e35844` (1.24-devel) is pinned as the `third_party/nvc` submodule. `build/build.sh` applies
  the rebased nvc-wasm patch and builds the Node CLI, the ES module factory (in-memory FS, web/worker/node) and one
  library pack per standard. `build/Dockerfile` pins Ubuntu, emsdk and Emscripten 7.0.5; host and Docker builds
  are byte-identical.
- **Fixes.** Object arenas are shrunk in place on wasm, so large designs no longer exhaust the 2 GB heap (NEORV32
  analysis: 283 MB, was a failure at 2.1 GB). `a or b and c` is now rejected, as in GHDL (a separate parser patch
  with a unit test, an upstream candidate).
- **Web.** A first engine and worker (fresh instance per job, compiled module reused; Stop by terminating the
  worker), and the demo page `examples/minimal/`. Phase 2 replaced the engine and worker with `packages/`.
- **Checks** ([build/README.md](build/README.md)): NVC's regression subset 995/1002 identical to native (the 7
  differences are expected); CodeLab's 55 cases identical to native NVC and to GHDL, in Node and in Chromium
  (warm median 42 ms); NEORV32 traces identical to native; Playwright and Node tests for the demo and the engine.

Left for later phases: STD.ENV-2019 foreign functions (they need libffi, or direct calls instead); a pointer value
printed by `assert6`; filing the `a or b and c` fix upstream; the licence of this repository (`build/` and every
`nvc.wasm` are GPL-3.0).

Original scope:
- `build/`: a reproducible Emscripten build (Docker image pinning emsdk and the NVC commit). Outputs `nvc.mjs`,
  `nvc.wasm` and `libs.pack`.
- Switch the filesystem from NODERAWFS to MEMFS/NODEFS, preload libraries, make every flag explicit, and run
  the library build with `-j1` (`flock` is a no-op under Emscripten).
- A minimal HTML page that analyses, elaborates and runs a counter testbench and prints its reports.

### Phase 2: engine package (≈2 weeks) — **done 2026-12-16**
- **`packages/engine`** (GPL-3.0): the engine core (each NVC step in a fresh instance, `/work` carried between
  steps, consecutive steps merged into one invocation), the worker protocol, a browser worker and a Node
  `worker_threads` worker. `build.sh` stages the wasm and a `manifest.json` (sizes, checksums, build id) into
  `packages/engine/dist`.
- **`packages/client`**: the API above, with a job queue, per-job timeouts, `abort()`, an output line limit, the
  diagnostics parser and the VCD parser / CodeLab trace adapter, plus `@whdl/client/node`. Session libraries are kept
  in the client, so a timeout or abort loses nothing; the compiled module is handed to the next worker, so a restart
  takes about 35 ms.
- **Loading**: lazy (the worker starts on first use or `ready()`), `compileStreaming`, the Cache API keyed by the
  build id (a second visit downloads nothing; a new build replaces the old cache), progress in uncompressed bytes,
  and each standard's libraries fetched on first use.
- **Two more NVC patches**: a run summary line (`NVC_RUN_SUMMARY`), and a fix for VCD output of designs with no
  signals (an upstream bug: native NVC fails the same way).
- **Numbers** (Chromium, counter testbench, analyse + elaborate + run in one job): engine ready in 40–70 ms after
  the download, first job about 145 ms (loads the VHDL-2008 libraries), then about 50 ms per job.
- **Tests**: parser unit tests, the client against the real engine in Node (statuses, libraries, generics,
  architectures, timeout, abort, line limit), CodeLab's cases (traces identical to CodeLab's simulator), Chromium
  tests for caching, progress and timeouts, the demo page, and a TypeScript check of the declarations. NVC's
  regression subset is unchanged at 995/1002.

Left for later: character values in VCD come out in lower case (NVC writes them so); the licence of
`@whdl/client`, which contains no NVC code and could be MIT so that CodeLab can bundle it (see Licence above).

### Phase 3: CodeLab integration (≈1–2 weeks) — **done 2026-12-16**
- **Vendoring**: `node scripts/export.mjs <codelab>/public/vendor/whdl` copies the engine (wasm, library packs,
  workers, GPL text) and the client into one directory, with `WHDL.md` naming the WHDL commit, NVC commit, patches
  and build id. CodeLab serves the wasm gzipped (2.7 MB → 0.8 MB; the packs are already compressed) and its CSP gains
  `'wasm-unsafe-eval'` and `worker-src 'self'`.
- **Adapter** (`public/js/vhdl-whdl.js` in CodeLab, MIT, talks to the engine only through the client and its worker):
  the async interface of CodeLab's simulator (`design`, `simulate`, `equivalence`) on top of WHDL. It reads the
  entity headers (generics, ports, context clause) without simulating, and a design with ports runs inside a
  generated testbench that applies `VhdlSim.autoStimulus` events. Port widths that depend on package constants are
  read from a zero-time probe run. Reports become CodeLab log lines, `fatal` runtime messages become runtime errors,
  NVC's lower-case names get back the case written in the code, and stop times are rounded up to what NVC's 32-bit
  `--stop-time` can say.
- **Grading**: CodeLab's `equivalence` is split into `comparePorts` / `compareRuns`, shared by both engines, and
  `lib/vhdl-check.js` takes an engine. `lib/vhdl-whdl.js` keeps a pool of Node engines. On the server the JS
  simulator stays first; WHDL takes over when the JS simulator does not support the code **or rejects it at
  analysis** (CodeLab's simulator reports `std.textio` as an undeclared type, not as unsupported), and the student
  keeps the French message when NVC rejects the code too. `VHDL_ENGINE=whdl` sends every check to WHDL;
  `ENABLE_WHDL=0` turns it off. Same verdict as the JS simulator on all 114 course checks (43 exercises: solution,
  starter code, `falling_edge` variant); same traces and logs on the 11 runnable conformance cases.
- **UI**: lessons get a "Simulateur complet" checkbox and the same fallback for free runs. The Labo VHDL editor
  becomes a multi-file project with a library per file, a simulator choice (automatic / built-in / full), the VHDL
  standard, errors that open the right file, and VCD download (NVC's VCD, or one written from the built-in
  simulator's trace).
- **Offline**: a service worker (network first, cache fallback) keeps visited pages and the engine's modules;
  `nvc.wasm` and the packs stay in the loader's per-build cache.
- **Numbers**: server, first WHDL check ≈250 ms (wasm compile included), then ≈50 ms per simulation; browser,
  first full simulation on a fresh page ≈0.5 s from a local server, offline reload ≈170 ms.
- **Tests (CodeLab)**: `scripts/vhdl-whdl-test.js` in `npm test` (header reader, generated testbench, multi-file
  projects, statuses, the course and conformance comparisons, server fallback and `VHDL_ENGINE=whdl`), and
  `scripts/vhdl-whdl-browser-test.mjs` (Playwright: lesson and Labo VHDL, offline included).

Left for later: the VCD of a design with ports shows the generated testbench (`whdl_tb`, `dut`) as its top scopes;
NVC's messages stay in English (phase 5); the generated testbench drives enum ports only by position
(`T'val(n)`), as CodeLab's automatic stimuli do.

### Phase 4: conformance and CI (ongoing, starts in phase 0)
- Generalise `vhdl-ghdl-compare.js` into a three-way comparison (JS simulator, WHDL, native GHDL) that runs on every PR.
- GitHub Actions: build the wasm in the pinned Docker image, cache emsdk, and run the conformance cases under Node.
  Add Playwright smoke tests in Chromium for the worker path, and publish the build artefacts.
- Run a subset of NVC's own regression suite against the wasm build, to catch regressions when NVC is updated.

### Phase 5: polish (as needed)
- Waveforms: stream FST, or show signal changes during the run, for long simulations. Consider embedding a
  WASM waveform viewer for big designs and keeping `vhdl-wave.js` for small ones.
- Translate the most common NVC diagnostics into French, or add hints, keyed on message ID.
- Optional pthreads build behind cross-origin isolation (COOP/COEP headers in `vercel.json`).
- Persist projects in IndexedDB, and share them through a URL-encoded or uploaded project file.
- Add the GHDL-wasm back end behind the same `Engine` interface if that project gets a working scheduler.

## 5. Risks

| Risk | Mitigation |
|---|---|
| Interpreter too slow for large designs | Measured in phase 0. Course-sized designs are small. Fall back to the JS simulator for those, and to a server or native tool for SoC-size ones. |
| Download size on mobile | Lazy load, brotli compression, Cache API and a service worker. Ship only the `std`, `ieee` and `nvc` libraries by default. |
| Upstream NVC changes break the patch | Pin the NVC commit, rebase on purpose, and keep the regression subset in CI. Offer the patch upstream (`__EMSCRIPTEN__` guards). |
| GPL obligations | Keep the GPL engine in this repo, with a source link in the app (§2). |
| Memory blow-ups or infinite loops | A memory cap, `--stop-time`, a step limit, a timeout and `worker.terminate()`. |
| Foreign / VHPI / STD.ENV-2019 calls | Not supported, and reported as a clear diagnostic. They are not needed for teaching. |

## 6. Repository layout (target)

```
WHDL/
  PLAN.md
  LICENSE                      GPL-3.0
  build/                       Dockerfile (emsdk + NVC pin), build.sh, nvc-wasm.patch
  third_party/nvc/             git submodule, pinned
  packages/engine/             worker + Emscripten glue
  packages/client/             typed API, VCD and diagnostic parsers
  tests/conformance/           cases + three-way comparison (from CodeLab's vhdl-cases)
  examples/minimal.html        phase 1 demo
  .github/workflows/build.yml
```
