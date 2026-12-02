// Stream-json parser, thinking blocks (#16): a new thinking block after earlier
// thinking starts with a paragraph break so blocks do not glue together.
import { describe, expect, it } from 'vitest';

import { StreamJsonParser } from '../../src/core/stream-parser';

const line = (event: unknown) => JSON.stringify({ type: 'stream_event', event }) + '\n';
const start = (index: number, type: string) =>
  line({ type: 'content_block_start', index, content_block: { type } });
const delta = (index: number, thinking: string) =>
  line({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking } });

describe('StreamJsonParser thinking blocks (#16)', () => {
  it('prefixes only the first text of a later thinking block with a blank line', () => {
    const stream =
      start(0, 'thinking') + delta(0, 'one ') + delta(0, 'more') +
      start(1, 'thinking') + delta(1, 'two ') + delta(1, 'end');
    const texts = new StreamJsonParser()
      .push(stream)
      .flatMap((e) => (e.kind === 'thinking' ? [e.text] : []));
    expect(texts).toEqual(['one ', 'more', '\n\ntwo ', 'end']);
  });
});
