// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * Loads the engine files over HTTP for the browser worker.
 *
 * - manifest.json (always revalidated) names the build and gives each file's size, so progress can be reported
 *   in uncompressed bytes even when the server compresses.
 * - Files are kept in the Cache API under "<cachePrefix>-<build>": a second visit loads nothing from the network,
 *   and a new build gets a new cache (older ones are deleted).
 * - nvc.wasm is compiled while it streams in (WebAssembly.compileStreaming).
 * Without a manifest, or where the Cache API is unavailable (insecure origins), files are fetched normally.
 */

export function createFetchLoader(base, { cachePrefix = 'whdl-engine' } = {}) {
  base = new URL(base);
  let manifestP = null;
  const manifest = () => (manifestP ??= fetch(new URL('manifest.json', base), { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null));

  let cacheP = null;
  const openCache = async () => {
    const m = await manifest();
    if (!m || !m.build || typeof caches === 'undefined') return null;
    return (cacheP ??= (async () => {
      const name = `${cachePrefix}-${m.build}`;
      try {
        for (const old of await caches.keys())
          if (old.startsWith(cachePrefix + '-') && old !== name) await caches.delete(old);
        return await caches.open(name);
      } catch {
        return null;   // e.g. storage disabled
      }
    })());
  };

  async function get(file, onProgress) {
    const url = new URL(file, base);
    const m = await manifest();
    const cache = await openCache();
    let response = cache ? await cache.match(url).catch(() => undefined) : undefined;
    const fromCache = !!response;
    if (!response) {
      response = await fetch(url);
      if (!response.ok) throw new Error(`cannot load ${url.href} (HTTP ${response.status})`);
      if (cache) cache.put(url, response.clone()).catch(() => {});
    }
    const known = m && m.files && m.files[file] && m.files[file].size;
    const length = response.headers.get('content-encoding') ? null : Number(response.headers.get('content-length')) || null;
    const total = known || length;
    if (!onProgress || !response.body) return response;
    onProgress(file, 0, total, fromCache);
    let loaded = 0;
    const counter = new TransformStream({
      transform(chunk, ctl) {
        loaded += chunk.byteLength;
        onProgress(file, loaded, total, fromCache);
        ctl.enqueue(chunk);
      }
    });
    return new Response(response.body.pipeThrough(counter), { headers: response.headers });
  }

  return {
    manifest,
    async loadModule(onProgress) {
      const r = await get('nvc.wasm', onProgress);
      if (WebAssembly.compileStreaming) {
        const headers = new Headers(r.headers);
        headers.set('content-type', 'application/wasm');
        return WebAssembly.compileStreaming(new Response(r.body, { headers }));
      }
      return WebAssembly.compile(await r.arrayBuffer());
    },
    async loadFactory() {
      return (await import(new URL('nvc.mjs', base).href)).default;
    },
    async loadLibs(std, onProgress) {
      const r = await get(`libs-${std.slice(2)}.pack`, onProgress);
      return new Uint8Array(await r.arrayBuffer());
    }
  };
}
