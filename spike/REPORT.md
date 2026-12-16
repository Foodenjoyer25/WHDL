# Phase 0 spike: nvc-wasm, results

Date: 2026-12-16. Verdict: **go**, with five items for phase 1 (§5).

## 1. What was built

| Item | Version |
|---|---|
| nvc-wasm | [fpgator/nvc-wasm](https://github.com/fpgator/nvc-wasm) `99aec46` (2026-12-12), single-threaded (`NVC_WASM_THREADS=0`) |
| NVC (inside nvc-wasm) | `9fe33a7`, 1.22-devel (2026-05-23), interpreter only |
| Emscripten | 7.0.5 |
| References | GHDL 4.1.0 (mcode, Ubuntu 24.04); native NVC built from the same commit with `--disable-llvm` |
| Machine | cloud VM, 4 vCPU Xeon @ 2.3 GHz, Node 22.23, headless Chromium 158 |

Two variants of the same compiled code:
- **CLI** (`bin/nvc`, `NODERAWFS`): what nvc-wasm ships. It is used for the per-process numbers and NEORV32.
- **ES module factory** (`nvc.mjs`, in-memory FS, `-sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node`),
  driven by [`engine.mjs`](engine.mjs). The `WebAssembly.Module` is compiled once and **each job gets a fresh instance**,
  with the VHDL-2008 libraries mounted from one packed file. This is the phase 1/2 architecture in prototype form,
  and it runs unchanged in Node and in a browser module worker.

`spike/build.sh` reproduces both from scratch (86 s with emsdk already installed).

## 2. Conformance (go/no-go: all CodeLab cases match)

55 cases: CodeLab's 42 course designs (with their testbench or CodeLab's automatic stimuli) and its 13
`scripts/vhdl-cases`. Each was compared on report/assert messages and on the history of every top-level signal,
read from the VCD.

| Comparison | Identical |
|---|---|
| nvc-wasm vs native NVC (messages and history) | **55 / 55** |
| nvc-wasm in Node (module factory) vs native NVC (byte-identical VCD) | **55 / 55** |
| nvc-wasm in **Chromium worker** vs native NVC (byte-identical VCD) | **55 / 55** |
| nvc-wasm vs GHDL | **54 / 55** |

The one difference with GHDL is `12_logic_mix.vhd`: `y <= a or b and c;`. VHDL forbids mixing logical operators
without parentheses, and GHDL rejects it. NVC, both the pinned commit and upstream 1.24-devel `2e35844`, **accepts it
silently and evaluates left to right**: `(a or b) and c` gives `'0'` where a student expects `'1'`. In a teaching
tool this is a silent wrong answer, so it must be fixed (§5).

Normalisation the harness needs, which is not a difference: NVC dumps booleans as `TRUE`/`FALSE` in VCD where
GHDL writes `1`/`0`, and NVC prints `std.env.stop` as a "STOP called" note where GHDL prints "simulation stopped".

Large design: the **NEORV32** RISC-V SoC (`f79c0b6`, about 23k lines) analyses, elaborates and runs to 160 µs on
nvc-wasm. Its 19 report notes are identical to GHDL's, and all its messages are identical to native NVC's. This needs
`-M 4m` (§4).

## 3. Performance

### Course-sized designs (go/no-go: < 1 s warm)

One job = analyse + elaborate + run + VCD, 55 cases:

| Setting | Median | Slowest |
|---|---|---|
| Native NVC (3 processes) | 31 ms | 44 ms |
| GHDL (3 processes) | 63 ms | 88 ms |
| nvc-wasm CLI, a new Node process per phase | 1096 ms | 1471 ms |
| nvc-wasm module, Node, warm | **71 ms** | 134 ms |
| nvc-wasm module, **Chromium worker**, warm | **64 ms** | 118–141 ms |
| nvc-wasm module, Chromium worker, very first job (lazy compile) | 220–263 ms | — |

Breakdown of a warm job in Node: 2 ms to instantiate, 3 ms to mount the libraries, the rest is NVC working.
Downloading and setting up the engine in Chromium from a local server took 23–29 ms for the fetch and 8–12 ms to be ready.

**Why the CLI is 15× slower.** Each new process recompiles the 2.5 MB module, and V8's optimising tier (TurboFan)
spends far longer compiling than a short job runs. With `--liftoff-only` a full CLI job drops from 554 ms to
155 ms; with `--no-liftoff` it rises to 1223 ms. An engine that keeps the compiled module and reuses it, as the plan
already specifies, avoids this. Running one process per phase must not be used in production, including on the server.

### Large design (NEORV32 to 160 µs, two runs)

| Engine | Analyse | Elaborate | Run |
|---|---|---|---|
| GHDL 4.1 (mcode) | 0.08–0.09 s | 0.12–0.13 s | 8.7–9.7 s |
| Native NVC, interpreter | 0.16–0.17 s | 0.16 s | 9.4–12.2 s |
| nvc-wasm (CLI, Node) | 0.63–0.72 s | 0.45–0.48 s | **11.4–13.6 s** |

The wasm interpreter runs at about 1.1–1.2× the time of native NVC's interpreter and about 1.3–1.4× GHDL's. Simulation
speed is not a blocker. SoC-sized runs take seconds, so the UI needs progress reporting and a stop button.

## 4. Size and memory (go/no-go: a few MB at most)

| File | Raw | gzip | brotli |
|---|---|---|---|
| `nvc.wasm` | 2,575,840 | 809,065 | **644,757** |
| `nvc.mjs` (Emscripten glue) | 78,694 | 20,790 | **18,653** |
| `libs-08.pack` (std, ieee, nvc for VHDL-2008) | 1,395,238 | 1,393,752 | **1,391,749** |
| **Total download (VHDL-2008)** | 4.0 MB | 2.2 MB | **2.05 MB** |

The libraries are already zstd-compressed by NVC, so HTTP compression does not shrink them. The VHDL-93 set is
741 KB. `wasm-opt -Oz` was not tried, because Binaryen was not in this emsdk install.

Memory:
- 200 consecutive jobs in one Node process: RSS levels off at about 230 MB, so instances are freed and nothing leaks.
- **NVC allocates a 16 MB arena per design unit.** Native NVC reserves this address space lazily with `mmap`, but
  under wasm every arena is zeroed, real memory. NEORV32 runs out of the 2 GB cap during analysis
  (`posix_memalign` fails). `-M 4m` (or `-M 2m`) fixes it, and NEORV32 then analyses in under 1 s.

## 5. Problems found, and what phase 1 must do

1. **Upstream drift.** The nvc-wasm patch does not apply to NVC master (1.24-devel, `2e35844`, 2026-12-13): 15 of 154
   hunks fail, in 10 files, mostly the pointer-size changes in `src/jit/*`. Rebasing it takes care and needs NVC's
   regression suite to check. Plan: rebase in phase 1, run the 963-test regression subset under Node, and offer the
   `__EMSCRIPTEN__` guards upstream so the drift stops.
2. **`a or b and c` accepted.** Report this upstream (an LRM 9.1 violation). Until NVC rejects it, CodeLab can keep
   running its own parser first, which already rejects it, as a lint step.
3. **Arena size.** Make the wasm default `-M 4m`, or better, patch `object_arena_new` to grow lazily on
   `__EMSCRIPTEN__`, so that memory scales with the design instead of the number of units.
4. **One engine instance per job, compiled module reused.** This is required, not optional (§3). The prototype in
   `engine.mjs` and `browser/worker.mjs` already does it.
5. **Build environment.** Emscripten's zlib port downloads a GitHub archive URL that this sandbox's proxy refuses, and
   `EMCC_LOCAL_PORTS` no longer works for zlib in Emscripten 7. `build.sh` seeds the port cache from a git clone
   instead. CI on GitHub Actions should not hit this, but the workaround is harmless.

Not tested in the spike: Firefox and Safari, a phone, threads (pthreads build), FST output, multi-file projects with
user libraries, and NVC's own regression suite on our build. The nvc-wasm README reports 956/963 for that suite.

## 6. How to reproduce

```sh
spike/build.sh /tmp/whdl-build                         # emsdk + nvc-wasm + module variant + library pack
B=/tmp/whdl-build/nvc-wasm/build/wasm-nothreads M=/tmp/whdl-build/out/mod
CODELAB=../codelab NVC_NATIVE=nvc NVC_WASM=$B/bin/nvc NVC_WASM_LIB=$B/lib node spike/compare.js --json out.json
CODELAB=../codelab NVC_NATIVE=x node spike/compare.js --dump-cases cases.json
node spike/warm.mjs $M/nvc.mjs $M/libs-08.pack cases.json 3 --native nvc
node spike/browser-bench.mjs $M cases.json 3 --native nvc           # headless Chromium via Playwright
node --expose-gc spike/leak.mjs $M/nvc.mjs $M/libs-08.pack cases.json 200
NVC_OPTS="-M 4m" NEORV32=../neorv32 NVC_NATIVE=nvc NVC_WASM=$B/bin/nvc NVC_WASM_LIB=$B/lib spike/neorv32-bench.sh 160us
```

Raw results are in [`results/`](results/).
