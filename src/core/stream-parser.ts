// Stream-json parser (#4): turns the Claude CLI's stdout (one JSON event per
// line) into the few events the Runner cares about (#1, #4).

export type ParsedEvent =
  | { kind: 'session'; sessionId: string }
  | { kind: 'text'; text: string }
  | { kind: 'assistant-error'; code: string }
  | { kind: 'read-denied'; paths: string[] }
  | { kind: 'result'; isError: boolean; text: string; sessionId?: string; errors: string[] }
  // #16: summarized thinking, tool calls and their results.
  | { kind: 'thinking'; text: string }
  | { kind: 'tool-use'; id: string; name: string; input: Record<string, unknown> }
  | { kind: 'tool-result'; id: string; isError: boolean; text: string };

export class StreamJsonParser {
  private buffer = '';
  /** tool_use ids already emitted; the CLI can repeat an assistant message (#16). */
  private readonly seenToolUses = new Set<string>();
  /** Thinking state of this run: a later block's first text gets a paragraph break (#16). */
  private readonly thinking = { seen: false, newBlock: false };

  /** Returns the events completed by this chunk, in order. */
  push(chunk: string): ParsedEvent[] {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return lines.flatMap((line) => parseLine(line, this.seenToolUses, this.thinking));
  }

  /** Flushes a final line without a trailing newline. */
  end(): ParsedEvent[] {
    const rest = this.buffer;
    this.buffer = '';
    return parseLine(rest, this.seenToolUses, this.thinking);
  }
}

function parseLine(
  rawLine: string,
  seenToolUses: Set<string>,
  thinking: { seen: boolean; newBlock: boolean },
): ParsedEvent[] {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (line.trim() === '') return [];
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return [];
  }
  if (typeof json !== 'object' || json === null) return [];
  const event = json as Record<string, any>;

  switch (event.type) {
    case 'system':
      return event.subtype === 'init' && typeof event.session_id === 'string'
        ? [{ kind: 'session', sessionId: event.session_id }]
        : [];
    case 'stream_event': {
      const inner = event.event;
      const delta = inner?.delta;
      if (inner?.type === 'content_block_start' && inner.content_block?.type === 'thinking') {
        thinking.newBlock = thinking.seen;
        return [];
      }
      if (inner?.type !== 'content_block_delta') return [];
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
        return [{ kind: 'text', text: delta.text }];
      }
      // Summarized thinking (#16); empty deltas (no --thinking-display) and
      // signature deltas carry nothing to show.
      if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking !== '') {
        const text = thinking.newBlock ? `

${delta.thinking}` : delta.thinking;
        thinking.newBlock = false;
        thinking.seen = true;
        return [{ kind: 'thinking', text }];
      }
      return [];
    }
    case 'assistant': {
      const events: ParsedEvent[] =
        typeof event.error === 'string' ? [{ kind: 'assistant-error', code: event.error }] : [];
      for (const block of contentBlocks(event)) {
        if (block?.type !== 'tool_use' || typeof block.id !== 'string' || seenToolUses.has(block.id)) continue;
        seenToolUses.add(block.id);
        events.push({
          kind: 'tool-use',
          id: block.id,
          name: typeof block.name === 'string' ? block.name : '',
          input: typeof block.input === 'object' && block.input !== null ? block.input : {},
        });
      }
      return events;
    }
    case 'user':
      // Tool results, matched to their tool_use by id (#16).
      return contentBlocks(event).flatMap((block: any): ParsedEvent[] =>
        block?.type === 'tool_result' && typeof block.tool_use_id === 'string'
          ? [{ kind: 'tool-result', id: block.tool_use_id, isError: block.is_error === true, text: resultText(block.content) }]
          : [],
      );
    case 'result': {
      // Denied Reads are reported just before the result (#8).
      const paths: string[] = Array.isArray(event.permission_denials)
        ? event.permission_denials.flatMap((d: any) =>
            d?.tool_name === 'Read' && typeof d.tool_input?.file_path === 'string' ? [d.tool_input.file_path] : [],
          )
        : [];
      const denied: ParsedEvent[] = paths.length > 0 ? [{ kind: 'read-denied', paths }] : [];
      return [
        ...denied,
        {
          kind: 'result',
          isError: event.is_error === true,
          text: typeof event.result === 'string' ? event.result : '',
          ...(typeof event.session_id === 'string' ? { sessionId: event.session_id } : {}),
          errors: Array.isArray(event.errors) ? event.errors.map(String) : [],
        },
      ];
    }
    default:
      return [];
  }
}

/** The content blocks of an assistant or user message (#16). */
function contentBlocks(event: Record<string, any>): any[] {
  const content = event.message?.content;
  return Array.isArray(content) ? content : [];
}

/** A tool_result's text: a string as is, or its text blocks joined, images ignored (#16). */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
    .map((b: any) => b.text as string)
    .join('\n');
}
