// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * Times are returned as numbers of femtoseconds (exact up to 2^53 fs, about 9 s of simulated time), as in CodeLab's
 * traces, with a readable string alongside.
 *
 * NVC's compact messages (--messages=compact), one per line:
 *
 *   tb.vhd:6:14: error: no visible declaration for UNDEFINED_SIG          analysis or elaboration
 *   tb.vhd:11:5: note: 12ns+0: hello 3                                     report/assert during the run
 *   fatal: cannot find unit WORK.NOSUCH in library WORK                     no location
 *   #run-summary now=30000000 deltas=0 next=35000000                         end of run (NVC_RUN_SUMMARY)
 */

const SEVERITIES = ['note', 'warning', 'error', 'failure', 'fatal'];
const LINE = /^(?:(.+?):(\d+):(\d+): )?(note|warning|error|failure|fatal|debug): (.*)$/;
const AT = /^(\d+)(fs|ps|ns|us|ms|sec|s|min|hr)\+(\d+): ([\s\S]*)$/;
const UNIT_FS = { fs: 1n, ps: 1000n, ns: 10n ** 6n, us: 10n ** 9n, ms: 10n ** 12n, sec: 10n ** 15n, s: 10n ** 15n,
  min: 60n * 10n ** 15n, hr: 3600n * 10n ** 15n };

/** Time in femtoseconds from "12 ns", "12ns", "1.5 us" or a number of fs. Returns a BigInt. */
export function timeToFs(t) {
  if (typeof t === 'bigint') return t;
  if (typeof t === 'number') return BigInt(Math.round(t));
  const m = /^\s*(\d+(?:\.\d+)?)\s*(fs|ps|ns|us|ms|sec|s|min|hr)\s*$/i.exec(String(t));
  if (!m) throw new Error(`invalid time ${JSON.stringify(t)} (expected e.g. "100 ns")`);
  const unit = UNIT_FS[m[2].toLowerCase()];
  const [int, frac = ''] = m[1].split('.');
  const scale = 10n ** BigInt(frac.length);
  const fs = (BigInt(int + frac) * unit) / scale;
  if ((BigInt(int + frac) * unit) % scale !== 0n) throw new Error(`time ${t} is finer than 1 fs`);
  return fs;
}

/**
 * "1.5 us" -> "1500ns", the form NVC's --stop-time accepts. NVC reads the number as a 32-bit unsigned integer, so
 * the largest unit that keeps it exact is used.
 */
export function nvcTime(t) {
  const fs = timeToFs(t);
  if (fs < 0n) throw new Error(`negative time ${t}`);
  for (const u of ['sec', 'ms', 'us', 'ns', 'ps', 'fs']) {
    const k = UNIT_FS[u];
    if (fs % k === 0n && fs / k <= 0xffffffffn) return `${fs / k}${u}`;
  }
  throw new Error(`time ${t} cannot be given to NVC exactly (too large for its unit)`);
}

/** Shortest exact rendering: 12000000n -> "12 ns". */
export function formatFs(fs) {
  fs = BigInt(fs);
  if (fs === 0n) return '0 fs';
  for (const [u, k] of [['sec', UNIT_FS.sec], ['ms', UNIT_FS.ms], ['us', UNIT_FS.us], ['ns', UNIT_FS.ns], ['ps', UNIT_FS.ps]])
    if (fs % k === 0n) return `${fs / k} ${u}`;
  return `${fs} fs`;
}

/**
 * Rounded, for people: 6473740000000n -> "6.47 ms", 588620000000n -> "589 us", 0 -> "0 fs". The largest unit that
 * keeps the number at 1 or more, with `digits` significant digits (default 3) and no trailing zeros.
 */
export function formatFsShort(fs, digits = 3) {
  const n = Number(BigInt(fs));
  if (n === 0) return '0 fs';
  const units = [['fs', 1], ['ps', 1e3], ['ns', 1e6], ['us', 1e9], ['ms', 1e12], ['sec', 1e15]];
  let i = units.length - 1;
  while (i > 0 && Math.abs(n) < units[i][1]) i--;
  let v = Number((n / units[i][1]).toPrecision(digits));
  if (Math.abs(v) >= 1000 && i < units.length - 1) v = Number((n / units[++i][1]).toPrecision(digits));   // 999.6 us -> 1 ms
  const text = Math.abs(v) >= 10 ** digits ? String(Math.round(v)) : String(v);
  return `${text} ${units[i][0]}`;
}

/**
 * Parse one stderr line. Returns
 *   { kind: 'diagnostic', severity, message, file, line, col }
 *   { kind: 'report', severity, message, file, line, col, time, timeFs, delta }    (a message with a sim time)
 *   { kind: 'summary', nowFs, deltas, nextFs }                                       (#run-summary; nextFs null if idle)
 *   { kind: 'progress', nowFs }                                                      (#run-progress, during a run)
 *   null for anything else
 */
export function parseLine(text) {
  if (text.startsWith('#run-summary ')) {
    const f = Object.fromEntries(text.slice(13).trim().split(/\s+/).map(kv => kv.split('=')));
    return { kind: 'summary', nowFs: Number(f.now), deltas: Number(f.deltas), nextFs: f.next === 'none' ? null : Number(f.next) };
  }
  if (text.startsWith('#run-progress ')) return { kind: 'progress', nowFs: Number(text.slice(14).trim().replace(/^now=/, '')) };
  const m = LINE.exec(text);
  if (!m) return null;
  const d = {
    kind: 'diagnostic',
    severity: m[4] === 'debug' ? 'note' : m[4],
    message: m[5],
    file: m[1] || null,
    line: m[2] ? Number(m[2]) : 0,
    col: m[3] ? Number(m[3]) : 0
  };
  const at = AT.exec(d.message);
  if (at) {
    const fs = BigInt(at[1]) * UNIT_FS[at[2]];
    return { ...d, kind: 'report', message: at[4], time: formatFs(fs), timeFs: Number(fs), delta: Number(at[3]) };
  }
  return d;
}

/** All diagnostics in a log (lines without the compact form are skipped). */
export function parseDiagnostics(lines) {
  const out = [];
  for (const l of Array.isArray(lines) ? lines : String(lines).split('\n')) {
    const p = parseLine(l);
    if (p && p.kind !== 'summary') out.push(p);
  }
  return out;
}

export const isError = d => d.severity === 'error' || d.severity === 'failure' || d.severity === 'fatal';
export { SEVERITIES };
