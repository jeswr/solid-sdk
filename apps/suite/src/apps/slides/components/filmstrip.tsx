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
  Button,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@jeswr/suite-ui";
import { EyeOff } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import type { Pick } from "../lib/picking";
import { shortcutKeys } from "./shortcut-keys";
import { SlideCanvas } from "./slide-canvas";
import { useCoarsePointer } from "./use-coarse-pointer";

/**
 * What can be done to a slide, from its thumbnail, the toolbar or the keyboard. When it is one of
 * several chosen, it is done to all of them.
 */
export interface SlideActions {
  /** Chooses a slide alone, with the others, or with all from the last one chosen alone. */
  pick: (id: string, how: Pick) => void;
  /** Whether a tap adds a slide to those chosen. */
  pickSeveral: (on: boolean) => void;
  add: (after: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  /** Moves a slide to another position, counted from 0. */
  move: (id: string, to: number) => void;
  /** Moves a slide, or all those chosen, one place earlier or later. */
  nudge: (id: string, by: -1 | 1) => void;
  skip: (id: string, hidden: boolean) => void;
}
/** Names an action after what it will be done to. */
export const slidesLabel = (count: number, one: string, several: (count: number) => string) =>
  count > 1 ? several(count) : one;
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
  picked,
  picking,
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
  picked: ReadonlySet<string>;
  picking: boolean;
}) {
  const chosen = picked.has(slide.id);
  /** How many slides an action on this one applies to. */
  const count = chosen ? picked.size : 1;
  const positions = deck.slides.filter(({ id }) => (chosen ? picked.has(id) : id === slide.id));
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
      if (!event.altKey && (to < 0 || to > last)) return;
      if (!event.altKey)
        actions.pick((deck.slides[to] as Slide).id, event.shiftKey && !readOnly ? "range" : "only");
      else if (!readOnly) {
        // At either end nothing moves, and nothing should take the focus later.
        moving.current = to !== slide.position && to >= 0 && to <= last;
        if (step) actions.nudge(slide.id, step as -1 | 1);
        else actions.move(slide.id, to);
      }
      return;
    }
    if (readOnly) return;
    if (command && event.key.toLowerCase() === "a") {
      actions.pick((deck.slides[0] as Slide).id, "only");
      actions.pick((deck.slides[last] as Slide).id, "range");
    } else if (event.key === "Escape" && picked.size > 1) actions.pick(slide.id, "only");
    else if (event.key === "Delete" || event.key === "Backspace") actions.remove(slide.id);
    else if (command && event.key.toLowerCase() === "d") actions.duplicate(slide.id);
    else return;
    event.preventDefault();
  };
  const dragging = sortable.isDragging;
  const thumbnail = (
    <button
      ref={item}
      type="button"
      className="sld-film-slide"
      aria-current={selected ? "true" : undefined}
      aria-label={`${slideName(slide)}${comments ? `, ${comments} ${comments === 1 ? "comment" : "comments"}` : ""}`}
      aria-pressed={picking || picked.size > 1 ? chosen : undefined}
      aria-describedby={readOnly ? undefined : help}
      // One stop for the whole strip: the arrow keys move within it.
      tabIndex={selected ? 0 : -1}
      data-slide={slide.id}
      onClick={(event) => {
        const several = !readOnly && (picking || event.metaKey || event.ctrlKey);
        actions.pick(slide.id, !readOnly && event.shiftKey ? "range" : several ? "toggle" : "only");
      }}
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
        {dragging && count > 1 && <span className="sld-film-count">{count}</span>}
        {comments > 0 && <span className="sld-film-comments">{comments}</span>}
      </span>
    </button>
  );
  return (
    <li
      ref={sortable.setNodeRef}
      data-dragging={dragging || undefined}
      data-together={
        (sortable.active && picked.has(String(sortable.active.id)) && chosen) || undefined
      }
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
              {slidesLabel(count, "Duplicate", (many) => `Duplicate ${many} slides`)}
              <ContextMenuShortcut>{shortcutKeys("Ctrl D")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={positions[0]?.position === 0}
              onSelect={() => actions.nudge(slide.id, -1)}
            >
              Move up
              <ContextMenuShortcut>{shortcutKeys("Alt ↑")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={positions.at(-1)?.position === last}
              onSelect={() => actions.nudge(slide.id, 1)}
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
              {slidesLabel(count, "Delete slide", (many) => `Delete ${many} slides`)}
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
  picked,
  picking,
  readOnly = false,
  actions,
  comments,
}: {
  deck: Deck;
  selected: string | undefined;
  /** Every slide chosen, the selected one included. */
  picked: ReadonlySet<string>;
  /** Set while taps add to the slides chosen. */
  picking: boolean;
  readOnly?: boolean;
  actions: SlideActions;
  /** How many conversations are open on each slide. */
  comments?: ReadonlyMap<string, number>;
}) {
  const help = useId();
  const coarse = useCoarsePointer();
  // Touch needs a short hold first, so a swipe still scrolls the strip.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );
  const position = (id: unknown) => deck.slides.findIndex((slide) => slide.id === id);
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      picked.has(String(active.id)) && picked.size > 1
        ? `Moving ${picked.size} slides`
        : `Moving slide ${position(active.id) + 1}`,
    onDragOver: ({ over }) => (over ? `Position ${position(over.id) + 1}` : undefined),
    // The editor says where the slide ended up.
    onDragEnd: () => undefined,
    onDragCancel: () => "Slide not moved",
  };
  return (
    <nav className="sld-film" aria-label="Slides">
      <p id={help} className="sr-only">
        Use the arrow keys to choose a slide, Shift with an arrow key to choose several, and Alt
        with an arrow key to move what is chosen.
      </p>
      {picking && (
        <div className="sld-picking">
          <span>
            {picked.size === 1 ? "1 slide chosen" : `${picked.size} slides chosen`}. Tap more, then
            use Slide options.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (selected) actions.pick(selected, "only");
              else actions.pickSeveral(false);
            }}
          >
            Done
          </Button>
        </div>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions: { draggable: "" } }}
        onDragStart={({ active }) => {
          if (!picked.has(String(active.id))) actions.pick(String(active.id), "only");
        }}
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
                picked={picked}
                picking={picking}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </nav>
  );
}
