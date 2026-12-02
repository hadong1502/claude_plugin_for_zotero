// Saving excludes the Thinking (#16): Saved Notes and Saved Annotations take
// only the question and the Answer. Characterization tests: they hold before
// and after #16 and guard against the Thinking leaking into saved text.
import { describe, expect, it } from 'vitest';

import { toAnnotationText, toNoteHtml } from '../../src/core/answer-renderer';
import type { Turn } from '../../src/core/types';

const PLAIN: Turn = {
  id: 'turn-1',
  question: 'What is $\\lambda_k$?',
  answer: 'An **eigenvalue** of $H$.',
  model: 'haiku',
  status: 'done',
  source: 'pane',
};

const WITH_THINKING: Turn = {
  ...PLAIN,
  thinking: {
    parts: [
      { kind: 'text', text: 'SECRET-THINKING about eigenvalues.' },
      {
        kind: 'step',
        id: 's1',
        target: { role: 'pdf', fileName: 'a.pdf', pages: '2-5' },
        status: 'failed',
        error: 'pdftoppm is not installed.',
      },
    ],
    startedAt: 1000,
    answerStartedAt: 5000,
  },
};

describe('saving leaves the Thinking out (#16)', () => {
  it('a turn with Thinking gives the same note HTML as the same turn without it', () => {
    expect(toNoteHtml([WITH_THINKING])).toBe(toNoteHtml([PLAIN]));
  });

  it('the note HTML of a turn with Thinking contains none of its text', () => {
    expect(toNoteHtml([WITH_THINKING])).not.toContain('SECRET-THINKING');
  });

  it('the annotation text of a turn with Thinking contains none of its text', () => {
    expect(toAnnotationText(WITH_THINKING.question, WITH_THINKING.answer)).not.toContain('SECRET-THINKING');
  });
});
