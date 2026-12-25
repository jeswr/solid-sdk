// AUTHORED-BY Claude Opus 5.6
/**
 * The way in and out of the grid by keyboard. Tab moves between cells, as in any spreadsheet, so
 * Escape first turns the next Tab into the page's own. The canvas is the grid's place in the
 * page's Tab order; the engine passes focus on from there to the element that takes the typing.
 */
import { CELL_EDITOR } from "./names";
import { LEAVE } from "./speech";

/** The engine takes focus back from these, so Tab could never get past the first of them. */
const BOUNCED = 'button:is([data-u-comp="button"], [data-u-comp="sheet-bar-append-button"])';
const CANVAS = 'canvas[id^="univer-sheet-main-canvas"]';

export function gridKeyboard(
  container: HTMLElement,
  grid: {
    editing(): boolean;
    say(text: string): void;
    heading(axis: "column" | "row"): string;
    /** Focus came to the grid or left it. */
    moved(): void;
    /** The engine's own note of whether keys are for the cells. */
    typesInCells(value: boolean): void;
  },
): { dispose(): void } {
  /** Whether the last thing used was the keyboard. */
  let keyed = false;
  let leaving = false;
  let passing = false;
  const inCells = (target: EventTarget | null) =>
    target instanceof HTMLElement && target.id === CELL_EDITOR;
  const leave = (value: boolean) => {
    leaving = value;
    container.toggleAttribute("data-leaving", value);
  };
  const keydown = (event: KeyboardEvent) => {
    keyed = true;
    if (event.isComposing || !inCells(event.target)) return;
    const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
    if (["Shift", "Control", "Alt", "Meta"].includes(key)) return;
    const ready = leaving;
    leave(false);
    if (key === "Tab" && ready && !ctrlKey && !metaKey && !altKey) {
      const canvas = container.querySelector<HTMLElement>(CANVAS);
      if (!canvas) return;
      // Only the engine must miss this Tab. The browser moves on from the canvas.
      event.stopImmediatePropagation();
      passing = true;
      canvas.focus({ preventScroll: true });
      passing = false;
      return;
    }
    if (grid.editing()) return;
    if (key === "Escape") {
      leave(true);
      container.toggleAttribute("data-keyboard", true);
      grid.say(LEAVE);
    } else if ((ctrlKey || metaKey) && altKey && shiftKey && (code === "KeyC" || code === "KeyR")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      grid.say(grid.heading(code === "KeyC" ? "column" : "row"));
    }
  };
  const pointerdown = () => {
    keyed = false;
    leave(false);
    container.removeAttribute("data-keyboard");
  };
  const focusin = (event: FocusEvent) => {
    if (passing) event.stopPropagation();
    else if (inCells(event.target)) {
      container.toggleAttribute("data-keyboard", keyed);
      grid.moved();
    } else if (keyed && (event.target as Element).matches(BOUNCED)) {
      event.stopPropagation();
      grid.typesInCells(false);
    }
  };
  const focusout = (event: FocusEvent) => {
    if (!inCells(event.target)) return;
    leave(false);
    container.removeAttribute("data-keyboard");
    // Someone reading through the page should not find an old instruction or cell.
    grid.say("");
    grid.moved();
  };
  // Before the engine, which acts on every key while the window is still being asked.
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("pointerdown", pointerdown, true);
  container.addEventListener("focusin", focusin);
  container.addEventListener("focusout", focusout);
  return {
    dispose() {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("pointerdown", pointerdown, true);
      container.removeEventListener("focusin", focusin);
      container.removeEventListener("focusout", focusout);
      leave(false);
    },
  };
}
