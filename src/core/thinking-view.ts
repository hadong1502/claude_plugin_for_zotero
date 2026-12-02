// Thinking view (#16): pure wording for a turn's Thinking section: what each
// Read step was reading, its line, the section title and the collapsed summary.
import type { StepTarget, ThinkingPart, Turn, TurnThinking } from './types';

type StepPart = Extract<ThinkingPart, { kind: 'step' }>;

/** Case-insensitive, with `/` and `\` treated as equal (#16). */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  return norm(a) === norm(b);
}

/** What a Read of `path` was reading, against the run's paper files (#16). */
export function classifyRead(
  path: string,
  pages: string | undefined,
  paper: { textPath?: string; pdfPath?: string },
): StepTarget {
  const role: StepTarget['role'] =
    paper.textPath !== undefined && samePath(path, paper.textPath)
      ? 'text'
      : paper.pdfPath !== undefined && samePath(path, paper.pdfPath)
        ? 'pdf'
        : 'other';
  const segments = path.split(/[\\/]/);
  const fileName = segments[segments.length - 1] ?? path;
  return { role, fileName, ...(pages !== undefined ? { pages } : {}) };
}

/** A short reason for a failed Read (#16). */
export function failureReason(error: string): string {
  if (/pdftoppm|password-protected/i.test(error)) return 'PDF tools not available';
  if (/permission|denied|not allowed/i.test(error)) return 'not allowed';
  if (/does not exist|not found|no such file|ENOENT/i.test(error)) return 'file not found';
  return (error.split('\n')[0] ?? '').trim().slice(0, 80);
}

/** "page 3" or "pages 2–5" (en dash); any `-` or `,` makes it plural (#16). */
function pagesText(pages: string): string {
  const plural = /[-,]/.test(pages);
  return `${plural ? 'pages' : 'page'} ${pages.replace(/-/g, '–')}`;
}

/** The line shown for one Read step (#16). */
export function stepLine(part: StepPart): string {
  const { role, fileName, pages } = part.target;
  if (part.status === 'failed') {
    const what =
      role === 'text'
        ? "the paper's text"
        : role === 'pdf'
          ? pages !== undefined
            ? `${pagesText(pages)} of the PDF`
            : 'the PDF'
          : fileName;
    return `Couldn't read ${what}: ${failureReason(part.error ?? '')}`;
  }
  if (role === 'text') return "Reading the paper's text";
  if (role === 'pdf') return pages !== undefined ? `Looking at ${pagesText(pages)} of the PDF` : 'Reading the PDF';
  return `Trying to read ${fileName}`;
}

/**
 * Whether the section is open (#16): open while the turn streams with no
 * Answer text, collapsed once the Answer starts or the turn ends. `userOpen`,
 * the user's last toggle for this turn, wins when given.
 */
export function thinkingOpen(turn: Pick<Turn, 'answer' | 'status'>, userOpen?: boolean): boolean {
  if (userOpen !== undefined) return userOpen;
  return turn.status === 'streaming' && turn.answer === '';
}

/** The section title (#16). */
export function thinkingTitle(t: TurnThinking): 'Thinking' | 'Thinking and steps' {
  return t.parts.every((p) => p.kind === 'text') ? 'Thinking' : 'Thinking and steps';
}

/** The short phrase a successful step adds to the summary (#16). */
function donePhrase(target: StepTarget): string {
  if (target.role === 'text') return "read the paper's text";
  if (target.role === 'pdf') {
    if (target.pages === undefined) return 'read the PDF';
    return `looked at PDF ${pagesText(target.pages)}`;
  }
  return `read ${target.fileName}`;
}

/** The collapsed one-line summary (#16). */
export function thinkingSummary(t: TurnThinking, now: number): string {
  const pieces: string[] = [];
  if (t.parts.some((p) => p.kind === 'text')) {
    const seconds = Math.max(1, Math.round(((t.answerStartedAt ?? t.endedAt ?? now) - t.startedAt) / 1000));
    pieces.push(`Thought for ${seconds} s`);
  }
  let failed = 0;
  for (const part of t.parts) {
    if (part.kind !== 'step') continue;
    if (part.status === 'failed') failed += 1;
    else if (part.status === 'done') {
      const phrase = donePhrase(part.target);
      if (!pieces.includes(phrase)) pieces.push(phrase);
    }
  }
  if (failed > 0) pieces.push(failed === 1 ? '1 read failed' : `${failed} reads failed`);
  return pieces.join(' · ');
}
