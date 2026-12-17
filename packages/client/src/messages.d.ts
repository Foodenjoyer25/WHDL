// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Foodenjoyer25
// @whdl/client/messages: NVC's diagnostics in plain words (English by default, or French), with hints.

import type { Diagnostic, Report, RunResult, Severity } from './index.js';

/** The language of the explanations; 'en' when not given. */
export type Lang = 'en' | 'fr';

export interface Explanation {
  /** WHDL's id for the message ('undeclared', 'type-mismatch', …), or null if it is not in the catalogue. */
  id: string | null;
  /** In English (or when id is null), NVC's own text; in French, the translation. */
  message: string;
  /** How to fix it, or null. */
  hint: string | null;
  /** The severity in words: 'error', 'warning', … ('erreur', 'avertissement', … in French) */
  severity: string;
}

/** The ids in the catalogue. */
export const MESSAGE_IDS: string[];
/** The severity in words, English by default. */
export function severityLabel(severity: Severity, lang?: Lang): string;
/** NVC's diagnostic or a report explained, with a hint; English by default. */
export function explain(d: Pick<Diagnostic | Report, 'message' | 'severity'>, opts?: { lang?: Lang }): Explanation;
/** How a run ended, in words; English by default. */
export function explainStatus(r: Pick<RunResult, 'status' | 'endTime'>, opts?: { lang?: Lang }): { message: string; hint: string | null };
