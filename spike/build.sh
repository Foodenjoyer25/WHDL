#!/usr/bin/env bash
# Phase 0 spike: reproducible nvc-wasm build (single-threaded) plus the ES-module variant used by engine.mjs.
#
#   spike/build.sh [work dir, default ./_build]
#
# Needs: git, node >= 22, python3, autoconf, automake, flex, bison, pkg-config, make, curl.
# Produces in <work>/out: nvc (CLI for Node, NODERAWFS), nvc.wasm, lib/ (standard libraries),
#                         mod/nvc.mjs + mod/nvc.wasm (ES module factory, in-memory FS), mod/libs-08.pack
set -euo pipefail

EMSDK_VERSION=7.0.5                                        # emcc version used for the spike
NVC_WASM_REPO=https://github.com/fpgator/nvc-wasm
NVC_WASM_COMMIT=99aec463ec154d2cec168042cf1e8c493d9ad826    # pins NVC 9fe33a7 (1.22-devel, 2026-05-23)
ZLIB_TAG=v1.4                                              # must match emscripten's zlib port version

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mkdir -p "${1:-_build}" && cd "${1:-_build}" && pwd)"
cd "$WORK"

# 1. emsdk
if [ ! -d emsdk ]; then git clone --depth 1 https://github.com/emscripten-core/emsdk.git; fi
(cd emsdk && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION") > emsdk.log
# shellcheck disable=SC1091
source emsdk/emsdk_env.sh > /dev/null

# 2. emscripten's zlib port downloads a GitHub archive; where that URL is blocked, seed the port cache from git.
PORTS="$(em-config CACHE)/ports"
if [ ! -f "$PORTS/zlib/.emscripten_url" ]; then
  rm -rf zlib-src && git clone --depth 1 --branch "$ZLIB_TAG" https://github.com/madler/zlib zlib-src
  mkdir -p "$PORTS/zlib" && rm -rf "$PORTS/zlib/zlib-${ZLIB_TAG#v}"
  cp -r zlib-src "$PORTS/zlib/zlib-${ZLIB_TAG#v}" && rm -rf "$PORTS/zlib/zlib-${ZLIB_TAG#v}/.git"
  echo "https://github.com/madler/zlib/archive/refs/tags/$ZLIB_TAG.tar.gz" > "$PORTS/zlib/.emscripten_url"
fi

# 3. nvc-wasm at the pinned commit, with its NVC submodule
if [ ! -d nvc-wasm ]; then
  git init -q nvc-wasm && git -C nvc-wasm remote add origin "$NVC_WASM_REPO"
fi
git -C nvc-wasm fetch -q --depth 1 origin "$NVC_WASM_COMMIT" && git -C nvc-wasm checkout -q FETCH_HEAD
git -C nvc-wasm submodule update -q --init --depth 1 3rdparty/nvc

# 4. single-threaded build (no SharedArrayBuffer, so no COOP/COEP headers needed in the browser)
(cd nvc-wasm && NVC_WASM_THREADS=0 ./build.sh) > build.log 2>&1
B="$WORK/nvc-wasm/build/wasm-nothreads"
mkdir -p out/mod
cp "$B/bin/nvc" "$B/bin/nvc.wasm" out/ && rm -rf out/lib && cp -r "$B/lib" out/lib

# 5. relink as an ES module factory: fresh instance per job, in-memory FS, web + worker + node
D="$WORK/nvc-wasm/build/wasm-deps"
(cd "$B" && emcc -O2 -sUSE_ZLIB=1 -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=4MB \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createNvc -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM=1 \
  -sENVIRONMENT=web,worker,node -sEXPORTED_RUNTIME_METHODS=callMain,FS,ENV \
  -rdynamic -o "$WORK/out/mod/nvc.mjs" src/nvc.o lib/libnvc.a lib/libthirdparty.a -L"$D/lib" -lffi -lzstd)

# 6. VHDL-2008 standard libraries packed into one file
node "$HERE/../build/pack-libs.mjs" "$WORK/out/lib" "$WORK/out/mod/libs-08.pack" std.08 ieee.08 nvc.08

echo "built in $WORK/out"
ls -la "$WORK/out" "$WORK/out/mod"
