// @vitest-environment happy-dom
// The Thinking section's DOM (#16), shared by the Claude Pane and the Inline
// Card: absent without parts or with the preference off, open with plain
// text and step lines while the Answer is empty, collapsed to the summary
// once it starts, and toggled by the user per section.
import { describe, expect, it } from 'vitest';

import type { ThinkingPart, Turn, TurnThinking } from '../../src/core/types';
import { ThinkingSection, type MakeElement } from '../../src/modules/thinking-section';

const make: MakeElement = (tag, className) => {
  const element = document.createElement(tag);
  element.className = className;
  return element;
};

const P = 'x-thinking';

function turn(answer: string, status: Turn['status'], thinking?: TurnThinking): Turn {
  return { id: 't1', question: 'Q', answer, model: 'haiku', status, source: 'pane', ...(thinking ? { thinking } : {}) };
}

const TEXT: ThinkingPart = { kind: 'text', text: 'Let me check <b>the</b> paper.' };
const STEP: ThinkingPart = {
  kind: 'step',
  id: 's1',
  target: { role: 'pdf', fileName: 'a.pdf', pages: '2-5' },
  status: 'failed',
  error: 'pdftoppm is not installed.',
};
const THINKING: TurnThinking = { parts: [TEXT, STEP], startedAt: 1000 };

function section(t: Turn, enabled = true, now = 5000) {
  const s = new ThinkingSection(make, P);
  document.body.append(s.element);
  s.update(t, enabled, now);
  const q = (cls: string) => s.element.querySelector<HTMLElement>(`.${P}-${cls}`);
  return { s, q };
}

describe('ThinkingSection (#16)', () => {
  it('is hidden when the turn has no Thinking', () => {
    expect(section(turn('', 'streaming')).s.element.hidden).toBe(true);
  });

  it('is hidden when the preference is off', () => {
    expect(section(turn('', 'streaming', THINKING), false).s.element.hidden).toBe(true);
  });

  it('while the Answer is empty it is open, titled, with the text and the step line', () => {
    const { q } = section(turn('', 'streaming', THINKING));
    expect([
      q('body')?.hidden,
      q('label')?.textContent,
      q('text')?.textContent,
      q('step')?.textContent,
      q('step')?.classList.contains(`${P}-step-failed`),
    ]).toEqual([
      false,
      'Thinking and steps',
      'Let me check <b>the</b> paper.',
      "Couldn't read pages 2–5 of the PDF: PDF tools not available",
      true,
    ]);
  });

  it('renders thinking text as plain text, never as HTML', () => {
    expect(section(turn('', 'streaming', THINKING)).q('text')?.querySelector('b')).toBeNull();
  });

  it('collapses to the summary once the Answer starts', () => {
    const { q } = section(turn('The', 'streaming', { ...THINKING, answerStartedAt: 4000 }));
    expect([q('body')?.hidden, q('arrow')?.textContent, q('label')?.textContent]).toEqual([
      true,
      '▸',
      'Thought for 3 s · 1 read failed',
    ]);
  });

  it('collapses when the turn is stopped before any Answer', () => {
    expect(section(turn('', 'stopped', THINKING)).q('body')?.hidden).toBe(true);
  });

  it('the toggle opens a collapsed section and keeps it open on later updates', () => {
    const { s, q } = section(turn('Done.', 'done', { ...THINKING, answerStartedAt: 4000 }));
    q('toggle')?.click();
    s.update(turn('Done.', 'done', { ...THINKING, answerStartedAt: 4000 }), true, 9000);
    expect([q('body')?.hidden, q('arrow')?.textContent, q('label')?.textContent]).toEqual([
      false,
      '▾',
      'Thinking and steps',
    ]);
  });

  it('the toggle closes an open section while thinking streams', () => {
    const { q } = section(turn('', 'streaming', THINKING));
    q('toggle')?.click();
    expect(q('body')?.hidden).toBe(true);
  });

  it('merged text grows in place without adding parts', () => {
    const { s, q } = section(turn('', 'streaming', { parts: [{ kind: 'text', text: 'A' }], startedAt: 1000 }));
    s.update(turn('', 'streaming', { parts: [{ kind: 'text', text: 'AB' }], startedAt: 1000 }), true, 2000);
    expect([q('body')?.children.length, q('text')?.textContent]).toEqual([1, 'AB']);
  });
});
