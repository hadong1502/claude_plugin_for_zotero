// Whether a turn's Thinking section is open (#16): open while the turn
// streams with no Answer text yet, collapsed once the Answer starts or the
// turn ends; the user's own toggle wins either way.
import { describe, expect, it } from 'vitest';

import { thinkingOpen } from '../../src/core/thinking-view';

describe('thinkingOpen (#16)', () => {
  it('is open while the turn streams without Answer text', () => {
    expect(thinkingOpen({ answer: '', status: 'streaming' })).toBe(true);
  });

  it('collapses once the Answer starts', () => {
    expect(thinkingOpen({ answer: 'The', status: 'streaming' })).toBe(false);
  });

  it('collapses when the turn is stopped without Answer text', () => {
    expect(thinkingOpen({ answer: '', status: 'stopped' })).toBe(false);
  });

  it('collapses when the turn failed without Answer text', () => {
    expect(thinkingOpen({ answer: '', status: 'error' })).toBe(false);
  });

  it('is collapsed for a done turn', () => {
    expect(thinkingOpen({ answer: 'Done.', status: 'done' })).toBe(false);
  });

  it('the user opening it keeps it open after the Answer', () => {
    expect(thinkingOpen({ answer: 'Done.', status: 'done' }, true)).toBe(true);
  });

  it('the user closing it keeps it closed while thinking streams', () => {
    expect(thinkingOpen({ answer: '', status: 'streaming' }, false)).toBe(false);
  });
});
