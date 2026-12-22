#!/usr/bin/env node
/*
 * Browser test of examples/minimal in headless Chromium (Playwright): engine loads in a worker, the counter
 * testbench runs, errors are reported and link to their line, Stop recovers from a runaway simulation, VHDL-1993
 * libraries load.
 *
 *   node tests/web/demo.test.mjs [--screenshot out.png]          (after build/build.sh)
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const shot = (i => i >= 0 ? args.splice(i, 2)[1] : null)(args.indexOf('--screenshot'));
const { createServer } = await import(path.join(root, 'examples/serve.mjs'));

const server = createServer().listen(0);
const url = `http://127.0.0.1:${server.address().port}/examples/minimal/`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
let failures = 0;

async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failures++; console.log(`FAIL ${name}\n     ${e.message.split('\n').join('\n     ')}`); }
}
const status = () => page.textContent('#status');
const out = () => page.textContent('#out');
const waitStatus = (re, timeout = 30000) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('status').textContent), re.source, { timeout });

await page.goto(url);

await check('engine loads in a worker', async () => {
  await waitStatus(/ready in/);
  assert.match(await status(), /^nvc \S+ ready in \d+ ms\.$/);
});

await check('counter testbench runs', async () => {
  await page.click('#run');
  await waitStatus(/^(Finished|Stopped|Failed|Did not run)/);
  assert.match(await status(), /^Finished at 56 ns in \d+ ms\.$/);
  const o = await out();
  for (let i = 1; i <= 5; i++) assert.ok(o.includes(`[${6 + 10 * i} ns] line 46: note: count = ${i}`), `missing count = ${i} in:\n${o}`);
  assert.ok(o.includes('done'));
  assert.ok(!o.includes('\x1b'), 'terminal escape codes in the output');
  assert.equal(await page.isVisible('#vcd'), true, 'VCD link not shown');
});

if (shot) await page.screenshot({ path: shot, fullPage: true });

const counter = await page.inputValue('#src');

await check('analysis errors are reported and link to their line', async () => {
  await page.fill('#src', counter.replace('count <= count + 1;', 'count <= count + 1 or rst and clk;'));
  await page.click('#run');
  await waitStatus(/^(Finished|Stopped|Failed|Did not run)/);
  assert.match(await status(), /^Did not run: 1 error\(s\)/);
  assert.match(await out(), /line 18: error: logical operators "or" and "and" cannot be mixed without parentheses/);
  assert.match(await out(), /hint: VHDL gives or and and no precedence over each other/);
  await page.click('#out a.loc');
  const sel = await page.evaluate(() => { const t = document.getElementById('src'); return t.value.slice(t.selectionStart, t.selectionEnd); });
  assert.match(sel, /count <= count \+ 1 or rst and clk;/);
});

await check('the language menu switches the page, the messages and the hints to French and back', async () => {
  assert.equal(await page.inputValue('#lang'), 'en');
  await page.selectOption('#lang', 'fr');
  assert.equal(await page.textContent('#run'), 'Lancer');
  assert.equal(await page.getAttribute('html', 'lang'), 'fr');
  // the output of the last run is redrawn in French, without running again
  assert.match(await status(), /^Non lancé : 1 erreur\(s\) en \d+ ms\.$/);
  const o = await out();
  assert.match(o, /ligne 18 : erreur : les opérateurs or et and ne peuvent pas être mélangés sans parenthèses/);
  assert.match(o, /conseil : VHDL ne donne pas de priorité entre or et and/);
  // a run in French; a report's own text is not translated
  await page.fill('#src', counter);
  await page.click('#run');
  await waitStatus(/^(Terminé|Arrêté|Échec|Non lancé)/);
  assert.match(await status(), /^Terminé à 56 ns en \d+ ms\.$/);
  assert.match(await out(), /\[16 ns\] ligne 46 : note : count = 1/);
  // the choice survives a reload
  await page.reload();
  await waitStatus(/prêt en/);
  assert.equal(await page.inputValue('#lang'), 'fr');
  await page.selectOption('#lang', 'en');
  assert.equal(await page.textContent('#run'), 'Run');
  assert.match(await status(), /ready in/);
});

await check('Stop ends a runaway simulation and the engine restarts', async () => {
  await page.fill('#src', counter.replace('std.env.finish;', 'wait;'));
  await page.fill('#stop', '1000 sec');
  await page.click('#run');
  await page.waitForTimeout(1500);
  assert.match(await status(), /^Running… \d+(\.\d+)? (fs|ps|ns|us|ms|sec)$/);   // the simulation time, live
  await page.click('#stopBtn');
  await waitStatus(/ready in/);
  await page.fill('#stop', '200 ns');
  await page.fill('#src', counter);
  await page.click('#run');
  await waitStatus(/^(Finished|Stopped|Failed|Did not run)/);
  assert.match(await status(), /^Finished at 56 ns/);
});

await check('VHDL-1993 libraries load', async () => {
  await page.selectOption('#std', '1993');
  await page.fill('#src', counter.replace('std.env.finish;', 'wait;'));
  await page.click('#run');
  await waitStatus(/^(Finished|Stopped|Failed|Did not run)/);
  assert.match(await status(), /^Stopped at 200 ns \(stop time reached\)/);
  assert.match(await out(), /count = 5/);
});

await check('a browser set to French still opens the page in English', async () => {
  const ctx = await browser.newContext({ locale: 'fr-FR' });
  const fr = await ctx.newPage();
  fr.on('pageerror', e => errors.push(e.message));
  await fr.goto(url);
  assert.equal(await fr.evaluate(() => navigator.language), 'fr-FR');
  assert.equal(await fr.inputValue('#lang'), 'en');
  assert.equal(await fr.getAttribute('html', 'lang'), 'en');
  assert.equal(await fr.textContent('#run'), 'Run');
  await ctx.close();
});

await check('no page errors', async () => assert.deepEqual(errors, []));

await browser.close();
server.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
