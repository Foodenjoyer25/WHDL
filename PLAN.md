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

### Licence — **decided: GPL-3.0-or-later** (`LICENSE`)

NVC is **GPL-3.0-or-later**. CodeLab is MIT. The plan is:
- WHDL (this repo) is **GPL-3.0-or-later**, like NVC: the build scripts, the NVC patches, the engine package that
  wraps the wasm and the client. `LICENSE` holds the text, at the root and in each package.
- **Copyright holder: Foodenjoyer25** (decided 2026-12-17, a nickname). `COPYRIGHT` holds the notice and lists the
  other authors' work in the repository (NVC, nvc-wasm, NVC's Apache-2.0 VHDL libraries, whose licence text is in
  `LICENSE-APACHE-2.0`, at the root, in `packages/engine/` and in every export); WHDL's own source files
  start with an SPDX line and the copyright line.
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
  with a unit test; reported to NVC on 2026-12-22 as [#1801](https://github.com/nickg/nvc/issues/1801)).
- **Web.** A first engine and worker (fresh instance per job, compiled module reused; Stop by terminating the
  worker), and the demo page `examples/minimal/`. Phase 2 replaced the engine and worker with `packages/`.
- **Checks** ([build/README.md](build/README.md)): NVC's regression subset 995/1002 identical to native (the 7
  differences are expected); CodeLab's 55 cases identical to native NVC and to GHDL, in Node and in Chromium
  (warm median 42 ms); NEORV32 traces identical to native; Playwright and Node tests for the demo and the engine.

Left for later phases: STD.ENV-2019 foreign functions (they need libffi, or direct calls instead); a pointer value
printed by `assert6`; filing the `a or b and c` fix upstream (reported on 2026-12-22,
[#1801](https://github.com/nickg/nvc/issues/1801); no pull request yet); the licence of this
repository (`build/` and every `nvc.wasm` are GPL-3.0).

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
  signals (an upstream bug: native NVC fails the same way; reported on 2026-12-22 as
  [#1802](https://github.com/nickg/nvc/issues/1802)).
- **Numbers** (Chromium, counter testbench, analyse + elaborate + run in one job): engine ready in 40–70 ms after
  the download, first job about 145 ms (loads the VHDL-2008 libraries), then about 50 ms per job.
- **Tests**: parser unit tests, the client against the real engine in Node (statuses, libraries, generics,
  architectures, timeout, abort, line limit), CodeLab's cases (traces identical to CodeLab's simulator), Chromium
  tests for caching, progress and timeouts, the demo page, and a TypeScript check of the declarations. NVC's
  regression subset is unchanged at 995/1002.

Left for later: character values in VCD come out in lower case (NVC writes them so). `@whdl/client` contains no NVC
code: it is GPL-3.0-or-later with the rest of the repository, and its authors could still relicense it (MIT, say) if
an application needs to bundle it into its own code.

### Phase 3: CodeLab integration — **done, merged and deployed 2026-12-22** (CodeLab pull request #72)
Done in CodeLab (commits `3657d7d` and `b27aaf5`), merged into CodeLab's `main` by pull request #72 (`8167137`,
CodeLab's CI green) and deployed to production by Vercel the same day. An
earlier attempt (2026-12-16) was withdrawn until WHDL was final; this one was rebuilt on the final engine.
- **The engine in CodeLab**: `public/vendor/whdl` is an export of this repository (`scripts/export.mjs`, WHDL
  `e44431d`, build `6d1d4a38ab71fa71`, 6.4 MB on disk, about 2 MB compressed download). It runs in a Web Worker in
  the browser and a worker thread on the server. `public/js/vhdl-whdl.js` (CodeLab, MIT) gives it the interface of
  CodeLab's own simulator: a design with ports is simulated inside a generated testbench that applies the same
  automatic stimuli, so the comparison with the solution is the same code for both engines.
- **Engine selection**: CodeLab's simulator first; WHDL when it rejects the code at analysis or does not support it
  (packages, records, `std.textio`, `process (all)`…), in the browser and in server-side checks. Code that WHDL
  rejects too keeps CodeLab's French message. Lessons have a "Simulateur complet" checkbox that picks WHDL directly.
- **Grading**: `equivalence()` is split into `comparePorts` / `compareRuns`, shared by both engines;
  `lib/vhdl-check.js` takes an engine. Server: `VHDL_ENGINE=whdl` sends every check to WHDL, `ENABLE_WHDL=0` turns it
  off; native GHDL stays available as `VHDL_ENGINE=ghdl`. Same verdict from both engines on the 114 checks of the 43
  FPGA exercises (solutions, starter code, `falling_edge` variants).
- **Messages**: NVC's diagnostics in French with a hint (`@whdl/client/messages`, `lang: 'fr'`); the text of a
  student's own `report` is never translated.
- **Labo VHDL**: projects of several files, each in a library (`work` by default), kept in the browser's
  localStorage; a choice of engine (automatic, CodeLab's, WHDL) and of VHDL standard; an error opens the right file
  at the right line; VCD download (WHDL's own, or converted from CodeLab's simulator); the simulated time during a
  run, and a Stop button (`abort()`).
- **Sharing** (`b27aaf5`): a link that holds the whole Labo project (files, libraries, standard, top entity),
  deflate-compressed and base64url-encoded after the `#` of the URL, so it never reaches the server; export and
  import of a `.json` project file, and import of `.vhd` files. A project received is checked (names, libraries, at
  most 50 files and 1 MB of code) and replaces the current one only after confirmation.
- **Viewer for big designs** (`b27aaf5`): `public/js/vhdl-scope.js` draws every timing diagram of the Labo on a
  canvas. It shows the whole hierarchy of the design (from the VCD, the generated testbench removed) in a tree with
  a filter; zooms down to the femtosecond; pans by dragging, Shift + wheel or the keyboard; has a marker with the time
  to the cursor and jumps to the previous or next change of a signal. It only draws what is visible: a binary search
  finds the first change of the window, and the changes that fall in one pixel are drawn as one block. Measured in
  Chromium: eight counters run for 1 ms (3.8 million changes) simulate in 2.6 s, and each zoom redraws in 20–40 ms.
  Lessons keep CodeLab's `vhdl-wave.js` (course-sized designs).
- **Offline**: a service worker keeps the site's files; the engine's `.wasm` and library packs stay in WHDL's own
  cache (`whdl-engine-<build>`).
- **Server**: `nvc.wasm` served as `application/wasm` and gzipped (2.7 MB to 0.8 MB), a CSP with
  `'wasm-unsafe-eval'` and `worker-src`; on Vercel the function bundles the engine.
- **Tests** (in CodeLab): `scripts/vhdl-whdl-test.js` in `npm test` (traces and logs identical to CodeLab's
  simulator on its reference cases, verdicts, French messages, progress, server fallback) and
  `scripts/vhdl-whdl-browser-test.mjs` (in Chromium: Labo, lessons, Stop, the viewer, sharing, offline).
- **Updating the engine**: `node scripts/export.mjs <codelab>/public/vendor/whdl` here, then CodeLab's tests.

- **Source link** (CodeLab pull request #78, merged and deployed 2026-12-22): the Labo VHDL page and every lesson
  result from the full simulator say it is free software under the GPL and link to this repository. The address is
  kept in one place, `VhdlWhdl.SOURCE` in `public/js/vhdl-whdl.js`; the exact version shipped (WHDL and NVC commits)
  is in `public/vendor/whdl/WHDL.md`.
- **Public source** (2026-12-22): this repository is public, so the source of the engine that CodeLab ships is
  available to the students who download it, as the GPL requires (§2), and CodeLab's source link leads to it.

- **Repository** (2026-12-22): `main` is the default branch and changes reach it by pull request (#1: the README);
  the work branch is deleted.

Left to do:
- The viewer gets the waveforms at the end of a run, from the VCD; very long runs of very big designs are limited by
  the browser's memory (the VCD text, then its change lists). Streaming the waveforms during the run (FST, or
  changes sent with the progress events) would lift that limit; not needed for course work.

Original scope:
- Engine selection in `editor.js` / `app-lesson.js`: the JS simulator first, then WHDL when the design is
  `unsupported` or when the user ticks "full simulator".
- Grading: `equivalence()` runs on histories from either engine. Server-side checks (`lib/vhdl-check.js`) gain
  `VHDL_ENGINE=whdl`, which loads the same wasm in a Node worker. This replaces the optional native GHDL.
- Labo VHDL: multi-file projects, a library list, and VCD download.
- Offline: a service worker caches the engine, so simulation works with no network after the first visit.

### Phase 4: conformance and CI — **done 2026-12-17** (CI keeps running it)
- **CI** (`.github/workflows/ci.yml`, described in [build/README.md](build/README.md#ci)): the wasm built in the
  pinned Docker image, with the image layers and the build output cached and uploaded as artefacts; the unit, Node,
  type and Chromium tests; the conformance cases; NVC's regression subset against a native build, checked against the
  committed baseline (995/1002 identical, the 7 known differences).
- **Conformance** ([tests/conformance](tests/conformance/README.md)): 39 designs written for WHDL (course logic,
  testbench styles, packages in libraries, records, access and protected types, file I/O, math_real, Synopsys
  packages, VHDL-93/2008/2019, every way a run ends), each run by WHDL in Node, native NVC, GHDL and WHDL in
  Chromium. WHDL is identical to native NVC and to itself in Chromium on all 39, and agrees with GHDL wherever GHDL
  can compare; each exception is written in its case, with the reason.
- **Found and fixed**: NVC dumped a port bound to part of a signal as the whole signal (new patch
  `vcd-port-alias.patch`; already known upstream as #1340, where we added a
  [reproducer](https://github.com/nickg/nvc/issues/1340#issuecomment-7970173386) on 2026-12-22); a stack overflow from
  deep recursion (about 2,000 nested calls in a browser) crashed the job with a bare message, and could write over
  static data in Node. It is now a clear `failure`, and the module is linked with stack checks. The regression runner
  read stdout and stderr in racy order (one flaky test).
- **Found, not fixed** (NVC, upstream): `S'DELAYED(T)` starts at the type's leftmost value instead of S's initial
  value (kept as a known difference); `v'reverse_range'left` gives `v'left` (the reversal is lost in `simp.c`).
  Both were reported to NVC on 2026-12-22, as [#1803](https://github.com/nickg/nvc/issues/1803) and
  [#1804](https://github.com/nickg/nvc/issues/1804) (texts in `upstream/nvc-issues.md`).
- **Not done**: the comparison with CodeLab's JavaScript simulator runs here only with a CodeLab checkout
  (`tests/node/codelab.test.mjs`), and CodeLab's own cases were not imported. Since phase 3, CodeLab's own tests
  compare the two engines on every change to CodeLab.

Original scope:
- Generalise `vhdl-ghdl-compare.js` into a three-way comparison (JS simulator, WHDL, native GHDL) that runs on every PR.
- GitHub Actions: build the wasm in the pinned Docker image, cache emsdk, and run the conformance cases under Node.
  Add Playwright smoke tests in Chromium for the worker path, and publish the build artefacts.
- Run a subset of NVC's own regression suite against the wasm build, to catch regressions when NVC is updated.

### Phase 5: polish — **done 2026-12-17** for the engine; the rest belongs to the CodeLab integration
- **Messages in plain words** (`@whdl/client/messages`): 44 of NVC's messages, translated into French and each with
  a hint (English by default, or French) on how to fix it, keyed on WHDL ids matched on NVC's text (NVC has no message ids).
  The catalogue was built from 60 typical beginner mistakes (missing `use` clause, `=` for `<=`, widths, `else if`,
  ports, drivers, `case` without `others`, runtime range errors, …), kept in `tests/fixtures/mistakes.mjs`: the Node
  tests run each through the engine and check every diagnostic is explained, so an NVC update that rewords a message
  fails CI. `explainStatus` says how a run ended. The demo page shows the hints.
- **Live progress**: reports and output already reached the page as NVC printed them; a sixth patch
  (`whdl-run-progress.patch`) prints the simulation time about four times a second, which the client turns into
  `progress` events. The demo shows "Running… 2 ms". New run option `dumpArrays` (NVC's `--dump-arrays`).
- **Found and fixed**: since phase 4, `scripts/export.mjs` left out `client/src/commands.js`, so an exported client
  could not load. It now copies every client file, and CI loads the export and runs a design with it
  (`scripts/check-export.mjs`).
- **Multi-threaded build: not worth it, not built.** Outside its thread pool, NVC uses threads only to compile JIT
  tiers in the background (`async_do(jit_async_cgen…)` in `src/jit/jit-core.c`), which the interpreter-only build
  does not have; processes run one after the other in one thread. A pthreads build would gain nothing and would need
  cross-origin isolation (COOP/COEP headers) on every page that embeds WHDL.
- **GHDL in WebAssembly: not usable yet** (checked 2026-12-17). [ghdl-wasm](https://github.com/UnsignedChad/ghdl-wasm)
  still says in-browser execution is blocked until a scheduler exists; its companion
  [ghdl-browser](https://github.com/UnsignedChad/ghdl-browser) runs 20 of its 26 simple designs with a JavaScript
  scheduler and crashes on `ieee.numeric_std`. The `Engine` interface can take a GHDL back end if that changes.
- **Left to the application** (CodeLab, phase 3), since they are about the page and not the engine: saving
  projects (done in phase 3, in localStorage) and sharing them by URL or file (done in phase 3); showing waveforms
  (done in phase 3: CodeLab's `vhdl-wave.js` in lessons, its own canvas viewer for big designs in the Labo; the
  engine gives the VCD at the end of the run, and the time during it).

Original scope:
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
  LICENSE                      GPL-3.0-or-later
  build/                       Dockerfile (emsdk + NVC pin), build.sh, nvc-wasm.patch
  third_party/nvc/             git submodule, pinned
  packages/engine/             worker + Emscripten glue
  packages/client/             typed API, VCD and diagnostic parsers
  tests/conformance/           cases + comparison with native NVC, GHDL and Chromium
  tests/fixtures/mistakes.mjs  typical beginner mistakes, for the message catalogue
  tests/regress/               NVC's regression subset, wasm vs native, and its baseline
  examples/minimal/            phase 1 demo
  .github/workflows/ci.yml
```
