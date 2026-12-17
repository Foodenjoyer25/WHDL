# Building NVC for WebAssembly

```sh
git submodule update --init third_party/nvc
build/build.sh                          # output in _build/dist (about 1.5 min with emsdk installed)
```

`build.sh` uses the active emsdk if `emcc` is on `PATH`. Otherwise it installs Emscripten 7.0.5 into `_build/emsdk`.
It also needs git, node ≥ 22, python3, autoconf, automake, flex, bison, pkg-config, make and curl.
`NVC_SRC=/other/nvc OUT=/tmp/x build/build.sh` builds another NVC checkout. The build tree is configured again
whenever the compiler or the flags change.

### In Docker

`build/Dockerfile` pins the whole toolchain: Ubuntu 24.04 by digest, the emsdk repository by commit and
Emscripten 7.0.5, with the Emscripten cache already warmed (system libraries and the zlib port).

```sh
docker build -t whdl-build build/
docker run --rm -v "$PWD":/src whdl-build build/build.sh
```

Behind a TLS-intercepting proxy, give the proxy's CA as a build secret and the proxy as a build argument (`docker
build --network host --secret id=extra_ca,src=ca.crt --build-arg https_proxy=...`); the CA is not stored in the image.
`build.sh` itself downloads zstd and libffi, so the same goes for `docker run`: mount the CA at
`/run/secrets/extra_ca` and run `with-ca build/build.sh`.

The build is reproducible: `-ffile-prefix-map` keeps the checkout path out of the binary, and `build.sh` on the host
and in the image produce byte-identical `nvc.wasm`, `nvc.mjs` and library packs.

Output in `_build/dist`:

| Path | What |
|---|---|
| `nvc`, `nvc.wasm` | CLI for Node (`NODERAWFS`): `node nvc -L lib --std=2008 -a x.vhd -e top -r` |
| `lib/` | standard libraries (`std`, `ieee`, `nvc` for 1993, 2008 and 2019) |
| `mod/nvc.mjs`, `mod/nvc.wasm` | ES module factory with an in-memory FS, for browsers, workers and Node (driven by [`packages/engine`](../packages/)) |
| `mod/libs-{93,08,19}.pack` | the libraries of one standard in one file |
| `mod/build.json` | the NVC commit, the Emscripten version and the patch checksums |

The last step copies `mod/` to `packages/engine/dist/` and writes its `manifest.json` (sizes, checksums and a build
id the browser cache is keyed on).

The module has a 4 MB stack and is linked with `-sSTACK_OVERFLOW_CHECK=2`. NVC's interpreter recurses for each VHDL
subprogram call; in Node the 4 MB run out at about 14,000 nested calls (a browser worker's JavaScript stack runs out
first, at about 2,000). The stack sits above the static data, so without the check an overflow wrote over that data
before trapping. With it, the run aborts with `stack overflow`, which the engine reports as such. The check costs no
measurable time.

NVC is built single-threaded and interpreter-only (`--disable-llvm --without-system-cc`), so no `SharedArrayBuffer`
or COOP/COEP headers are needed. `build.sh` applies every `patches/*.patch`, in name order, to the submodule in
place; the submodule is marked `ignore = dirty`, so the applied patches do not show in `git status`. All six patches
apply cleanly, in name order, to a fresh checkout of `2e35844`. Each touches its own files, except the two VCD patches,
which change different functions of `src/rt/wave.c`, and `whdl-run-progress.patch`, which changes `model_run` in
`src/rt/model.c` after `nvc-wasm.patch`. The others can be regenerated with
`git -C third_party/nvc diff -- <its files>`. Only `nvc-wasm.patch` is specific to WebAssembly:

| Patch | Files | For |
|---|---|---|
| `nvc-wasm.patch` | 29 files, mostly in `src/jit` and `src/rt` | WebAssembly |
| `vcd-no-signals.patch` | `src/rt/wave.c` | upstream bug: `--format=vcd` on a design without signals |
| `vcd-port-alias.patch` | `src/rt/wave.c` | upstream bug: a port bound to part of a signal dumped as the whole signal |
| `vhdl-mixed-logical-ops.patch` | `src/parse.c`, `test/test_parse.c`, `test/parse/logical_mix.vhd` | upstream bug: `a or b and c` |
| `whdl-run-progress.patch` | `src/rt/model.c` | embedders: the simulation time during a run |
| `whdl-run-summary.patch` | `src/nvc.c` | embedders: how a run ended |

## The patches

### nvc-wasm.patch

`patches/nvc-wasm.patch` is the nvc-wasm patch ([fpgator/nvc-wasm](https://github.com/fpgator/nvc-wasm) `99aec46`,
written against NVC `9fe33a7`, 1.22-devel), **rebased on NVC `2e35844` (1.24-devel, 2026-12-13)**. It touches 29 files
(+242 −177) and does six things:
- **No dynamic loading.** It stubs `dlopen`/`dlsym` (internal symbols come from a generated `wasm_symtab.c`), fails
  cleanly when a plugin or foreign library is loaded, and skips the native code generation paths.
- **Pointers in `jit_scalar_t`.** On wasm32 a pointer is 4 bytes, so storing one in the 8-byte `jit_scalar_t` through
  `.pointer` leaves the upper half as garbage. Every store goes through `.integer = (uintptr_t)p` instead.
- **Layouts.** Pointer slots in uarray headers, signal references and resolution records are 8 bytes
  (`JIT_SLOT_SIZE`), and records are aligned to 8, matching the C structures and `irgen_align_of`.
- **Function signatures.** INTERNAL runtime functions must have exactly the `(jit_scalar_t *, tlab_t *)` type,
  because wasm traps on mismatched indirect calls.
- **Memory.** `nvc_memalign` uses `posix_memalign`, `nvc_memprotect` does nothing for read-only pages,
  `__builtin___clear_cache` is skipped, and the signal-based stop-the-world in `thread.c` is disabled.
- **Object arenas** (new in WHDL, `object.c`). NVC gives each design unit a 16 MB arena and, when the unit is done,
  unmaps the unused tail. On wasm `nvc_munmap` is `free()`, which must not be given an interior pointer, so the tail
  was never released: analysing a design with a few hundred units ran out of the 2 GB heap. The patch now shrinks
  the block in place with dlmalloc's `realloc_in_place`. NEORV32 analysis peaks at 283 MB instead of failing at
  2.1 GB, without the `-M 4m` workaround the spike needed.

What changed in the rebase (15 of 154 hunks no longer applied):

| Hunk | Outcome |
|---|---|
| INTERNAL signature fixes in `rt/assert.c`, `rt/simpkg.c`, `rt/standard.c` | **dropped**: upstream already has the two-argument signatures. All 25 functions that the VHDL libraries call as `INTERNAL` were checked. |
| `spread_nibble` moved out of the SSE-only block (`jit-intrin.c`) | **dropped**: upstream moved it; the patch's copy would have been a duplicate |
| `code_emit_trampoline` guard (`jit-code.c`) | ported; upstream added a PPC64 variant, now included in the guard |
| `dlopen` stub in `ffi_load_dll` (`jit-ffi.c`) | ported; upstream added plugin search paths before it |
| record and signal layout alignment (`jit-layout.c`, 3 hunks) | ported; upstream split the constant-bounds signal case in two |
| `.pointer` stores (`jit-exits.c` vec4 ops, `jit-intrin.c`, `vhpi-model.c`) | ported, plus 2 new stores in upstream's vec4 code |
| `nvc_memprotect` (`util.c`) | ported |
| **new**: `.pointer` store in `rt/ename.c` (Verilog external names, new upstream code) | added |

To rebase again: apply with `git apply --reject`, port the `.rej` hunks, then
`grep -rn "\.pointer\s*=" src/jit src/rt src/vhpi` must find nothing. Next, check that every `"INTERNAL _x"` function
in `lib/` has the `(jit_scalar_t *args, tlab_t *tlab)` signature. Then run the tests below.

### vhdl-mixed-logical-ops.patch

VHDL does not let different logical operators share an expression without parentheses (`a or b and c` is
illegal; `a and b and c` and `(a or b) and c` are fine). NVC accepted it and evaluated left to right, while GHDL
rejects it. The patch makes `parse.c` report
`logical operators "or" and "and" cannot be mixed without parentheses`, and adds `test/parse/logical_mix.vhd` with a
unit test in `test/test_parse.c`. NVC's unit tests pass natively (all 23 suites). It is a parser fix that is not
specific to wasm, and a candidate for upstream.

### vcd-no-signals.patch

NVC writes a VCD by dumping FST to a temporary file and converting it at the end. When the design has no signals
to dump, the FST file has no variables, cannot be read back, and the run ends with
`fatal: fstReaderOpen failed for temporary FST file` (native NVC too). The patch writes an empty VCD instead.

### vcd-port-alias.patch

A port bound to an outer signal is dumped as an alias of it: the same VCD id. NVC did this for every such port, even
one bound to an element or a slice (`port map (a => v(0))`), so the 1-bit port appeared with the whole vector's width
and values (native NVC too; GHDL dumps the port itself). The patch keeps the alias only when the port is the whole
signal, and otherwise leaves the port out of the VCD. Found by the conformance tests (`adder_generate`).

### whdl-run-summary.patch

With `NVC_RUN_SUMMARY` set in the environment, `nvc -r` prints one line to stderr when the run ends:
`#run-summary now=<fs> deltas=<n> next=<fs or none>`, the final simulation time and the next pending event.
NVC prints nothing at the end of a run otherwise, so a client cannot tell a run that reached its stop time from
one that ran out of events, nor when it ended. `@whdl/client` sets the variable and parses the line. Without it,
NVC's output is unchanged.

### whdl-run-progress.patch

With the same variable set, `nvc -r` also prints `#run-progress now=<fs>` to stderr about four times a second while
the run goes on (the wall clock is read every 64 cycles; a run shorter than a quarter of a second prints none).
`@whdl/client` turns it into `progress` events, so an application can show how far a long simulation has got.
The check costs nothing measurable: 20 ms of a 100 MHz clock (4 million cycles, five progress lines) took 1.39–1.59 s
with it and 1.38–1.43 s without, in the wasm CLI.

## Tests

`tests/regress/run.mjs` runs NVC's own regression tests on the wasm CLI and on a native NVC built from the same
patched tree by `build/build-native.sh` (`configure --disable-llvm --without-system-cc --disable-lto`, installed in
`_build/native/install`), and compares exit status and output. The selection is every test whose flags are only
`normal`, `gold`, `fail`, `2008`, `2019` or `stop`:

```sh
build/build-native.sh            # prints the path of the native nvc
node tests/regress/run.mjs --nvc-src third_party/nvc --native _build/native/install/bin/nvc --wasm _build/dist \
  --baseline tests/regress/results/regress-2e35844.json [--json out.json]
```

With `--baseline`, the run fails unless it matches the committed results: the same tests, the same set of tests that
differ from native, and no gold file newly failing. After an NVC update, run it with `--json` and commit the result as
`tests/regress/results/regress-<short commit>.json`; CI looks for the file named after the pinned commit.

Result for `2e35844` with all six patches ([results/regress-2e35844.json](../tests/regress/results/regress-2e35844.json)):

| | |
|---|---|
| tests | 1002 |
| identical to native (output and exit status) | **995** |
| gold files matched (native / wasm) | 182 / 182 |
| differ | 7, all expected: `stdenv2`–`stdenv6` and `issue1381` call STD.ENV-2019 functions through libffi (not available in wasm); `assert6` prints a pointer value |

The same 7 tests differ on the nvc-wasm build of `9fe33a7`. Other checks (2026-12-16, before the last two patches, which do not change these designs' output):

| Check | Result |
|---|---|
| 55 CodeLab cases (`spike/compare.js`), Node | **55/55** identical to native NVC, **55/55** to GHDL (`logic_mix` now rejected by both) |
| same cases in a Chromium worker (`spike/browser-bench.mjs`) | 55/55 VCDs identical to native; warm median 42 ms per case, first case 177 ms |
| 200 jobs in one process (`spike/leak.mjs`) | RSS flat at 150–205 MB |
| NEORV32 to 160 µs (`spike/neorv32-bench.sh`), default options | log and CPU traces identical to native; analyse 0.49 s, elaborate 0.53 s, run 12.2 s (native 10.6 s) |

The engine and client have their own tests: see [packages/README.md](../packages/README.md#tests).

### CI

`.github/workflows/ci.yml` runs on every push and pull request, in three jobs:

| Job | What it does |
|---|---|
| `build` | builds the image from `build/Dockerfile` (layers cached in the GitHub Actions cache) and runs `build/build.sh` in it. The output is cached under the NVC commit and a hash of the Dockerfile, the build scripts and the patches, so a change elsewhere skips the build. The build id goes to the job summary. Uploads `whdl-engine-dist` (`packages/engine/dist`) and `nvc-wasm-cli` (`_build/dist`) as artifacts |
| `test` | `npm ci`, then `test:unit`, `test:node`, `test:types`, Playwright's Chromium and `test:web`, then `scripts/export.mjs` (all standards, and 2008 alone). The CodeLab comparison in `test:node` is skipped: CI has no CodeLab checkout |
| `conformance` | GHDL from Ubuntu, `build/build-native.sh`, Playwright's Chromium, then `tests/conformance/run.mjs` with all four engines ([tests/conformance](../tests/conformance/README.md)). Uploads the results as `conformance-results` |
| `regress` | `build/build-native.sh`, then `tests/regress/run.mjs --baseline` against `tests/regress/results/regress-<NVC commit>.json`. Uploads the results as `regress-results` |

## Provenance and licence

`patches/nvc-wasm.patch` modifies NVC, and `scripts/` comes from nvc-wasm. Both are **GPL-3.0**, so everything in this
directory, and every `nvc.wasm` built from it, is GPL-3.0 (text in [`LICENSE`](../LICENSE)). Credit: NVC by Nick Gasson; nvc-wasm by UnsignedChad and
fpgator; earlier work by Zhukov Georgiy (nvc_wasm). WHDL's own files are Copyright (C) 2026 Foodenjoyer25; the root
[`COPYRIGHT`](../COPYRIGHT) lists who wrote what. The compiled VHDL libraries (`libs-*.pack`) are NVC's, under the
Apache License 2.0 ([`LICENSE-APACHE-2.0`](../LICENSE-APACHE-2.0), also in `packages/engine/` and in every export).
