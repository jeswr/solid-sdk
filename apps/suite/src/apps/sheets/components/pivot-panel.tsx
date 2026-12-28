// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { ArrowUp, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import type { ChosenPivot, DataTools, PivotData } from "../lib/data/contract";
import {
  columnName,
  fieldFor,
  orderChoices,
  orderKey,
  passing,
  pivotProblem,
  ticked,
  valueFor,
  withFilter,
  withPart,
  withSource,
} from "../lib/pivot/edit";
import { sourceText } from "../lib/pivot/formula";
import {
  type DateGroup,
  type PivotFilter,
  type PivotSettings,
  type PivotSource,
  type PivotTotals,
  SUMMARIES,
  type Summary,
} from "../lib/pivot/model";
import { type ColumnProfile, suggestPivot } from "../lib/pivot/suggest";
import { ToolPanel } from "./tool-panel";

const GROUPS: Record<DateGroup | "", string> = {
  "": "Each day",
  month: "By month",
  quarter: "By quarter",
  year: "By year",
};
const ERRORS: Record<string, string> = {
  "#SPILL!": "Other cells are in the way. Clear the cells below and beside the table.",
  "#REF!": "The data it used is gone. Undo that, or make a new pivot table.",
};

/** One of rows, columns or values: what is in it, and what can be added. */
function Part({
  title,
  empty,
  columns,
  taken,
  onAdd,
  children,
  filled,
}: {
  title: string;
  empty: string;
  columns: readonly ColumnProfile[];
  taken: readonly number[];
  onAdd(column: number): void;
  filled: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const left = columns.filter(({ index }) => !taken.includes(index));
  return (
    <section className="sht-pivot-part" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {filled ? <ul>{children}</ul> : <p className="sht-tool-note">{empty}</p>}
      {left.length > 0 && (
        <select
          aria-label={`Add to ${title.toLowerCase()}`}
          value=""
          onChange={(event) => onAdd(Number(event.target.value))}
        >
          <option value="" disabled>
            Add…
          </option>
          {left.map(({ index }) => (
            <option key={index} value={index}>
              {columnName(columns, index)}
            </option>
          ))}
        </select>
      )}
    </section>
  );
}

/** Boxes shown at once; the search finds the others. */
const MOST_VALUES = 200;

/** The values of one column that count, ticked. */
function FilterValues({
  name,
  all,
  filter,
  onTick,
}: {
  name: string;
  all: { value: string; shown: string }[];
  filter: PivotFilter | undefined;
  onTick(values: string[], on: boolean): void;
}) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const listed = all.filter(({ shown }) => shown.toLowerCase().includes(wanted));
  const passes = passing(filter);
  const every = listed.every(({ value }) => passes(value));
  return (
    <fieldset className="sht-pivot-values">
      <legend className="suite-sr-only">Show these values of {name}</legend>
      {all.length > 8 && (
        <input
          type="search"
          aria-label={`Find a value of ${name}`}
          placeholder="Find a value"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <label className="sht-tool-check">
        <input
          type="checkbox"
          checked={every}
          onChange={() =>
            onTick(
              listed.map(({ value }) => value),
              !every,
            )
          }
        />
        {wanted ? "All that were found" : "All"}
      </label>
      <div className="sht-pivot-scroll">
        {listed.slice(0, MOST_VALUES).map(({ value, shown }) => (
          <label key={value} className="sht-tool-check">
            <input
              type="checkbox"
              checked={passes(value)}
              onChange={(event) => onTick([value], event.target.checked)}
            />
            {shown || "(empty)"}
          </label>
        ))}
      </div>
      {listed.length > MOST_VALUES && (
        <p className="sht-tool-note">
          These are the first {MOST_VALUES} of {listed.length.toLocaleString("en-GB")} values. Find
          the others by typing part of them.
        </p>
      )}
      {!all.some(({ value }) => passes(value)) && (
        <p className="sht-tool-note" role="status">
          Tick at least one value. Until then the table stays as it was.
        </p>
      )}
    </fieldset>
  );
}

/** The settings of one pivot table. Each change goes to `onChange` as it is made. */
function Settings({
  data,
  source,
  settings,
  onChange,
}: {
  data: DataTools;
  source: PivotData;
  settings: PivotSettings;
  onChange(next: PivotSettings): void;
}) {
  const id = useId();
  const { columns } = source;
  /** Filters that let everything through so far, which the formula knows nothing of. */
  const [open, setOpen] = useState<number[]>([]);
  /** Columns with every value unticked, on the way to choosing a few. */
  const [cleared, setCleared] = useState<number[]>([]);
  const name = (index: number) => columnName(columns, index);
  const kind = (index: number) => columns.find((each) => each.index === index)?.kind;
  const orders = orderChoices(settings, columns);
  const fields = (part: "rows" | "columns") => {
    const list = settings[part];
    const title = part === "rows" ? "Rows" : "Columns";
    return (
      <Part
        title={title}
        empty={
          part === "rows"
            ? "Each different value gets a row."
            : "Each different value gets a column."
        }
        columns={columns}
        taken={[...settings.rows, ...settings.columns].map(({ column }) => column)}
        filled={list.length > 0}
        onAdd={(column) => onChange(withPart(settings, part, [...list, fieldFor(columns, column)]))}
      >
        {list.map((field, at) => (
          <li key={field.column}>
            <span className="sht-pivot-name">{name(field.column)}</span>
            {(kind(field.column) === "date" || field.group) && (
              <select
                aria-label={`Group ${name(field.column)}`}
                value={field.group ?? ""}
                onChange={(event) => {
                  const group = (event.target.value || undefined) as DateGroup | undefined;
                  onChange(
                    withPart(
                      settings,
                      part,
                      list.map((each) =>
                        each === field ? { column: field.column, ...(group && { group }) } : each,
                      ),
                    ),
                  );
                }}
              >
                {Object.entries(GROUPS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            {at > 0 && (
              <IconButton
                label={`Move ${name(field.column)} up`}
                variant="ghost"
                onClick={() => {
                  const next = list.filter((each) => each !== field);
                  next.splice(at - 1, 0, field);
                  onChange(withPart(settings, part, next));
                }}
              >
                <ArrowUp />
              </IconButton>
            )}
            <IconButton
              label={`Take ${name(field.column)} out of ${title.toLowerCase()}`}
              variant="ghost"
              onClick={() =>
                onChange(
                  withPart(
                    settings,
                    part,
                    list.filter((each) => each !== field),
                  ),
                )
              }
            >
              <X />
            </IconButton>
          </li>
        ))}
      </Part>
    );
  };
  const order = (part: "rowOrder" | "columnOrder", label: string) => (
    <>
      <label htmlFor={`${id}-${part}`}>{label}</label>
      <select
        id={`${id}-${part}`}
        value={orderKey(settings[part])}
        onChange={(event) => {
          const chosen = orders.find((each) => orderKey(each.order) === event.target.value);
          if (chosen) onChange({ ...settings, [part]: chosen.order });
        }}
      >
        {orders.map((each) => (
          <option key={orderKey(each.order)} value={orderKey(each.order)}>
            {each.name}
          </option>
        ))}
      </select>
    </>
  );
  const filtered = [
    ...settings.filters.map(({ column }) => column),
    ...open.filter((column) => !settings.filters.some((each) => each.column === column)),
  ].sort((a, b) => a - b);
  return (
    <>
      {fields("rows")}
      {fields("columns")}
      <Part
        title="Values"
        empty="What to work out for each group."
        columns={columns}
        taken={[]}
        filled={settings.values.length > 0}
        onAdd={(column) =>
          onChange(withPart(settings, "values", [...settings.values, valueFor(columns, column)]))
        }
      >
        {settings.values.map((value, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the same column can be there twice
          <li key={at}>
            <span className="sht-pivot-name">{name(value.column)}</span>
            <select
              aria-label={`Work out for ${name(value.column)}`}
              value={value.summary}
              onChange={(event) =>
                onChange(
                  withPart(
                    settings,
                    "values",
                    settings.values.map((each) =>
                      each === value ? { ...each, summary: event.target.value as Summary } : each,
                    ),
                  ),
                )
              }
            >
              {Object.entries(SUMMARIES).map(([summary, label]) => (
                <option key={summary} value={summary}>
                  {label}
                </option>
              ))}
            </select>
            <IconButton
              label={`Take ${name(value.column)} out of values`}
              variant="ghost"
              onClick={() =>
                onChange(
                  withPart(
                    settings,
                    "values",
                    settings.values.filter((each) => each !== value),
                  ),
                )
              }
            >
              <X />
            </IconButton>
          </li>
        ))}
      </Part>
      <Part
        title="Filters"
        empty="Leave some rows of the data out."
        columns={columns}
        taken={filtered}
        filled={filtered.length > 0}
        onAdd={(column) => setOpen([...open, column])}
      >
        {filtered.map((column) => {
          const all = data.pivotValues(
            {
              ...settings.source,
              startRow: settings.source.startRow + Number(settings.header),
            },
            column,
          );
          const now = settings.filters.find((each) => each.column === column);
          const filter = cleared.includes(column) ? { column, values: [] } : now;
          const others = cleared.filter((each) => each !== column);
          return (
            <li key={column} className="sht-pivot-filter">
              <span className="sht-pivot-name">{name(column)}</span>
              <IconButton
                label={`Take ${name(column)} out of filters`}
                variant="ghost"
                onClick={() => {
                  setOpen(open.filter((each) => each !== column));
                  setCleared(others);
                  if (now)
                    onChange({
                      ...settings,
                      filters: settings.filters.filter((each) => each !== now),
                    });
                }}
              >
                <X />
              </IconButton>
              <FilterValues
                name={name(column)}
                all={all}
                filter={filter}
                onTick={(values, on) => {
                  const next = ticked(filter ?? { column, values: [], except: true }, values, on);
                  const every = all.map(({ value }) => value);
                  if (!open.includes(column)) setOpen([...open, column]);
                  if (!every.some(passing(next))) return setCleared([...others, column]);
                  setCleared(others);
                  onChange(withFilter(settings, next, every));
                }}
              />
            </li>
          );
        })}
      </Part>
      <div className="sht-pivot-part">
        {settings.rows.length > 0 && order("rowOrder", "Sort rows")}
        {settings.columns.length > 0 && order("columnOrder", "Sort columns")}
        <label htmlFor={`${id}-totals`}>Totals</label>
        <select
          id={`${id}-totals`}
          value={settings.totals}
          onChange={(event) => onChange({ ...settings, totals: event.target.value as PivotTotals })}
        >
          <option value="grand">Grand total</option>
          {settings.rows.length > 1 && <option value="all">Grand total and subtotals</option>}
          <option value="none">None</option>
        </select>
      </div>
    </>
  );
}

/** Makes a pivot table of the table around the selection, or changes the one that is selected. */
export function PivotPanel({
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
  const [pivot, setPivot] = useState<ChosenPivot | undefined>(() => data.chosenPivot());
  /** A table that is not made yet; undefined while one on the sheet is being changed. */
  const [draft, setDraft] = useState<PivotSettings | undefined>(() => {
    const found = data.chosenPivot() ? undefined : data.pivotData();
    return found && suggestPivot(found.source, found.header, found.columns);
  });
  const [making, setMaking] = useState(() => !data.chosenPivot());
  /** Settings that make no table yet, such as while the only row field is replaced. */
  const [unfinished, setUnfinished] = useState<PivotSettings>();
  const [range, setRange] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const refresh = () =>
      setPivot((current) => {
        const next = data.chosenPivot();
        const same =
          next?.formula === current?.formula &&
          next?.sheetId === current?.sheetId &&
          next?.error === current?.error;
        if (!same) {
          setUnfinished(undefined);
          setRange(undefined);
        }
        return same ? current : next;
      });
    const stops = [engine.onSelection?.(refresh), engine.onValuesChange?.(refresh)];
    return () => {
      for (const stop of stops) stop?.();
    };
  }, [engine, data]);
  const settings = making ? draft : (unfinished ?? pivot?.settings);
  // Read again only when it is about other cells: a long table takes a while.
  const from = settings && JSON.stringify([settings.source, settings.header]);
  const source = useMemo(() => {
    if (!from) return undefined;
    const [cells, header] = JSON.parse(from) as [PivotSource, boolean];
    const found = data.pivotData(cells);
    return (
      found && {
        ...found,
        columns: header
          ? found.columns
          : found.columns.map((column) => ({ ...column, heading: "" })),
      }
    );
  }, [data, from]);
  // The formula names only the columns it uses, so its own range can be narrower than the table.
  const shownRange = settings ? sourceText((!making && source?.source) || settings.source) : "";
  const change = (next: PivotSettings) => {
    setError(undefined);
    if (making) return setDraft(next);
    if (!pivot) return;
    if (pivotProblem(next)) return setUnfinished(next);
    setUnfinished(undefined);
    const result = data.changePivot(pivot, next);
    if (result.status === "blocked") setError(result.reason);
    else setPivot(data.chosenPivot());
  };
  const readRange = () => {
    if (range === undefined || (settings && range === shownRange)) return;
    const found = data.pivotData(range);
    if (!found) return setError("Enter a range with at least two rows, such as A1:D20.");
    setRange(undefined);
    change(withSource(settings, found.source, found.header, found.columns));
  };
  const problem = settings && pivotProblem(settings);
  const field = `${id}-source`;
  if (!making && !pivot)
    return (
      <ToolPanel title="Pivot table" onClose={onClose}>
        <p className="sht-tool-note">Select a cell of a pivot table to change it.</p>
        {!readOnly && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const found = data.pivotData();
              setDraft(found && suggestPivot(found.source, found.header, found.columns));
              setError(undefined);
              setMaking(true);
            }}
          >
            New pivot table
          </Button>
        )}
      </ToolPanel>
    );
  if (!making && !pivot?.settings)
    return (
      <ToolPanel title="Pivot table" onClose={onClose}>
        <p className="sht-tool-note">
          {pivot?.formula.includes("#REF!")
            ? ERRORS["#REF!"]
            : "The formula of this table was written by hand, so change it in the formula bar."}
        </p>
      </ToolPanel>
    );
  return (
    <ToolPanel title={making ? "New pivot table" : "Pivot table"} onClose={onClose}>
      <fieldset className="sht-pivot" disabled={readOnly}>
        <legend className="suite-sr-only">Pivot table settings</legend>
        <div className="sht-pivot-part">
          <label htmlFor={field}>Data range</label>
          <input
            id={field}
            autoComplete="off"
            spellCheck={false}
            value={range ?? shownRange}
            placeholder="A1:D20"
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => {
              setRange(event.target.value);
              setError(undefined);
            }}
            onBlur={readRange}
            onKeyDown={(event) => event.key === "Enter" && readRange()}
          />
          {settings && (
            <label className="sht-tool-check">
              <input
                type="checkbox"
                checked={settings.header}
                onChange={(event) => change({ ...settings, header: event.target.checked })}
              />
              The first row names the columns
            </label>
          )}
        </div>
        {!settings && (
          <p className="sht-tool-note">
            Select a cell in your table, or type the range that your data is in.
          </p>
        )}
        {!making && pivot?.error && (
          <p role="alert">
            {ERRORS[pivot.error] ?? "Couldn't work out this table. Check the data for errors."}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} role="alert">
            {error}
          </p>
        )}
        {settings && source && (
          <Settings data={data} source={source} settings={settings} onChange={change} />
        )}
        {problem && (
          <p className="sht-tool-note" role="status">
            {problem}
          </p>
        )}
      </fieldset>
      {making && (
        <div className="sht-tool-buttons sht-pivot-make">
          <Button
            disabled={readOnly || !settings || !!problem}
            onClick={() => {
              if (!settings) return;
              const result = data.addPivot(settings);
              if (result.status === "blocked") return setError(result.reason);
              setMaking(false);
              setDraft(undefined);
              setPivot(data.chosenPivot());
              if (globalThis.matchMedia?.("(max-width: 639px)").matches) onClose();
            }}
          >
            Create pivot table
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      )}
    </ToolPanel>
  );
}
