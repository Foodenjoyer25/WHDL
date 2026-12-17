// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
/*
 * VCD as NVC writes it, parsed into signals with change lists, and turned into CodeLab's trace format.
 *
 * NVC's VCD: $scope vhdl_architecture / vhdl_record / ...; one "$attrbegin misc 02 <VHDL type> ..." before each
 * $var; std_logic and bit as "logic" (values U X 0 1 Z W L H -, U written in lower case), integer as 32-bit two's
 * complement, real as "r<number>", enumerations, booleans, characters and times as strings ("sidle", "strue",
 * "s\'a\'", "s3\040NS", with octal escapes). Ports of an instance that are bound to an outer signal share its id.
 *
 * Values are normalised as CodeLab's simulator shows them: '1', 'X', '0101' for logic vectors, '-3' for integers,
 * 'idle' / 'true' for enumerations, 'a' for characters, '3 ns' for times.
 */
import { formatFs } from './diagnostics.js';

const SCALE = { fs: 1, ps: 1e3, ns: 1e6, us: 1e9, ms: 1e12, s: 1e15 };

/**
 * parseVcd(text) -> { timescaleFs, end, signals: [{ id, name, path, scope, vcdType, width, range, type, kind,
 *                                                  changes: [[timeFs, value], ...] }] }
 * path: "dut.y" relative to the top scope; scope: the full list of scope names; end: the last time stamp (fs).
 */
export function parseVcd(text) {
  const lines = String(text).split('\n');
  let i = 0, timescaleFs = 1, pendingType = null;
  const scope = [];
  const signals = [];
  const byId = new Map();   // id -> { changes, width, vcdType, type }

  // header
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    if (l.startsWith('$timescale')) {
      let body = l.slice(10);
      while (!body.includes('$end') && i + 1 < lines.length) body += ' ' + lines[++i];
      const m = /(\d+)\s*(fs|ps|ns|us|ms|s)\b/.exec(body);
      if (m) timescaleFs = Number(m[1]) * SCALE[m[2]];
    } else if (l.startsWith('$attrbegin')) {
      const p = l.split(/\s+/);
      if (p[1] === 'misc' && p[2] === '02') pendingType = p[3];
    } else if (l.startsWith('$scope')) {
      scope.push(l.split(/\s+/)[2]);
    } else if (l.startsWith('$upscope')) {
      scope.pop();
    } else if (l.startsWith('$var')) {
      const p = l.replace(/\s*\$end\s*$/, '').split(/\s+/);
      const vcdType = p[1], width = Number(p[2]), id = p[3];
      const ref = p.slice(4).join('');
      const rm = /^(.*?)(\[(-?\d+)(?::(-?\d+))?\])?$/.exec(ref);
      const name = rm[1];
      const range = rm[2] ? { left: Number(rm[3]), right: rm[4] !== undefined ? Number(rm[4]) : Number(rm[3]) } : null;
      let shared = byId.get(id);
      if (!shared) {
        shared = { changes: [], width, vcdType, type: pendingType };
        byId.set(id, shared);
      }
      const sig = {
        id, name, scope: scope.slice(), path: [...scope.slice(1), name].join('.'), vcdType, width, range,
        type: pendingType ? pendingType.toLowerCase() : null,
        kind: kindOf(vcdType, width, pendingType),
        changes: shared.changes
      };
      signals.push(sig);
      pendingType = null;
    } else if (l.startsWith('$enddefinitions')) {
      i++;
      break;
    } else if (l.startsWith('$') && !l.includes('$end')) {
      // skip a multi-line section ($date, $version, $comment)
      while (i + 1 < lines.length && !lines[i].includes('$end')) i++;
    }
  }

  // value changes
  let t = 0, end = 0;
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l[0] === '$') continue;
    const c = l[0];
    if (c === '#') { t = Number(l.slice(1)) * timescaleFs; if (t > end) end = t; continue; }
    let raw, id;
    if (c === 'b' || c === 'B' || c === 'r' || c === 'R' || c === 's' || c === 'S') {
      const sp = l.lastIndexOf(' ');
      raw = l.slice(1, sp); id = l.slice(sp + 1);
    } else {
      raw = c; id = l.slice(1);
    }
    const s = byId.get(id);
    if (!s) continue;
    record(s.changes, t, valueOf(s, c.toLowerCase(), raw));
  }
  return { timescaleFs, end, signals };
}

// Several values at the same instant (delta cycles): only the last counts; a glitch back to the previous value
// is dropped. Same rule as CodeLab's simulator (and GHDL's VCD).
function record(ch, t, v) {
  const n = ch.length;
  if (n && ch[n - 1][0] === t) {
    if (n > 1 && ch[n - 2][1] === v) ch.pop(); else ch[n - 1][1] = v;
    return;
  }
  if (n && ch[n - 1][1] === v) return;
  ch.push([t, v]);
}

function kindOf(vcdType, width, type) {
  const T = (type || '').toUpperCase();
  if (vcdType === 'logic' || vcdType === 'wire' || vcdType === 'reg') return width > 1 ? 'vec' : 'bit';
  if (vcdType === 'integer') return 'int';
  if (vcdType === 'real') return 'real';
  if (T === 'BOOLEAN') return 'bool';
  if (T === 'TIME' || T === 'DELAY_LENGTH') return 'time';
  return 'enum';
}

function unescape(s) {
  return s.replace(/\\([0-7]{3}|.)/g, (_, e) => (e.length === 3 ? String.fromCharCode(parseInt(e, 8)) : e));
}

const TIME_UNIT = { fs: 1n, ps: 1000n, ns: 10n ** 6n, us: 10n ** 9n, ms: 10n ** 12n, sec: 10n ** 15n, min: 60n * 10n ** 15n, hr: 3600n * 10n ** 15n };

function valueOf(s, c, raw) {
  if (c === 'r') return raw;
  if (c === 's') {
    const v = unescape(raw);
    if (s.vcdType === 'string' && /^'.'$/.test(v)) return v[1];
    const k = kindOf(s.vcdType, s.width, s.type);
    if (k === 'time') {
      const m = /^(-?\d+)\s*([a-z]+)$/i.exec(v);
      if (m && TIME_UNIT[m[2].toLowerCase()] !== undefined) {
        const fs = BigInt(m[1]) * TIME_UNIT[m[2].toLowerCase()];
        return fs === 0n ? '0 ns' : formatFs(fs);
      }
    }
    return v.toLowerCase();
  }
  if (c === 'b') {
    let bits = raw.toUpperCase();
    if (s.vcdType === 'integer') {
      if (/[^01]/.test(bits)) return 'X';
      bits = bits.padStart(s.width, '0');
      let v = BigInt('0b' + bits);
      if (bits[0] === '1' && s.width >= 32) v -= 1n << BigInt(s.width);
      return v.toString();
    }
    // VCD left-extension: 0 and 1 pad with 0, X and Z with themselves
    if (bits.length < s.width) bits = bits.padStart(s.width, bits[0] === '1' ? '0' : bits[0]);
    return bits;
  }
  return raw.toUpperCase();
}

/**
 * CodeLab's trace format: { end, signals: [{ name, port, type, kind, width, changes, truncated }] }.
 * opts.depth: 1 (default) keeps the signals of the top scope only, Infinity keeps all (names become paths).
 * opts.end: the end time in fs (default: the last time stamp in the VCD; pass the run's endFs to be exact).
 * opts.ports: { name: mode } to fill in `port` for top-level ports.
 */
export function toTrace(vcd, { depth = 1, end, ports = {} } = {}) {
  const v = typeof vcd === 'string' ? parseVcd(vcd) : vcd;
  const seen = new Set();
  const signals = [];
  for (const s of v.signals) {
    if (s.scope.length > depth) continue;
    if (seen.has(s.path)) continue;
    seen.add(s.path);
    const mode = Object.entries(ports).find(([n]) => n.toLowerCase() === s.path.toLowerCase());
    signals.push({
      name: s.path,
      port: mode ? mode[1] : null,
      type: typeName(s),
      kind: s.kind,
      width: s.kind === 'vec' ? s.width : 1,
      changes: s.changes.map(c => [c[0], c[1]]),
      truncated: false
    });
  }
  return { end: end ?? v.end, signals };
}

function typeName(s) {
  if (!s.type) return s.vcdType;
  if (s.range && s.range.left !== s.range.right)
    return `${s.type}(${s.range.left} ${s.range.left > s.range.right ? 'downto' : 'to'} ${s.range.right})`;
  return s.type;
}

/** Value of a change list at time t (the last change at or before t), or null before the first change. */
export function valueAt(changes, t) {
  let lo = 0, hi = changes.length - 1, r = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (changes[mid][0] <= t) { r = changes[mid][1]; lo = mid + 1; } else hi = mid - 1;
  }
  return r;
}
