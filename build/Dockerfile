# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Foodenjoyer25
# Toolchain image for build/build.sh: Ubuntu 24.04 + emsdk, both pinned.
#
#   docker build -t whdl-build build/
#   docker run --rm -v "$PWD":/src -w /src whdl-build build/build.sh
#
# The image holds only the toolchain; the sources (with the third_party/nvc
# submodule checked out) are mounted at run time and the output lands in
# _build/ as usual. Behind a TLS-intercepting proxy, pass its CA as a build
# secret and the proxy as build args, e.g.
#
#   docker build --network host --secret id=extra_ca,src=/path/ca.crt \
#     --build-arg https_proxy="$https_proxy" -t whdl-build build/
#
# The CA is only used during the RUN steps below and is not stored in the image.

ARG BASE=ubuntu:24.04@sha256:b70dd3c4c01054b2d52f59986b17a9b070612a0a8eee1bc8a8dde885bd120e18
FROM ${BASE}

# emsdk repository commit and the SDK release it installs
ARG EMSDK_COMMIT=99c1928d46a29232be300eb18ebe8b3a8069b414
ARG EMSDK_VERSION=7.0.5
# must match the version of emscripten's zlib port (tools/ports/zlib.py)
ARG ZLIB_TAG=v1.4

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      autoconf automake bison ca-certificates curl flex git make pkg-config \
      python3 xz-utils \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'

# with-ca CMD...: run CMD trusting the optional extra_ca build secret as well
RUN printf '%s\n' '#!/bin/sh' \
      'if [ -s /run/secrets/extra_ca ]; then' \
      '  cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/ca.pem' \
      '  export SSL_CERT_FILE=/tmp/ca.pem GIT_SSL_CAINFO=/tmp/ca.pem CURL_CA_BUNDLE=/tmp/ca.pem NODE_EXTRA_CA_CERTS=/tmp/ca.pem' \
      'fi' \
      '"$@"; rc=$?; rm -f /tmp/ca.pem; exit $rc' > /usr/local/bin/with-ca \
 && chmod +x /usr/local/bin/with-ca

RUN --mount=type=secret,id=extra_ca with-ca sh -ec '\
      git clone -q https://github.com/emscripten-core/emsdk.git /emsdk; \
      git -C /emsdk checkout -q "$EMSDK_COMMIT"; \
      cd /emsdk && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION"; \
      rm -rf /emsdk/downloads/*'

ENV EMSDK=/emsdk \
    PATH=/emsdk:/emsdk/upstream/emscripten:$PATH

# Node for build/pack-libs.mjs and the tests: the one emsdk ships.
# Then warm the cache: first-run sanity check, and the zlib port seeded from
# git (emscripten fetches a GitHub archive URL that some proxies refuse).
RUN --mount=type=secret,id=extra_ca with-ca sh -ec '\
      ln -s /emsdk/node/*/bin/node /usr/local/bin/node; \
      node --version; emcc --check; \
      PORTS="$(em-config CACHE)/ports"; \
      git clone -q --depth 1 --branch "$ZLIB_TAG" https://github.com/madler/zlib /tmp/zlib; \
      mkdir -p "$PORTS/zlib"; rm -rf /tmp/zlib/.git; mv /tmp/zlib "$PORTS/zlib/zlib-${ZLIB_TAG#v}"; \
      echo "https://github.com/madler/zlib/archive/refs/tags/$ZLIB_TAG.tar.gz" > "$PORTS/zlib/.emscripten_url"; \
      embuilder build zlib libc libclang_rt.builtins libc++ libc++abi libdlmalloc libstubs'

WORKDIR /src
