// AUTHORED-BY Claude Opus 5.6
"use client";

/** An item's name, edited where it stands in the listing. */

import { Input } from "@jeswr/suite-ui";
import { type KeyboardEvent, type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import type { DriveItem } from "../lib/client/client";
import { isShortcut } from "../lib/files/paths";

/**
 * The menu that started a rename takes the focus back to its button as it closes, later on a slow
 * device. Until the person does something, or this long has passed, the field keeps the focus.
 */
const SETTLING_MS = 3000;
const stop = (event: SyntheticEvent) => event.stopPropagation();

export interface RenameFieldProps {
  readonly item: DriveItem;
  /** What was typed before, when the name was refused. */
  readonly value?: string;
  readonly error?: string;
  /**
   * Returns what is wrong with the name, or nothing when it has been taken on. `opened` is the name
   * the field opened with: a document's title can arrive while it is being edited.
   */
  readonly onSubmit: (name: string, leaving: boolean, opened: string) => string | undefined;
  readonly onCancel: () => void;
}

export function RenameField({ item, value: typed, error, onSubmit, onCancel }: RenameFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [name] = useState(item.name);
  const [value, setValue] = useState(typed ?? item.name);
  const [problem, setProblem] = useState(error);
  const done = useRef(false);
  const opened = useRef(0);
  const settling = () => Date.now() - opened.current < SETTLING_MS;

  // biome-ignore lint/correctness/useExhaustiveDependencies: selecting again would replace what is typed
  useEffect(() => {
    const element = input.current as HTMLInputElement;
    opened.current = Date.now();
    element.focus();
    // Typing replaces the name and keeps the file's type.
    const dot =
      item.kind === "file" && !item.app && isShortcut(item.url) === isShortcut(item.name)
        ? element.value.lastIndexOf(".")
        : -1;
    element.setSelectionRange(0, dot > 0 ? dot : element.value.length);
    const acts = ["pointerdown", "keydown"] as const;
    const settle = () => {
      opened.current = 0;
      clearInterval(keep);
      for (const act of acts) document.removeEventListener(act, settle, true);
    };
    const keep = setInterval(() => {
      if (Date.now() - opened.current >= SETTLING_MS) settle();
      else if (document.hasFocus() && document.activeElement !== element) element.focus();
    }, 50);
    for (const act of acts) document.addEventListener(act, settle, true);
    return settle;
  }, []);

  const cancel = () => {
    done.current = true;
    onCancel();
  };
  const submit = (leaving: boolean) => {
    if (done.current) return;
    done.current = true;
    const refused = onSubmit(value, leaving, name);
    if (refused === undefined) return;
    done.current = false;
    setProblem(refused);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    // Enter and Escape belong to the input method while it is composing.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      submit(false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };
  return (
    <span className="drv-rename">
      <Input
        ref={input}
        value={value}
        aria-label={`New name for ${item.name}`}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          setValue(event.target.value);
          setProblem(undefined);
        }}
        onKeyDown={onKeyDown}
        // The row under the field selects, opens, drags and has a menu of its own.
        onClick={stop}
        onDoubleClick={stop}
        onPointerDown={stop}
        onContextMenu={stop}
        onPaste={stop}
        onBlur={(event) => {
          // Another tab or window: the name is still being edited.
          if (!event.relatedTarget && !document.hasFocus()) return;
          if (!settling()) submit(true);
        }}
      />
      {problem ? (
        <span id={`${id}-problem`} className="drv-field-error" role="alert">
          {problem}
        </span>
      ) : null}
    </span>
  );
}
