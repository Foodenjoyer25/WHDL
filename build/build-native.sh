#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Foodenjoyer25
# WHDL: build a native NVC from the same patched tree as the wasm build, as the reference for tests/regress/run.mjs.
#
#   build/build-native.sh               # NVC from the third_party/nvc submodule, installed in _build/native/install
#   NVC_SRC=/path/to/nvc OUT=/tmp/w build/build-native.sh
#
# Needs: a C compiler, autoconf, automake, flex, bison, pkg-config, make, and the development files of zlib, libffi
# and libzstd (Debian/Ubuntu: zlib1g-dev libffi-dev libzstd-dev). Prints the path of the nvc binary on stdout, and
# everything else (progress, errors) on stderr.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
NVC_SRC="$(cd "${NVC_SRC:-$ROOT/third_party/nvc}" && pwd)"
OUT="$(mkdir -p "${OUT:-$ROOT/_build}" && cd "${OUT:-$ROOT/_build}" && pwd)"
JOBS="${JOBS:-$(nproc)}"
B="$OUT/native/build"
P="$OUT/native/install"

[ -f "$NVC_SRC/configure.ac" ] || { echo "error: no NVC sources in $NVC_SRC (git submodule update --init?)" >&2; exit 1; }
for PATCH in "$HERE"/patches/*.patch; do
  git -C "$NVC_SRC" apply --check --reverse "$PATCH" > /dev/null 2>&1 || git -C "$NVC_SRC" apply "$PATCH"
done
"$HERE/scripts/gen_wasm_symtab.sh" "$NVC_SRC" > /dev/null   # the patched build lists src/jit/wasm_symtab.c

if [ ! -f "$B/Makefile" ]; then
  (cd "$NVC_SRC" && autoreconf --force --install -I m4 > /dev/null 2>&1)
  mkdir -p "$B" && cd "$B"
  # the configuration of the wasm build, natively: interpreter only, no LLVM, no system C compiler at run time
  "$NVC_SRC/configure" --disable-llvm --without-system-cc --disable-lto --prefix="$P" \
    > "$OUT/native/configure.log" 2>&1 || { tail -20 "$OUT/native/configure.log" >&2; exit 1; }
fi
cd "$B"
make -j"$JOBS" > "$OUT/native/make.log" 2>&1 || { grep -E -B3 "error|Error" "$OUT/native/make.log" | head -40 >&2; exit 1; }
make install > "$OUT/native/install.log" 2>&1 || { tail -20 "$OUT/native/install.log" >&2; exit 1; }
"$P/bin/nvc" --version | head -1 >&2
echo "$P/bin/nvc"
