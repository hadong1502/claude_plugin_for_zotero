// Claude Runner, Thinking (#16): parsed thinking, Read tool calls and their
// results become thinking, step and step-done Answer events, in stream order,
// before the one terminal event. The fake Process Port replays real CLI 2.1.333
// transcripts (#16, tests/fixtures/cli/README.md).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ClaudeRunner } from '../../src/core/runner';
import type { AnswerEvent, ClaudeRequest } from '../../src/core/types';
import { fakePort } from './helpers/fake-process';

const CLI_PATH = 'C:\\tools\\claude.exe';
const WORKDIR = 'D:\\zotero\\claude-for-zotero\\cli-workdir';
const TXT_READ_ID = 'toolu_01CsRFpA2v2Xre1mDyCWztEy';
const PDF_READ_ID = 'toolu_018EaN1nDewEgJtzqVUk3L9J';
const FAILED_READ_ID = 'toolu_01VxjAx73Mt8kUe6n5DPKT7C';
const TXT_PATH = 'C:\\Users\\USER\\papers\\files\\paper.txt';
const PDF_PATH = 'C:\\Users\\USER\\papers\\files\\paper.pdf';

function fixture(name: string): string {
  return readFileSync(join(__dirname, '../fixtures/cli', `${name}.jsonl`), 'utf8');
}

function request(overrides: Partial<ClaudeRequest> = {}): ClaudeRequest {
  return {
    content: [{ type: 'text', text: 'Q' }],
    model: 'haiku',
    systemPrompt: 'You help a researcher.',
    readableFiles: [],
    ...overrides,
  };
}

async function run(stdout: string, req: ClaudeRequest = request()) {
  const fake = fakePort(stdout);
  const runner = new ClaudeRunner(fake.port, { cliPath: CLI_PATH, workdir: WORKDIR });
  const events: AnswerEvent[] = [];
  for await (const event of runner.ask(req)) events.push(event);
  return { fake, events };
}

/** Event types in order, with each run of consecutive deltas or thinking collapsed to one. */
function shape(events: AnswerEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    if ((e.type === 'delta' || e.type === 'thinking') && last === e.type) continue;
    out.push(e.type);
  }
  return out;
}

function ofType<T extends AnswerEvent['type']>(events: AnswerEvent[], type: T) {
  return events.filter((e): e is Extract<AnswerEvent, { type: T }> => e.type === type);
}

describe('ClaudeRunner Read steps (#16)', () => {
  it('read-steps yields started, step, step-done, step, step-done, then deltas and done', async () => {
    const { events } = await run(fixture('read-steps'));
    expect(shape(events)).toEqual(['started', 'step', 'step-done', 'step', 'step-done', 'delta', 'done']);
  });

  it('the first step is the Read of the text file, without pages', async () => {
    const { events } = await run(fixture('read-steps'));
    expect(ofType(events, 'step')[0]).toEqual({ type: 'step', step: { id: TXT_READ_ID, path: TXT_PATH } });
  });

  it('the second step is the Read of the PDF with pages "1"', async () => {
    const { events } = await run(fixture('read-steps'));
    expect(ofType(events, 'step')[1]).toEqual({
      type: 'step',
      step: { id: PDF_READ_ID, path: PDF_PATH, pages: '1' },
    });
  });

  it('both steps settle ok, in order, with no error', async () => {
    const { events } = await run(fixture('read-steps'));
    expect(ofType(events, 'step-done')).toEqual([
      { type: 'step-done', id: TXT_READ_ID, ok: true },
      { type: 'step-done', id: PDF_READ_ID, ok: true },
    ]);
  });

  it('a failed Read yields a step-done with ok false', async () => {
    const { events } = await run(fixture('read-step-failed'));
    expect(ofType(events, 'step-done').map((e) => ({ id: e.id, ok: e.ok }))).toEqual([
      { id: FAILED_READ_ID, ok: false },
    ]);
  });

  it("the failed step-done's error carries the CLI's pdftoppm message", async () => {
    const { events } = await run(fixture('read-step-failed'));
    expect(ofType(events, 'step-done')[0]?.error ?? '').toContain('pdftoppm');
  });

  it('read-step-failed yields started, step, step-done, thinking, then deltas and done', async () => {
    const { events } = await run(fixture('read-step-failed'));
    expect(shape(events)).toEqual(['started', 'step', 'step-done', 'thinking', 'delta', 'done']);
  });

  it('read-step-failed ends with exactly one terminal event', async () => {
    const { events } = await run(fixture('read-step-failed'));
    expect(events.filter((e) => e.type === 'done' || e.type === 'error').length).toBe(1);
  });

  it('a tool other than Read yields no step or step-done events', async () => {
    const renamed = fixture('read-steps').replaceAll('"name": "Read"', '"name": "Glob"');
    const { events } = await run(renamed);
    expect(events.filter((e) => e.type === 'step' || e.type === 'step-done')).toEqual([]);
  });
});

describe('ClaudeRunner thinking (#16)', () => {
  it('summarized thinking yields started, thinking, then deltas and done', async () => {
    const { events } = await run(fixture('thinking-summarized'));
    expect(shape(events)).toEqual(['started', 'thinking', 'delta', 'done']);
  });

  it("the thinking events' text starts with the recorded summary", async () => {
    const { events } = await run(fixture('thinking-summarized'));
    const text = ofType(events, 'thinking').map((e) => e.text).join('');
    expect(text.startsWith("I'm setting up the equation")).toBe(true);
  });

  it('empty thinking deltas yield no thinking events', async () => {
    const { events } = await run(fixture('normal-answer-with-thinking'));
    expect(ofType(events, 'thinking')).toEqual([]);
  });

  it('a request with showThinking spawns the CLI with --thinking-display summarized', async () => {
    const { fake } = await run(fixture('thinking-summarized'), request({ showThinking: true }));
    const args = fake.spawned[0]?.args ?? [];
    expect(args.slice(args.indexOf('--thinking-display'), args.indexOf('--thinking-display') + 2)).toEqual([
      '--thinking-display',
      'summarized',
    ]);
  });
});
