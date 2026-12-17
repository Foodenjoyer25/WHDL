// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * The NVC command lines of a job, built from the API's options. Internal to @whdl/client: the conformance tests
 * (tests/conformance/run.mjs) import it to run native NVC with exactly the arguments the engine gets.
 */
import { nvcTime } from './diagnostics.js';

const base = std => [`--std=${std}`, '--messages=compact'];

// Analysis steps: consecutive files of the same library are analysed together.
export function analysisSteps(std, files, relaxed) {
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

export function elabArgs(std, top, { generics = {}, arch } = {}) {
  if (!top || !/^[A-Za-z][A-Za-z0-9_.]*$/.test(top)) throw new Error(`invalid top-level name ${JSON.stringify(top)}`);
  const g = Object.entries(generics).map(([k, v]) => `-g${k}=${v}`);
  return [...base(std), '-e', ...g, arch ? `${top}-${arch}` : top];
}

export function runArgs(std, unit, o) {
  const a = [...base(std), '-r', unit];
  if (o.stopTime !== undefined && o.stopTime !== null) a.push(`--stop-time=${nvcTime(o.stopTime)}`);
  a.push(`--exit-severity=${o.exitSeverity || 'error'}`);
  const waves = o.waves === undefined ? 'vcd' : o.waves;
  if (waves) {
    a.push(`--wave=wave.${waves}`, `--format=${waves}`);
    for (const s of o.signals || []) a.push(`--include=${s}`);
    if (o.dumpArrays) a.push('--dump-arrays');
  }
  return { args: a, waves };
}

// Merge consecutive steps with the same global options into one NVC invocation ("-a f.vhd -e tb -r tb"): one
// WebAssembly instance instead of three. Steps with another --work stay separate.
export function chain(steps) {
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

/** The steps of simulate(): analyse every file, elaborate, run. `files` is a list of { name, library }. */
export function simulateSteps(std, files, o) {
  const steps = [...analysisSteps(std, files, o.relaxed), elabArgs(std, o.top, o)];
  const { args, waves } = runArgs(std, o.arch ? `${o.top}-${o.arch}` : o.top, o);
  steps.push(args);
  return { steps, waves };
}
