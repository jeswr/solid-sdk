// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
} from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import { CHOICE_COLOURS } from "../lib/data/choice-colours";
import { type Choice, MOST_CHOICES, nextColour } from "../lib/data/choices";
import type { ChoiceList, DataTools } from "../lib/data/contract";

interface Line extends Choice {
  id: number;
}

/** The values that the selected cells can be chosen from, one line each. */
export function DropdownDialog({
  engine,
  data,
  onClose,
}: {
  engine: SheetEngine;
  data: DataTools;
  onClose(): void;
}) {
  const [list] = useState<ChoiceList | undefined>(() => data.choiceList());
  const ids = useRef(0);
  const line = (choice: Choice): Line => ({ ...choice, id: ids.current++ });
  const [lines, setLines] = useState<Line[]>(() => {
    const found = (list?.choices ?? []).map(line);
    return found.length
      ? found
      : [line({ value: "", color: nextColour(0) }), line({ value: "", color: nextColour(1) })];
  });
  const [strict, setStrict] = useState(list?.strict ?? false);
  const [error, setError] = useState(list ? undefined : "Select the cells first.");
  const wanted = useRef<number>(undefined);
  /** Put lines after one of them, and the keyboard in the last. */
  const insert = (after: number, values: string[]) => {
    const added = values
      .slice(0, MOST_CHOICES - lines.length)
      .map((value, at) => line({ value, color: nextColour(lines.length + at) }));
    wanted.current = added.at(-1)?.id;
    setLines([...lines.slice(0, after + 1), ...added, ...lines.slice(after + 1)]);
  };
  const change = (id: number, to: Partial<Choice>) => {
    setError(undefined);
    setLines(lines.map((each) => (each.id === id ? { ...each, ...to } : each)));
  };
  const remove = (at: number) => {
    wanted.current = (lines[at - 1] ?? lines[at + 1])?.id;
    setLines(lines.filter((_, index) => index !== at));
  };
  const onKeyDown = (at: number) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      insert(at, [""]);
    } else if (event.key === "Backspace" && lines[at]?.value === "" && lines.length > 1) {
      event.preventDefault();
      remove(at);
    }
  };
  const onPaste = (at: number) => (event: ClipboardEvent<HTMLInputElement>) => {
    const values = event.clipboardData
      .getData("text")
      .split(/[\r\n\t]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (values.length < 2) return;
    event.preventDefault();
    if (lines[at]?.value) insert(at, values);
    else {
      const [first = "", ...rest] = values;
      const added = rest.map((value, index) =>
        line({ value, color: nextColour(lines.length + index) }),
      );
      setLines([
        ...lines.slice(0, at),
        { ...(lines[at] as Line), value: first },
        ...added,
        ...lines.slice(at + 1),
      ]);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sht-tool-dialog"
        // Back to the cells, where Ctrl+Z undoes it.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine.focus?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>{list?.existing ? "Edit drop-down" : "Drop-down"}</DialogTitle>
          <DialogDescription>
            {list
              ? `${list.range.includes(":") ? "Cells" : "Cell"} ${list.range} will offer these choices, one on each line.`
              : "Choose from a list in a cell."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const result = data.setChoiceList({ choices: lines, strict });
            if (result.status === "done") onClose();
            else setError(result.reason);
          }}
        >
          <ul className="sht-choices" aria-label="Choices">
            {lines.map((each, at) => (
              <li key={each.id}>
                <input
                  ref={(input) => {
                    if (!input || wanted.current !== each.id) return;
                    wanted.current = undefined;
                    input.focus();
                    input.scrollIntoView?.({ block: "nearest" });
                  }}
                  aria-label={`Choice ${at + 1}`}
                  autoComplete="off"
                  maxLength={200}
                  value={each.value}
                  onChange={(event) => change(each.id, { value: event.target.value })}
                  onKeyDown={onKeyDown(at)}
                  onPaste={onPaste(at)}
                />
                <span
                  className="sht-choice-colour"
                  style={{ background: each.color || "transparent" }}
                >
                  <select
                    aria-label={`Colour of choice ${at + 1}`}
                    value={each.color}
                    onChange={(event) => change(each.id, { color: event.target.value })}
                  >
                    {Object.entries(CHOICE_COLOURS).map(([name, color]) => (
                      <option key={name} value={color}>
                        {name}
                      </option>
                    ))}
                    {!Object.values(CHOICE_COLOURS).includes(each.color) && (
                      <option value={each.color}>Own colour</option>
                    )}
                  </select>
                </span>
                <IconButton
                  label={`Delete choice ${at + 1}`}
                  variant="ghost"
                  disabled={lines.length === 1}
                  onClick={() => remove(at)}
                >
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={lines.length >= MOST_CHOICES}
            onClick={() => insert(lines.length - 1, [""])}
          >
            <Plus aria-hidden="true" />
            Add a choice
          </Button>
          <label className="sht-tool-check">
            <input
              type="checkbox"
              checked={strict}
              onChange={(event) => setStrict(event.target.checked)}
            />
            Refuse anything that isn't on the list
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="sht-tool-buttons">
            <Button type="submit" disabled={!list}>
              {list?.existing ? "Save" : "Insert"}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {list?.existing && (
              <Button
                type="button"
                variant="outline"
                className="sht-tool-far"
                onClick={() => {
                  const result = data.removeChoiceList();
                  if (result.status === "done") onClose();
                  else setError(result.reason);
                }}
              >
                Delete drop-down
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
