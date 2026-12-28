// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@jeswr/suite-ui";
import { Fragment, useRef } from "react";

export interface MenuEntry {
  label: string;
  keys?: string;
  run: () => void;
  disabled?: boolean;
}
/** What a right click or a long press offers, for the shapes there or for the board itself. */
export function BoardMenu({
  groups,
  onChoose,
  onClosed,
}: {
  groups: readonly (readonly (MenuEntry | false | undefined)[])[];
  /** Takes what was chosen. It is done once the menu has closed, when nothing holds the focus. */
  onChoose: (run: () => void) => void;
  /** Puts the focus where the work goes on. */
  onClosed: (event: Event) => void;
}) {
  // The menu can open under the finger that is holding the board, and lifting it is no choice.
  const pressed = useRef(false);
  const shown = groups
    .map((group) => group.filter((entry): entry is MenuEntry => !!entry))
    .filter((group) => group.length);
  return (
    <ContextMenuContent
      className="wb-context"
      onPointerDownCapture={() => {
        pressed.current = true;
      }}
      onPointerUpCapture={(event) => {
        if (event.pointerType !== "mouse" && !pressed.current) event.stopPropagation();
        pressed.current = false;
      }}
      onPointerCancelCapture={() => {
        pressed.current = false;
      }}
      onCloseAutoFocus={onClosed}
    >
      {shown.map((group, i) => (
        <Fragment key={group[0]?.label}>
          {i > 0 && <ContextMenuSeparator />}
          {group.map(({ label, keys, run, disabled = false }) => (
            <ContextMenuItem key={label} disabled={disabled} onSelect={() => onChoose(run)}>
              {label}
              {keys && <ContextMenuShortcut>{keys}</ContextMenuShortcut>}
            </ContextMenuItem>
          ))}
        </Fragment>
      ))}
    </ContextMenuContent>
  );
}
