import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explain, explainStatus, severityLabel, MESSAGE_IDS } from '../../packages/client/src/messages.js';

const err = message => ({ message, severity: 'error' });

test('ids are unique', () => {
  assert.equal(new Set(MESSAGE_IDS).size, MESSAGE_IDS.length);
});

test('undeclared name, with the package that declares it', () => {
  const x = explain(err('no visible declaration for TO_UNSIGNED'), { lang: 'fr' });
  assert.equal(x.id, 'undeclared');
  assert.equal(x.message, '« to_unsigned » n\'est pas déclaré');
  assert.match(x.hint, /ieee\.numeric_std/);
  assert.equal(x.severity, 'erreur');
  const y = explain(err('no visible declaration for EN'));
  assert.doesNotMatch(y.hint, /ieee/);
});

test('English by default: NVC\'s text with a hint', () => {
  const x = explain(err('type of value INTEGER does not match type of target STD_LOGIC_VECTOR'));
  assert.deepEqual(explain(err('type of value INTEGER does not match type of target STD_LOGIC_VECTOR'), { lang: 'en' }), x);
  assert.equal(x.id, 'type-mismatch');
  assert.equal(x.message, 'type of value INTEGER does not match type of target STD_LOGIC_VECTOR');
  assert.match(x.hint, /to_unsigned/);
  assert.equal(x.severity, 'error');
});

test('(init) prefix is dropped', () => {
  const x = explain({ message: '(init): unresolved signal S has multiple sources', severity: 'fatal' }, { lang: 'en' });
  assert.equal(x.id, 'multiple-sources');
  assert.equal(x.message, 'unresolved signal S has multiple sources');
});

test('parse errors name the construct and the likely cause', () => {
  const x = explain(err('unexpected begin while parsing signal declaration, expecting one of := or ;'), { lang: 'fr' });
  assert.equal(x.message, '« begin » inattendu dans une déclaration de signal ; attendu : := ou ;');
  assert.match(x.hint, /« ; »/);
  assert.match(explain(err('unexpected in while parsing signal declaration, expecting identifier'), { lang: 'fr' }).hint, /mot réservé/);
  assert.equal(explain(err('unexpected identifier while parsing if statement, expecting one of ** or then'), { lang: 'fr' }).message,
    'identifiant inattendu dans une instruction if ; attendu : ** ou then');
});

test('mixed logical operators (WHDL\'s own error)', () => {
  const x = explain(err('logical operators "or" and "and" cannot be mixed without parentheses'));
  assert.equal(x.id, 'mixed-logical');
  assert.match(x.hint, /a or \(b and c\)/);
});

test('singular and plural', () => {
  assert.match(explain(err('length of value 1 does not match length of target 4 for signal V'), { lang: 'fr' }).message, /^la valeur a 1 élément,/);
  assert.match(explain(err('length of value 6 does not match length of target 4'), { lang: 'fr' }).message, /^la valeur a 6 éléments, la cible en a 4$/);
});

test('NVC\'s spelling of sensitivity', () => {
  assert.equal(explain(err('wait statement not allowed in process with sensitvity list')).id, 'wait-in-sensitivity');
  assert.equal(explain(err('wait statement not allowed in process with sensitivity list')).id, 'wait-in-sensitivity');
});

test('runtime ids need a fatal severity', () => {
  assert.equal(explain({ message: 'division by zero', severity: 'fatal' }).id, 'division-by-zero');
  assert.equal(explain({ message: 'division by zero', severity: 'note' }).id, null);
});

test('unknown text passes through', () => {
  const x = explain({ message: 'count = 5', severity: 'note' });
  assert.deepEqual(x, { id: null, message: 'count = 5', hint: null, severity: 'note' });
  assert.throws(() => explain(err('x'), { lang: 'de' }), /unknown language/);
});

test('statuses', () => {
  assert.equal(explainStatus({ status: 'finished', endTime: '1 us' }, { lang: 'fr' }).message, 'Simulation terminée à 1 us.');
  assert.equal(explainStatus({ status: 'error', endTime: null }, { lang: 'en' }).message, 'The design could not be compiled.');
  for (const status of ['finished', 'stopped', 'failure', 'error', 'timeout', 'aborted'])
    for (const lang of ['fr', 'en']) assert.ok(explainStatus({ status, endTime: '0 fs' }, { lang }).message);
  assert.equal(severityLabel('warning', 'fr'), 'avertissement');
  assert.equal(severityLabel('fatal', 'en'), 'fatal error');
  assert.equal(severityLabel('warning'), 'warning');
  assert.equal(explainStatus({ status: 'finished', endTime: '1 us' }).message, 'Simulation finished at 1 us.');
});
