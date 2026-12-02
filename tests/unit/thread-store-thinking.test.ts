// Thread Store, Thinking (#16): appending thinking text, adding and settling
// Read steps, the first-Answer time, copy-on-read and Clear. The store is pure,
// so no fakes are needed; times are plain integers.
import { describe, expect, it } from 'vitest';

import { ThreadStore } from '../../src/core/thread-store';
import type { StepTarget, ThreadKey } from '../../src/core/types';

const KEY: ThreadKey = 3;
const OTHER_KEY: ThreadKey = 4;
const TEXT_TARGET: StepTarget = { role: 'text', fileName: 'ABCD1234.txt' };
const PDF_TARGET: StepTarget = { role: 'pdf', fileName: 'a.pdf', pages: '2-5' };

function setup() {
  const store = new ThreadStore();
  const turnId = store.appendQuestion(KEY, 'Why?', 'haiku', 'pane');
  let notifies = 0;
  store.subscribe(() => {
    notifies += 1;
  });
  return { store, turnId, notifies: () => notifies };
}

function thinkingOf(store: ThreadStore) {
  return store.get(KEY).turns[0]?.thinking;
}

/** Runs `fn` and reports whether it threw. */
function threw(fn: () => void): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

describe('ThreadStore.appendThinking (#16)', () => {
  it('creates the Thinking with one text part and the start time', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Let me see.', 1000);
    expect(thinkingOf(store)).toEqual({ parts: [{ kind: 'text', text: 'Let me see.' }], startedAt: 1000 });
  });

  it('merges consecutive thinking text into the last text part', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Let me', 1000);
    store.appendThinking(KEY, turnId, ' see.', 1100);
    expect(thinkingOf(store)?.parts).toEqual([{ kind: 'text', text: 'Let me see.' }]);
  });

  it('keeps the time of the first part as the start time', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'a', 1000);
    store.appendThinking(KEY, turnId, 'b', 2500);
    expect(thinkingOf(store)?.startedAt).toBe(1000);
  });

  it('pushes a new text part after a step', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'First.', 1000);
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 1100);
    store.appendThinking(KEY, turnId, 'Then.', 1200);
    expect(thinkingOf(store)?.parts).toEqual([
      { kind: 'text', text: 'First.' },
      { kind: 'step', id: 's1', target: TEXT_TARGET, status: 'running' },
      { kind: 'text', text: 'Then.' },
    ]);
  });

  it('notifies once', () => {
    const { store, turnId, notifies } = setup();
    store.appendThinking(KEY, turnId, 'a', 1000);
    expect(notifies()).toBe(1);
  });

  it('leaves the Answer text unchanged', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'a', 1000);
    expect(store.get(KEY).turns[0]?.answer).toBe('');
  });
});

describe('ThreadStore.addStep (#16)', () => {
  it('creates the Thinking with a running step and the start time', () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', PDF_TARGET, 500);
    expect(thinkingOf(store)).toEqual({
      parts: [{ kind: 'step', id: 's1', target: PDF_TARGET, status: 'running' }],
      startedAt: 500,
    });
  });

  it('appends the step after the thinking text, keeping the start time', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 3000);
    expect(thinkingOf(store)).toEqual({
      parts: [
        { kind: 'text', text: 'Hmm.' },
        { kind: 'step', id: 's1', target: TEXT_TARGET, status: 'running' },
      ],
      startedAt: 1000,
    });
  });

  it('notifies once', () => {
    const { store, turnId, notifies } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    expect(notifies()).toBe(1);
  });
});

describe('ThreadStore.settleStep (#16)', () => {
  it('marks a successful step done', () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    store.settleStep(KEY, turnId, 's1', true);
    expect(thinkingOf(store)?.parts).toEqual([{ kind: 'step', id: 's1', target: TEXT_TARGET, status: 'done' }]);
  });

  it('marks a failed step failed with its error', () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', PDF_TARGET, 500);
    store.settleStep(KEY, turnId, 's1', false, 'pdftoppm is not installed.');
    expect(thinkingOf(store)?.parts).toEqual([
      { kind: 'step', id: 's1', target: PDF_TARGET, status: 'failed', error: 'pdftoppm is not installed.' },
    ]);
  });

  it('settles only the step with that id', () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    store.addStep(KEY, turnId, 's2', PDF_TARGET, 600);
    store.settleStep(KEY, turnId, 's2', true);
    expect(thinkingOf(store)?.parts.map((p) => (p.kind === 'step' ? p.status : p.kind))).toEqual([
      'running',
      'done',
    ]);
  });

  it('notifies once more after the step was added', () => {
    const { store, turnId, notifies } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    store.settleStep(KEY, turnId, 's1', true);
    expect(notifies()).toBe(2);
  });

  it('an unknown step id changes nothing', () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    store.settleStep(KEY, turnId, 'nope', false, 'x');
    expect(thinkingOf(store)?.parts).toEqual([{ kind: 'step', id: 's1', target: TEXT_TARGET, status: 'running' }]);
  });

  it('an unknown step id does not notify', () => {
    const { store, turnId, notifies } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    store.settleStep(KEY, turnId, 'nope', true);
    expect(notifies()).toBe(1);
  });
});

describe('ThreadStore.appendDelta with a time (#16)', () => {
  it('sets the first-Answer time when the turn has Thinking', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.appendDelta(KEY, turnId, 'The', 4000);
    expect(thinkingOf(store)?.answerStartedAt).toBe(4000);
  });

  it('keeps the first first-Answer time on later deltas', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.appendDelta(KEY, turnId, 'The', 4000);
    store.appendDelta(KEY, turnId, ' end', 5000);
    expect(thinkingOf(store)?.answerStartedAt).toBe(4000);
  });

  it('without a time leaves the first-Answer time unset', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.appendDelta(KEY, turnId, 'The');
    expect(thinkingOf(store)).toEqual({ parts: [{ kind: 'text', text: 'Hmm.' }], startedAt: 1000 });
  });

  it('still appends the Answer text when the turn has Thinking', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.appendDelta(KEY, turnId, 'The', 4000);
    expect(store.get(KEY).turns[0]?.answer).toBe('The');
  });

  // Characterization: a turn without Thinking behaves as before #16.
  it('a turn without Thinking gets no Thinking from a timed delta', () => {
    const { store, turnId } = setup();
    store.appendDelta(KEY, turnId, 'The', 4000);
    expect(thinkingOf(store)).toBeUndefined();
  });
});

describe('Thinking operations on an unknown key or turn (#16)', () => {
  it('appendThinking on an unknown key neither throws nor notifies', () => {
    const { store, turnId, notifies } = setup();
    const didThrow = threw(() => store.appendThinking(OTHER_KEY, turnId, 'a', 1));
    expect({ didThrow, notifies: notifies() }).toEqual({ didThrow: false, notifies: 0 });
  });

  it('appendThinking on an unknown turn neither throws nor notifies', () => {
    const { store, notifies } = setup();
    const didThrow = threw(() => store.appendThinking(KEY, 'turn-999', 'a', 1));
    expect({ didThrow, notifies: notifies() }).toEqual({ didThrow: false, notifies: 0 });
  });

  it('addStep on an unknown turn neither throws nor notifies', () => {
    const { store, notifies } = setup();
    const didThrow = threw(() => store.addStep(KEY, 'turn-999', 's1', TEXT_TARGET, 1));
    expect({ didThrow, notifies: notifies() }).toEqual({ didThrow: false, notifies: 0 });
  });

  it('addStep on an unknown key creates no Thread', () => {
    const { store, turnId } = setup();
    const didThrow = threw(() => store.addStep(OTHER_KEY, turnId, 's1', TEXT_TARGET, 1));
    expect({ didThrow, turns: store.get(OTHER_KEY).turns }).toEqual({ didThrow: false, turns: [] });
  });

  it('settleStep on an unknown turn neither throws nor notifies', () => {
    const { store, notifies } = setup();
    const didThrow = threw(() => store.settleStep(KEY, 'turn-999', 's1', true));
    expect({ didThrow, notifies: notifies() }).toEqual({ didThrow: false, notifies: 0 });
  });

  it('settleStep on an unknown key neither throws nor notifies', () => {
    const { store, turnId, notifies } = setup();
    const didThrow = threw(() => store.settleStep(OTHER_KEY, turnId, 's1', false, 'x'));
    expect({ didThrow, notifies: notifies() }).toEqual({ didThrow: false, notifies: 0 });
  });
});

describe('Thinking copies and Clear (#16)', () => {
  it('pushing to the parts of a returned Thread does not change the store', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.get(KEY).turns[0]?.thinking?.parts.push({ kind: 'text', text: 'injected' });
    expect(thinkingOf(store)?.parts).toEqual([{ kind: 'text', text: 'Hmm.' }]);
  });

  it("changing a returned step's status does not change the store", () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', TEXT_TARGET, 500);
    const part = store.get(KEY).turns[0]?.thinking?.parts[0];
    if (part?.kind === 'step') part.status = 'failed';
    expect(thinkingOf(store)?.parts[0]).toEqual({ kind: 'step', id: 's1', target: TEXT_TARGET, status: 'running' });
  });

  it("changing a returned step's target does not change the store", () => {
    const { store, turnId } = setup();
    store.addStep(KEY, turnId, 's1', { role: 'pdf', fileName: 'a.pdf', pages: '2-5' }, 500);
    const part = store.get(KEY).turns[0]?.thinking?.parts[0];
    if (part?.kind === 'step') part.target.fileName = 'changed.pdf';
    expect(thinkingOf(store)?.parts[0]).toEqual({ kind: 'step', id: 's1', target: PDF_TARGET, status: 'running' });
  });

  it("changing a returned Thinking's start time does not change the store", () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    const thinking = store.get(KEY).turns[0]?.thinking;
    if (thinking) thinking.startedAt = 0;
    expect(thinkingOf(store)?.startedAt).toBe(1000);
  });

  it('Clear forgets the Thinking with the turns', () => {
    const { store, turnId } = setup();
    store.appendThinking(KEY, turnId, 'Hmm.', 1000);
    store.clear(KEY);
    const next = store.appendQuestion(KEY, 'Again?', 'haiku', 'pane');
    expect(store.get(KEY).turns.map((t) => ({ id: t.id, thinking: t.thinking }))).toEqual([
      { id: next, thinking: undefined },
    ]);
  });
});
