// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
// @whdl/client/messages: NVC's diagnostics in plain words (French or English), with hints.

import type { Diagnostic, Report, RunResult, Severity } from './index.js';

export type Lang = 'fr' | 'en';

export interface Explanation {
  /** WHDL's id for the message ('undeclared', 'type-mismatch', …), or null if it is not in the catalogue. */
  id: string | null;
  /** In French, the translation; in English (or when id is null), NVC's own text. */
  message: string;
  /** How to fix it, or null. */
  hint: string | null;
  /** The severity in words: 'erreur', 'avertissement', … */
  severity: string;
}

/** The ids in the catalogue. */
export const MESSAGE_IDS: string[];
export function severityLabel(severity: Severity, lang?: Lang): string;
export function explain(d: Pick<Diagnostic | Report, 'message' | 'severity'>, opts?: { lang?: Lang }): Explanation;
/** How a run ended, in words. */
export function explainStatus(r: Pick<RunResult, 'status' | 'endTime'>, opts?: { lang?: Lang }): { message: string; hint: string | null };
