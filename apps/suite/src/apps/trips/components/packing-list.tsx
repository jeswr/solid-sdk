// AUTHORED-BY Claude Opus 5.6
/** What to pack for a trip, ticked off as it goes in the bag. Read only without `change`. */
import { Button, Checkbox, IconButton, Input, Label, toast } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { MAX_ITEM, type PackingItem, packingFrom } from "../lib/packing";

export function PackingList({
  items,
  change,
  disabled = false,
}: {
  items: readonly PackingItem[];
  /** Is handed the list as it is by then, which an undo pressed later needs. */
  change?: ((next: (now: readonly PackingItem[]) => readonly PackingItem[]) => void) | undefined;
  disabled?: boolean;
}) {
  const ids = useId();
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  if (!change && !items.length) return null;
  const packed = items.filter(({ done }) => done).length;
  const add = (text: string) => {
    const more = packingFrom(text);
    if (more.length) change?.((now) => [...now, ...more]);
    setTyped("");
  };
  const remove = (item: PackingItem, at: number) => {
    change?.((now) => now.filter((_, index) => index !== at));
    input.current?.focus();
    toast(`Removed '${item.text}'`, {
      action: {
        label: "Undo",
        onClick: () => change?.((now) => [...now.slice(0, at), item, ...now.slice(at)]),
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
                onCheckedChange={(value) =>
                  change?.((now) =>
                    now.map((old, index) =>
                      index === at ? { ...old, done: value === true } : old,
                    ),
                  )
                }
              />
              <Label htmlFor={`${ids}-${at}`}>{item.text}</Label>
              {change && (
                <IconButton
                  variant="ghost"
                  label={`Remove ${item.text}`}
                  disabled={disabled}
                  onClick={() => remove(item, at)}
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
