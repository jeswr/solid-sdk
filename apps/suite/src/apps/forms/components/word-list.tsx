// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * A list of short texts, written one after another: Enter goes on to a new one, Backspace in an
 * empty one takes it away, and pasted lines become one each.
 */
export function WordList({
  title,
  one,
  items,
  splice,
  sign,
  beside,
  last,
  more,
}: {
  title: string;
  /** What one of them is called, such as "choice". */
  one: string;
  /** `fixed`: written by another app in a way that can't be reworded here. */
  items: readonly { text: string; fixed?: boolean }[];
  /** Put `words` in place of `count` items from `at`. One for one is a rewording. */
  splice: (at: number, count: number, words: readonly string[]) => void;
  sign: ReactNode;
  beside?: (at: number) => ReactNode;
  /** After the last one, in the list. */
  last?: (focus: () => void) => ReactNode;
  /** Beside the button that adds one. */
  more?: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [focus, setFocus] = useState<number>();
  useEffect(() => {
    if (focus === undefined) return;
    list.current?.querySelectorAll<HTMLInputElement>("input[data-word]")[focus]?.focus();
    setFocus(undefined);
  }, [focus]);
  const add = (at: number) => {
    splice(at, 0, [""]);
    setFocus(at);
  };
  const remove = (at: number) => {
    splice(at, 1, []);
    setFocus(Math.max(0, at - 1));
  };
  const name = `${one[0]?.toUpperCase()}${one.slice(1)}`;
  return (
    <div className="fm-field">
      <p className="fm-label">{title}</p>
      <ul ref={list} className="fm-options">
        {items.map(({ text, fixed = false }, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: each is known only by its place
          <li key={at}>
            {sign}
            <Input
              dir="auto"
              data-word
              aria-label={`${name} ${at + 1}`}
              readOnly={fixed}
              value={text}
              onChange={(event) => splice(at, 1, [event.target.value])}
              onPaste={(event) => {
                const lines = event.clipboardData
                  .getData("text")
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter(Boolean);
                if (lines.length < 2 || text || fixed) return;
                event.preventDefault();
                splice(at, 1, lines);
                setFocus(at + lines.length - 1);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  add(at + 1);
                } else if (event.key === "Backspace" && !text && items.length > 1) {
                  event.preventDefault();
                  remove(at);
                }
              }}
            />
            {beside?.(at)}
            <IconButton
              variant="ghost"
              size="icon-sm"
              label={`Remove ${one} ${at + 1}`}
              disabled={items.length === 1}
              onClick={() => remove(at)}
            >
              <X />
            </IconButton>
          </li>
        ))}
        {last?.(() => setFocus(items.length - 1))}
      </ul>
      <div className="fm-actions">
        <Button size="sm" variant="ghost" onClick={() => add(items.length)}>
          <Plus aria-hidden="true" /> Add {one}
        </Button>
        {more}
      </div>
    </div>
  );
}
