// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { moveCard } from "../lib/ui/card-order";
import { gridColumns, packCards } from "../lib/ui/masonry";

const DRAG_START = 6;
const EDGE = 72;

function scrollParent(element: HTMLElement): HTMLElement {
  let parent = element.parentElement;
  while (parent) {
    if (
      /auto|scroll/.test(getComputedStyle(parent).overflowY) &&
      parent.scrollHeight > parent.clientHeight
    )
      return parent;
    parent = parent.parentElement;
  }
  return document.documentElement;
}

/**
 * One section of cards, packed into columns without gaps while the document keeps reading order.
 * With `onReorder`, a card can be dragged with a mouse; the keyboard and the card's menu reach the
 * same moves (see notes-shortcuts.tsx and note-card.tsx).
 */
export function NotesBoard({
  urls,
  drawn = urls.length,
  list,
  onReorder,
  children,
}: {
  urls: readonly string[];
  /** How many of them are drawn so far. */
  drawn?: number;
  /** One readable column, laid out by CSS alone. */
  list: boolean;
  onReorder?: ((urls: string[]) => void) | undefined;
  children: ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const width = useRef(0);
  const pack = useCallback(() => {
    const element = grid.current;
    if (!element) return;
    const cards = [...element.children] as HTMLElement[];
    width.current = element.clientWidth;
    const { columns, gap, column } = gridColumns(width.current);
    if (list || width.current === 0 || columns === 1) {
      delete element.dataset.packed;
      element.style.height = "";
      // Zooming in can turn several columns into one: a card must not stay where its column was.
      for (const card of cards) card.style.top = card.style.left = "";
      return;
    }
    element.style.setProperty("--notes-column", `${column}px`);
    element.dataset.packed = "true";
    const { places, height } = packCards(
      cards.map((card) => card.offsetHeight),
      columns,
      gap,
    );
    places.forEach((place, index) => {
      const card = cards[index] as HTMLElement;
      card.style.top = `${place.top}px`;
      card.style.left = `${place.column * (column + gap)}px`;
    });
    element.style.height = `${height}px`;
  }, [list]);
  const key = urls.slice(0, drawn).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cards themselves change with their addresses
  useLayoutEffect(() => {
    const element = grid.current;
    pack();
    if (!element || typeof ResizeObserver === "undefined") return;
    // A card changes height when its cover loads, an item is ticked or the text size changes.
    const observer = new ResizeObserver((entries) => {
      if (
        entries.some((entry) => entry.target !== element || element.clientWidth !== width.current)
      )
        pack();
    });
    observer.observe(element);
    for (const card of element.children) observer.observe(card);
    return () => observer.disconnect();
  }, [pack, key]);

  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);
  const drag = (down: ReactPointerEvent) => {
    if (!onReorder || down.pointerType !== "mouse" || down.button !== 0) return;
    const target = down.target as HTMLElement;
    const card = target.closest<HTMLElement>(".notes-card");
    // Controls keep their own press; the card's text and its free area start a drag.
    if (!card || !grid.current?.contains(card)) return;
    if (target.closest("a, input, label, button:not(.notes-card-body)")) return;
    const element = grid.current;
    const scroller = scrollParent(element);
    const top = scroller.scrollTop;
    const from = [...element.children].indexOf(card);
    let to = from;
    let active = false;
    let marked: HTMLElement | undefined;
    const mark = (next?: HTMLElement, side?: "before" | "after") => {
      if (marked) delete marked.dataset.drop;
      marked = next;
      if (next && side) next.dataset.drop = side;
    };
    const move = (event: PointerEvent) => {
      const dx = event.clientX - down.clientX;
      const dy = event.clientY - down.clientY;
      if (!active) {
        if (Math.hypot(dx, dy) < DRAG_START) return;
        active = true;
        card.dataset.dragging = "true";
        window.getSelection()?.removeAllRanges();
      }
      if (event.clientY < EDGE) scroller.scrollTop -= 16;
      else if (event.clientY > window.innerHeight - EDGE) scroller.scrollTop += 16;
      card.style.transform = `translate(${dx}px, ${dy + scroller.scrollTop - top}px)`;
      const over = ([...element.children] as HTMLElement[]).find((item) => {
        if (item === card) return false;
        const box = item.getBoundingClientRect();
        return (
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom
        );
      });
      if (!over) {
        to = from;
        mark();
        return;
      }
      const box = over.getBoundingClientRect();
      const side = event.clientY < box.top + box.height / 2 ? "before" : "after";
      const index = [...element.children].indexOf(over);
      const slot = side === "before" ? index : index + 1;
      to = slot > from ? slot - 1 : slot;
      mark(over, side);
    };
    const end = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", drop);
      removeEventListener("pointercancel", end);
      removeEventListener("keydown", onEscape, true);
      card.style.transform = "";
      delete card.dataset.dragging;
      mark();
      stop.current = undefined;
    };
    const drop = () => {
      const moved = active;
      end();
      if (!moved) return;
      // The press ends in a click on the card; it belongs to the drag, not to opening the note.
      const swallow = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true), 0);
      if (to !== from) onReorder(moveCard(urls, from, to));
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !active) return;
      event.preventDefault();
      event.stopPropagation();
      end();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
    addEventListener("pointercancel", end);
    addEventListener("keydown", onEscape, true);
    stop.current = end;
  };
  return (
    <div
      ref={grid}
      className="notes-grid"
      data-reorder={onReorder ? "true" : undefined}
      onPointerDown={drag}
    >
      {children}
    </div>
  );
}
