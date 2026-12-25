// AUTHORED-BY Claude Fable 5.2
import type { Deck } from "@jeswr/solid-slides";

/** Steps remembered per presentation; older steps fall off the far end. */
export const HISTORY_LIMIT = 100;
/** Edits to the same field closer together than this join one undo step. */
export const COALESCE_MS = 1000;

/**
 * Linear undo and redo for one presentation. Each step is a whole deck snapshot: decks are
 * immutable values that share their unchanged slides, so a snapshot costs one object, and
 * restoring one can never leave the deck half-applied.
 */
export class DeckHistory {
  private past: Deck[] = [];
  private future: Deck[] = [];
  private last: { key: string; at: number } | undefined;
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  /**
   * Remembers the deck as it was before an edit. Edits that pass the same `key` in quick
   * succession (typing in one field) extend the step already recorded instead of adding one.
   */
  record(before: Deck, key?: string, now = Date.now()) {
    const joins =
      key !== undefined &&
      this.last?.key === key &&
      now - this.last.at < COALESCE_MS &&
      this.canUndo;
    this.last = key === undefined ? undefined : { key, at: now };
    this.future = [];
    if (!joins) this.past = [...this.past.slice(1 - HISTORY_LIMIT), before];
  }
  /** Steps back from `current`, returning the deck to show, if there is one. */
  undo(current: Deck): Deck | undefined {
    const previous = this.past.at(-1);
    if (!previous) return;
    this.past = this.past.slice(0, -1);
    this.future = [...this.future, current];
    this.last = undefined;
    return previous;
  }
  redo(current: Deck): Deck | undefined {
    const next = this.future.at(-1);
    if (!next) return;
    this.future = this.future.slice(0, -1);
    this.past = [...this.past, current];
    this.last = undefined;
    return next;
  }
  /**
   * Brings someone else's change into every step, so that undo takes back only what was done here.
   * A step it can't be brought into is forgotten, and so are those beyond it.
   */
  rebase(bring: (step: Deck) => Deck | undefined) {
    const nearest = (steps: Deck[]) => {
      const kept: Deck[] = [];
      for (const step of [...steps].reverse()) {
        const next = bring(step);
        if (!next) break;
        kept.unshift(next);
      }
      return kept;
    };
    this.past = nearest(this.past);
    this.future = nearest(this.future);
    this.last = undefined;
  }
}

const content = ({ position: _position, ...rest }: Deck["slides"][number]) => JSON.stringify(rest);
/**
 * The slide to show after an undo or redo: the first one in `after` that is new or whose
 * content differs from `before`. A pure reorder or deletion changes none, so the selection stays.
 */
export function changedSlide(before: Deck, after: Deck): string | undefined {
  const earlier = new Map(before.slides.map((slide) => [slide.id, content(slide)]));
  return after.slides.find((slide) => earlier.get(slide.id) !== content(slide))?.id;
}

const TEXT_FIELDS = "input, select, textarea, [contenteditable=''], [contenteditable='true']";
/** Marks a text field whose value is the deck itself, so the deck history owns its undo. */
export const DECK_FIELD = "data-sld-deck-field";
/**
 * Maps a key press in the editor to a history action, or null to leave the key alone.
 *
 * The choice about text fields: the name, title, body, second column, notes and image
 * description inputs are controlled views of the deck, so Slides already owns their state.
 * The browser's own undo stack for such a field is unreliable (it is dropped whenever the
 * value is replaced from outside: selecting another slide, a redo, a reload from the pod) and
 * it could never undo a layout change or a deleted slide made in between. So inside those
 * marked fields the shortcut drives the deck history, giving one consistent timeline. Every
 * other field (search, the image URL box, the Markdown import and anything inside a dialog)
 * holds local state the deck history knows nothing about, and keeps the browser's native undo.
 */
export function historyShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}): "undo" | "redo" | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  const action =
    key === "z"
      ? event.shiftKey
        ? "redo"
        : "undo"
      : key === "y" && event.ctrlKey && !event.shiftKey
        ? "redo"
        : null;
  if (!action) return null;
  const { target } = event;
  if (typeof Element !== "undefined" && target instanceof Element) {
    if (target.closest("[role='dialog'], [role='alertdialog']")) return null;
    const field = target.closest(TEXT_FIELDS);
    if (field && !field.hasAttribute(DECK_FIELD)) return null;
  }
  return action;
}
