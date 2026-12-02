// Thinking view (#16): pure wording for a turn's Thinking section: what each
// Read step was reading, its line, the section title and the collapsed summary.
import type { StepTarget, ThinkingPart, TurnThinking } from './types';

/** What a Read of `path` was reading, against the run's paper files (#16). */
export function classifyRead(
  path: string,
  pages: string | undefined,
  paper: { textPath?: string; pdfPath?: string },
): StepTarget {
  throw new Error('not implemented (#16)');
}

/** A short reason for a failed Read (#16). */
export function failureReason(error: string): string {
  throw new Error('not implemented (#16)');
}

/** The line shown for one Read step (#16). */
export function stepLine(part: Extract<ThinkingPart, { kind: 'step' }>): string {
  throw new Error('not implemented (#16)');
}

/** The section title (#16). */
export function thinkingTitle(t: TurnThinking): 'Thinking' | 'Thinking and steps' {
  throw new Error('not implemented (#16)');
}

/** The collapsed one-line summary (#16). */
export function thinkingSummary(t: TurnThinking, now: number): string {
  throw new Error('not implemented (#16)');
}
