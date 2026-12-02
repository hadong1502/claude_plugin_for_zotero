// Claude Runner: runs one question through the local Claude Code CLI and
// yields the Answer as a stream of events (#4). A readable file is scoped by
// the CLI's Read flags (#8).
import { buildCliArgs, buildStdinMessage } from './cli-invocation';
import { classifyFailure } from './failure';
import { canReadPdfPath } from './paper-context';
import { ProcessNotFoundError, type ProcessPort, type RunningProcess } from './process-port';
import { StreamJsonParser, type ParsedEvent } from './stream-parser';
import type { AnswerEvent, ClaudeRequest } from './types';

const CANCELLED = Symbol('cancelled');

export class ClaudeRunner {
  readonly #port: ProcessPort;
  readonly #config: { cliPath: string; workdir: string };
  #running = false;
  #deniedReads: string[] = [];
  #cancelled = false;
  #process: RunningProcess | undefined;
  #signalCancel: () => void = () => {};

  constructor(port: ProcessPort, config: { cliPath: string; workdir: string }) {
    this.#port = port;
    this.#config = config;
  }

  /** Runs the request and yields `started`, `delta`s, then `done` or `error`. */
  ask(request: ClaudeRequest): AsyncIterable<AnswerEvent> {
    return this.#run(request);
  }

  /** Paths of Reads denied in the last run (#8); `[]` when none. */
  deniedReads(): string[] {
    return this.#deniedReads;
  }

  /** Stops the running question, if any; its stream ends with `cancelled`. */
  cancel(): void {
    if (!this.#running || this.#cancelled) return;
    this.#cancelled = true;
    this.#process?.kill();
    this.#signalCancel();
  }

  async *#run(request: ClaudeRequest): AsyncGenerator<AnswerEvent> {
    if (this.#running) {
      yield { type: 'error', kind: 'failed', message: 'Runner is busy' };
      return;
    }
    this.#running = true;
    this.#cancelled = false;
    this.#deniedReads = [];
    const cancelSignal = new Promise<typeof CANCELLED>((resolve) => {
      this.#signalCancel = () => resolve(CANCELLED);
    });
    let proc: RunningProcess | undefined;
    let finished = false;
    try {
      const { cliPath, workdir } = this.#config;
      if (cliPath === '') {
        yield { type: 'error', kind: 'cli-not-found', message: '' };
        return;
      }
      try {
        proc = await this.#port.spawn({ command: cliPath, args: buildCliArgs(forWorkdir(request, workdir), { workdir }), workdir });
      } catch (err) {
        if (err instanceof ProcessNotFoundError) {
          yield { type: 'error', kind: 'cli-not-found', message: cliPath };
          return;
        }
        yield { type: 'error', kind: 'failed', message: err instanceof Error ? err.message : String(err) };
        return;
      }
      this.#process = proc;
      if (this.#cancelled) proc.kill();

      // A write failure (e.g. the CLI already exited) shows up as exit evidence below.
      try {
        await proc.writeStdin(buildStdinMessage(request.content));
        await proc.closeStdin();
      } catch {
        /* classified from the exit code and stderr */
      }

      const parser = new StreamJsonParser();
      const deltas: string[] = [];
      const stepIds = new Set<string>(); // Read tool_use ids, to match their results (#16)
      let initId: string | undefined;
      let started = false;
      let assistantErrorCode: string | undefined;
      let result: Extract<ParsedEvent, { kind: 'result' }> | undefined;
      let readError: unknown;

      const read = (): Promise<string | typeof CANCELLED> => Promise.race([proc!.readStdout(), cancelSignal]);

      outer: while (true) {
        let chunk: string | typeof CANCELLED;
        try {
          chunk = await read();
        } catch (err) {
          readError = err;
          break;
        }
        if (chunk === CANCELLED || this.#cancelled) break;
        const events = chunk === '' ? parser.end() : parser.push(chunk);
        for (const event of events) {
          if (event.kind === 'session') {
            initId = event.sessionId;
            if (!started) {
              started = true;
              yield { type: 'started', sessionId: event.sessionId };
            }
          } else if (event.kind === 'text') {
            deltas.push(event.text);
            yield { type: 'delta', text: event.text };
          } else if (event.kind === 'assistant-error') {
            assistantErrorCode = event.code;
          } else if (event.kind === 'read-denied') {
            this.#deniedReads = event.paths;
          } else if (event.kind === 'thinking') {
            yield { type: 'thinking', text: event.text };
          } else if (event.kind === 'tool-use') {
            // Only Reads become steps; the plugin's Claude has no other tools (#16).
            // A Read without a usable file_path yields no step.
            const { file_path: path, pages } = event.input;
            if (event.name === 'Read' && typeof path === 'string' && path !== '') {
              stepIds.add(event.id);
              const usable = typeof pages === 'string' || (typeof pages === 'number' && Number.isFinite(pages));
              yield {
                type: 'step',
                step: { id: event.id, path, pages: usable ? String(pages) : undefined },
              };
            }
          } else if (event.kind === 'tool-result') {
            if (stepIds.has(event.id)) {
              yield {
                type: 'step-done',
                id: event.id,
                ok: !event.isError,
                error: event.isError ? event.text : undefined,
              };
            }
          } else if (event.kind === 'result') {
            result = event;
            break outer;
          }
        }
        if (this.#cancelled) break;
        if (chunk === '') break;
      }

      if (this.#cancelled) {
        finished = true;
        yield { type: 'error', kind: 'cancelled', message: '' };
        return;
      }

      if (readError !== undefined) {
        finished = true;
        proc.kill();
        yield { type: 'error', kind: 'failed', message: describeError(readError) };
        return;
      }

      if (result && !result.isError) {
        finished = true;
        const text = deltas.length > 0 ? deltas.join('') : result.text;
        const sessionId = result.sessionId ?? initId ?? '';
        void drain(proc);
        yield { type: 'done', text, sessionId };
        return;
      }

      // Failure: let the process finish, then classify from everything it said.
      if (result) {
        // Drain the rest of stdout so the process can exit.
        while (true) {
          let rest: string | typeof CANCELLED;
          try {
            rest = await read();
          } catch {
            break;
          }
          if (rest === CANCELLED || rest === '') break;
        }
      }
      let stderr = '';
      const readStderrFully = async () => {
        try {
          while (true) {
            const part = await proc!.readStderr();
            if (part === '') break;
            stderr += part;
          }
        } catch {
          /* classify with the stderr read so far */
        }
      };
      const exit = await Promise.race([
        (async () => {
          await readStderrFully();
          try {
            return await proc!.wait();
          } catch {
            return { exitCode: null };
          }
        })(),
        cancelSignal,
      ]);
      finished = true;
      if (exit === CANCELLED || this.#cancelled) {
        yield { type: 'error', kind: 'cancelled', message: '' };
        return;
      }
      const failure = classifyFailure({
        assistantErrorCode,
        resultText: result?.text,
        resultErrors: result?.errors ?? [],
        stderr,
        exitCode: exit.exitCode,
      });
      yield { type: 'error', kind: failure.kind, message: failure.message };
    } finally {
      // A consumer that stops early must not leave the CLI running.
      if (proc && !finished) proc.kill();
      this.#running = false;
      this.#process = undefined;
    }
  }
}

/** A workdir without a verified rule path can't scope Read: spawn without any readable file (#8, #11). */
function forWorkdir(request: ClaudeRequest, workdir: string): ClaudeRequest {
  if (request.readableFiles.length === 0 || canReadPdfPath(workdir)) return request;
  return { ...request, readableFiles: [] };
}

function describeError(err: unknown): string {
  const detail = err instanceof Error ? err.message : String(err);
  return detail === '' ? 'Claude CLI process failed' : `Claude CLI process failed: ${detail}`;
}

/** Reads the process to its end in the background; never rejects. */
async function drain(proc: RunningProcess): Promise<void> {
  try {
    const drainStream = async (read: () => Promise<string>) => {
      while ((await read()) !== '') {
        /* discard */
      }
    };
    await Promise.all([drainStream(() => proc.readStdout()), drainStream(() => proc.readStderr())]);
    await proc.wait();
  } catch {
    /* the answer is already delivered */
  }
}
