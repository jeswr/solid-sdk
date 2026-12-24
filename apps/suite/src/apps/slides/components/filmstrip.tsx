// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type Announcements,
  closestCenter,
  DndContext,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Deck, Slide } from "@jeswr/solid-slides";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@jeswr/suite-ui";
import { EyeOff } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { shortcutKeys } from "./shortcut-keys";
import { SlideCanvas } from "./slide-canvas";

/** What can be done to one slide, from its thumbnail, the toolbar or the keyboard. */
export interface SlideActions {
  select: (id: string) => void;
  add: (after: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  /** Moves a slide to another position, counted from 0. */
  move: (id: string, to: number) => void;
  skip: (id: string, hidden: boolean) => void;
}
export const slideName = (slide: Slide) =>
  `Slide ${slide.position + 1}: ${slide.title?.trim() || "Untitled"}${slide.hidden ? ", skipped when presenting" : ""}`;

function FilmstripItem({
  slide,
  deck,
  selected,
  readOnly,
  actions,
  help,
  coarse,
  comments = 0,
}: {
  slide: Slide;
  deck: Deck;
  selected: boolean;
  readOnly: boolean;
  actions: SlideActions;
  help: string;
  coarse: boolean;
  /** Conversations still open about this slide. */
  comments: number | undefined;
}) {
  const sortable = useSortable({ id: slide.id, disabled: readOnly });
  const item = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = item.current;
    if (!selected || !button) return;
    button.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    // Moving with the arrow keys keeps the focus on the chosen slide.
    if (button.closest("ol")?.contains(document.activeElement))
      button.focus({ preventScroll: true });
  }, [selected]);
  const moving = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the slide has moved.
  useEffect(() => {
    // Moving the element on the page can cost it the focus, and with it the next keystroke.
    if (moving.current) item.current?.focus();
    moving.current = false;
  }, [slide.position]);
  const last = deck.slides.length - 1;
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    const to =
      step !== undefined
        ? slide.position + step
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? last
            : undefined;
    const command = event.metaKey || event.ctrlKey;
    if (to !== undefined && !command) {
      event.preventDefault();
      if (to < 0 || to > last) return;
      if (!event.altKey) actions.select((deck.slides[to] as Slide).id);
      else if (!readOnly) {
        moving.current = true;
        actions.move(slide.id, to);
      }
      return;
    }
    if (readOnly) return;
    if (event.key === "Delete" || event.key === "Backspace") actions.remove(slide.id);
    else if (command && event.key.toLowerCase() === "d") actions.duplicate(slide.id);
    else return;
    event.preventDefault();
  };
  const thumbnail = (
    <button
      ref={item}
      type="button"
      className="sld-film-slide"
      aria-current={selected ? "true" : undefined}
      aria-label={`${slideName(slide)}${comments ? `, ${comments} ${comments === 1 ? "comment" : "comments"}` : ""}`}
      aria-describedby={readOnly ? undefined : help}
      // One stop for the whole strip: the arrow keys move within it.
      tabIndex={selected ? 0 : -1}
      data-slide={slide.id}
      onClick={() => actions.select(slide.id)}
      onKeyDown={onKeyDown}
      {...(readOnly ? {} : sortable.listeners)}
    >
      <span className="sld-film-number" aria-hidden="true">
        {slide.position + 1}
      </span>
      <span className="sld-film-picture" aria-hidden="true" inert>
        <SlideCanvas slide={slide} deck={deck} mode="thumbnail" />
        {slide.hidden && (
          <span className="sld-film-hidden">
            <EyeOff size={14} />
          </span>
        )}
        {comments > 0 && <span className="sld-film-comments">{comments}</span>}
      </span>
    </button>
  );
  return (
    <li
      ref={sortable.setNodeRef}
      data-dragging={sortable.isDragging || undefined}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
    >
      {readOnly ? (
        thumbnail
      ) : (
        <ContextMenu>
          {/* A long press starts a drag on touch screens; the toolbar's slide menu is there. */}
          <ContextMenuTrigger asChild disabled={coarse}>
            {thumbnail}
          </ContextMenuTrigger>
          <ContextMenuContent className="[&_[role=menuitem]]:pl-8">
            <ContextMenuItem onSelect={() => actions.add(slide.id)}>New slide</ContextMenuItem>
            <ContextMenuItem onSelect={() => actions.duplicate(slide.id)}>
              Duplicate
              <ContextMenuShortcut>{shortcutKeys("Ctrl D")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={slide.position === 0}
              onSelect={() => actions.move(slide.id, slide.position - 1)}
            >
              Move up
              <ContextMenuShortcut>{shortcutKeys("Alt ↑")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={slide.position === last}
              onSelect={() => actions.move(slide.id, slide.position + 1)}
            >
              Move down
              <ContextMenuShortcut>{shortcutKeys("Alt ↓")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuCheckboxItem
              checked={slide.hidden ?? false}
              onCheckedChange={(checked) => actions.skip(slide.id, checked === true)}
            >
              Skip when presenting
            </ContextMenuCheckboxItem>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={() => actions.remove(slide.id)}>
              Delete slide
              <ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}
    </li>
  );
}
/** Every slide as a small picture: choose one, or drag them into order. */
export function Filmstrip({
  deck,
  selected,
  readOnly = false,
  actions,
  comments,
}: {
  deck: Deck;
  selected: string | undefined;
  readOnly?: boolean;
  actions: SlideActions;
  /** How many conversations are open on each slide. */
  comments?: ReadonlyMap<string, number>;
}) {
  const help = useId();
  const [coarse, setCoarse] = useState(false);
  useEffect(() => setCoarse(matchMedia("(pointer: coarse)").matches), []);
  // Touch needs a short hold first, so a swipe still scrolls the strip.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );
  const position = (id: unknown) => deck.slides.findIndex((slide) => slide.id === id);
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Moving slide ${position(active.id) + 1}`,
    onDragOver: ({ over }) => (over ? `Position ${position(over.id) + 1}` : undefined),
    // The editor says where the slide ended up.
    onDragEnd: () => undefined,
    onDragCancel: () => "Slide not moved",
  };
  return (
    <nav className="sld-film" aria-label="Slides">
      <p id={help} className="sr-only">
        Use the arrow keys to choose a slide, and Alt with an arrow key to move it.
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions: { draggable: "" } }}
        onDragStart={({ active }) => actions.select(String(active.id))}
        onDragEnd={({ active, over }) => {
          if (over && active.id !== over.id) actions.move(String(active.id), position(over.id));
        }}
      >
        <SortableContext
          items={deck.slides.map((slide) => slide.id)}
          strategy={rectSortingStrategy}
        >
          <ol>
            {deck.slides.map((slide) => (
              <FilmstripItem
                key={slide.id}
                slide={slide}
                deck={deck}
                selected={slide.id === selected}
                readOnly={readOnly}
                actions={actions}
                help={help}
                coarse={coarse}
                comments={comments?.get(slide.id)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </nav>
  );
}
