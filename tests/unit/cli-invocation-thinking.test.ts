// CLI arguments for Thinking (#16): with the preference on, the arguments ask
// for summarized thinking right after --model <alias>; thinking is never
// forced. Pure function, so no fakes are needed.
import { describe, expect, it } from 'vitest';

import { buildCliArgs } from '../../src/core/cli-invocation';
import type { ClaudeRequest } from '../../src/core/types';

const WORKDIR = 'D:\\zotero\\claude-for-zotero\\cli-workdir';

function request(overrides: Partial<ClaudeRequest> = {}): ClaudeRequest {
  return {
    content: [{ type: 'text', text: 'What is this?' }],
    model: 'sonnet',
    systemPrompt: 'SP',
    readableFiles: [],
    ...overrides,
  };
}

/** The four arguments starting at --model. */
function fromModel(args: string[]): string[] {
  const at = args.indexOf('--model');
  return args.slice(at, at + 4);
}

describe('buildCliArgs with showThinking (#16)', () => {
  it('showThinking puts --thinking-display summarized directly after --model sonnet', () => {
    expect(fromModel(buildCliArgs(request({ showThinking: true })))).toEqual([
      '--model',
      'sonnet',
      '--thinking-display',
      'summarized',
    ]);
  });

  it('showThinking follows the model alias of the request', () => {
    expect(fromModel(buildCliArgs(request({ model: 'haiku', showThinking: true })))).toEqual([
      '--model',
      'haiku',
      '--thinking-display',
      'summarized',
    ]);
  });

  it('a follow-up with showThinking ends --model, --thinking-display, --resume, then the tool flags', () => {
    const args = buildCliArgs(request({ showThinking: true, resumeSessionId: 'abc' }));
    expect(args.slice(-8)).toEqual([
      '--model',
      'sonnet',
      '--thinking-display',
      'summarized',
      '--resume',
      'abc',
      '--tools',
      '',
    ]);
  });

  it('with a readable file the flag still comes before the Read tool flags', () => {
    const args = buildCliArgs(request({ showThinking: true, readableFiles: ['C:\\p\\a.pdf'] }), {
      workdir: WORKDIR,
    });
    expect(fromModel(args).concat(args[args.indexOf('--model') + 4] ?? '')).toEqual([
      '--model',
      'sonnet',
      '--thinking-display',
      'summarized',
      '--tools',
    ]);
  });

  // Characterization of the off state: these hold before and after #16.
  it('without showThinking there is no --thinking-display', () => {
    expect(buildCliArgs(request())).not.toContain('--thinking-display');
  });

  it('with showThinking false there is no --thinking-display', () => {
    expect(buildCliArgs(request({ showThinking: false }))).not.toContain('--thinking-display');
  });

  it('with showThinking false the arguments equal those of a request without it', () => {
    expect(buildCliArgs(request({ showThinking: false, resumeSessionId: 'abc' }))).toEqual(
      buildCliArgs(request({ resumeSessionId: 'abc' })),
    );
  });

  it('--thinking is never added, even with showThinking', () => {
    expect(buildCliArgs(request({ showThinking: true, resumeSessionId: 'abc' }))).not.toContain('--thinking');
  });
});
