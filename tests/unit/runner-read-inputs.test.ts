// Claude Runner, Read inputs (#16): a Read without a usable file_path yields no
// step; pages is used only as a string or a finite number.
import { describe, expect, it } from 'vitest';

import { ClaudeRunner } from '../../src/core/runner';
import type { AnswerEvent } from '../../src/core/types';
import { fakePort } from './helpers/fake-process';

function stream(input: unknown): string {
  const assistant = {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input }] },
  };
  const result = { type: 'result', is_error: false, result: 'ok', session_id: 's1' };
  return [{ type: 'system', subtype: 'init', session_id: 's1' }, assistant, result]
    .map((e) => JSON.stringify(e))
    .join('\n') + '\n';
}

async function steps(input: unknown) {
  const runner = new ClaudeRunner(fakePort(stream(input)).port, { cliPath: 'c', workdir: 'w' });
  const events: AnswerEvent[] = [];
  for await (const e of runner.ask({
    content: [{ type: 'text', text: 'Q' }],
    model: 'haiku',
    systemPrompt: 's',
    readableFiles: [],
  })) events.push(e);
  return events.flatMap((e) => (e.type === 'step' ? [e.step] : []));
}

describe('runner Read inputs (#16)', () => {
  it.each([[{}], [{ file_path: '' }], [{ file_path: 5 }], [{ file_path: null }]])(
    'no step without a non-empty string file_path: %j',
    async (input) => {
      expect(await steps(input)).toEqual([]);
    },
  );

  it('keeps a string or finite number pages, drops anything else', async () => {
    expect((await steps({ file_path: 'a.pdf', pages: '1-3' }))[0].pages).toBe('1-3');
    expect((await steps({ file_path: 'a.pdf', pages: 4 }))[0].pages).toBe('4');
    expect((await steps({ file_path: 'a.pdf', pages: { x: 1 } }))[0].pages).toBeUndefined();
    expect((await steps({ file_path: 'a.pdf', pages: Infinity }))[0].pages).toBeUndefined();
    expect((await steps({ file_path: 'a.pdf', pages: null }))[0].pages).toBeUndefined();
  });
});
