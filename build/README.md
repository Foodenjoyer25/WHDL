# Building NVC for WebAssembly

```sh
git submodule update --init third_party/nvc
build/build.sh                          # output in _build/dist (about 1.5 min with emsdk installed)
```

`build.sh` uses the active emsdk if `emcc` is on `PATH`. Otherwise it installs Emscripten 7.0.5 into `_build/emsdk`.
It also needs git, node ≥ 22, python3, autoconf, automake, flex, bison, pkg-config, make and curl.
`NVC_SRC=/other/nvc OUT=/tmp/x build/build.sh` builds another NVC checkout.

Output in `_build/dist`:

| Path | What |
|---|---|
| `nvc`, `nvc.wasm` | CLI for Node (`NODERAWFS`): `node nvc -L lib --std=2008 -a x.vhd -e top -r` |
| `lib/` | standard libraries (`std`, `ieee`, `nvc` for 1993, 2008 and 2019) |
| `mod/nvc.mjs`, `mod/nvc.wasm` | ES module factory with an in-memory FS, for browsers, workers and Node (see `spike/engine.mjs`) |
| `mod/libs-{93,08,19}.pack` | the libraries of one standard in one file |

NVC is built single-threaded and interpreter-only (`--disable-llvm --without-system-cc`), so no `SharedArrayBuffer`
or COOP/COEP headers are needed. `build.sh` applies `patches/nvc-wasm.patch` to the submodule in place; the
submodule is marked `ignore = dirty`, so the applied patch does not show in `git status`.

## The patch

`patches/nvc-wasm.patch` is the nvc-wasm patch ([fpgator/nvc-wasm](https://github.com/fpgator/nvc-wasm) `99aec46`,
written against NVC `9fe33a7`, 1.22-devel), **rebased on NVC `2e35844` (1.24-devel, 2026-12-13)**. It touches 28 files
(+228 −176) and does five things:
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

## Tests

`tests/regress/run.mjs` runs NVC's own regression tests on the wasm CLI and on a native NVC built from the same
commit (`../configure --disable-llvm --disable-lto`), and compares exit status and output. The selection is every
test whose flags are only `normal`, `gold`, `fail`, `2008`, `2019` or `stop`:

```sh
node tests/regress/run.mjs --nvc-src third_party/nvc --native /path/to/native/nvc --wasm _build/dist --json out.json
```

Result for `2e35844` ([results/regress-2e35844.json](../tests/regress/results/regress-2e35844.json)):

| | |
|---|---|
| tests | 1002 |
| identical to native (output and exit status) | **995** |
| gold files matched (native / wasm) | 182 / 182 |
| differ | 7, all expected: `stdenv2`–`stdenv6` and `issue1381` call STD.ENV-2019 functions through libffi (not available in wasm); `assert6` prints a pointer value |

The same 7 tests differ on the nvc-wasm build of `9fe33a7`. Also on `2e35844`: the 55 CodeLab cases are identical to
native NVC (and 54/55 to GHDL, see `spike/REPORT.md`), both in Node and in a Chromium worker, and NEORV32 runs to 160 µs
with the same messages as native NVC (13.8 s, against 11.6 s native).

## Provenance and licence

`patches/nvc-wasm.patch` modifies NVC, and `scripts/` comes from nvc-wasm. Both are **GPL-3.0**, so everything in this
directory, and every `nvc.wasm` built from it, is GPL-3.0. Credit: NVC by Nick Gasson; nvc-wasm by UnsignedChad and
fpgator; earlier work by Zhukov Georgiy (nvc_wasm).
