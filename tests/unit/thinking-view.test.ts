// Thinking view (#16): what each Read step was reading, failure reasons, step
// lines, the section title and the collapsed summary line. Pure functions, so
// no fakes are needed. Expected strings are spec #16's wording.
import { describe, expect, it } from 'vitest';

import {
  classifyRead,
  failureReason,
  stepLine,
  thinkingSummary,
  thinkingTitle,
} from '../../src/core/thinking-view';
import type { StepTarget, ThinkingPart, TurnThinking } from '../../src/core/types';

type StepPart = Extract<ThinkingPart, { kind: 'step' }>;

const PAPER = { textPath: 'C:\\d\\paper-text\\ABCD1234.txt', pdfPath: 'C:\\p\\Smith 2024.pdf' };
const PDFTOPPM =
  'pdftoppm is not installed. Install poppler-utils (e.g. `brew install poppler` or `apt-get install poppler-utils`) to enable PDF page rendering.';

const TEXT: StepTarget = { role: 'text', fileName: 'ABCD1234.txt' };
const PDF: StepTarget = { role: 'pdf', fileName: 'a.pdf' };
const pdfPages = (pages: string): StepTarget => ({ role: 'pdf', fileName: 'a.pdf', pages });
const OTHER: StepTarget = { role: 'other', fileName: 'notes.md' };

function step(target: StepTarget, status: StepPart['status'] = 'running', error?: string): StepPart {
  return { kind: 'step', id: 's', target, status, ...(error !== undefined ? { error } : {}) };
}

const text = (t: string): ThinkingPart => ({ kind: 'text', text: t });

function thinking(parts: ThinkingPart[], startedAt = 1000, answerStartedAt?: number): TurnThinking {
  return { parts, startedAt, ...(answerStartedAt !== undefined ? { answerStartedAt } : {}) };
}

describe('classifyRead (#16)', () => {
  it("the paper's text file is a text read named by its file", () => {
    expect(classifyRead(PAPER.textPath, undefined, PAPER)).toEqual({ role: 'text', fileName: 'ABCD1234.txt' });
  });

  it("the paper's PDF with pages is a pdf read carrying the pages", () => {
    expect(classifyRead(PAPER.pdfPath, '2-5', PAPER)).toEqual({
      role: 'pdf',
      fileName: 'Smith 2024.pdf',
      pages: '2-5',
    });
  });

  it("the paper's PDF without pages is a pdf read without pages", () => {
    expect(classifyRead(PAPER.pdfPath, undefined, PAPER)).toEqual({ role: 'pdf', fileName: 'Smith 2024.pdf' });
  });

  it('the match ignores case', () => {
    expect(classifyRead('c:\\D\\PAPER-TEXT\\abcd1234.TXT', undefined, PAPER).role).toBe('text');
  });

  it('the match treats forward and back slashes as equal', () => {
    expect(classifyRead('C:/p/Smith 2024.pdf', '3', PAPER).role).toBe('pdf');
  });

  it('any other path is an other read', () => {
    expect(classifyRead('C:\\Users\\USER\\notes.md', undefined, PAPER)).toEqual({
      role: 'other',
      fileName: 'notes.md',
    });
  });

  it('with no paper files every read is other', () => {
    expect(classifyRead(PAPER.textPath, undefined, {}).role).toBe('other');
  });

  it('the file name is the last segment of a forward-slash path', () => {
    expect(classifyRead('/home/u/papers/x.pdf', undefined, PAPER).fileName).toBe('x.pdf');
  });

  it('pages pass through for an other read', () => {
    expect(classifyRead('C:\\x\\b.pdf', '4', PAPER).pages).toBe('4');
  });
});

describe('failureReason (#16)', () => {
  it("the CLI's pdftoppm message gives PDF tools not available", () => {
    expect(failureReason(PDFTOPPM)).toBe('PDF tools not available');
  });

  it('a password-protected message gives PDF tools not available', () => {
    expect(failureReason('This PDF is password-protected.')).toBe('PDF tools not available');
  });

  it('the PDF tools match ignores case', () => {
    expect(failureReason('PDFTOPPM exited with code 1')).toBe('PDF tools not available');
  });

  it('PDF tools win over a permission word', () => {
    expect(failureReason('pdftoppm: permission denied')).toBe('PDF tools not available');
  });

  it('a permission message gives not allowed', () => {
    expect(failureReason('Permission to read C:\\x\\a.pdf has been denied.')).toBe('not allowed');
  });

  it('a "not allowed" message gives not allowed', () => {
    expect(failureReason('Reading this file is NOT ALLOWED by your settings')).toBe('not allowed');
  });

  it('a permission message wins over a not-found word', () => {
    expect(failureReason('Denied: file not found in allowed list')).toBe('not allowed');
  });

  it('a does-not-exist message gives file not found', () => {
    expect(failureReason('File does not exist. Current working directory: C:\\w')).toBe('file not found');
  });

  it('an ENOENT message gives file not found', () => {
    expect(failureReason("ENOENT: no such file or directory, open 'C:\\x'")).toBe('file not found');
  });

  it('a not-found message gives file not found', () => {
    expect(failureReason('Path Not Found')).toBe('file not found');
  });

  it("any other error gives its first line, trimmed", () => {
    expect(failureReason('  The file is too large.  \nDetails: 30 MB')).toBe('The file is too large.');
  });

  it('a long first line is cut to 80 characters without an ellipsis', () => {
    expect(failureReason('x'.repeat(100))).toBe('x'.repeat(80));
  });

  it('the line is trimmed before it is cut', () => {
    expect(failureReason(`   ${'y'.repeat(90)}`)).toBe('y'.repeat(80));
  });
});

describe('stepLine, running or done (#16)', () => {
  it("a text read is Reading the paper's text", () => {
    expect(stepLine(step(TEXT))).toBe("Reading the paper's text");
  });

  it('a done text read has the same line', () => {
    expect(stepLine(step(TEXT, 'done'))).toBe("Reading the paper's text");
  });

  it('a PDF page range uses an en dash', () => {
    expect(stepLine(step(pdfPages('2-5')))).toBe('Looking at pages 2\u20135 of the PDF');
  });

  it('a single PDF page is singular', () => {
    expect(stepLine(step(pdfPages('3')))).toBe('Looking at page 3 of the PDF');
  });

  it('a PDF page list with a comma is plural', () => {
    expect(stepLine(step(pdfPages('1,3')))).toBe('Looking at pages 1,3 of the PDF');
  });

  it('a PDF read without pages is Reading the PDF', () => {
    expect(stepLine(step(PDF, 'done'))).toBe('Reading the PDF');
  });

  it('any other read is Trying to read <file name>', () => {
    expect(stepLine(step(OTHER))).toBe('Trying to read notes.md');
  });
});

describe('stepLine, failed (#16)', () => {
  it('a failed PDF page range reads as the spec example', () => {
    expect(stepLine(step(pdfPages('2-5'), 'failed', PDFTOPPM))).toBe(
      "Couldn't read pages 2\u20135 of the PDF: PDF tools not available",
    );
  });

  it('a failed single PDF page is singular', () => {
    expect(stepLine(step(pdfPages('3'), 'failed', 'Permission denied'))).toBe(
      "Couldn't read page 3 of the PDF: not allowed",
    );
  });

  it("a failed text read is Couldn't read the paper's text", () => {
    expect(stepLine(step(TEXT, 'failed', 'File does not exist.'))).toBe(
      "Couldn't read the paper's text: file not found",
    );
  });

  it("a failed PDF read without pages is Couldn't read the PDF", () => {
    expect(stepLine(step(PDF, 'failed', 'The file is too large.'))).toBe(
      "Couldn't read the PDF: The file is too large.",
    );
  });

  it("a failed other read is Couldn't read <file name>", () => {
    expect(stepLine(step(OTHER, 'failed', 'ENOENT'))).toBe("Couldn't read notes.md: file not found");
  });

  it('a failed step without an error uses the reason of an empty error', () => {
    expect(stepLine(step(PDF, 'failed'))).toBe("Couldn't read the PDF: ");
  });
});

describe('thinkingTitle (#16)', () => {
  it('only thinking text is titled Thinking', () => {
    expect(thinkingTitle(thinking([text('a'), text('b')]))).toBe('Thinking');
  });

  it('thinking text and a step is titled Thinking and steps', () => {
    expect(thinkingTitle(thinking([text('a'), step(TEXT, 'done')]))).toBe('Thinking and steps');
  });

  it('only steps is titled Thinking and steps', () => {
    expect(thinkingTitle(thinking([step(PDF, 'failed', 'x')]))).toBe('Thinking and steps');
  });
});

describe('thinkingSummary (#16)', () => {
  it('thinking only gives Thought for N s up to the first Answer text', () => {
    expect(thinkingSummary(thinking([text('a')], 1000, 5000), 99_000)).toBe('Thought for 4 s');
  });

  it('without an Answer yet it counts up to now', () => {
    expect(thinkingSummary(thinking([text('a')], 1000), 3400)).toBe('Thought for 2 s');
  });

  it('it rounds to whole seconds', () => {
    expect(thinkingSummary(thinking([text('a')], 1000, 3600), 99_000)).toBe('Thought for 3 s');
  });

  it('it shows at least 1 s', () => {
    expect(thinkingSummary(thinking([text('a')], 1000, 1200), 99_000)).toBe('Thought for 1 s');
  });

  it("the spec example: thinking, the paper's text and PDF pages 2–5", () => {
    const t = thinking([text('a'), step(TEXT, 'done'), text('b'), step(pdfPages('2-5'), 'done')], 1000, 5000);
    expect(thinkingSummary(t, 99_000)).toBe("Thought for 4 s \u00b7 read the paper's text \u00b7 looked at PDF pages 2\u20135");
  });

  it('a single done PDF page is looked at PDF page N', () => {
    expect(thinkingSummary(thinking([step(pdfPages('3'), 'done')]), 99_000)).toBe('looked at PDF page 3');
  });

  it('a done PDF read without pages is read the PDF', () => {
    expect(thinkingSummary(thinking([step(PDF, 'done')]), 99_000)).toBe('read the PDF');
  });

  it('a done other read is read <file name>', () => {
    expect(thinkingSummary(thinking([step(OTHER, 'done')]), 99_000)).toBe('read notes.md');
  });

  it('with steps but no thinking the line starts with the first step', () => {
    const t = thinking([step(TEXT, 'done'), step(PDF, 'done')]);
    expect(thinkingSummary(t, 99_000)).toBe("read the paper's text \u00b7 read the PDF");
  });

  it('identical phrases appear once', () => {
    const t = thinking([text('a'), step(TEXT, 'done'), step(TEXT, 'done')], 1000, 5000);
    expect(thinkingSummary(t, 99_000)).toBe("Thought for 4 s \u00b7 read the paper's text");
  });

  it('running steps add nothing', () => {
    expect(thinkingSummary(thinking([text('a'), step(PDF, 'running')], 1000, 5000), 99_000)).toBe(
      'Thought for 4 s',
    );
  });

  it('one failed read adds 1 read failed', () => {
    const t = thinking([text('a'), step(pdfPages('2-5'), 'failed', PDFTOPPM)], 1000, 5000);
    expect(thinkingSummary(t, 99_000)).toBe('Thought for 4 s \u00b7 1 read failed');
  });

  it('two failed reads add 2 reads failed', () => {
    const t = thinking([text('a'), step(PDF, 'failed', 'x'), step(TEXT, 'failed', 'y')], 1000, 5000);
    expect(thinkingSummary(t, 99_000)).toBe('Thought for 4 s \u00b7 2 reads failed');
  });

  it('the failure count comes after the successful steps', () => {
    const t = thinking([step(TEXT, 'done'), step(PDF, 'failed', 'x'), step(pdfPages('3'), 'done')]);
    expect(thinkingSummary(t, 99_000)).toBe("read the paper's text \u00b7 looked at PDF page 3 \u00b7 1 read failed");
  });

  it('only a failed read gives just the failure count', () => {
    expect(thinkingSummary(thinking([step(PDF, 'failed', 'x')]), 99_000)).toBe('1 read failed');
  });
});
