/*
 * @whdl/client: the typed API over the WHDL worker (see index.d.ts for the types).
 *
 *   import { createEngine } from '@whdl/client';
 *   const engine = createEngine({ worker: () => new Worker(workerUrl, { type: 'module' }), onProgress });
 *   const a = await engine.analyze([{ name: 'tb.vhd', text }]);           // { ok, diagnostics, log, ms }
 *   const e = await engine.elaborate('tb', { generics: { N: 8 } });
 *   const run = engine.run('tb', { stopTime: '1 us' });
 *   for await (const ev of run) { ... }                                     // report / stdout / stderr / waves / done
 *   const r = await run.result;                                              // { status, endFs, reports, waves, ... }
 *
 * One worker runs one job at a time; jobs queue. The worker is started on first use, and again after a timeout or
 * abort(), reusing the compiled WebAssembly module, so a restart costs a few milliseconds and no download.
 *
 * The work libraries (the result of analyze and elaborate) are kept here, in the page, and sent with every job,
 * so they survive a worker restart. They belong to one VHDL standard: analysing with another starts afresh.
 */
import { parseLine, nvcTime, timeToFs, formatFs, isError } from './diagnostics.js';

export { parseLine, parseDiagnostics, timeToFs, formatFs, isError } from './diagnostics.js';
export { parseVcd, toTrace, valueAt } from './vcd.js';

const STANDARDS = ['1993', '2002', '2008', '2019'];
const DEFAULTS = { std: '2008', timeoutMs: 60000, maxLines: 10000 };

export class AbortError extends Error {
  constructor(message = 'aborted') { super(message); this.name = 'AbortError'; }
}
export class TimeoutError extends Error {
  constructor(ms) { super(`timed out after ${ms} ms`); this.name = 'TimeoutError'; }
}

export function createEngine(options = {}) {
  if (typeof options.worker !== 'function') throw new TypeError('createEngine needs options.worker: () => Worker');
  const opts = { ...DEFAULTS, ...options };
  let worker = null;          // current worker-like object
  let booting = null;         // Promise<info> while init runs
  let info = null;            // { version, build, standards, ms }
  let module = null;          // compiled WebAssembly.Module, kept across restarts
  let nextId = 1;
  const pending = new Map();  // id -> { resolve, reject, onLine }
  let queue = Promise.resolve();
  let generation = 0;         // bumped by abort(): queued jobs of an older generation are cancelled
  let current = null;         // the job running in the worker: { kill(reason) }

  // Session state: work libraries and what was elaborated.
  let session = { std: null, libs: {}, elaborated: null };

  function progress(p) {
    if (opts.onProgress) try { opts.onProgress(p); } catch { /* the caller's problem */ }
  }

  function onMessage(m) {
    if (m.type === 'progress') return progress({ file: m.file, loaded: m.loaded, total: m.total, cached: m.cached });
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === 'line') return p.onLine && p.onLine(m.stream, m.text);
    pending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message));
    else p.resolve(m);
  }

  function kill(reason) {
    if (!worker) return;
    try { worker.terminate(); } catch { /* already gone */ }
    worker = null;
    booting = null;
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
  }

  function request(msg, onLine, transfer) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onLine });
      worker.postMessage({ ...msg, id }, transfer || []);
    });
  }

  function boot() {
    if (booting) return booting;
    worker = opts.worker();
    const w = worker;
    const handler = e => { if (w === worker) onMessage(e && 'data' in e ? e.data : e); };
    if (typeof w.addEventListener === 'function') {
      w.addEventListener('message', handler);
      w.addEventListener('error', e => { if (w === worker) kill(new Error(`worker failed: ${(e && e.message) || e}`)); });
    } else {
      w.onmessage = handler;
      w.onerror = e => { if (w === worker) kill(new Error(`worker failed: ${(e && e.message) || e}`)); };
    }
    booting = request({ type: 'init', base: opts.base, module: module || undefined }).then(m => {
      if (m.module) module = m.module;
      info = { version: m.version, build: m.build, standards: m.standards, ms: m.ms };
      return info;
    });
    booting.catch(() => kill(new Error('init failed')));
    return booting;
  }

  /*
   * Queue a job. It runs when the jobs before it are done; abort() cancels it if it has not finished.
   * Resolves with the worker's result, or rejects with AbortError / TimeoutError.
   */
  function enqueue(job, { timeoutMs = opts.timeoutMs, onLine } = {}) {
    const gen = generation;
    const run = async () => {
      if (gen !== generation) throw new AbortError();
      await boot();
      if (gen !== generation) throw new AbortError();
      let timer = null;
      const killed = new Promise((_, reject) => {
        current = { kill: reason => { kill(reason); reject(reason); } };
        if (timeoutMs > 0 && Number.isFinite(timeoutMs))
          timer = setTimeout(() => current && current.kill(new TimeoutError(timeoutMs)), timeoutMs);
      });
      try {
        return await Promise.race([request({ type: 'job', maxLines: opts.maxLines, ...job }, onLine), killed]);
      } finally {
        clearTimeout(timer);
        current = null;
      }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  const sourcesOf = files => (Array.isArray(files) ? files : Object.entries(files).map(([name, text]) => ({ name, text })));

  function stdOf(std) {
    std = String(std || session.std || opts.std);
    std = { 93: '1993', '02': '2002', '08': '2008', 19: '2019' }[std] || std;
    if (!STANDARDS.includes(std)) throw new Error(`unknown VHDL standard ${std} (expected ${STANDARDS.join(', ')})`);
    return std;
  }

  const base = std => [`--std=${std}`, '--messages=compact'];

  // Analysis steps: consecutive files of the same library are analysed together.
  function analysisSteps(std, files, relaxed) {
    const steps = [];
    let lib = null, names = [];
    const flush = () => {
      if (names.length) steps.push([...base(std), ...(lib && lib !== 'work' ? [`--work=${lib}`] : []), '-a',
        ...(relaxed ? ['--relaxed'] : []), ...names]);
      names = [];
    };
    for (const f of files) {
      const l = (f.library || 'work').toLowerCase();
      if (!/^[a-z][a-z0-9_]*$/.test(l)) throw new Error(`invalid library name ${f.library}`);
      if (l !== lib) { flush(); lib = l; }
      names.push(f.name);
    }
    flush();
    return steps;
  }

  function elabArgs(std, top, { generics = {}, arch } = {}) {
    if (!top || !/^[A-Za-z][A-Za-z0-9_.]*$/.test(top)) throw new Error(`invalid top-level name ${JSON.stringify(top)}`);
    const g = Object.entries(generics).map(([k, v]) => `-g${k}=${v}`);
    return [...base(std), '-e', ...g, arch ? `${top}-${arch}` : top];
  }

  function runArgs(std, unit, o) {
    const a = [...base(std), '-r', unit];
    if (o.stopTime !== undefined && o.stopTime !== null) a.push(`--stop-time=${nvcTime(o.stopTime)}`);
    a.push(`--exit-severity=${o.exitSeverity || 'error'}`);
    const waves = o.waves === undefined ? 'vcd' : o.waves;
    if (waves) {
      a.push(`--wave=wave.${waves}`, `--format=${waves}`);
      for (const s of o.signals || []) a.push(`--include=${s}`);
    }
    return { args: a, waves };
  }

  // Collect a job's output lines into diagnostics and a log.
  function collector() {
    const c = { log: [], diagnostics: [] };
    c.onLine = (stream, text) => {
      c.log.push(text);
      if (stream === 'stderr') { const d = parseLine(text); if (d && d.kind !== 'summary') c.diagnostics.push(d); }
    };
    return c;
  }

  async function analyze(files, { std, relaxed = false, timeoutMs } = {}) {
    std = stdOf(std);
    const list = sourcesOf(files);
    if (session.std !== std) session = { std, libs: {}, elaborated: null };
    const c = collector();
    const t0 = Date.now();
    const r = await enqueue({
      std, files: { ...session.libs, ...Object.fromEntries(list.map(f => [f.name, f.text])) },
      steps: analysisSteps(std, list, relaxed)
    }, { timeoutMs, onLine: c.onLine });
    session.libs = r.files;
    session.elaborated = null;
    return { ok: r.code === 0 && !c.diagnostics.some(isError), diagnostics: c.diagnostics, log: c.log, ms: Date.now() - t0 };
  }

  async function elaborate(top, { generics, arch, timeoutMs } = {}) {
    const std = stdOf();
    const c = collector();
    const t0 = Date.now();
    const r = await enqueue({ std, files: session.libs, steps: [elabArgs(std, top, { generics, arch })] },
      { timeoutMs, onLine: c.onLine });
    const ok = r.code === 0;
    if (ok) { session.libs = r.files; session.elaborated = { top, arch, key: JSON.stringify([top, arch, generics || {}]) }; }
    return { ok, diagnostics: c.diagnostics, log: c.log, ms: Date.now() - t0 };
  }

  /*
   * A run: an async iterable of events, plus `result`. Elaborates first unless `top` (with the same generics and
   * architecture) is what the last elaborate() produced.
   */
  function run(top, o = {}) {
    const std = stdOf(o.std);
    const reuse = session.elaborated && session.elaborated.top === top && !o.generics && !o.arch;
    const unit = reuse && session.elaborated.arch ? `${top}-${session.elaborated.arch}` : (o.arch ? `${top}-${o.arch}` : top);
    const steps = reuse ? [] : [elabArgs(std, top, o)];
    const { args, waves } = runArgs(std, unit, o);
    steps.push(args);
    return startRun({ std, files: session.libs, steps, waves, stopTime: o.stopTime, timeoutMs: o.timeoutMs, onEvent: o.onEvent });
  }

  /* Analyse, elaborate and run in one job, from scratch. The session libraries are left as they were. */
  function simulate(o) {
    const std = stdOf(o.std || opts.std);
    const list = sourcesOf(o.files);
    const steps = [...analysisSteps(std, list, o.relaxed), elabArgs(std, o.top, o)];
    const { args, waves } = runArgs(std, o.arch ? `${o.top}-${o.arch}` : o.top, o);
    steps.push(args);
    return startRun({ std, files: Object.fromEntries(list.map(f => [f.name, f.text])), steps, waves,
      stopTime: o.stopTime, timeoutMs: o.timeoutMs, onEvent: o.onEvent });
  }

  function startRun({ std, files, steps, waves, stopTime, timeoutMs, onEvent }) {
    const events = [];
    const waiters = [];
    let finished = false;
    const emit = ev => {
      events.push(ev);
      if (onEvent) try { onEvent(ev); } catch { /* ignore */ }
      while (waiters.length) waiters.shift()();
    };
    const out = { reports: [], diagnostics: [], stdout: [], log: [], summary: null };
    const onLine = (stream, text) => {
      if (stream === 'stdout') { out.stdout.push(text); out.log.push(text); return emit({ kind: 'stdout', text }); }
      const p = parseLine(text);
      if (p && p.kind === 'summary') { out.summary = p; return; }
      out.log.push(text);
      if (!p) return emit({ kind: 'stderr', text });
      if (p.kind === 'report') { out.reports.push(p); return emit(p); }
      out.diagnostics.push(p);
      return emit(p);
    };
    const stopFs = stopTime === undefined || stopTime === null ? null : Number(timeToFs(stopTime));
    const t0 = Date.now();
    const result = enqueue({ std, files, steps: chain(steps), outputs: waves ? [`wave.${waves}`] : [], env: { NVC_RUN_SUMMARY: '1' } },
      { timeoutMs, onLine })
      .then(r => {
        const s = out.summary;
        const simulated = s !== null;
        let status;
        if (!simulated) status = 'error';                                // analysis or elaboration failed
        else if (r.code !== 0) status = 'failure';
        else if (s.nextFs !== null && stopFs !== null && s.nextFs > stopFs) status = 'stopped';
        else status = 'finished';
        const data = waves && r.files[`wave.${waves}`];
        const res = finish({ status, code: r.code, summary: s, dropped: r.dropped });
        if (data) {
          res.waves = { format: waves, data };
          emit({ kind: 'waves', format: waves, data });
        }
        return res;
      }, e => {
        if (e instanceof TimeoutError) return finish({ status: 'timeout', code: null, summary: out.summary });
        if (e instanceof AbortError) return finish({ status: 'aborted', code: null, summary: out.summary });
        throw e;
      })
      .then(res => { emit({ kind: 'done', ...pickDone(res) }); finished = true; return res; },
        e => { finished = true; emit({ kind: 'error', message: e.message }); throw e; });

    function finish({ status, code, summary, dropped = 0 }) {
      const lastReport = out.reports.length ? out.reports[out.reports.length - 1].timeFs : 0;
      const endFs = summary ? summary.nowFs : lastReport;
      return {
        ok: status === 'finished' || status === 'stopped',
        status, code,
        endFs, endTime: formatFs(BigInt(endFs)),
        nextFs: summary ? summary.nextFs : null,
        reports: out.reports, diagnostics: out.diagnostics, stdout: out.stdout, log: out.log,
        droppedLines: dropped,
        waves: null,
        ms: Date.now() - t0
      };
    }

    return {
      result,
      [Symbol.asyncIterator]() {
        let i = 0;
        return {
          next: async () => {
            for (;;) {
              if (i < events.length) return { value: events[i++], done: false };
              if (finished) return { value: undefined, done: true };
              await new Promise(r => waiters.push(r));
            }
          }
        };
      }
    };
  }

  return {
    /* Start the worker now (download, compile) instead of on the first job. Resolves with the engine's info. */
    ready: () => boot(),
    analyze,
    elaborate,
    run,
    simulate,
    /* Stop the running job and drop the queued ones; the next call starts a new worker. */
    abort(reason) {
      generation++;
      const err = new AbortError(reason);
      if (current) current.kill(err); else kill(err);
    },
    /* Forget the work libraries. */
    reset() { session = { std: null, libs: {}, elaborated: null }; },
    get info() { return info; },
    get libraries() { return Object.keys(session.libs); },
    terminate() { generation++; kill(new AbortError('terminated')); }
  };
}

// Merge consecutive steps with the same global options into one NVC invocation ("-a f.vhd -e tb -r tb"): one
// WebAssembly instance instead of three. Steps with another --work stay separate.
function chain(steps) {
  const split = s => { const i = s.findIndex(a => a === '-a' || a === '-e' || a === '-r'); return [s.slice(0, i), s.slice(i)]; };
  const out = [];
  for (const s of steps) {
    const [g, cmds] = split(s);
    const last = out[out.length - 1];
    if (last && JSON.stringify(last.g) === JSON.stringify(g)) last.cmds.push(...cmds);
    else out.push({ g, cmds: [...cmds] });
  }
  return out.map(x => [...x.g, ...x.cmds]);
}

function pickDone(r) {
  return { status: r.status, code: r.code, endFs: r.endFs, endTime: r.endTime, nextFs: r.nextFs };
}
