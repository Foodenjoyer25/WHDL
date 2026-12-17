/*
 * Every diagnostic NVC gives for typical beginner mistakes (tests/fixtures/mistakes.mjs) has an entry in
 * @whdl/client/messages, in French and English.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createNodeEngine } from '../../packages/client/src/node.js';
import { explain, explainStatus } from '../../packages/client/src/messages.js';
import { cases, expected } from '../fixtures/mistakes.mjs';

const engine = createNodeEngine();
after(() => engine.terminate());

for (const [name, src, std = '2008', top = 'tb'] of cases) {
  test(name, async () => {
    const r = await engine.simulate({ files: { 'design.vhd': src }, top, std, stopTime: '1 us', timeoutMs: 5000 }).result;
    const [status, ids] = expected[name];
    assert.equal(r.status, status);
    const all = [...r.diagnostics, ...r.reports];
    assert.deepEqual(all.map(d => explain(d).id), ids, all.map(d => d.message).join('\n'));
    for (const d of r.diagnostics) {
      const fr = explain(d, { lang: 'fr' }), en = explain(d, { lang: 'en' });
      assert.ok(fr.id, `not in the catalogue: ${d.message}`);
      assert.notEqual(fr.message, d.message.replace(/^\(init\):\s*/, ''), 'untranslated');
      assert.doesNotMatch(fr.message, /undefined/);
      assert.equal(!fr.hint, !en.hint, 'hint in one language only');
    }
    assert.ok(explainStatus(r).message);
  });
}
