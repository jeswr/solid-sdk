// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import {
  type ClipboardEvent,
  Fragment,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { ChecklistItem } from "../lib/capture";
import { textToItems } from "../lib/ui/capture-text";
import { blockEnd, moveRows, type RowStep, stepRows } from "../lib/ui/task-tree";
import { ItemSuggestions, useItemSuggestions } from "./item-suggestions";

const INDENT = 28;
const empty: ChecklistItem = { text: "", checked: false };

const toRows = (items: readonly ChecklistItem[]) =>
  items.map((item) => ({ item, depth: item.indent ?? 0 }));
const toItems = (rows: readonly { item: ChecklistItem; depth: number }[]): ChecklistItem[] =>
  rows.map(({ item: { indent: _indent, ...item }, depth }) => ({
    ...item,
    ...(depth ? { indent: depth } : {}),
  }));

/** The rows of a list being captured. Every move has a key: see the row's description. */
export function CaptureList({
  items,
  onChange: change,
  disabled,
}: {
  items: readonly ChecklistItem[];
  onChange: (items: ChecklistItem[]) => void;
  disabled: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("");
  const [moving, setMoving] = useState<number>();
  /** The row being typed in. */
  const [writing, setWriting] = useState<number>();
  const suggested = useItemSuggestions(
    writing === undefined ? undefined : items[writing]?.text,
    items.map((item) => item.text),
  );
  const field = (index: number) =>
    root.current?.querySelector<HTMLInputElement>(`[aria-label="List item ${index + 1}"]`);
  // Rows are drawn at once, so that the next key typed lands in the row that has the focus.
  const onChange = (next: ChecklistItem[]) => flushSync(() => change(next));
  const focus = (index: number, caret?: number) => {
    const input = field(index);
    input?.focus();
    if (caret !== undefined) input?.setSelectionRange(caret, caret);
  };
  const replace = (index: number, ...next: ChecklistItem[]) =>
    onChange([...items.slice(0, index), ...next, ...items.slice(index + 1)]);
  const remove = (index: number) => {
    onChange(items.length === 1 ? [empty] : items.filter((_, at) => at !== index));
    const previous = Math.max(0, index - 1);
    focus(previous, items[previous]?.text.length ?? 0);
  };
  const step = (index: number, direction: RowStep) => {
    const next = stepRows(toRows(items), index, direction);
    if (!next) return;
    const caret = field(index)?.selectionStart ?? undefined;
    onChange(toItems(next.rows));
    focus(next.index, caret);
    const depth = next.rows[next.index]?.depth ?? 0;
    const name = items[index]?.text || `Item ${index + 1}`;
    setMessage(
      direction === "up" || direction === "down"
        ? `${name}, ${next.index + 1} of ${items.length}`
        : `${name}, level ${depth + 1}`,
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.nativeEvent.isComposing) return;
    const item = items[index] as ChecklistItem;
    const { selectionStart, selectionEnd } = event.currentTarget;
    const start = selectionStart ?? item.text.length;
    const end = selectionEnd ?? start;
    const modifier = event.ctrlKey || event.metaKey;
    const moves: Record<string, RowStep | undefined> = {
      ArrowUp: event.altKey && event.shiftKey ? "up" : undefined,
      ArrowDown: event.altKey && event.shiftKey ? "down" : undefined,
      "]": modifier ? "indent" : undefined,
      "[": modifier ? "outdent" : undefined,
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      step(index, move);
    } else if (event.key === "Escape" && suggested.items.length) {
      event.preventDefault();
      suggested.hide();
    } else if (event.key === "Enter" && !modifier) {
      event.preventDefault();
      if (!item.text.trim()) {
        // Enter on an empty item leaves its level, as in the note editor.
        if (item.indent) step(index, "outdent");
        return;
      }
      replace(
        index,
        { ...item, text: item.text.slice(0, start) },
        { ...item, text: item.text.slice(end), checked: false },
      );
      focus(index + 1, 0);
    } else if (event.key === "Backspace" && start === 0 && end === 0) {
      if (item.indent) step(index, "outdent");
      else if (!item.text && items.length > 1) remove(index);
      else return;
      event.preventDefault();
    } else if (event.key === "ArrowUp" && index > 0) {
      event.preventDefault();
      field(index - 1)?.focus();
    } else if (event.key === "ArrowDown" && index < items.length - 1) {
      event.preventDefault();
      field(index + 1)?.focus();
    }
  };
  /** Take a suggestion, and go on to the next item when this was the last one. */
  const pick = (index: number, text: string) => {
    const item = items[index] as ChecklistItem;
    const last = index === items.length - 1;
    const next = { text: "", checked: false, ...(item.indent ? { indent: item.indent } : {}) };
    replace(index, { ...item, text }, ...(last ? [next] : []));
    focus(last ? index + 1 : index);
  };
  /** Several lines pasted into a list are several items. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>, index: number) => {
    const text = event.clipboardData.getData("text/plain");
    if (!/\n\s*\S/.test(text)) return;
    event.preventDefault();
    const item = items[index] as ChecklistItem;
    const start = event.currentTarget.selectionStart ?? item.text.length;
    const end = event.currentTarget.selectionEnd ?? start;
    const pasted = textToItems(text).map(({ indent = 0, ...next }): ChecklistItem => {
      const depth = indent + (item.indent ?? 0);
      return { ...next, ...(depth ? { indent: depth } : {}) };
    });
    const last = pasted.length - 1;
    const first = pasted[0] as ChecklistItem;
    pasted[0] = { ...first, text: item.text.slice(0, start) + first.text };
    const caret = (pasted[last] as ChecklistItem).text.length;
    pasted[last] = {
      ...(pasted[last] as ChecklistItem),
      text: (pasted[last] as ChecklistItem).text + item.text.slice(end),
    };
    replace(index, ...pasted);
    focus(index + last, caret);
  };
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []);
  const drag = (down: ReactPointerEvent, index: number) => {
    if (disabled || down.button !== 0) return;
    down.preventDefault();
    const rows = toRows(items);
    const end = blockEnd(rows, index);
    let target = { before: index, depth: rows[index]?.depth ?? 0 };
    const start = target.depth;
    const line = document.createElement("div");
    line.className = "notes-task-drop";
    root.current?.append(line);
    setMoving(index);
    const move = (event: PointerEvent) => {
      const elements = [
        ...(root.current?.querySelectorAll<HTMLElement>(".notes-capture-row") ?? []),
      ];
      const others = elements.flatMap((element, at) =>
        at >= index && at < end ? [] : [{ at, box: element.getBoundingClientRect() }],
      );
      const below = others.find(({ box }) => event.clientY < box.top + box.height / 2);
      const above = others.filter((row) => row !== below && (!below || row.at < below.at)).at(-1);
      const wanted = start + Math.round((event.clientX - down.clientX) / INDENT);
      const most = above ? (rows[above.at]?.depth ?? 0) + 1 : 0;
      target = {
        before: below ? below.at : rows.length,
        depth: Math.max(0, Math.min(wanted, most)),
      };
      const top = root.current?.getBoundingClientRect().top ?? 0;
      line.style.top = `${(below?.box.top ?? above?.box.bottom ?? top) - top}px`;
      line.style.left = `${target.depth * INDENT}px`;
    };
    const finish = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", drop);
      removeEventListener("pointercancel", finish);
      line.remove();
      setMoving(undefined);
      stop.current = undefined;
    };
    const drop = () => {
      finish();
      onChange(toItems(moveRows(rows, index, target.before, target.depth)));
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
    addEventListener("pointercancel", finish);
    stop.current = finish;
  };
  return (
    <div className="notes-capture-list" ref={root}>
      {items.map((item, index) => (
        <Fragment key={`capture-row-${index.toString()}`}>
          <div
            className="notes-capture-row"
            data-checked={item.checked}
            data-moving={moving === index || undefined}
            style={{ marginInlineStart: (item.indent ?? 0) * INDENT }}
          >
            <span
              className="notes-task-handle"
              aria-hidden="true"
              onPointerDown={(event) => drag(event, index)}
            />
            {/* The label only makes the box easier to hit. */}
            <label className="notes-capture-tick">
              <input
                disabled={disabled}
                type="checkbox"
                aria-label={`Complete item ${index + 1}`}
                checked={item.checked}
                onChange={() => replace(index, { ...item, checked: !item.checked })}
              />
            </label>
            <Input
              dir="auto"
              disabled={disabled}
              aria-label={`List item ${index + 1}`}
              aria-description="Alt+Shift+Up or Down moves it. Ctrl+] and Ctrl+[ change its level."
              placeholder="List item"
              value={item.text}
              onFocus={() => setWriting(index)}
              onBlur={() => setWriting(undefined)}
              onChange={(event) => replace(index, { ...item, text: event.target.value })}
              onKeyDown={(event) => onKeyDown(event, index)}
              onPaste={(event) => onPaste(event, index)}
            />
            {(items.length > 1 || item.text) && (
              <IconButton
                label={`Remove item ${index + 1}`}
                variant="ghost"
                disabled={disabled}
                onClick={() => remove(index)}
              >
                <X size={16} aria-hidden="true" />
              </IconButton>
            )}
          </div>
          {writing === index && (
            <ItemSuggestions
              items={suggested.items}
              hide={suggested.hide}
              pick={(text) => pick(index, text)}
            />
          )}
        </Fragment>
      ))}
      <Button
        disabled={disabled}
        variant="ghost"
        onClick={() => {
          onChange([...items, empty]);
          focus(items.length);
        }}
      >
        <Plus size={16} aria-hidden="true" />
        Add item
      </Button>
      <p className="sr-only" aria-live="polite">
        {message}
      </p>
    </div>
  );
}
