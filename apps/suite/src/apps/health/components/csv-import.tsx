// AUTHORED-BY Claude Opus 5.6
"use client";
import { type DateOrder, dateIn } from "@jeswr/pod-connectors/core/date-order";
import { fileText } from "@jeswr/pod-connectors/core/file-stream";
import { Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { Table2 } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { fingerprint } from "../lib/browser/chunks";
import {
  type ColumnChoice,
  type ColumnRole,
  type CsvUnit,
  chooseColumn,
  guessColumns,
  missingColumn,
  UNIT_CHOICES,
} from "../lib/csv/columns";
import { type CsvReading, type CsvReadings, readReadings, toMeasurements } from "../lib/csv/read";
import { type CsvTable, readTables } from "../lib/csv/table";
import { nothingSaved, type SavedMonth, saveImported } from "../lib/data/import";
import { CATALOGUE } from "../lib/data/metrics";
import type { ReadingChange } from "../lib/data/readings";
import { type FinishedImport, undoImport } from "../lib/data/undo-import";
import { momentLabel, readingText } from "../lib/format";
import type { Measurement, MetricKind } from "../lib/model";
import { useHealth } from "../state/health-context";
import { ImportOutcome } from "./import-outcome";

const MAX_CSV_BYTES = 32 * 1024 * 1024;
const PREVIEW = 5;
const LISTED = 50;
const ROLES: readonly [ColumnRole, string][] = [
  ["skip", "Don't import"],
  ["date", "Date, or date and time"],
  ["time", "Time"],
  ["offset", "Time offset, for times in UTC"],
  ["systolic", "Systolic blood pressure"],
  ["diastolic", "Diastolic blood pressure"],
  ["pressure", "Blood pressure, both as 120/80"],
  ["heartRate", "Heart rate"],
  ["weight", "Weight"],
  ["steps", "Steps"],
  ["sleep", "Sleep"],
  ["glucose", "Blood glucose"],
  ["temperature", "Body temperature"],
  ["oxygen", "Blood oxygen"],
  ["height", "Height"],
];
const UNIT_NAMES: Record<CsvUnit, string> = {
  kg: "kg",
  lb: "lb",
  st: "stones",
  h: "hours",
  min: "minutes",
  s: "seconds",
  "mmol/L": "mmol/L",
  "mg/dL": "mg/dL",
  Cel: "°C",
  "[degF]": "°F",
  cm: "cm",
  m: "metres",
  ft: "feet",
  in: "inches",
};
const plural = (count: number, one: string, more = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : more}`;
/** Both halves of a blood pressure reading are one reading to the person who took it. */
const readingsIn = (entries: readonly Measurement[]) =>
  entries.filter(({ kind }) => kind !== "diastolic").length;
const valuesText = ({ values: [first, second] }: CsvReading) =>
  first && second
    ? `${first.value} / ${second.value} mmHg`
    : first
      ? readingText(first.kind, first.value)
      : "";
/** The changes a try at an import was about to save when it stopped. They may be saved or not. */
type Unsure = ReadonlyMap<string, Measurement | ReadingChange>;
const addressOf = (entry: Measurement | ReadingChange) => ("to" in entry ? entry.to : entry).iri;
const tableName = ({ title, header }: CsvTable, index: number) =>
  title || header.slice(0, 4).join(", ") || `Table ${index + 1}`;

type Phase = "idle" | "opening" | "ready" | "importing" | "done" | "undoing" | "undone";
export function CsvImport() {
  const { store, session, mutate, clock } = useHealth();
  const [file, setFile] = useState<File | null>(null);
  const [tables, setTables] = useState<readonly CsvTable[]>([]);
  const [chosen, setChosen] = useState(0);
  const [columns, setColumns] = useState<readonly ColumnChoice[]>([]);
  const [order, setOrder] = useState<DateOrder>();
  const [read, setRead] = useState<CsvReadings | null>(null);
  const [unusualToo, setUnusualToo] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(0);
  const [result, setResult] = useState<SavedMonth | null>(null);
  const [unsure, setUnsure] = useState<Unsure>(new Map());
  const [kept, setKept] = useState(0);
  const generation = useRef(0);
  const table = tables[chosen];
  const missing = table ? missingColumn(columns) : undefined;
  // The clock ticks each minute, which is no reason to read every row again.
  const now = useRef(clock);
  now.current = clock;

  const show = (next: CsvTable, index: number) => {
    setChosen(index);
    setColumns(guessColumns(next.header, next.rows));
    setOrder(undefined);
    setUnusualToo(false);
  };
  const choose = async (next: File | undefined) => {
    if (!next) return;
    const request = ++generation.current;
    const current = () => generation.current === request;
    setFile(next);
    setTables([]);
    setRead(null);
    setResult(null);
    setUnsure(new Map());
    setError("");
    if (!/\.(?:csv|tsv|txt)$/i.test(next.name)) {
      setPhase("idle");
      setError(
        "Choose a .csv or .tsv file. In a spreadsheet app, save a copy as CSV and choose that.",
      );
      return;
    }
    setPhase("opening");
    try {
      let text = "";
      for await (const chunk of fileText(next, MAX_CSV_BYTES)) text += chunk;
      const found = await readTables(text);
      if (!current()) return;
      const [first] = found;
      if (!first?.rows.length) throw new Error("No rows");
      setTables(found);
      show(first, 0);
      setPhase("ready");
    } catch {
      if (!current()) return;
      setPhase("idle");
      setError(
        next.size > MAX_CSV_BYTES
          ? "This file is larger than 32 MB. Split it into smaller files and import each one."
          : "Couldn't find any rows in this file. Nothing was saved.",
      );
    }
  };
  // Leaving the page or choosing another file abandons what is still being opened.
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(() => {
    setRead(null);
    if (!table || missing) return;
    const stop = new AbortController();
    readReadings(table, { columns, order }, now.current, stop.signal).then(
      (next) => {
        if (!stop.signal.aborted) setRead(next);
      },
      () => {
        if (!stop.signal.aborted)
          setError("Couldn't read the rows of this file. Nothing was saved.");
      },
    );
    return () => stop.abort();
  }, [table, columns, order, missing]);

  const unusual = useMemo(() => read?.readings.filter((entry) => entry.unusual) ?? [], [read]);
  const wanted = useMemo(
    () => (unusualToo ? read?.readings : read?.readings.filter((entry) => !entry.unusual)) ?? [],
    [read, unusualToo],
  );
  const asks = read?.unclearDate;
  const importable =
    phase === "ready" && !!read && !asks && !read.needsUnit.length && wanted.length > 0;

  const run = async () => {
    if (!file) return;
    setPhase("importing");
    setError("");
    setSaved(0);
    // After an import that stopped, this one finishes it: Undo takes back both.
    const total = nothingSaved();
    if (result) {
      total.added.push(...result.added);
      total.updated.push(...result.updated);
    }
    const lost = new Map(unsure);
    let trying = nothingSaved();
    const mine = new Set(measuredIn([...total.added, ...total.updated]).map(({ iri }) => iri));
    try {
      const samples = await toMeasurements(wanted, {
        base: store.base,
        source: file.name,
        fingerprint,
      });
      await mutate(
        () =>
          saveImported(
            store,
            samples,
            session.webId,
            (month) => {
              trying = nothingSaved();
              for (const key of Object.keys(total) as (keyof SavedMonth)[])
                for (const entry of month[key]) {
                  const address = addressOf(entry);
                  // Known because an earlier try did save it, and only the answer was lost.
                  const landed = key === "known" ? lost.get(address) : undefined;
                  lost.delete(address);
                  if (landed && "to" in landed) total.updated.push(landed);
                  else if (landed) total.added.push(landed);
                  else if (key !== "known" || !mine.has(address))
                    (total[key] as unknown[]).push(entry);
                }
              setSaved((count) => count + readingsIn(Object.values(month).flatMap(measuredIn)));
            },
            (month) => {
              trying = month;
            },
          ),
        "Spreadsheet import complete",
      );
      setPhase("done");
    } catch {
      setPhase("ready");
      setError(
        "Import stopped. What was saved so far is kept. Check your connection, then import again: nothing is saved twice.",
      );
    }
    for (const entry of [...trying.added, ...trying.updated]) lost.set(addressOf(entry), entry);
    setUnsure(lost);
    setResult(total);
  };
  const undo = async ({ added, updated }: SavedMonth) => {
    const tried = [...unsure.values()];
    const finished: FinishedImport = {
      added: [...added, ...tried.flatMap((entry) => ("to" in entry ? [] : [entry]))],
      updated: [...updated, ...tried.flatMap((entry) => ("to" in entry ? [entry] : []))],
    };
    setPhase("undoing");
    setError("");
    try {
      const left = await mutate(() => undoImport(store, finished), "Import undone");
      setKept(readingsIn(left));
      setPhase("undone");
    } catch {
      setPhase("done");
      setError("Undo didn't finish. Check your connection and try again.");
    }
  };

  const busy = phase === "opening" || phase === "importing" || phase === "undoing";
  const editable = phase === "ready";
  const status =
    phase === "ready" && read && !asks && !read.needsUnit.length
      ? `${plural(wanted.length, "reading")} ready to import from ${file?.name}.`
      : "";
  return (
    <section className="hlt-panel hlt-import-card hlt-csv" aria-labelledby="hlt-csv-title">
      <div className="hlt-import-icon">
        <Table2 size={24} aria-hidden="true" />
      </div>
      <h2 id="hlt-csv-title">Spreadsheet (CSV)</h2>
      <p className="hlt-muted">
        Import readings from a blood pressure monitor, a scale, a fitness app or a spreadsheet of
        your own. You choose what each column is before anything is saved.
      </p>
      <label htmlFor="hlt-csv-file" className="hlt-file-label">
        Choose or drop a CSV file
      </label>
      <input
        id="hlt-csv-file"
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
        disabled={busy}
        // Chosen again, the same file is a new import: a browser reports only a different one.
        onClick={(event) => {
          event.currentTarget.value = "";
        }}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <p role="status" aria-label="Spreadsheet preview status" aria-atomic="true">
        {status}
      </p>
      {phase === "opening" && <LoadingSkeleton label="Reading the spreadsheet" count={2} />}
      {table && editable && (
        <>
          {tables.length > 1 && (
            <div className="hlt-csv-field">
              <label htmlFor="hlt-csv-table">
                This file has {tables.length} tables. Import them one at a time.
              </label>
              <select
                id="hlt-csv-table"
                value={chosen}
                onChange={(event) => {
                  const index = Number(event.target.value);
                  show(tables[index] as CsvTable, index);
                }}
              >
                {tables.map((entry, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a file's tables never reorder
                  <option key={index} value={index}>
                    {tableName(entry, index)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Columns
            key={chosen}
            table={table}
            columns={columns}
            needsUnit={read?.needsUnit ?? []}
            onChange={(next) => {
              const dates = (from: readonly ColumnChoice[]) =>
                from.findIndex(({ role }) => role === "date");
              // Another column's dates may be written the other way round.
              if (dates(next) !== dates(columns)) setOrder(undefined);
              setColumns(next);
            }}
          />
          {missing && <p role="alert">{missing}</p>}
          {columns.some(({ role }) => role === "offset") && (
            <p>
              The times are read as UTC, because there is a time offset column. If they look wrong
              below, choose “Don't import” for that column.
            </p>
          )}
          {(asks || order) && (
            <DateQuestion
              key={`${chosen}-${columns.findIndex(({ role }) => role === "date")}`}
              asks={asks}
              order={order}
              onChange={setOrder}
            />
          )}
          {!missing && !read && !error && (
            <LoadingSkeleton label="Reading the rows for preview" count={2} />
          )}
          {read && !asks && (
            <>
              {read.needsUnit.length > 0 && (
                <p role="alert">Choose the unit to see and import these readings.</p>
              )}
              <Preview read={read} wanted={wanted} />
              {unusual.length > 0 && (
                <div>
                  <Rows
                    title={`${plural(unusual.length, "reading")} ${unusual.length === 1 ? "looks" : "look"} unusual`}
                    rows={unusual.map((entry) => ({
                      line: entry.line,
                      text: [valuesText(entry), entry.doubt].filter(Boolean).join(", "),
                    }))}
                  />
                  <label className="hlt-csv-check">
                    <input
                      type="checkbox"
                      checked={unusualToo}
                      onChange={(event) => setUnusualToo(event.target.checked)}
                    />
                    Import {unusual.length === 1 ? "it" : "them"} anyway
                  </label>
                </div>
              )}
              {read.problems.length > 0 && (
                <Rows
                  title={`${plural(read.problems.length, "row")} can't be read`}
                  rows={read.problems.map(({ line, reason }) => ({ line, text: reason }))}
                />
              )}
              {(read.empty > 0 || read.repeated > 0) && (
                <p className="hlt-muted hlt-small">
                  {[
                    read.empty > 0 && `${plural(read.empty, "row")} without readings`,
                    read.repeated > 0 && plural(read.repeated, "repeated reading"),
                  ]
                    .filter(Boolean)
                    .join(" and ")}{" "}
                  left out.
                </p>
              )}
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {editable && table && (
        <Button disabled={!importable} onClick={() => void run()}>
          {wanted.length ? `Import ${plural(wanted.length, "reading")}` : "Import readings"}
        </Button>
      )}
      {phase === "importing" && (
        <p role="status">
          {saved.toLocaleString()} of {plural(wanted.length, "reading")} done. Keep this page open…
        </p>
      )}
      {result && phase !== "importing" && phase !== "undone" && (
        <Outcome result={result} title={phase === "ready" ? "Saved so far" : "Import complete"}>
          {(result.added.length > 0 || result.updated.length > 0 || unsure.size > 0) && (
            <Button
              variant="outline"
              disabled={phase === "undoing"}
              onClick={() => void undo(result)}
            >
              {phase === "undoing" ? "Undoing…" : "Undo import"}
            </Button>
          )}
          <Link href="/health">View your summary</Link>
        </Outcome>
      )}
      {phase === "undone" && (
        <p role="status">
          Import undone.
          {kept > 0 &&
            ` ${plural(kept, "reading")} that you changed or deleted since stayed as ${kept === 1 ? "it is" : "they are"}.`}
        </p>
      )}
    </section>
  );
}
/** The readings of one part of an outcome, whether saved anew or brought up to date. */
const measuredIn = (entries: readonly (Measurement | ReadingChange)[]): Measurement[] =>
  entries.map((entry) => ("to" in entry ? entry.to : entry));

function Outcome({
  result,
  title,
  children,
}: {
  result: SavedMonth;
  title: string;
  children: ReactNode;
}) {
  const count = (key: keyof SavedMonth) => readingsIn(measuredIn(result[key]));
  const tooMany: Partial<Record<MetricKind, number>> = {};
  for (const { kind } of result.tooMany)
    if (kind !== "diastolic") tooMany[kind] = (tooMany[kind] ?? 0) + 1;
  return (
    <div className="hlt-import-preview">
      <h3>{title}</h3>
      <div role="status">
        <p>{plural(count("added"), "new reading")} saved.</p>
        {count("updated") > 0 && (
          <p>{plural(count("updated"), "daily total")} brought up to date.</p>
        )}
        {count("standing") > 0 && (
          <p>
            {plural(count("standing"), "daily total")} not changed: Health already has a higher one,
            or one from another file.
          </p>
        )}
        <ImportOutcome known={count("known")} leftOut={count("leftOut")} tooMany={tooMany} />
        {count("known") > 0 && count("added") > 0 && (
          <p>
            A row that changed since it was last imported is added as a new reading, beside the old
            one.
          </p>
        )}
      </div>
      <div className="hlt-csv-actions">{children}</div>
    </div>
  );
}

/** The columns Health recognised, and the others folded away, each with what it holds. */
function Columns({
  table,
  columns,
  needsUnit,
  onChange,
}: {
  table: CsvTable;
  columns: readonly ColumnChoice[];
  needsUnit: readonly number[];
  onChange(columns: ColumnChoice[]): void;
}) {
  // Decided once, so that a column doesn't jump away from under the choice being made.
  const [first] = useState(() => {
    const known = columns.flatMap(({ role }, index) => (role === "skip" ? [] : [index]));
    return new Set(known.length > 1 || columns.length > 8 ? known : columns.keys());
  });
  const examples = useMemo(
    () => columns.map((_, index) => table.rows.slice(0, 1000).find(({ cells }) => cells[index])),
    [table, columns],
  );
  const others = [...columns.keys()].filter((index) => !first.has(index));
  const field = (index: number) => {
    const { role, unit } = columns[index] as ColumnChoice;
    const header = table.header[index] ?? "";
    const name = header || `Column ${index + 1}`;
    const example = examples[index]?.cells[index];
    const units = UNIT_CHOICES[role];
    const id = `hlt-csv-column-${index}`;
    return (
      <div key={index} className="hlt-csv-column">
        <label htmlFor={id}>
          {name}
          {example && <span className="hlt-muted hlt-small"> such as {example}</span>}
        </label>
        <select
          id={id}
          value={role}
          onChange={(event) =>
            onChange(chooseColumn(columns, index, event.target.value as ColumnRole, header))
          }
        >
          {ROLES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {units && (
          <select
            aria-label={`Unit of ${name}`}
            aria-invalid={needsUnit.includes(index)}
            value={unit ?? ""}
            onChange={(event) =>
              onChange(
                columns.map((column, at) =>
                  at === index
                    ? { role, unit: (event.target.value || undefined) as CsvUnit | undefined }
                    : column,
                ),
              )
            }
          >
            <option value="">{needsUnit.includes(index) ? "Choose a unit" : "As written"}</option>
            {units.map((value) => (
              <option key={value} value={value}>
                {UNIT_NAMES[value]}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };
  return (
    <fieldset className="hlt-csv-columns">
      <legend>What each column is</legend>
      {[...first].map(field)}
      {others.length > 0 && (
        <details>
          <summary>{plural(others.length, "other column")} not imported</summary>
          {others.map(field)}
        </details>
      )}
    </fieldset>
  );
}

function DateQuestion({
  asks,
  order,
  onChange,
}: {
  asks: CsvReadings["unclearDate"];
  order: DateOrder | undefined;
  onChange(order: DateOrder): void;
}) {
  // Answered, the question stays, so that the answer can be changed.
  const [question] = useState(asks);
  if (!question) return null;
  const { written, date } = question;
  return (
    <fieldset className="hlt-csv-question">
      <legend>Which day is {written}?</legend>
      {(["day-first", "month-first"] as const).map((value) => (
        <label key={value} className="hlt-csv-check">
          <input
            type="radio"
            name="hlt-csv-order"
            checked={order === value}
            onChange={() => onChange(value)}
          />
          {formatDay((dateIn(date, value) as Date).toISOString().slice(0, 10))}
        </label>
      ))}
    </fieldset>
  );
}

function Preview({ read, wanted }: { read: CsvReadings; wanted: readonly CsvReading[] }) {
  const { clock } = useHealth();
  const now = new Date(clock);
  if (!wanted.length)
    return read.needsUnit.length ? null : <p>No readings to import from these columns.</p>;
  const counts = CATALOGUE.map(({ id, label, kinds }) => ({
    id,
    label,
    count: wanted.filter(({ values }) => values[0]?.kind === kinds[0]).length,
  })).filter(({ count }) => count);
  return (
    <div className="hlt-import-preview">
      <h3>Preview</h3>
      <p className="hlt-import-total">{plural(wanted.length, "reading")}</p>
      <dl>
        {counts.map(({ id, label, count }) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd>{count.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      <table className="hlt-table">
        <caption>The first readings, as they will be saved</caption>
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Reading</th>
          </tr>
        </thead>
        <tbody>
          {wanted.slice(0, PREVIEW).map((entry) => (
            <tr key={entry.identity}>
              <td>{entry.timed ? momentLabel(entry.at, now) : formatDay(entry.at)}</td>
              <td>
                {CATALOGUE.find(({ kinds }) => kinds[0] === entry.values[0]?.kind)?.label}{" "}
                {valuesText(entry)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Rows({
  title,
  rows,
}: {
  title: string;
  rows: readonly { readonly line: number; readonly text: string }[];
}) {
  return (
    <details className="hlt-csv-rows">
      <summary>{title}</summary>
      <ul>
        {rows.slice(0, LISTED).map(({ line, text }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: one line can have two reasons
          <li key={index}>
            Line {line}: {text}
          </li>
        ))}
        {rows.length > LISTED && <li>and {(rows.length - LISTED).toLocaleString()} more</li>}
      </ul>
    </details>
  );
}
