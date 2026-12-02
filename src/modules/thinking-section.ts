// A turn's Thinking section (#16), shared by the Claude Pane and the Inline
// Card: a ▸/▾ toggle line and, while open, the summarized thinking as plain
// text with each Read step on its own line. Text goes in with textContent
// only, never as HTML. Wording and the open/collapsed rule are the pure
// functions of src/core/thinking-view.ts; the user's toggle is kept here, per
// turn, for as long as the section lives.
import { stepLine, thinkingOpen, thinkingSummary, thinkingTitle } from '../core/thinking-view';
import type { ThinkingPart, Turn } from '../core/types';

/** Creates an element of the host document with one class. */
export type MakeElement = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
) => HTMLElementTagNameMap[K];

export class ThinkingSection {
  readonly element: HTMLElement;
  readonly #make: MakeElement;
  /** Class prefix, e.g. `claude-pane-thinking` or `cfz-card-thinking`. */
  readonly #prefix: string;
  readonly #toggle: HTMLButtonElement;
  readonly #arrow: HTMLElement;
  readonly #label: HTMLElement;
  readonly #body: HTMLElement;
  /** The user's last toggle; undefined until they press it. */
  #userOpen: boolean | undefined;
  /** When this section first saw the turn ended, so its summary time stays put. */
  #endedAt: number | undefined;
  #last: { turn: Turn; enabled: boolean } | undefined;

  constructor(make: MakeElement, prefix: string) {
    this.#make = make;
    this.#prefix = prefix;
    this.element = make('div', prefix);
    this.element.hidden = true;
    this.#toggle = make('button', `${prefix}-toggle`);
    this.#toggle.type = 'button';
    this.#arrow = make('span', `${prefix}-arrow`);
    this.#label = make('span', `${prefix}-label`);
    this.#toggle.append(this.#arrow, this.#label);
    this.#toggle.addEventListener('click', () => this.#onToggle());
    this.#body = make('div', `${prefix}-body`);
    this.element.append(this.#toggle, this.#body);
  }

  /**
   * Shows `turn`'s Thinking, or hides the section when it has no parts or
   * `enabled` (the showThinking preference) is off. `now` is the clock for the
   * summary's thinking time. Only what changed is touched.
   */
  update(turn: Turn, enabled: boolean, now: number): void {
    this.#last = { turn, enabled };
    const thinking = enabled ? turn.thinking : undefined;
    if (!thinking || thinking.parts.length === 0) {
      this.element.hidden = true;
      return;
    }
    this.element.hidden = false;
    if (turn.status !== 'streaming') this.#endedAt ??= now;
    const open = thinkingOpen(turn, this.#userOpen);
    const title = thinkingTitle(thinking);
    const label = open
      ? title
      : thinkingSummary(thinking, turn.status === 'streaming' ? now : (this.#endedAt ?? now)) || title;
    setText(this.#arrow, open ? '▾' : '▸');
    setText(this.#label, label);
    this.#toggle.setAttribute('aria-expanded', String(open));
    this.#toggle.title = open ? `Hide ${title.toLowerCase()}` : `Show ${title.toLowerCase()}`;
    this.#body.hidden = !open;
    // A collapsed body is brought up to date when it opens.
    if (open) this.#renderParts(thinking.parts);
  }

  #onToggle(): void {
    const last = this.#last;
    if (!last) return;
    this.#userOpen = !thinkingOpen(last.turn, this.#userOpen);
    this.update(last.turn, last.enabled, Date.now());
  }

  /** One child per part, reused while its kind stays the same. */
  #renderParts(parts: ThinkingPart[]): void {
    const children = Array.from(this.#body.children) as HTMLElement[];
    parts.forEach((part, i) => {
      const className = part.kind === 'text' ? `${this.#prefix}-text` : `${this.#prefix}-step`;
      let child = children[i];
      if (!child || !child.classList.contains(className)) {
        const fresh = this.#make('div', className);
        if (child) child.replaceWith(fresh);
        else this.#body.append(fresh);
        children[i] = fresh;
        child = fresh;
      }
      if (part.kind === 'text') {
        setText(child, part.text);
      } else {
        setText(child, stepLine(part));
        child.classList.toggle(`${this.#prefix}-step-failed`, part.status === 'failed');
      }
    });
    for (const extra of children.slice(parts.length)) extra.remove();
  }
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
