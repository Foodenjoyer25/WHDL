/*
 * CodeLab's VHDL cases, simulated by WHDL (through @whdl/client and toTrace) and by CodeLab's own JavaScript
 * simulator: the top-level traces must be identical. Needs a CodeLab checkout: CODELAB=/path (default ../codelab).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createNodeEngine, toTrace } from '../../packages/client/src/node.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const codelab = path.resolve(process.env.CODELAB || path.join(root, '../codelab'));
const have = fs.existsSync(path.join(codelab, 'public/js/vhdl-sim.js'));

test('CodeLab cases: WHDL traces = CodeLab simulator traces', { skip: !have && `no CodeLab checkout at ${codelab}` }, async () => {
  const dump = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'whdl-cases-')), 'cases.json');
  const r = spawnSync(process.execPath, [path.join(root, 'spike/compare.js'), '--dump-cases', dump],
    { env: { ...process.env, CODELAB: codelab, NVC_NATIVE: 'unused' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const cases = JSON.parse(fs.readFileSync(dump, 'utf8'));
  const S = createRequire(import.meta.url)(path.join(codelab, 'public/js/vhdl-sim.js'));
  const engine = createNodeEngine();
  let compared = 0;
  const diffs = [];
  for (const c of cases) {
    const js = S.simulate(c.src, { top: c.top, stopTime: c.stop });
    if (!js.trace) continue;   // outside the JS simulator's subset
    const res = await engine.simulate({ files: { 'all.vhd': c.src }, top: c.top, stopTime: c.stop, relaxed: true }).result;
    assert.ok(res.waves, `${c.name}: no waves (${res.status})`);
    const tr = toTrace(new TextDecoder().decode(res.waves.data), { end: res.endFs });
    compared++;
    for (const s of js.trace.signals) {
      const w = tr.signals.find(x => x.name.toLowerCase() === s.name.toLowerCase());
      if (!w) diffs.push(`${c.name}: ${s.name} missing`);
      else if (JSON.stringify(s.changes) !== JSON.stringify(w.changes)) diffs.push(`${c.name}: ${s.name} differs`);
    }
  }
  engine.terminate();
  assert.ok(compared >= 50, `only ${compared} cases compared`);
  assert.deepEqual(diffs, []);
});
