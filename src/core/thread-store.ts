// Thread Store (pure, in-memory, never persisted): one Thread of Turns per
// ThreadKey, with change notifications for the views. importExchange carries a
// Continue in Pane exchange over as one-shot prior context for the next question.
import type { ErrorKind, ModelAlias, StepTarget, Thread, ThreadKey, Turn, TurnThinking } from './types';

export class ThreadStore {
  readonly #threads = new Map<ThreadKey, Thread>();
  readonly #listeners = new Set<(key: ThreadKey) => void>();
  /** Continue in Pane exchanges held as one-shot prior context (#10). */
  readonly #prior = new Map<ThreadKey, { question: string; answer: string }>();
  #nextTurnId = 1;

  /** The Thread for `key`; empty if nothing was asked yet. Returns a deep copy. */
  get(key: ThreadKey): Thread {
    const thread = this.#threads.get(key);
    return thread ? copyThread(thread) : { key, turns: [] };
  }

  /** Adds a streaming turn and returns its id. */
  appendQuestion(
    key: ThreadKey,
    question: string,
    model: ModelAlias,
    source: 'pane' | 'inline',
  ): string {
    let thread = this.#threads.get(key);
    if (!thread) {
      thread = { key, turns: [] };
      this.#threads.set(key, thread);
    }
    const id = `turn-${this.#nextTurnId++}`;
    thread.turns.push({ id, question, answer: '', model, status: 'streaming', source });
    this.#notify(key);
    return id;
  }

  /**
   * Appends Answer text. With `now`, the first Answer text after Thinking
   * records when the Answer started (#16).
   */
  appendDelta(key: ThreadKey, turnId: string, text: string, now?: number): void {
    this.#update(key, turnId, (turn) => {
      turn.answer += text;
      if (turn.thinking && turn.thinking.answerStartedAt === undefined && now !== undefined) {
        turn.thinking.answerStartedAt = now;
      }
    });
  }

  /** Appends summarized thinking text to the turn's Thinking (#16). */
  appendThinking(key: ThreadKey, turnId: string, text: string, now: number): void {
    this.#update(key, turnId, (turn) => {
      turn.thinking ??= { parts: [], startedAt: now };
      const last = turn.thinking.parts[turn.thinking.parts.length - 1];
      if (last?.kind === 'text') last.text += text;
      else turn.thinking.parts.push({ kind: 'text', text });
    });
  }

  /** Adds a running Read step to the turn's Thinking (#16). */
  addStep(key: ThreadKey, turnId: string, id: string, target: StepTarget, now: number): void {
    this.#update(key, turnId, (turn) => {
      turn.thinking ??= { parts: [], startedAt: now };
      turn.thinking.parts.push({ kind: 'step', id, target: { ...target }, status: 'running' });
    });
  }

  /** Marks a Read step done or failed; an unknown step id is a no-op (#16). */
  settleStep(key: ThreadKey, turnId: string, id: string, ok: boolean, error?: string): void {
    const turn = this.#threads.get(key)?.turns.find((t) => t.id === turnId);
    const step = turn?.thinking?.parts.find((p) => p.kind === 'step' && p.id === id);
    if (!step || step.kind !== 'step') return;
    this.#update(key, turnId, () => {
      if (ok) {
        step.status = 'done';
      } else {
        step.status = 'failed';
        if (error !== undefined) step.error = error;
      }
    });
  }

  finish(key: ThreadKey, turnId: string, sessionId: string, now?: number): void {
    this.#update(key, turnId, (turn, thread) => {
      markEnded(turn, now);
      turn.status = 'done';
      thread.sessionId = sessionId;
    });
  }

  /** Marks the turn stopped, keeping the partial Answer. */
  stop(key: ThreadKey, turnId: string, now?: number): void {
    this.#update(key, turnId, (turn) => {
      markEnded(turn, now);
      turn.status = 'stopped';
    });
  }

  fail(key: ThreadKey, turnId: string, kind: ErrorKind, message: string, now?: number): void {
    this.#update(key, turnId, (turn) => {
      markEnded(turn, now);
      turn.status = 'error';
      turn.error = { kind, message };
    });
  }

  clear(key: ThreadKey): void {
    this.#prior.delete(key);
    if (this.#threads.delete(key)) this.#notify(key);
  }

  /**
   * Continue in Pane (#10): appends the inline exchange as a done turn. An
   * empty Thread adopts the inline session id, so the next follow-up resumes
   * that CLI session; otherwise (or with no session id) the exchange is held as
   * prior context for the next question only.
   */
  importExchange(
    key: ThreadKey,
    exchange: { question: string; answer: string; model: ModelAlias; sessionId?: string },
  ): void {
    let thread = this.#threads.get(key);
    if (!thread) {
      thread = { key, turns: [] };
      this.#threads.set(key, thread);
    }
    const { question, answer, model, sessionId } = exchange;
    if (thread.turns.length === 0 && sessionId) {
      thread.sessionId = sessionId;
    } else {
      this.#prior.set(key, { question, answer });
    }
    const id = `turn-${this.#nextTurnId++}`;
    thread.turns.push({ id, question, answer, model, status: 'done', source: 'inline' });
    this.#notify(key);
  }

  /** Returns the held prior exchange for `key` and forgets it (#10). */
  takePriorExchange(key: ThreadKey): { question: string; answer: string } | undefined {
    const prior = this.#prior.get(key);
    this.#prior.delete(key);
    return prior;
  }

  /** Calls `listener` with the key of every Thread that changes. */
  subscribe(listener: (key: ThreadKey) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Applies `change` to the turn and notifies; unknown key or turn is a silent no-op. */
  #update(key: ThreadKey, turnId: string, change: (turn: Turn, thread: Thread) => void): void {
    const thread = this.#threads.get(key);
    const turn = thread?.turns.find((t) => t.id === turnId);
    if (!thread || !turn) return;
    change(turn, thread);
    this.#notify(key);
  }

  #notify(key: ThreadKey): void {
    for (const listener of [...this.#listeners]) listener(key);
  }
}

/**
 * A deep copy of a Thread. Not `structuredClone`: Zotero's plugin sandbox
 * has no such global (#1). Turns hold strings, one flat `error` and an
 * optional Thinking whose step parts hold one flat target (#16).
 */
function copyThread(thread: Thread): Thread {
  return {
    ...thread,
    turns: thread.turns.map((turn) => {
      const copy: Turn = { ...turn };
      if (turn.error) copy.error = { ...turn.error };
      if (turn.thinking) copy.thinking = copyThinking(turn.thinking);
      return copy;
    }),
  };
}

function copyThinking(thinking: TurnThinking): TurnThinking {
  return {
    ...thinking,
    parts: thinking.parts.map((part) =>
      part.kind === 'step' ? { ...part, target: { ...part.target } } : { ...part },
    ),
  };
}

/** Records when a turn with Thinking ended, once (#16). */
function markEnded(turn: Turn, now: number | undefined): void {
  if (turn.thinking && turn.thinking.endedAt === undefined && now !== undefined) {
    turn.thinking.endedAt = now;
  }
}
