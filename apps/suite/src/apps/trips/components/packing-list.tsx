// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** What to pack for a trip, ticked off as it goes in the bag. Read only without `change`. */
import { Button, Checkbox, IconButton, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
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
import type { Refused } from "../state/trips-state";

export type PackingChange = (next: (now: Written) => Written, onRefused?: Refused) => void;
export type PackingDraft = {
  value: string;
  setValue: (value: string) => void;
  recover: (value: string) => Refused;
};

/** The page owns this text because a change of access may hide the entire itinerary. */
export function usePackingDraft(editable: boolean) {
  const [value, setValue] = useState("");
  const [failed, setFailed] = useState<{ text: string; message: string }[]>([]);
  const recover = (text: string) => (message: string) =>
    setFailed((before) => [...before, { text, message }]);
  const hidden = !editable && value;
  const copy = [...failed.map((item) => item.text), ...(hidden ? [value] : [])].join("\n");
  const question = useDiscardQuestion(!!copy, "Discard your packing text?", () => {
    setFailed([]);
    if (hidden) setValue("");
  });
  useEffect(() => warnBeforeLeaving(() => !!value || !!failed.length), [value, failed]);
  const notice = copy && (
    <div className="tr-notice">
      <p role="alert">
        {failed[0]?.message ?? "You can’t add to this packing list now."} Copy what you want to
        keep.
      </p>
      <Textarea readOnly aria-label="Unsaved packing items" rows={3} value={copy} />
      <Button variant="outline" size="sm" onClick={question.close}>
        Discard packing text
      </Button>
      {question.question}
    </div>
  );
  return { draft: { value, setValue, recover }, notice };
}

export function PackingList({
  trip,
  change,
  draft,
  disabled = false,
}: {
  trip: Written;
  /** Hands over what changes the list as it is by the time it is saved. */
  change?: PackingChange | undefined;
  draft?: PackingDraft | undefined;
  disabled?: boolean;
}) {
  const ids = useId();
  const [local, setLocal] = useState("");
  const typed = draft?.value ?? local;
  const setTyped = draft?.setValue ?? setLocal;
  const input = useRef<HTMLInputElement>(null);
  const items = readWords(trip).packing;
  if (!change && !items.length) return null;
  const packed = items.filter(({ done }) => done).length;
  const add = (text: string) => {
    const more = packingFrom(text);
    if (more.length) change?.((now) => addItems(now, more), draft?.recover(text));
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
              const { value, selectionStart, selectionEnd } = event.currentTarget;
              const pasted =
                value.slice(0, selectionStart ?? 0) + text + value.slice(selectionEnd ?? 0);
              if (pasted.split(/\r?\n/).some((line) => line.length > MAX_ITEM)) {
                event.preventDefault();
                draft?.recover(text)(
                  `Keep each packing item to ${MAX_ITEM} characters. Nothing was added.`,
                );
                return;
              }
              if (packingFrom(text).length < 2) return;
              // A list copied from somewhere else becomes one item for each of its lines.
              event.preventDefault();
              add(pasted);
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
