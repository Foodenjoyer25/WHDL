#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Foodenjoyer25
# WHDL: build NVC for WebAssembly (single-threaded, interpreter only).
#
#   build/build.sh                      # NVC from the third_party/nvc submodule, output in _build/
#   NVC_SRC=/path/to/nvc OUT=/tmp/w build/build.sh
#
# Needs: git, node >= 22, python3, autoconf, automake, flex, bison, pkg-config, make, curl.
# Uses the active emsdk if emcc is on PATH, otherwise installs EMSDK_VERSION into $OUT/emsdk.
#
# Output in $OUT/dist:
#   nvc, nvc.wasm           CLI for Node (NODERAWFS): node nvc -L lib --std=2008 -a x.vhd -e top -r
#   lib/                    compiled standard libraries (std, ieee, nvc for 1993 / 2008 / 2019)
#   mod/nvc.mjs, nvc.wasm   ES module factory (in-memory FS) for browsers, workers and Node
#   mod/libs-{93,08,19}.pack  the libraries of one standard, packed into one file
set -euo pipefail

EMSDK_VERSION="${EMSDK_VERSION:-7.0.5}"
ZLIB_TAG=v1.4                     # must match emscripten's zlib port version
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
NVC_SRC="$(cd "${NVC_SRC:-$ROOT/third_party/nvc}" && pwd)"
OUT="$(mkdir -p "${OUT:-$ROOT/_build}" && cd "${OUT:-$ROOT/_build}" && pwd)"
JOBS="${JOBS:-$(nproc)}"

step() { echo "[$1] $2"; }

# 1. toolchain
if ! command -v emcc > /dev/null 2>&1; then
  step 1 "installing emsdk $EMSDK_VERSION"
  [ -d "$OUT/emsdk" ] || git clone -q --depth 1 https://github.com/emscripten-core/emsdk.git "$OUT/emsdk"
  (cd "$OUT/emsdk" && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION") > "$OUT/emsdk.log"
  # shellcheck disable=SC1091
  source "$OUT/emsdk/emsdk_env.sh" > /dev/null
else
  step 1 "using $(emcc --version | head -1)"
fi

# 2. emscripten's zlib port fetches a GitHub archive URL; where that is blocked, seed the port cache from git.
# Run emcc once first: its first-run sanity check can clear the cache, which would drop the seeded port.
emcc --check > /dev/null 2>&1 || true
PORTS="$(em-config CACHE)/ports"
if [ ! -f "$PORTS/zlib/.emscripten_url" ]; then
  step 2 "seeding emscripten zlib port from git"
  rm -rf "$OUT/zlib-src" && git clone -q --depth 1 --branch "$ZLIB_TAG" https://github.com/madler/zlib "$OUT/zlib-src"
  mkdir -p "$PORTS/zlib" && rm -rf "$PORTS/zlib/zlib-${ZLIB_TAG#v}"
  cp -r "$OUT/zlib-src" "$PORTS/zlib/zlib-${ZLIB_TAG#v}" && rm -rf "$PORTS/zlib/zlib-${ZLIB_TAG#v}/.git"
  echo "https://github.com/madler/zlib/archive/refs/tags/$ZLIB_TAG.tar.gz" > "$PORTS/zlib/.emscripten_url"
else
  step 2 "zlib port ready"
fi

# 3. patch NVC (idempotent): every build/patches/*.patch, in name order
[ -f "$NVC_SRC/configure.ac" ] || { echo "error: no NVC sources in $NVC_SRC (git submodule update --init?)" >&2; exit 1; }
for PATCH in "$HERE"/patches/*.patch; do
  if git -C "$NVC_SRC" apply --check --reverse "$PATCH" > /dev/null 2>&1; then
    step 3 "$(basename "$PATCH") already applied"
  else
    step 3 "applying $(basename "$PATCH")"
    git -C "$NVC_SRC" apply "$PATCH"
  fi
done
"$HERE/scripts/gen_wasm_symtab.sh" "$NVC_SRC" > /dev/null

# 4. wasm dependencies: real libzstd, stub libffi
step 4 "dependencies"
PREFIX="$OUT/deps" WORK="$OUT/deps-src" "$HERE/scripts/build_deps.sh" > "$OUT/deps.log" 2>&1 || { tail "$OUT/deps.log"; exit 1; }

# 5. configure, again whenever the compiler or the flags change (a tree configured with another emcc would mix two
#    Emscripten caches). -ffile-prefix-map keeps checkout paths out of nvc.wasm, so builds are reproducible.
B="$OUT/nvc"
CFLAGS_NVC="-O2 -sUSE_ZLIB=1 -ffile-prefix-map=$NVC_SRC=nvc"
CONFIG_KEY="$(command -v emcc) $(emcc -dumpversion) $CFLAGS_NVC"
if [ -f "$B/Makefile" ] && [ "$(cat "$B/.whdl-config" 2> /dev/null)" != "$CONFIG_KEY" ]; then
  step 5 "compiler or flags changed, reconfiguring"
  rm -rf "$B"
fi
if [ ! -f "$B/Makefile" ]; then
  step 5 "configuring NVC for wasm32-emscripten"
  (cd "$NVC_SRC" && autoreconf --force --install -I m4 > /dev/null 2>&1)
  mkdir -p "$B" && cd "$B"
  D="$OUT/deps"
  # Non-empty PTHREAD_* make AX_PTHREAD accept Emscripten's pthread stubs instead of adding -pthread.
  # The default 64 KB stack is too small for deeply recursive designs; 4 MB is enough.
  # Everything is passed as an argument, not through the environment: if make later re-runs configure by itself
  # (config.status --recheck, after autoreconf touched the sources), only arguments are kept.
  emconfigure "$NVC_SRC/configure" \
    --disable-llvm --without-system-cc --disable-lto \
    --host=wasm32-unknown-emscripten \
    PTHREAD_CFLAGS="-DNVC_WASM_NO_THREADS" PTHREAD_LIBS=" " \
    zlib_CFLAGS="-sUSE_ZLIB=1" zlib_LIBS="-sUSE_ZLIB=1" \
    libffi_CFLAGS="-I$D/include" libffi_LIBS="-L$D/lib -lffi" \
    libzstd_CFLAGS="-I$D/include" libzstd_LIBS="-L$D/lib -lzstd" \
    ac_cv_func_fpurge=no ac_cv_func_gettid=no ac_cv_func_tcgetwinsize=no \
    CFLAGS="$CFLAGS_NVC" \
    LDFLAGS="-sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=4MB -sNODERAWFS=1 -sEXIT_RUNTIME=1" \
    > "$OUT/configure.log" 2>&1 || { tail -20 "$OUT/configure.log"; exit 1; }
  echo "$CONFIG_KEY" > "$B/.whdl-config"
else
  step 5 "already configured"
fi

# 6. build the compiler in parallel, then the standard libraries serially: under NODERAWFS flock() is a no-op,
#    so parallel library builds corrupt the work library _index files
step 6 "building nvc.wasm and the standard libraries"
cd "$B"
echo '{ "type": "commonjs" }' > package.json   # bin/nvc builds the libraries: it is CommonJS (see step 7)
# If autoreconf touched the sources (another build of the same checkout, e.g. in Docker), let make re-run configure
# now, so that its output does not end up in BUILT_SOURCES below.
make -s Makefile > "$OUT/recheck.log" 2>&1 || { tail "$OUT/recheck.log"; exit 1; }
printf 'print-built-sources:\n\t@echo $(BUILT_SOURCES)\n' > "$OUT/print-built-sources.mk"
BUILT_SOURCES=$(make -s -f Makefile -f "$OUT/print-built-sources.mk" print-built-sources | tail -1)
# shellcheck disable=SC2086
emmake make -j"$JOBS" $BUILT_SOURCES bin/nvc > "$OUT/make.log" 2>&1 || { grep -E "error|Error" "$OUT/make.log" | head -30; exit 1; }
emmake make -j1 >> "$OUT/make.log" 2>&1 || { tail -30 "$OUT/make.log"; exit 1; }

# 7. CLI and libraries
DIST="$OUT/dist"
rm -rf "$DIST" && mkdir -p "$DIST/mod"
cp bin/nvc bin/nvc.wasm "$DIST/"
# the CLI is CommonJS without a file extension: say so, whatever package.json is above it (the repository's is ESM)
echo '{ "type": "commonjs" }' > "$DIST/package.json"
mkdir -p "$DIST/lib"
for d in lib/*/; do d=${d%/}; [ -f "$d/_index" ] && cp -r "$d" "$DIST/lib/"; done

# 8. ES module factory: fresh instance per job, in-memory FS, web + worker + node
step 7 "linking the ES module variant"
D="$OUT/deps"
emcc -O2 -sUSE_ZLIB=1 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=4MB -sSTACK_OVERFLOW_CHECK=2 \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createNvc -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM=1 \
  -sENVIRONMENT=web,worker,node -sEXPORTED_RUNTIME_METHODS=callMain,FS,ENV \
  -rdynamic -o "$DIST/mod/nvc.mjs" src/nvc.o lib/libnvc.a lib/libthirdparty.a -L"$D/lib" -lffi -lzstd

# 9. library packs, one per standard
node "$HERE/pack-libs.mjs" "$DIST/lib" "$DIST/mod/libs-93.pack" std ieee nvc
node "$HERE/pack-libs.mjs" "$DIST/lib" "$DIST/mod/libs-08.pack" std.08 ieee.08 nvc.08
node "$HERE/pack-libs.mjs" "$DIST/lib" "$DIST/mod/libs-19.pack" std.19 ieee.19 nvc.19

# 10. what this build is made of (read by packages/engine/scripts/stage.mjs)
PATCH_SUMS=$(cd "$HERE/patches" && sha256sum ./*.patch | sed 's#  \./#=#' | paste -sd, -)
printf '{"nvc":"%s","emscripten":"%s","patches":"%s"}\n' \
  "$(git -C "$NVC_SRC" rev-parse HEAD)" "$(emcc -dumpversion)" "$PATCH_SUMS" > "$DIST/mod/build.json"

echo "built: $DIST  (NVC $(git -C "$NVC_SRC" rev-parse --short HEAD))"

# 11. the engine package serves these files
node "$ROOT/packages/engine/scripts/stage.mjs" "$DIST"
