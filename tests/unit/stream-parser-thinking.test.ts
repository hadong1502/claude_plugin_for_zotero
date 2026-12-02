// Stream-json parser, Thinking (#16): summarized thinking deltas, the Read
// tool_use blocks of assistant messages and their tool_result outcomes.
// Fixtures are real CLI 2.1.333 transcripts (#16, tests/fixtures/cli/README.md);
// expected values come from the fixtures themselves.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { StreamJsonParser, type ParsedEvent } from '../../src/core/stream-parser';

const TXT_READ_ID = 'toolu_01CsRFpA2v2Xre1mDyCWztEy';
const PDF_READ_ID = 'toolu_018EaN1nDewEgJtzqVUk3L9J';
const FAILED_READ_ID = 'toolu_01VxjAx73Mt8kUe6n5DPKT7C';
const TXT_PATH = 'C:\\Users\\USER\\papers\\files\\paper.txt';
const PDF_PATH = 'C:\\Users\\USER\\papers\\files\\paper.pdf';

function fixture(name: string): string {
  return readFileSync(join(__dirname, '../fixtures/cli', `${name}.jsonl`), 'utf8');
}

function feedWhole(raw: string): ParsedEvent[] {
  const p = new StreamJsonParser();
  return [...p.push(raw), ...p.end()];
}

function feedChars(raw: string): ParsedEvent[] {
  const p = new StreamJsonParser();
  const out: ParsedEvent[] = [];
  for (const ch of raw) out.push(...p.push(ch));
  return [...out, ...p.end()];
}

function ofKind<K extends ParsedEvent['kind']>(events: ParsedEvent[], kind: K) {
  return events.filter((e): e is Extract<ParsedEvent, { kind: K }> => e.kind === kind);
}

/** The recorded thinking summary: the fixture's assistant `thinking` content block. */
function recordedThinking(raw: string): string {
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue;
    const event = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (event.type !== 'assistant' || !Array.isArray(event.message?.content)) continue;
    for (const block of event.message.content as Array<{ type?: string; thinking?: string }>) {
      if (block.type === 'thinking' && typeof block.thinking === 'string') return block.thinking;
    }
  }
  return '';
}

/** The fixture's first assistant line carrying a tool_use block. */
function firstToolUseLine(raw: string): string {
  return raw.split('\n').find((l) => l.includes('"type": "assistant"') && l.includes('"tool_use"')) ?? '';
}

describe('StreamJsonParser thinking (#16)', () => {
  it('summarized thinking deltas become thinking events', () => {
    const thinking = ofKind(feedWhole(fixture('thinking-summarized')), 'thinking');
    expect(thinking.length).toBeGreaterThan(0);
  });

  it('every thinking event has non-empty text (the signature delta is dropped)', () => {
    const thinking = ofKind(feedWhole(fixture('thinking-summarized')), 'thinking');
    expect(thinking.length > 0 && thinking.every((e) => e.text !== '')).toBe(true);
  });

  it('thinking events concatenate to the recorded summary', () => {
    const raw = fixture('thinking-summarized');
    const text = ofKind(feedWhole(raw), 'thinking').map((e) => e.text).join('');
    expect(text).toBe(recordedThinking(raw));
  });

  it("the recorded summary starts with \"I'm setting up the equation\"", () => {
    const text = ofKind(feedWhole(fixture('thinking-summarized')), 'thinking').map((e) => e.text).join('');
    expect(text.startsWith("I'm setting up the equation")).toBe(true);
  });

  it('thinking events are the same when the stream arrives one character at a time', () => {
    const raw = fixture('thinking-summarized');
    expect(ofKind(feedChars(raw), 'thinking').map((e) => e.text).join('')).toBe(recordedThinking(raw));
  });

  it('thinking events come before the first text event', () => {
    const kinds = feedWhole(fixture('thinking-summarized')).map((e) => e.kind);
    expect(kinds.includes('thinking') && kinds.lastIndexOf('thinking') < kinds.indexOf('text')).toBe(true);
  });

  it('empty thinking deltas (no --thinking-display) give no thinking events', () => {
    expect(ofKind(feedWhole(fixture('normal-answer-with-thinking')), 'thinking')).toEqual([]);
  });
});

describe('StreamJsonParser Read tool calls (#16)', () => {
  it('read-steps gives the two Read tool-use events with their paths and pages', () => {
    expect(ofKind(feedWhole(fixture('read-steps')), 'tool-use')).toEqual([
      { kind: 'tool-use', id: TXT_READ_ID, name: 'Read', input: { file_path: TXT_PATH } },
      { kind: 'tool-use', id: PDF_READ_ID, name: 'Read', input: { file_path: PDF_PATH, pages: '1' } },
    ]);
  });

  it('read-steps gives two tool-result events for the two Read ids', () => {
    expect(ofKind(feedWhole(fixture('read-steps')), 'tool-result').map((e) => e.id)).toEqual([
      TXT_READ_ID,
      PDF_READ_ID,
    ]);
  });

  it('both successful tool results have isError false', () => {
    expect(ofKind(feedWhole(fixture('read-steps')), 'tool-result').map((e) => e.isError)).toEqual([
      false,
      false,
    ]);
  });

  it('a string tool_result content becomes the text', () => {
    const [first] = ofKind(feedWhole(fixture('read-steps')), 'tool-result');
    expect(first?.text).toBe(
      '1\tAppendix B. Installation Procedures.\n2\tB.1 Introduction. The AMS-TeX software can be used with any implementation of TeX.\n3\tB.2 Location of files in a TDS tree.\n4\t',
    );
  });

  it('an array tool_result content gives its text blocks, ignoring images', () => {
    const [, second] = ofKind(feedWhole(fixture('read-steps')), 'tool-result');
    expect(second?.text).toBe(`PDF pages extracted: 1 page(s) from ${PDF_PATH} (53.4KB)`);
  });

  it('an array tool_result joins several text blocks with a newline', () => {
    const line = JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_x',
            content: [
              { type: 'text', text: 'first' },
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } },
              { type: 'text', text: 'second' },
            ],
          },
        ],
      },
    });
    expect(ofKind(feedWhole(`${line}\n`), 'tool-result')).toEqual([
      { kind: 'tool-result', id: 'toolu_x', isError: false, text: 'first\nsecond' },
    ]);
  });

  it('a failed Read gives a tool-result with isError true', () => {
    const results = ofKind(feedWhole(fixture('read-step-failed')), 'tool-result');
    expect(results.map((e) => ({ id: e.id, isError: e.isError }))).toEqual([
      { id: FAILED_READ_ID, isError: true },
    ]);
  });

  it('the failed Read result text says pdftoppm is not installed', () => {
    const [result] = ofKind(feedWhole(fixture('read-step-failed')), 'tool-result');
    expect(result?.text ?? '').toContain('pdftoppm is not installed');
  });

  it('the failed Read is followed by thinking events', () => {
    const kinds = feedWhole(fixture('read-step-failed')).map((e) => e.kind);
    const resultAt = kinds.indexOf('tool-result');
    expect(resultAt >= 0 && kinds.indexOf('thinking', resultAt) > resultAt).toBe(true);
  });

  it('a repeated assistant tool_use block is emitted once', () => {
    const line = firstToolUseLine(fixture('read-steps'));
    const p = new StreamJsonParser();
    const events = [...p.push(`${line}\n`), ...p.push(`${line}\n`), ...p.end()];
    expect(ofKind(events, 'tool-use').map((e) => e.id)).toEqual([TXT_READ_ID]);
  });

  it('the text events of read-steps still concatenate to the result text', () => {
    const events = feedWhole(fixture('read-steps'));
    const text = ofKind(events, 'text').map((e) => e.text).join('');
    expect(text).toBe(ofKind(events, 'result')[0]?.text);
  });
});
