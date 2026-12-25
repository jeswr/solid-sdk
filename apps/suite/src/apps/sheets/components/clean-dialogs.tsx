// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { type ReactNode, useId, useMemo, useState } from "react";
import type { SheetEngine, SortChoice } from "../lib/contract";
import type { DataTools } from "../lib/data/contract";
import { findSeparator, type Separator, splitText } from "../lib/data/split";

const some = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;

function ToolDialog({
  title,
  description,
  engine,
  onClose,
  children,
}: {
  title: string;
  description: string;
  engine: SheetEngine;
  onClose(): void;
  children: ReactNode;
}) {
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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
interface ToolProps {
  engine: SheetEngine;
  data: DataTools;
  onClose(): void;
}

export function RemoveDuplicates({ engine, data, onClose }: ToolProps) {
  const [choices] = useState<SortChoice[]>(() => engine.sortChoices?.() ?? []);
  const [scope, setScope] = useState(choices[0]?.scope ?? "table");
  const choice = choices.find((each) => each.scope === scope);
  const [header, setHeader] = useState(choices[0]?.header ?? false);
  const all = (of: SortChoice | undefined) => of?.columns.map(({ index }) => index) ?? [];
  const [columns, setColumns] = useState(() => all(choices[0]));
  const [error, setError] = useState<string>();
  const request = useMemo(() => ({ scope, header, columns }), [scope, header, columns]);
  const counted = useMemo(
    () => (columns.length ? data.countDuplicates(request) : undefined),
    [data, request, columns],
  );
  if (!choice)
    return (
      <ToolDialog
        title="Remove duplicates"
        description="Select a cell in your table first."
        engine={engine}
        onClose={onClose}
      >
        <div className="sht-tool-buttons">
          <Button onClick={onClose}>Close</Button>
        </div>
      </ToolDialog>
    );
  const every = columns.length === choice.columns.length;
  return (
    <ToolDialog
      title="Remove duplicates"
      description={`Looks for rows of ${choice.range} that repeat an earlier one, and keeps the first. Capital letters make no difference.`}
      engine={engine}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const result = data.removeDuplicates(request);
          if (result.status === "blocked") return setError(result.reason);
          onClose();
          toast(
            `Removed ${some(result.removed, "duplicate row")}. ${some(result.remaining, "row")} ${result.remaining === 1 ? "remains" : "remain"}.`,
          );
        }}
      >
        {choices.length > 1 && (
          <fieldset className="sht-tool-group">
            <legend>Where to look</legend>
            {choices.map((each) => (
              <label key={each.scope} className="sht-tool-check">
                <input
                  type="radio"
                  name="sht-duplicates-scope"
                  checked={each.scope === scope}
                  onChange={() => {
                    setScope(each.scope);
                    setHeader(each.header);
                    setColumns(all(each));
                    setError(undefined);
                  }}
                />
                {each.scope === "table"
                  ? "The whole table"
                  : each.scope === "sheet"
                    ? "The whole sheet"
                    : "Only the selected cells"}{" "}
                ({each.range})
              </label>
            ))}
          </fieldset>
        )}
        <label className="sht-tool-check">
          <input
            type="checkbox"
            checked={header}
            onChange={(event) => setHeader(event.target.checked)}
          />
          Data has a header row
        </label>
        <fieldset className="sht-tool-group sht-tool-columns">
          <legend>Columns to compare</legend>
          {choice.columns.length > 1 && (
            <label className="sht-tool-check">
              <input
                type="checkbox"
                checked={every}
                ref={(box) => {
                  if (box) box.indeterminate = !every && columns.length > 0;
                }}
                onChange={() => setColumns(every ? [] : all(choice))}
              />
              All columns
            </label>
          )}
          {choice.columns.map(({ index, letter, heading }) => (
            <label key={index} className="sht-tool-check">
              <input
                type="checkbox"
                checked={columns.includes(index)}
                onChange={(event) => {
                  setError(undefined);
                  setColumns(
                    event.target.checked
                      ? [...columns, index].sort((a, b) => a - b)
                      : columns.filter((each) => each !== index),
                  );
                }}
              />
              {header && heading ? heading : `Column ${letter}`}
            </label>
          ))}
        </fieldset>
        <p className="sht-tool-note" role="status">
          {!counted
            ? "Choose at least one column."
            : counted.removed
              ? `${some(counted.removed, "row repeats", "rows repeat")} an earlier one. ${some(counted.remaining, "row")} will remain.`
              : "No row repeats an earlier one."}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="sht-tool-buttons">
          <Button type="submit" disabled={!counted?.removed}>
            {counted?.removed ? `Remove ${some(counted.removed, "row")}` : "Remove rows"}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </ToolDialog>
  );
}

const SEPARATORS: [Separator, string][] = [
  [",", "Comma"],
  [";", "Semicolon"],
  ["\t", "Tab"],
  [" ", "Space"],
];
const nameOf = (separator: string) =>
  SEPARATORS.find(([value]) => value === separator)?.[1].toLowerCase() ?? `“${separator}”`;

export function SplitText({ engine, data, onClose }: ToolProps) {
  const id = useId();
  const [source] = useState(() => data.splitSource());
  const [choice, setChoice] = useState<Separator | "custom">("auto");
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string>();
  /** How many filled cells it would replace, once the person has been told. */
  const [replaces, setReplaces] = useState<number>();
  const found = useMemo(() => findSeparator(source?.texts ?? []), [source]);
  if (!source)
    return (
      <ToolDialog
        title="Split text to columns"
        description="Select a column with text in it first."
        engine={engine}
        onClose={onClose}
      >
        <div className="sht-tool-buttons">
          <Button onClick={onClose}>Close</Button>
        </div>
      </ToolDialog>
    );
  const separator = choice === "auto" ? found : choice === "custom" ? custom : choice;
  const parts = source.texts.map((text) => splitText(text, separator));
  const width = Math.max(...parts.map((row) => row.length));
  const shown = parts.slice(0, 5);
  return (
    <ToolDialog
      title="Split text to columns"
      description={`Puts each part of the text in ${source.range} in a cell of its own.`}
      engine={engine}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const filled = data.splitReplaces(separator);
          if (filled && replaces === undefined) return setReplaces(filled);
          const result = data.splitText(separator);
          if (result.status === "blocked") return setError(result.reason);
          onClose();
          toast(`Split ${some(result.rows, "cell")} into ${some(width, "column")}`);
        }}
      >
        <label htmlFor={`${id}-separator`}>Separator</label>
        <select
          id={`${id}-separator`}
          value={choice}
          onChange={(event) => {
            setChoice(event.target.value);
            setReplaces(undefined);
            setError(undefined);
          }}
        >
          <option value="auto">Find it for me ({nameOf(found)})</option>
          {SEPARATORS.map(([value, name]) => (
            <option key={name} value={value}>
              {name}
            </option>
          ))}
          <option value="custom">Something else</option>
        </select>
        {choice === "custom" && (
          <>
            <label htmlFor={`${id}-custom`}>Split at</label>
            <input
              id={`${id}-custom`}
              // biome-ignore lint/a11y/noAutofocus: choosing this asks for it
              autoFocus
              autoComplete="off"
              maxLength={20}
              value={custom}
              onChange={(event) => {
                setCustom(event.target.value);
                setReplaces(undefined);
                setError(undefined);
              }}
            />
          </>
        )}
        {width > 1 ? (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide preview scrolls sideways by keyboard
          <section className="sht-split-preview" aria-label="Preview" tabIndex={0}>
            <table>
              <tbody>
                {shown.map((row, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: rows of a preview have no name
                  <tr key={at}>
                    {Array.from({ length: width }, (_, column) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: as above
                      <td key={column}>{row[column]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : (
          <p className="sht-tool-note">That separator isn't in these cells.</p>
        )}
        {replaces !== undefined && (
          <p role="alert">
            {some(replaces, "cell")} beside the text {replaces === 1 ? "has" : "have"} something in{" "}
            {replaces === 1 ? "it" : "them"} already, which this would replace.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="sht-tool-buttons">
          <Button type="submit" disabled={width < 2}>
            {replaces === undefined ? "Split" : `Replace ${some(replaces, "cell")}`}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </ToolDialog>
  );
}
