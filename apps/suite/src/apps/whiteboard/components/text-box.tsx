// AUTHORED-BY Claude Opus 5.6
"use client";
import { elementCentre, labelBox, type SceneElement } from "@jeswr/excalidraw-scene";
import { useLayoutEffect, useRef } from "react";
import { fontFamily } from "../lib/text-metrics";
import type { Viewport } from "../lib/viewport";
import type { TextEntry } from "../state/history";

const LINE_HEIGHT = 1.25;
/** The text being typed, drawn over the canvas exactly where it will stay. */
export function TextBox({
  entry,
  element,
  container,
  view,
  onChange,
  onDone,
  onNext,
}: {
  entry: TextEntry;
  /** The text as the board has it so far, or undefined while there is none. */
  element: SceneElement | undefined;
  container: SceneElement | undefined;
  view: Viewport;
  onChange: (value: string, caret: number) => void;
  onDone: () => void;
  /** Finishes a sticky note and starts the next one. Absent for anything else. */
  onNext?: (() => void) | undefined;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(entry);
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    const { caret, value } = opened.current;
    if (caret === undefined && value) area.select();
    else area.setSelectionRange(caret ?? 0, caret ?? 0);
  }, []);
  const style = { ...entry.style, ...element };
  const size = (style.fontSize ?? 20) as number;
  const align =
    (["left", "center", "right"] as const).find((side) => side === style.textAlign) ??
    (container ? "center" : "left");
  const lineHeight = typeof style.lineHeight === "number" ? style.lineHeight : LINE_HEIGHT;
  const room = container && labelBox(container, size);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the box is measured again whenever its text or place changes.
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    area.style.height = "0";
    area.style.height = `${area.scrollHeight}px`;
    if (room) return;
    area.style.width = "0";
    area.style.width = `${area.scrollWidth + size}px`;
  }, [entry.value, size, room?.width, view.zoom, lineHeight]);
  const centre = container && room && elementCentre(container);
  const [x, y] = room
    ? [room.x + room.width / 2, container?.type === "arrow" ? room.y : (centre?.[1] ?? room.y)]
    : [element?.x ?? entry.point[0], element?.y ?? entry.point[1]];
  const angle = container ? (container.type === "arrow" ? 0 : container.angle) : element?.angle;
  const half = [(element?.width ?? 0) / 2, (element?.height ?? 0) / 2] as const;
  return (
    <textarea
      ref={box}
      className="wb-text-box"
      aria-label={container ? "Label" : "Text"}
      aria-describedby={onNext ? "wb-note-help" : "wb-text-help"}
      value={entry.value}
      spellCheck
      rows={1}
      onChange={(event) => onChange(event.target.value, event.target.selectionStart)}
      onSelect={(event) => {
        // Kept with the text, so typing goes on in the same place if the editor is replaced.
        const { selectionStart, value } = event.currentTarget;
        if (value === entry.value && selectionStart !== entry.caret)
          onChange(value, selectionStart);
      }}
      onBlur={onDone}
      // The browser's own menu, for spelling and pasting.
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
          return event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        // An empty note lets Tab leave, so nobody is kept here.
        if (event.key === "Tab" && !event.shiftKey && onNext && entry.value.trim()) {
          event.preventDefault();
          event.stopPropagation();
          onNext();
          return;
        }
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          event.stopPropagation();
          onDone();
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
      style={{
        left: view.x + x * view.zoom,
        top: view.y + y * view.zoom,
        fontSize: size,
        lineHeight,
        fontFamily: fontFamily(style.fontFamily),
        color: style.strokeColor,
        textAlign: align,
        whiteSpace: room ? "pre-wrap" : "pre",
        ...(room ? { width: room.width } : {}),
        // A label turns and scales about its middle; free text grows from its corner.
        transform: room
          ? `translate(-50%, -50%) rotate(${angle ?? 0}rad) scale(${view.zoom})`
          : `scale(${view.zoom}) translate(${half[0]}px, ${half[1]}px) rotate(${angle ?? 0}rad) translate(${-half[0]}px, ${-half[1]}px)`,
        transformOrigin: room ? "50% 50%" : "0 0",
      }}
    />
  );
}
