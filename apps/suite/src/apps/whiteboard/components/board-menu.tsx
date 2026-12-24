// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@jeswr/suite-ui";
import { Fragment } from "react";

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
  const shown = groups
    .map((group) => group.filter((entry): entry is MenuEntry => !!entry))
    .filter((group) => group.length);
  return (
    <ContextMenuContent className="wb-context" onCloseAutoFocus={onClosed}>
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
