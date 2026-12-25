// AUTHORED-BY Claude Opus 5.6
/** What to pack for a trip, ticked off as it goes in the bag. Read only without `change`. */
import { Button, Checkbox, IconButton, Input, Label, toast } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  addItems,
  MAX_ITEM,
  packingFrom,
  putItemBack,
  readWords,
  removeItem,
  tickItem,
  type Written,
} from "../lib/packing";

export function PackingList({
  trip,
  change,
  disabled = false,
}: {
  trip: Written;
  /** Hands over what changes the list as it is by the time it is saved. */
  change?: ((next: (now: Written) => Written) => void) | undefined;
  disabled?: boolean;
}) {
  const ids = useId();
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const items = readWords(trip).packing;
  if (!change && !items.length) return null;
  const packed = items.filter(({ done }) => done).length;
  const add = (text: string) => {
    const more = packingFrom(text);
    if (more.length) change?.((now) => addItems(now, more));
    setTyped("");
  };
  /** Which item it is, however far the list has moved by the time it is saved. */
  const refTo = (at: number) => {
    const { text, field } = items[at] as (typeof items)[number];
    const same = items.slice(0, at).filter((item) => item.text === text && item.field === field);
    return { text, field, nth: same.length };
  };
  const remove = (at: number) => {
    const item = refTo(at);
    change?.((now) => removeItem(now, item));
    input.current?.focus();
    toast(`Removed '${item.text}'`, {
      action: {
        label: "Undo",
        onClick: () => change?.((now) => putItemBack(now, trip, item)),
      },
    });
  };
  return (
    <details className="tr-packing">
      <summary>
        <span>Packing list</span>
        <span className="tr-muted">
          {items.length
            ? packed === items.length
              ? "All packed"
              : `${packed} of ${items.length} packed`
            : "Nothing on it yet"}
        </span>
      </summary>
      {items.length > 0 && (
        <ul>
          {items.map((item, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two items can have the same words.
            <li key={at}>
              <Checkbox
                id={`${ids}-${at}`}
                checked={item.done}
                disabled={!change || disabled}
                onCheckedChange={(value) => {
                  const ref = refTo(at);
                  change?.((now) => tickItem(now, ref, value === true));
                }}
              />
              <Label dir="auto" htmlFor={`${ids}-${at}`}>
                {item.text}
              </Label>
              {change && (
                <IconButton
                  variant="ghost"
                  label={`Remove ${item.text}`}
                  disabled={disabled}
                  onClick={() => remove(at)}
                >
                  <X size={16} aria-hidden="true" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {change && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            add(typed);
          }}
        >
          <Input
            dir="auto"
            ref={input}
            aria-label="Add to the packing list"
            placeholder="Add something to pack"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={MAX_ITEM}
            value={typed}
            disabled={disabled}
            onChange={(event) => setTyped(event.target.value)}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text/plain");
              if (packingFrom(text).length < 2) return;
              // A list copied from somewhere else becomes one item for each of its lines.
              event.preventDefault();
              add(text);
            }}
          />
          <Button type="submit" variant="outline" disabled={disabled || !typed.trim()}>
            Add
          </Button>
        </form>
      )}
    </details>
  );
}
