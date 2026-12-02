// Ask Claude Button and Inline Card wiring (#7). The button goes into the
// PDF reader's text-selection popup; pressing it opens one Inline Card
// (inline-card.ts) anchored to the Selection. Inline Questions run through
// their own Thread Store and Ask Controller, never the Claude Pane's Thread.
// Only one card exists at a time, across all reader tabs. The card's save
// buttons (#9) write a note of the item, or a highlight on the Selection from
// the popup's annotation as captured at the press. Its Continue in Pane
// button (#10) hands the exchange to the Claude Pane (claude-pane.ts).
//
// Reader internals used here (Zotero 10.0.8, resource://zotero/reader/reader.js):
// the selection popup renders inside `.primary-view` or `.secondary-view` of
// the reader document; `reader._internalReader._activePrimaryView` (or
// `_activeSecondaryView`) is the PDF view, whose `getClientRectForPopup(position)`
// gives the Selection's rectangle in its iframe (`_iframe`, `_iframeWindow`),
// and whose `#viewerContainer` scrolls and `#viewer` resizes on zoom.
import { annotationSelection, canAskAboutAnnotations } from '../core/annotation-question';
import { AskController } from '../core/ask-controller';
import type { Box } from '../core/card-placement';
import { itemContextFrom, type ItemLike } from '../core/item-context';
import { ClaudeRunner } from '../core/runner';
import type { SelectionAnnotation } from '../core/saving';
import { ThreadStore } from '../core/thread-store';
import type { ItemContext, Turn } from '../core/types';
import { getPluginInfo } from '../plugin-info';
import { continueInPane, itemPaper } from './claude-pane';
import { getCliPath } from './cli-locator';
import { ensureCliWorkdir } from './cli-workdir';
import { guard, logError } from './errors';
import { InlineCard, removeStyles, type CapturedSelection, type CardAnchor } from './inline-card';
import { addToAnnotation, saveAnnotation, saveAnswerNote } from './library-writer';
import { getPref } from './prefs';
import { snapshotSelection } from './selection-snapshot';
import { createSubprocessPort } from './subprocess-port';

const BUTTON_CLASS = 'cfz-ask-claude';

type PopupHandler = _ZoteroTypes.Reader.EventHandler<'renderTextSelectionPopup'>;
type PopupEvent = _ZoteroTypes.Reader.EventParams<'renderTextSelectionPopup'>;

/** The reader's PDF view, as far as this module uses it. */
interface PdfViewLike {
  _iframe?: HTMLIFrameElement | null;
  _iframeWindow?: (Window & { ResizeObserver?: typeof ResizeObserver }) | null;
  getClientRectForPopup?(position: unknown): ArrayLike<number>;
}

interface InternalReaderLike {
  _activePrimaryView?: PdfViewLike | null;
  _activeSecondaryView?: PdfViewLike | null;
}

/** The selection popup's annotation (`params.annotation`), as far as this module uses it. */
interface PopupAnnotation {
  type?: unknown;
  color?: unknown;
  sortIndex?: unknown;
  text?: unknown;
  pageLabel?: unknown;
  position?: { pageIndex?: unknown; rects?: unknown };
}

interface Registration {
  handler: PopupHandler;
  /** Ask Claude in an annotation's right-click menu (#14). */
  menuHandler: AnnotationMenuHandler;
  store: ThreadStore;
  controller: AskController;
  quitObserver: { observe(): void };
  card: InlineCard | null;
  nextKey: number;
}

let registration: Registration | undefined;

export function registerReaderPopup(): void {
  if (registration) return;
  try {
    const { id } = getPluginInfo();
    const store = new ThreadStore();
    const controller = new AskController({
      store,
      async createRunner() {
        const cliPath = await getCliPath();
        if (cliPath === null) return null;
        const workdir = await ensureCliWorkdir();
        return new ClaudeRunner(createSubprocessPort(), { cliPath, workdir });
      },
      settings: () => ({
        aboutMe: getPref('aboutMe'),
        answerLanguage: getPref('answerLanguage'),
        // #16: ask the CLI for thinking summaries only when the section is shown.
        showThinking: getPref('showThinking'),
      }),
    });
    const handler: PopupHandler = (event) => guard(() => onSelectionPopup(event));
    const menuHandler: AnnotationMenuHandler = (event) => guard(() => onAnnotationMenu(event));
    // Quitting Zotero skips the plugin's shutdown hook, so stop any running
    // CLI here (#1 user story 58).
    const quitObserver = { observe: () => guard(() => controller.cancelAll()) };
    const current: Registration = { handler, menuHandler, store, controller, quitObserver, card: null, nextKey: 1 };
    registration = current;
    Services.obs.addObserver(quitObserver, 'quit-application');
    Zotero.Reader.registerEventListener('renderTextSelectionPopup', handler, id);
    Zotero.Reader.registerEventListener('createAnnotationContextMenu', menuHandler, id);
  } catch (e) {
    logError(e);
  }
}

export function unregisterReaderPopup(): void {
  const current = registration;
  registration = undefined;
  if (!current) return;
  guard(() => Zotero.Reader.unregisterEventListener('renderTextSelectionPopup', current.handler));
  guard(() => Zotero.Reader.unregisterEventListener('createAnnotationContextMenu', current.menuHandler));
  guard(() => current.card?.close());
  current.card = null;
  guard(() => current.controller.cancelAll());
  guard(() => Services.obs.removeObserver(current.quitObserver, 'quit-application'));
  // Buttons in popups that are still open, and the card styles.
  for (const doc of readerDocuments()) {
    guard(() => {
      for (const button of doc.querySelectorAll(`.${BUTTON_CLASS}`)) button.remove();
      removeStyles(doc);
    });
  }
}

/** Appends the Ask Claude Button; must run synchronously in the event. */
function onSelectionPopup(event: PopupEvent): void {
  const { reader, doc, params, append } = event;
  if (reader.type !== 'pdf') return;
  const button = doc.createElement('button');
  button.className = `toolbar-button wide-button ${BUTTON_CLASS}`;
  button.textContent = 'Ask Claude';
  const annotation = params.annotation as unknown as PopupAnnotation;
  button.addEventListener('click', () =>
    guard(() => openCard(reader as unknown as ReaderLike, doc, annotation, button)),
  );
  append(button);
}

interface ReaderLike {
  _item: Zotero.Item;
  /** The reader's tab (xpcom/reader.js). */
  tabID?: string;
  _internalReader?: InternalReaderLike;
  /** The reader document's window, where the Inline Card lives (xpcom/reader.js). */
  _iframeWindow?: Window | null;
  /** Scrolls the reader to a location (xpcom/reader.js). */
  navigate?(location: { annotationID: string }): unknown;
}

function openCard(
  reader: ReaderLike,
  doc: Document,
  annotation: PopupAnnotation,
  button: HTMLElement,
): void {
  const current = registration;
  if (!current) return;
  // Captured now, so the card outlives the popup.
  const selection = captureSelection(annotation);
  const selectionAnnotation = captureAnnotation(annotation);
  const anchor = popupAnchor(reader, doc, annotation, button);
  openCardWith(current, reader, doc, selection, anchor, async (turn) => {
    if (!selectionAnnotation) throw new Error('Inline Card: the Selection was not captured');
    return saveAnnotation(reader._item, selectionAnnotation, turn.question, turn.answer);
  });
}

/**
 * Opens the one Inline Card about `selection`. `saveToPdf` is what the card's
 * save-to-PDF button does: a new Saved Annotation, or appending to the
 * annotation the card was opened from (#14).
 */
function openCardWith(
  current: Registration,
  reader: ReaderLike,
  doc: Document,
  selection: CapturedSelection,
  anchor: CardAnchor,
  saveToPdf: (turn: Turn) => Promise<unknown>,
): void {
  const attachment = reader._item;
  // Started once, here; every question of the card awaits it (#8).
  const selectionSnapshot =
    selection.pageIndex === undefined
      ? Promise.resolve(undefined)
      : snapshotSelection(reader, selection.pageIndex, selection.rects);
  // The item's PDF is the reader's attachment; looked up once, here (#8).
  const paper = itemPaper({ reader: attachment });

  // One card at a time: the old card closes and its run is cancelled.
  current.card?.close();
  const key = current.nextKey++;
  current.card = new InlineCard(doc, key, selection, anchor, {
    store: current.store,
    controller: current.controller,
    defaultModel: () => getPref('defaultModel'),
    itemContext: () => itemContextOf(attachment),
    selectionSnapshot,
    paper,
    logError,
    openLink: (url) => Zotero.launchURL(url),
    onClose: (card) => {
      if (current.card === card) current.card = null;
    },
    saveNote: async (turn) => saveAnswerNote(await noteItemOf(attachment), turn),
    saveAnnotation: saveToPdf,
    continueInPane: (exchange) => continueInPane(attachment, exchange, reader.tabID),
    showThinking: () => getPref('showThinking'),
  });
}

type AnnotationMenuHandler = _ZoteroTypes.Reader.EventHandler<'createAnnotationContextMenu'>;
type AnnotationMenuEvent = _ZoteroTypes.Reader.EventParams<'createAnnotationContextMenu'>;

/**
 * Adds Ask Claude to an annotation's right-click menu (page or sidebar) when
 * exactly one highlight, underline or Area Annotation of a PDF is selected (#14).
 */
function onAnnotationMenu(event: AnnotationMenuEvent): void {
  const { reader, params, append } = event;
  const keys = Array.from((params as { ids?: ArrayLike<unknown> }).ids ?? [], String);
  const libraryID = (reader as unknown as ReaderLike)._item.libraryID;
  const items = keys.map((key) => Zotero.Items.getByLibraryAndKey(libraryID, key) || null);
  const types = items.map((item) => (item && item.isAnnotation() ? String(item.annotationType) : ''));
  if (!canAskAboutAnnotations({ readerType: String(reader.type), annotationTypes: types })) return;
  const item = items[0]!;
  append({
    label: 'Ask Claude',
    onCommand: () =>
      guard(() => {
        // Context-menu events carry no `doc` (only the render events do), so
        // the card goes into the reader's own document (#14).
        const readerLike = reader as unknown as ReaderLike;
        const doc = readerLike._iframeWindow?.document;
        if (!doc) throw new Error('Inline Card: the reader document is not available');
        openAnnotationCard(readerLike, doc, item);
      }),
  });
}

/** Opens the Inline Card about an existing annotation (#14). */
function openAnnotationCard(reader: ReaderLike, doc: Document, item: Zotero.Item): void {
  const current = registration;
  if (!current) return;
  // isEditable covers a read-only library and another member's group annotation (#14).
  const editable = item.isEditable() && !item.annotationIsExternal && !reader._item.deleted;
  const data = annotationSelection({
    type: String(item.annotationType),
    text: item.annotationText ?? '',
    comment: item.annotationComment ?? '',
    pageLabel: item.annotationPageLabel ?? '',
    position: item.annotationPosition ?? '',
    key: item.key,
    editable,
  });
  if (!data) {
    logError(new Error(`Inline Card: annotation ${item.key} has no usable position`));
    return;
  }
  const selection: CapturedSelection = { ...data, pageLabel: data.pageLabel === '' ? undefined : data.pageLabel };
  const win = doc.defaultView;
  // Made in the reader's window so its view code can read the position.
  const position = win
    ? Components.utils.cloneInto({ pageIndex: data.pageIndex, rects: data.rects }, win)
    : undefined;
  // Brings the annotation into view; a failure only loses the scroll (#14).
  guard(() => {
    void Promise.resolve(reader.navigate?.({ annotationID: item.key })).catch(logError);
  });
  const anchor = createAnchor(reader, doc, position, {
    secondary: false,
    popupBox: null,
    fallbackView: toBox(doc.documentElement.getBoundingClientRect()),
    marks: false,
    showOffscreen: true,
  });
  openCardWith(current, reader, doc, selection, anchor, (turn) =>
    addToAnnotation(item.libraryID, data.annotationKey, turn.question, turn.answer),
  );
}

/**
 * The popup's annotation as plain data, copied at the press so a Saved
 * Annotation outlives the popup; null if it has no position.
 */
function captureAnnotation(annotation: PopupAnnotation): SelectionAnnotation | null {
  let position: unknown;
  try {
    position = JSON.parse(JSON.stringify(annotation.position ?? null));
  } catch (e) {
    logError(e);
    return null;
  }
  if (!position || typeof position !== 'object') return null;
  const text = (value: unknown): string | undefined =>
    value === undefined || value === null ? undefined : String(value);
  return {
    type: text(annotation.type),
    color: text(annotation.color),
    sortIndex: text(annotation.sortIndex),
    pageLabel: text(annotation.pageLabel),
    position,
    text: text(annotation.text),
  };
}

/** Where a Saved Note of a reader's attachment goes: its parent item, or the attachment itself. */
async function noteItemOf(attachment: Zotero.Item): Promise<Zotero.Item> {
  if (!attachment.parentItemID) return attachment;
  const parent = await Zotero.Items.getAsync(attachment.parentItemID);
  if (!parent) throw new Error(`Inline Card: item ${attachment.parentItemID} not found`);
  return parent;
}

function captureSelection(annotation: PopupAnnotation): CapturedSelection {
  const text = typeof annotation.text === 'string' ? annotation.text : String(annotation.text ?? '');
  const pageLabel =
    annotation.pageLabel === undefined || annotation.pageLabel === null || annotation.pageLabel === ''
      ? undefined
      : String(annotation.pageLabel);
  const position = annotation.position;
  const pageIndex = typeof position?.pageIndex === 'number' ? position.pageIndex : undefined;
  const rects: number[][] = [];
  const rawRects = position?.rects as ArrayLike<ArrayLike<unknown>> | undefined;
  for (let i = 0; rawRects && i < rawRects.length; i++) {
    rects.push(Array.from(rawRects[i], Number));
  }
  return { text, pageLabel, pageIndex, rects };
}

/** Where an anchor looks for the Selection, and where the card goes if the view can't be measured. */
interface AnchorPlace {
  /** The Selection is in the split view's second pane. */
  secondary: boolean;
  /** Fallback anchor (the popup's box), or null for the view's top centre. */
  popupBox: Box | null;
  /** Fallback view box. */
  fallbackView: Box | null;
  /** Draw the Selection marker; off for an annotation, which shows itself (#14). */
  marks: boolean;
  /**
   * If the first measure puts the Selection outside the view, place the card
   * at the fallback place rather than hiding it; later measures hide it as
   * usual (#14, an annotation may still be scrolling into view).
   */
  showOffscreen?: boolean;
}

/** The anchor for a card opened from the selection popup. */
function popupAnchor(reader: ReaderLike, doc: Document, annotation: PopupAnnotation, button: HTMLElement): CardAnchor {
  return createAnchor(reader, doc, annotation.position, {
    secondary: !!button.closest('.secondary-view'),
    popupBox: toBox(button.closest('.selection-popup')?.getBoundingClientRect()),
    fallbackView:
      toBox(button.closest('.primary-view, .secondary-view')?.getBoundingClientRect()) ??
      toBox(doc.documentElement.getBoundingClientRect()),
    marks: true,
  });
}

/**
 * Tracks the Selection through a PDF view of the reader. If the view cannot
 * be measured, the card stays at the fallback place.
 */
function createAnchor(
  reader: ReaderLike,
  doc: Document,
  position: { pageIndex?: unknown; rects?: unknown } | undefined,
  place: AnchorPlace,
): CardAnchor {
  const internal = reader._internalReader;
  const view = place.secondary ? internal?._activeSecondaryView : internal?._activePrimaryView;
  const fallbackView = place.fallbackView;
  const popupBox =
    place.popupBox ??
    (fallbackView
      ? {
          // The view's top centre, when there is no popup to fall back on.
          left: (fallbackView.left + fallbackView.right) / 2,
          right: (fallbackView.left + fallbackView.right) / 2,
          top: fallbackView.top + 40,
          bottom: fallbackView.top + 40,
        }
      : null);

  const measureView = (): { anchor: Box; view: Box } | null => {
    if (!view?.getClientRectForPopup || !view._iframe || !position) return null;
    const frame = view._iframe.getBoundingClientRect();
    if (frame.width === 0 && frame.height === 0) return null;
    const r = view.getClientRectForPopup(position);
    const [x1, y1, x2, y2] = [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
    if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
    return {
      anchor: { left: frame.left + x1, top: frame.top + y1, right: frame.left + x2, bottom: frame.top + y2 },
      view: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
    };
  };

  let first = true;
  const fallback = () => (popupBox && fallbackView ? { anchor: popupBox, view: fallbackView } : null);
  return {
    measure() {
      const isFirst = first;
      first = false;
      try {
        const measured = measureView();
        if (measured) {
          const { anchor: a, view: v } = measured;
          const inside = a.bottom > v.top && a.top < v.bottom && a.right > v.left && a.left < v.right;
          if (isFirst && place.showOffscreen && !inside) return fallback() ?? measured;
          return measured;
        }
      } catch (e) {
        logError(e);
      }
      return popupBox && fallbackView ? { anchor: popupBox, view: fallbackView } : null;
    },
    marks() {
      if (!place.marks || !view?.getClientRectForPopup || !view._iframe || !position) return [];
      const rects = position.rects as ArrayLike<ArrayLike<unknown>> | undefined;
      const win = doc.defaultView;
      if (!rects || !win) return [];
      const frame = view._iframe.getBoundingClientRect();
      const lines: Box[] = [];
      for (let i = 0; i < rects.length; i++) {
        // One line at a time, made in the reader's window so its code can read it.
        const one = Components.utils.cloneInto(
          { pageIndex: position.pageIndex, rects: [Array.from(rects[i]!, Number)] },
          win,
        );
        const r = view.getClientRectForPopup(one);
        const [x1, y1, x2, y2] = [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
        if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
        lines.push({ left: frame.left + x1, top: frame.top + y1, right: frame.left + x2, bottom: frame.top + y2 });
      }
      return lines;
    },
    watch(onMove, onEscape) {
      const disposers: Array<() => void> = [];
      const listen = (target: EventTarget | null | undefined, type: string, fn: (e: Event) => void, capture = false) => {
        if (!target) return;
        target.addEventListener(type, fn, capture);
        disposers.push(() => target.removeEventListener(type, fn, capture));
      };
      const move = () => onMove();
      const escape = (e: Event) => {
        if ((e as KeyboardEvent).key === 'Escape') onEscape();
      };
      guard(() => listen(doc.defaultView, 'resize', move));
      guard(() => {
        const win = view?._iframeWindow;
        if (!win) return;
        // Scroll events do not bubble; capture catches #viewerContainer's.
        listen(win.document, 'scroll', move, true);
        listen(win, 'resize', move);
        listen(win, 'keydown', escape);
        // Zoom resizes the pages without necessarily scrolling.
        const pages = win.document.getElementById('viewer');
        const Observer = win.ResizeObserver;
        if (pages && Observer) {
          const observer = new Observer(() => onMove());
          observer.observe(pages);
          disposers.push(() => observer.disconnect());
        }
      });
      return () => {
        for (const dispose of disposers.splice(0)) guard(dispose);
      };
    },
  };
}

function toBox(rect: DOMRect | null | undefined): Box | null {
  if (!rect) return null;
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

/** The Item Context of a reader's attachment: its parent's metadata, or its own. */
function itemContextOf(attachment: Zotero.Item): ItemContext {
  const parent = attachment.parentItemID ? Zotero.Items.get(attachment.parentItemID) : null;
  const item = parent || attachment;
  const like: ItemLike = {
    getField: (name) => String(item.getField(name, false, true) ?? ''),
    getCreators: () => item.getCreators(),
  };
  return itemContextFrom(like);
}

/** The documents of every open reader tab. */
function readerDocuments(): Document[] {
  const readers = (Zotero.Reader as unknown as { _readers?: Array<{ _iframeWindow?: Window | null }> })
    ._readers;
  const docs: Document[] = [];
  for (const reader of readers ?? []) {
    try {
      const doc = reader._iframeWindow?.document;
      if (doc) docs.push(doc);
    } catch (e) {
      logError(e);
    }
  }
  return docs;
}
