// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Kbd,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { COMMENT_KEYS, keyText, onMac, SHORTCUTS } from "../lib/shortcuts";

/** Every key that works for this person in a spreadsheet, found by what it does or by the key. */
export function ShortcutsDialog({
  open,
  onOpenChange,
  onClosed,
  viewOnly,
  comments,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The keyboard goes back to the cells. */
  onClosed: () => void;
  /** Only what a reader can use is listed. */
  viewOnly: boolean;
  /** Whether this person can comment. */
  comments: boolean;
}) {
  const [search, setSearch] = useState("");
  const mac = open && onMac();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = SHORTCUTS.filter(({ label, keys, group, reads }) => {
    if (viewOnly && (!reads || (keys === COMMENT_KEYS && !comments))) return false;
    const text = `${label} ${keyText(keys, mac)} ${keys} ${group}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const groups = [...new Set(found.map(({ group }) => group))];
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setSearch("");
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="sht-shortcuts"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>These work while a cell is selected.</DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Search shortcuts"
          placeholder="Search, for example paste"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling list must be reachable by keyboard */}
        <section className="sht-shortcuts-list" aria-label="Shortcuts" tabIndex={0}>
          {groups.map((name) => (
            <section key={name} aria-label={name}>
              <h3>{name}</h3>
              <dl>
                {found
                  .filter(({ group }) => group === name)
                  .map(({ label, keys }) => (
                    <div key={`${keys} ${label}`}>
                      <dt>{label}</dt>
                      <dd>
                        <Kbd>{keyText(keys, mac)}</Kbd>
                      </dd>
                    </div>
                  ))}
              </dl>
            </section>
          ))}
          <p role="status" className={found.length ? "sr-only" : undefined}>
            {found.length ? `${found.length} shortcuts` : "No shortcut matches that."}
          </p>
        </section>
      </DialogContent>
    </Dialog>
  );
}
