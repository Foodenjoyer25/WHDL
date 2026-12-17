// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
// @whdl/client: the typed API over the WHDL worker (NVC compiled to WebAssembly).

export type Std = '1993' | '2002' | '2008' | '2019';   // 2002 uses the 1993 libraries
export type Severity = 'note' | 'warning' | 'error' | 'failure' | 'fatal';

/** A source file. `library` defaults to work; files of one library are analysed in the order given. */
export interface SourceFile { name: string; text: string; library?: string }
/** Files as a list, or as { name: text } (all in library work). */
export type Sources = SourceFile[] | Record<string, string>;

/** A message from analysis or elaboration (file is null and line/col 0 when NVC gives no location). */
export interface Diagnostic {
  kind: 'diagnostic';
  severity: Severity;
  message: string;
  file: string | null;
  line: number;
  col: number;
}

/** A report or assertion during the run. timeFs is in femtoseconds (exact up to about 9 s). */
export interface Report extends Omit<Diagnostic, 'kind'> {
  kind: 'report';
  time: string;
  timeFs: number;
  delta: number;
}

export interface Progress {
  file: string;
  loaded: number;
  /** Uncompressed size from the manifest, or null if unknown. */
  total: number | null;
  /** Loaded from the Cache API, not the network. */
  cached: boolean;
}

export interface EngineOptions {
  /** Creates the worker: () => new Worker(new URL('@whdl/engine/src/worker.js', import.meta.url), { type: 'module' }). */
  worker: () => WorkerLike;
  /** Where the engine files are, passed to the worker (default: the worker's ../dist/). */
  base?: string;
  /** Default VHDL standard. Default '2008'. */
  std?: Std;
  /** Default time limit of one job, in ms. Default 60000. */
  timeoutMs?: number;
  /** Output lines a job may send back; the rest are counted in droppedLines. Default 10000. */
  maxLines?: number;
  /** Download progress of the engine files (and of each standard's libraries, on first use). */
  onProgress?: (p: Progress) => void;
}

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener?(type: 'message' | 'error', listener: (event: any) => void): void;
  onmessage?: ((event: any) => void) | null;
  onerror?: ((event: any) => void) | null;
}

export interface EngineInfo { version: string; build: string | null; standards: Std[]; ms: number }

export interface StepResult { ok: boolean; diagnostics: Diagnostic[]; log: string[]; ms: number }

export interface ElaborateOptions {
  /** Top-level generics: { N: 8, NAME: '"abc"' } becomes -gN=8 -gNAME="abc". */
  generics?: Record<string, string | number | boolean>;
  /** Architecture of the top entity (default: the most recently analysed). */
  arch?: string;
  timeoutMs?: number;
}

export interface RunOptions extends ElaborateOptions {
  /** Stop time: '1 us', '250 ns', or a number of fs. Without it, the run goes on until no events are left. */
  stopTime?: string | number;
  /** Waveform format, or false for none. Default 'vcd'. */
  waves?: 'vcd' | 'fst' | false;
  /** Glob patterns of signals to dump (NVC's --include), e.g. ['tb.*']. Default: all signals. */
  signals?: string[];
  /** Also dump arrays of composite types (arrays of vectors, memories). Default false: NVC leaves them out. */
  dumpArrays?: boolean;
  /** Severity that makes the run end in failure. Default 'error'. */
  exitSeverity?: 'note' | 'warning' | 'error' | 'failure';
  std?: Std;
  /** Called for every event as it happens (as well as the async iterator). */
  onEvent?: (event: RunEvent) => void;
}

export interface SimulateOptions extends RunOptions {
  files: Sources;
  top: string;
  relaxed?: boolean;
}

/**
 * How a run ended:
 * - finished: no events left, or std.env.finish / stop was called
 * - stopped:  the stop time was reached with events still pending
 * - failure:  an assertion of exitSeverity or worse, or a runtime error (code != 0), or the engine crashed during the
 *             run (code -1: a stack overflow from deep recursion, say)
 * - error:    the design did not get to run (analysis or elaboration failed)
 * - timeout:  timeoutMs passed; the worker was terminated
 * - aborted:  abort() was called; the worker was terminated
 */
export type RunStatus = 'finished' | 'stopped' | 'failure' | 'error' | 'timeout' | 'aborted';

export type RunEvent =
  | Report
  | Diagnostic
  | { kind: 'stdout'; text: string }
  | { kind: 'stderr'; text: string }
  | { kind: 'waves'; format: 'vcd' | 'fst'; data: Uint8Array }
  /**
   * The simulation time, about four times a second while a run goes on (not for runs shorter than that).
   * `time` is rounded for display ('6.47 ms'); `nowFs` is exact.
   */
  | { kind: 'progress'; nowFs: number; time: string }
  | { kind: 'done'; status: RunStatus; code: number | null; endFs: number; endTime: string; nextFs: number | null }
  | { kind: 'error'; message: string };

export interface RunResult {
  /** finished or stopped */
  ok: boolean;
  status: RunStatus;
  code: number | null;
  /** Simulation time when the run ended. */
  endFs: number;
  endTime: string;
  /** Time of the next pending event, or null if none. */
  nextFs: number | null;
  reports: Report[];
  diagnostics: Diagnostic[];
  stdout: string[];
  log: string[];
  droppedLines: number;
  waves: { format: 'vcd' | 'fst'; data: Uint8Array } | null;
  ms: number;
}

export interface Run extends AsyncIterable<RunEvent> {
  result: Promise<RunResult>;
}

export interface Engine {
  /** Start the worker now. Otherwise it starts on the first job. */
  ready(): Promise<EngineInfo>;
  /** Analyse into the session's libraries. Analysing with another standard than before starts a new session. */
  analyze(files: Sources, opts?: { std?: Std; relaxed?: boolean; timeoutMs?: number }): Promise<StepResult>;
  elaborate(top: string, opts?: ElaborateOptions): Promise<StepResult>;
  /** Run a top unit of the session (elaborated first unless elaborate() just did it). */
  run(top: string, opts?: RunOptions): Run;
  /** Analyse, elaborate and run in one job, without touching the session. */
  simulate(opts: SimulateOptions): Run;
  /** Stop the running job (the worker is terminated) and cancel the queued ones. */
  abort(reason?: string): void;
  /** Forget the session's libraries. */
  reset(): void;
  /** Terminate the worker for good (a later call starts a new one). */
  terminate(): void;
  readonly info: EngineInfo | null;
  /** Files of the session's libraries, e.g. work/WORK.TB. */
  readonly libraries: string[];
}

export function createEngine(options: EngineOptions): Engine;

export class AbortError extends Error { name: 'AbortError' }
export class TimeoutError extends Error { name: 'TimeoutError' }

// Parsers

export function parseLine(text: string):
  | Diagnostic | Report | { kind: 'summary'; nowFs: number; deltas: number; nextFs: number | null }
  | { kind: 'progress'; nowFs: number } | null;
export function parseDiagnostics(lines: string | string[]): Array<Diagnostic | Report>;
export function isError(d: { severity: Severity }): boolean;
/** Exact time in fs from '1.5 us', '10ns' or a number of fs. */
export function timeToFs(t: string | number | bigint): bigint;
export function formatFs(fs: number | bigint): string;
/** Rounded for display: 6473740000000n -> '6.47 ms' (`digits` significant digits, default 3). */
export function formatFsShort(fs: number | bigint, digits?: number): string;

export interface VcdSignal {
  id: string;
  name: string;
  /** Path below the top scope, e.g. 'dut.y'. */
  path: string;
  scope: string[];
  vcdType: string;
  width: number;
  range: { left: number; right: number } | null;
  /** VHDL type, lower case (e.g. 'std_logic_vector'), when NVC records it. */
  type: string | null;
  kind: 'bit' | 'vec' | 'int' | 'real' | 'bool' | 'time' | 'enum';
  /** [timeFs, value] pairs; one per instant, no repeats. */
  changes: Array<[number, string]>;
}
export interface Vcd { timescaleFs: number; end: number; signals: VcdSignal[] }
export function parseVcd(text: string): Vcd;

/** CodeLab's trace format (vhdl-wave.js, equivalence grading). */
export interface Trace {
  end: number;
  signals: Array<{
    name: string; port: string | null; type: string; kind: VcdSignal['kind']; width: number;
    changes: Array<[number, string]>; truncated: boolean;
  }>;
}
export function toTrace(vcd: string | Vcd, opts?: { depth?: number; end?: number; ports?: Record<string, string> }): Trace;
export function valueAt(changes: Array<[number, string]>, t: number): string | null;
