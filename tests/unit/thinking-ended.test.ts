// Thinking end time (#16): the Thread Store records when a turn with Thinking
// ended, once, so the summary's "Thought for N s" stays put after the view is
// rebuilt.
import { describe, expect, it } from 'vitest';

import { ThreadStore } from '../../src/core/thread-store';
import { thinkingSummary } from '../../src/core/thinking-view';

const KEY = 16;

function turnWithThinking(): { store: ThreadStore; id: string } {
  const store = new ThreadStore();
  const id = store.appendQuestion(KEY, 'Q', 'haiku', 'pane');
  store.appendThinking(KEY, id, 'hmm', 1000);
  return { store, id };
}

const thinkingOf = (store: ThreadStore) => store.get(KEY).turns[0].thinking!;

describe('Thinking endedAt (#16)', () => {
  it('stop records endedAt once', () => {
    const { store, id } = turnWithThinking();
    store.stop(KEY, id, 5000);
    store.stop(KEY, id, 9000);
    expect(thinkingOf(store).endedAt).toBe(5000);
  });

  it('fail records endedAt once', () => {
    const { store, id } = turnWithThinking();
    store.fail(KEY, id, 'failed', 'x', 6000);
    store.fail(KEY, id, 'failed', 'x', 9000);
    expect(thinkingOf(store).endedAt).toBe(6000);
  });

  it('finish records endedAt once', () => {
    const { store, id } = turnWithThinking();
    store.finish(KEY, id, 's1', 7000);
    store.finish(KEY, id, 's1', 9000);
    expect(thinkingOf(store).endedAt).toBe(7000);
  });

  it('a turn without Thinking gets none', () => {
    const store = new ThreadStore();
    const id = store.appendQuestion(KEY, 'Q', 'haiku', 'pane');
    store.stop(KEY, id, 5000);
    expect(store.get(KEY).turns[0].thinking).toBeUndefined();
  });

  it('the summary of a stopped turn with no Answer is the same at two now values', () => {
    const { store, id } = turnWithThinking();
    store.stop(KEY, id, 4000);
    const t = thinkingOf(store);
    expect(thinkingSummary(t, 10_000)).toBe('Thought for 3 s');
    expect(thinkingSummary(t, 99_000)).toBe('Thought for 3 s');
  });
});
