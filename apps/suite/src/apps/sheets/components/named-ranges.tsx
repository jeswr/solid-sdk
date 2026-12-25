// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import type { DataName, DataTools } from "../lib/data/contract";
import { plainRange } from "../lib/data/names";
import { ToolPanel } from "./tool-panel";

/** Names that formulas can use for ranges. Everyone can look and go there; editors change them. */
export function NamedRanges({
  engine,
  data,
  readOnly,
  onClose,
}: {
  engine: SheetEngine;
  data: DataTools;
  readOnly: boolean;
  onClose(): void;
}) {
  const id = useId();
  const [names, setNames] = useState(() => data.names());
  const [draft, setDraft] = useState<{ id?: string | undefined; name: string; range: string }>();
  const [error, setError] = useState<string>();
  /** The range is the selected one until the person types another. */
  const [follows, setFollows] = useState(false);
  useEffect(() => {
    const stop = engine.onValuesChange?.(() => setNames(data.names()));
    return () => stop?.();
  }, [engine, data]);
  useEffect(() => {
    if (!follows) return;
    const stop = engine.onSelection?.(() =>
      setDraft((current) => current && { ...current, range: plainRange(data.selectedRange()) }),
    );
    return () => stop?.();
  }, [engine, data, follows]);
  const begin = (name?: DataName) => {
    setError(undefined);
    setFollows(!name);
    setDraft(
      name
        ? { id: name.id, name: name.name, range: plainRange(name.range) }
        : { name: "", range: plainRange(data.selectedRange()) },
    );
  };
  const end = () => {
    setDraft(undefined);
    setFollows(false);
  };
  const remove = (name: DataName) => {
    const result = data.removeName(name.id);
    if (result.status === "blocked") return void toast.error(result.reason);
    setNames(data.names());
    const { used, restore } = result;
    const formulas = (count: number) => (count === 1 ? "1 formula" : `${count} formulas`);
    toast(
      `Deleted “${name.name}”${used ? `. ${formulas(used)} used it and can't be worked out now.` : ""}`,
      {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => {
            const back = restore();
            if (back.status === "blocked") toast.error(back.reason);
            else if (back.lost)
              toast.error(
                `“${name.name}” is back, but ${formulas(back.lost)} that used it had been changed. Check ${back.lost === 1 ? "it" : "them"}.`,
              );
            setNames(data.names());
          },
        },
      },
    );
  };
  const form = draft && (
    <form
      className="sht-tool-card"
      aria-label={draft.id ? "Edit named range" : "New named range"}
      onSubmit={(event) => {
        event.preventDefault();
        const result = data.saveName(draft);
        if (result.status === "blocked") return setError(result.reason);
        setNames(data.names());
        end();
      }}
    >
      <label htmlFor={`${id}-name`}>Name</label>
      <input
        id={`${id}-name`}
        // biome-ignore lint/a11y/noAutofocus: the form opens for this field
        autoFocus
        autoComplete="off"
        spellCheck={false}
        maxLength={250}
        placeholder="costs"
        value={draft.name}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          setDraft({ ...draft, name: event.target.value });
          setError(undefined);
        }}
      />
      <label htmlFor={`${id}-range`}>Range</label>
      <input
        id={`${id}-range`}
        autoComplete="off"
        spellCheck={false}
        value={draft.range}
        onChange={(event) => {
          setFollows(false);
          setDraft({ ...draft, range: event.target.value });
          setError(undefined);
        }}
      />
      {follows && <p className="sht-tool-note">Select other cells in the sheet to change this.</p>}
      {error && (
        <p id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      <div className="sht-tool-buttons">
        <Button type="submit" size="sm">
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={end}>
          Cancel
        </Button>
      </div>
    </form>
  );
  return (
    <ToolPanel title="Named ranges" onClose={onClose}>
      <p className="sht-tool-note">
        A name stands for its cells in a formula: =SUM(costs) says more than =SUM(B2:B20).
      </p>
      {!readOnly &&
        (draft && !draft.id ? (
          form
        ) : (
          <Button variant="outline" size="sm" onClick={() => begin()}>
            <Plus aria-hidden="true" />
            Add a name
          </Button>
        ))}
      {names.length === 0 ? (
        !draft && <p className="sht-tool-note">This spreadsheet has no named ranges yet.</p>
      ) : (
        <ul className="sht-names">
          {names.map((name) =>
            draft?.id === name.id ? (
              <li key={name.id}>{form}</li>
            ) : (
              <li key={name.id}>
                <button
                  type="button"
                  className="sht-range-name"
                  disabled={!name.place}
                  onClick={() => {
                    data.goToName(name.id);
                    // A phone's panel covers the cells.
                    if (globalThis.matchMedia?.("(max-width: 639px)").matches) onClose();
                  }}
                >
                  <span className="sr-only">Go to </span>
                  <strong>{name.name}</strong>
                  <span>{plainRange(name.range)}</span>
                </button>
                {!readOnly && (
                  <>
                    <IconButton
                      label={`Edit ${name.name}`}
                      variant="ghost"
                      onClick={() => begin(name)}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton
                      label={`Delete ${name.name}`}
                      variant="ghost"
                      onClick={() => remove(name)}
                    >
                      <Trash2 />
                    </IconButton>
                  </>
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </ToolPanel>
  );
}
