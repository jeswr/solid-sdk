// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { type PastItems, pastItems, suggestItems } from "../lib/ui/suggest-items";
import { useNotesContext } from "../state/notes-context";

/**
 * What to offer for the item being typed. The person's lists are read once, a moment after the
 * list opens, so that opening one waits for nothing.
 */
export function useItemSuggestions(typed: string | undefined, taken: readonly string[]) {
  const { notes } = useNotesContext();
  const latest = useRef(notes);
  latest.current = notes;
  const [past, setPast] = useState<PastItems>();
  const [hidden, setHidden] = useState(false);
  const wanted = typed !== undefined;
  useEffect(() => {
    if (!wanted || past) return;
    const timer = setTimeout(() => setPast(pastItems(latest.current ?? [])), 200);
    return () => clearTimeout(timer);
  }, [wanted, past]);
  const items = past && typed !== undefined && !hidden ? suggestItems(past, typed, taken) : [];
  return { items, hide: () => setHidden(true) };
}

/**
 * A shortcut for the eyes and the finger only. Typing the item does the same, so screen readers
 * and the Tab key pass it by instead of hearing about it with every letter.
 */
export function ItemSuggestions({
  items,
  pick,
  hide,
}: {
  items: readonly string[];
  pick: (text: string) => void;
  hide: () => void;
}) {
  if (!items.length) return null;
  return (
    <div
      className="notes-suggestions"
      aria-hidden="true"
      // The caret, and a phone's keyboard, stay where they are.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.map((text) => (
        <Button key={text} size="sm" variant="outline" tabIndex={-1} onClick={() => pick(text)}>
          {text}
        </Button>
      ))}
      <Button size="sm" variant="ghost" tabIndex={-1} onClick={hide}>
        Hide
      </Button>
    </div>
  );
}
