// Compile-only check of @whdl/client's declarations: tsc -p tests/types (never run).
import { createEngine, parseVcd, toTrace, valueAt, AbortError, type RunEvent, type RunResult } from '../../packages/client/src/index.js';
import { createNodeEngine } from '../../packages/client/src/node.js';

declare const workerUrl: URL;
declare function makeWorker(url: URL): { postMessage(m: unknown, t?: Transferable[]): void; terminate(): void; onmessage: ((e: any) => void) | null };

export async function browser() {
  const engine = createEngine({
    worker: () => makeWorker(workerUrl),
    std: '2008',
    onProgress: p => console.log(p.file, p.loaded, p.total ?? '?', p.cached)
  });
  const info = await engine.ready();
  const v: string = info.version;
  const a = await engine.analyze([{ name: 'tb.vhd', text: '', library: 'work' }], { relaxed: true });
  if (!a.ok) for (const d of a.diagnostics) console.log(`${d.file}:${d.line}:${d.col}: ${d.severity}: ${d.message}`);
  await engine.elaborate('tb', { generics: { N: 8, NAME: '"x"', EN: true }, arch: 'sim' });
  const run = engine.run('tb', { stopTime: '1 us', waves: 'vcd', signals: ['tb.*'], onEvent: (e: RunEvent) => void e });
  for await (const ev of run) {
    if (ev.kind === 'report') console.log(ev.time, ev.timeFs, ev.severity, ev.message);
    else if (ev.kind === 'waves') console.log(ev.data.byteLength);
    else if (ev.kind === 'done') console.log(ev.status, ev.endTime);
  }
  const r: RunResult = await run.result;
  if (r.waves && r.waves.format === 'vcd') {
    const vcd = parseVcd(new TextDecoder().decode(r.waves.data));
    const trace = toTrace(vcd, { end: r.endFs, depth: 1 });
    const q = trace.signals.find(s => s.name === 'q');
    if (q) console.log(valueAt(q.changes, 15e6));
  }
  engine.abort('stop');
  engine.reset();
  return v;
}

export async function node() {
  const engine = createNodeEngine({ timeoutMs: 5000 });
  try {
    const r = await engine.simulate({ files: { 'tb.vhd': '' }, top: 'tb', stopTime: 1000 }).result;
    const s: 'finished' | 'stopped' | 'failure' | 'error' | 'timeout' | 'aborted' = r.status;
    return s;
  } catch (e) {
    if (e instanceof AbortError) return 'aborted';
    throw e;
  }
}

// messages
import { explain, explainStatus, severityLabel, MESSAGE_IDS } from '@whdl/client/messages';
const ex = explain({ message: 'no visible declaration for EN', severity: 'error' }, { lang: 'fr' });
const exId: string | null = ex.id;
const exHint: string | null = ex.hint;
const st: string = explainStatus({ status: 'timeout', endTime: '0 fs' }).message;
const lbl: string = severityLabel('fatal', 'en');
const ids: string[] = MESSAGE_IDS;
void exId; void exHint; void st; void lbl; void ids;
