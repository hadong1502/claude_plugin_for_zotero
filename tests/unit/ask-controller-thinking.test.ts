// Ask Controller, Thinking (#16): the showThinking setting reaches the request;
// thinking, step and step-done events reach the Thread Store with step targets
// classified against the run's paper files; the first-Answer time comes from
// the injected clock. The scripted runner is a boundary fake for the CLI
// process, the clock is faked, and the fake PaperSource stands in for Zotero;
// the Thread Store and Context Builder are real.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AskController, type PaperSource, type RunnerLike } from '../../src/core/ask-controller';
import { ThreadStore } from '../../src/core/thread-store';
import type { AnswerEvent, ClaudeRequest, ItemContext } from '../../src/core/types';

const KEY = 16;
const ITEM: ItemContext = { title: 'T', creators: ['A'], year: '2017', abstract: 'Abs.' };
const SETTINGS = { aboutMe: 'A student', answerLanguage: 'English' };
const PDF = 'C:\\p\\a.pdf';
const TXT = 'C:\\d\\paper-text\\ABCD1234.txt';
const QUESTION = 'What is attention?';

type Step = AnswerEvent | { tick: number };

/** Replays a script of Answer events; a `tick` step moves the fake clock. */
class ScriptedRunner implements RunnerLike {
  readonly requests: ClaudeRequest[] = [];
  readonly #steps: Step[];
  readonly #setClock: (t: number) => void;

  constructor(steps: Step[], setClock: (t: number) => void) {
    this.#steps = steps;
    this.#setClock = setClock;
  }

  cancel(): void {}

  async *ask(request: ClaudeRequest): AsyncGenerator<AnswerEvent> {
    this.requests.push(request);
    for (const step of this.#steps) {
      if ('tick' in step) this.#setClock(step.tick);
      else yield step;
    }
  }
}

const DONE: AnswerEvent = { type: 'done', text: 'A', sessionId: 's1' };

function paperSource(): PaperSource {
  return { pdfPath: PDF, loadText: async () => 'Full text.', textFile: async () => TXT };
}

function setup(
  steps: Step[],
  settings: { aboutMe: string; answerLanguage: string; showThinking?: boolean } = SETTINGS,
  options: { withClock?: boolean } = {},
) {
  let clock = 1000;
  const runner = new ScriptedRunner(steps, (t) => {
    clock = t;
  });
  const store = new ThreadStore();
  const controller = new AskController({
    store,
    createRunner: async () => runner,
    settings: () => settings,
    ...(options.withClock === false ? {} : { now: () => clock }),
  });
  return { runner, store, controller };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('AskController request flag (#16)', () => {
  it('showThinking on in the settings sets request.showThinking', async () => {
    const { runner, controller } = setup([DONE], { ...SETTINGS, showThinking: true });
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(runner.requests[0]?.showThinking).toBe(true);
  });

  // Characterization of the off state: holds before and after #16.
  it('showThinking off in the settings leaves request.showThinking not true', async () => {
    const { runner, controller } = setup([DONE], { ...SETTINGS, showThinking: false });
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(runner.requests[0]?.showThinking !== true).toBe(true);
  });

  it('showThinking missing from the settings leaves request.showThinking not true', async () => {
    const { runner, controller } = setup([DONE]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(runner.requests[0]?.showThinking !== true).toBe(true);
  });
});

describe('AskController thinking events (#16)', () => {
  it('thinking events are stored as one merged text part', async () => {
    const { store, controller } = setup([
      { type: 'thinking', text: 'Let me' },
      { type: 'thinking', text: ' see.' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(store.get(KEY).turns[0]?.thinking?.parts).toEqual([{ kind: 'text', text: 'Let me see.' }]);
  });

  it('the Thinking start time is the injected clock at the first thinking event', async () => {
    const { store, controller } = setup([
      { tick: 2000 },
      { type: 'thinking', text: 'Hmm.' },
      { tick: 3000 },
      { type: 'thinking', text: ' Ok.' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(store.get(KEY).turns[0]?.thinking?.startedAt).toBe(2000);
  });

  it('the first-Answer time is the injected clock at the first delta', async () => {
    const { store, controller } = setup([
      { tick: 2000 },
      { type: 'thinking', text: 'Hmm.' },
      { tick: 6000 },
      { type: 'delta', text: 'The' },
      { tick: 7000 },
      { type: 'delta', text: ' end' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(store.get(KEY).turns[0]?.thinking?.answerStartedAt).toBe(6000);
  });

  it('without an injected clock the times come from Date.now', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_700_000_000_000);
    const { store, controller } = setup([{ type: 'thinking', text: 'Hmm.' }, DONE], SETTINGS, {
      withClock: false,
    });
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(store.get(KEY).turns[0]?.thinking?.startedAt).toBe(1_700_000_000_000);
  });

  it('the Answer and the turn end are unaffected by the Thinking', async () => {
    const { store, controller } = setup([
      { type: 'thinking', text: 'Hmm.' },
      { type: 'delta', text: 'The answer.' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    const turn = store.get(KEY).turns[0];
    expect({ answer: turn?.answer, status: turn?.status, parts: turn?.thinking?.parts.length }).toEqual({
      answer: 'The answer.',
      status: 'done',
      parts: 1,
    });
  });

  it('a stopped run keeps the Thinking that had arrived', async () => {
    const { store, controller } = setup([
      { type: 'thinking', text: 'Hmm.' },
      { type: 'error', kind: 'cancelled', message: '' },
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    const turn = store.get(KEY).turns[0];
    expect({ status: turn?.status, parts: turn?.thinking?.parts }).toEqual({
      status: 'stopped',
      parts: [{ kind: 'text', text: 'Hmm.' }],
    });
  });
});

describe('AskController step events (#16)', () => {
  it("a Read of the paper's text file is stored as a text step, settled done", async () => {
    const { store, controller } = setup([
      { type: 'step', step: { id: 's1', path: TXT } },
      { type: 'step-done', id: 's1', ok: true },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku', { paper: paperSource() });
    expect(store.get(KEY).turns[0]?.thinking?.parts).toEqual([
      { kind: 'step', id: 's1', target: { role: 'text', fileName: 'ABCD1234.txt' }, status: 'done' },
    ]);
  });

  it("a Read of the paper's PDF with pages is stored as a pdf step with those pages", async () => {
    const { store, controller } = setup([{ type: 'step', step: { id: 's1', path: PDF, pages: '2-5' } }, DONE]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku', { paper: paperSource() });
    expect(store.get(KEY).turns[0]?.thinking?.parts).toEqual([
      { kind: 'step', id: 's1', target: { role: 'pdf', fileName: 'a.pdf', pages: '2-5' }, status: 'running' },
    ]);
  });

  it('a failed Read is stored as a failed step with its error', async () => {
    const { store, controller } = setup([
      { type: 'step', step: { id: 's1', path: PDF, pages: '1-2' } },
      { type: 'step-done', id: 's1', ok: false, error: 'pdftoppm is not installed.' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku', { paper: paperSource() });
    expect(store.get(KEY).turns[0]?.thinking?.parts).toEqual([
      {
        kind: 'step',
        id: 's1',
        target: { role: 'pdf', fileName: 'a.pdf', pages: '1-2' },
        status: 'failed',
        error: 'pdftoppm is not installed.',
      },
    ]);
  });

  it('without a chosen paper a Read is stored as an other step', async () => {
    const { store, controller } = setup([{ type: 'step', step: { id: 's1', path: TXT } }, DONE]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku');
    expect(store.get(KEY).turns[0]?.thinking?.parts).toEqual([
      { kind: 'step', id: 's1', target: { role: 'other', fileName: 'ABCD1234.txt' }, status: 'running' },
    ]);
  });

  it('a step before any thinking sets the start time from the injected clock', async () => {
    const { store, controller } = setup([
      { tick: 1500 },
      { type: 'step', step: { id: 's1', path: TXT } },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku', { paper: paperSource() });
    expect(store.get(KEY).turns[0]?.thinking?.startedAt).toBe(1500);
  });

  it('thinking, a step and more thinking keep their order', async () => {
    const { store, controller } = setup([
      { type: 'thinking', text: 'First.' },
      { type: 'step', step: { id: 's1', path: TXT } },
      { type: 'step-done', id: 's1', ok: true },
      { type: 'thinking', text: 'Then.' },
      DONE,
    ]);
    await controller.ask(KEY, ITEM, QUESTION, 'haiku', { paper: paperSource() });
    expect(store.get(KEY).turns[0]?.thinking?.parts.map((p) => p.kind)).toEqual(['text', 'step', 'text']);
  });
});
