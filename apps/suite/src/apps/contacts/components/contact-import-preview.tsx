// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Checkbox } from "@jeswr/suite-ui";
import { useEffect, useMemo, useState } from "react";
import {
  count,
  type ImportPreview,
  type ImportRow,
  importSummary,
  leftOut,
  needsCheck,
} from "../lib/import-export";
import { pointKind, pointTypes } from "../lib/points";
import { displayPhone } from "../state/data";

/** How many contacts to show before asking for more: a thousand rows are slow to scroll past. */
const PAGE = 100;
/** Names said in full before the rest become a number. */
const NAMED = 5;

const list = new Intl.ListFormat("en-GB");
/** "Ann, Bo and Cy", or the first few and "12 others". */
function someNames(names: readonly string[]): string {
  if (names.length <= NAMED + 1) return list.format(names);
  return list.format([...names.slice(0, NAMED), count(names.length - NAMED, "other")]);
}

/** The people who won't be, or weren't, imported: how many, who, and why. */
export function LeftOut({ rows, done = false }: { rows: readonly ImportRow[]; done?: boolean }) {
  const { known, invalid, unticked } = leftOut(rows);
  const total = known.length + invalid.length + unticked.length;
  if (!total) return null;
  const reasons = [
    ["Probably already in your contacts, or earlier in the file", known],
    ["Can't be saved as they are", invalid],
    ["Not ticked", unticked],
  ] as const;
  return (
    <div className="con-import-out">
      <p>
        {count(total, "person", "people")} {done ? (total === 1 ? "was" : "were") : "will be"} left
        out
        {done ? "." : ". Tick anyone you want to import."}
      </p>
      <ul>
        {reasons.map(
          ([reason, names]) =>
            names.length > 0 && (
              <li key={reason}>
                {reason}: {names.length > NAMED + 1 && `${names.length.toLocaleString("en-GB")}, `}
                {done ? list.format(names) : someNames(names)}
              </li>
            ),
        )}
      </ul>
    </div>
  );
}

/** Phones get a list: five columns don't fit. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = matchMedia("(max-width: 640px)");
    const change = () => setNarrow(query.matches);
    change();
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return narrow;
}

interface RowProps {
  row: ImportRow;
  /** Its place in the file. */
  index: number;
  onInclude: (index: number, include: boolean) => void;
}
const nameOf = (row: ImportRow) => row.data.name || "Unnamed contact";
const emailsOf = ({ data }: ImportRow) =>
  (data.emails ?? []).map((email) => email.replace(/^mailto:/i, ""));
const phonesOf = ({ data }: ImportRow) =>
  (data.phones ?? []).map((phone) => {
    const kind = pointKind(pointTypes(data, "phones", phone));
    return `${displayPhone(phone)}${kind && ` (${kind})`}`;
  });

function Include({ row, index, onInclude }: RowProps) {
  const described = needsCheck(row) || row.sharedPhone.length > 0;
  return (
    <Checkbox
      aria-label={`Include ${nameOf(row)}`}
      aria-describedby={described ? `con-import-warnings-${index}` : undefined}
      checked={row.include}
      disabled={!row.valid}
      onCheckedChange={(checked) => onInclude(index, checked === true)}
    />
  );
}
function Notes({ row, index }: { row: ImportRow; index: number }) {
  return (
    <>
      <div id={`con-import-warnings-${index}`}>
        {row.duplicates.length > 0 && (
          <p className="con-duplicate">
            Possible duplicate: {row.duplicates.join(", ")}. Matching email or phone.
          </p>
        )}
        {row.sharedPhone.length > 0 && (
          <p>Same phone number as {someNames(row.sharedPhone)}, but a different person.</p>
        )}
        {row.warnings.map((warning) => (
          <p key={warning}>{warning}</p>
        ))}
      </div>
      {row.photo && <p>With a photo</p>}
      {row.kept.length > 0 && (
        <>
          <p>Kept in the note:</p>
          <ul>
            {[...new Set(row.kept.map(({ line }) => line))].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

type Section = { title: string; items: { row: ImportRow; index: number }[] };

function Table({ sections, onInclude }: { sections: Section[]; onInclude: RowProps["onInclude"] }) {
  return (
    <div className="con-import-table">
      <table>
        <caption>Contacts to import</caption>
        <thead>
          <tr>
            <th scope="col">Include</th>
            <th scope="col">Name</th>
            <th scope="col">Email</th>
            <th scope="col">Phone</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        {sections.map(({ title, items }) => (
          <tbody key={title}>
            <tr>
              <th className="con-import-section" scope="rowgroup" colSpan={5}>
                {title}
              </th>
            </tr>
            {items.map(({ row, index }) => (
              <tr key={index}>
                <td>
                  <Include row={row} index={index} onInclude={onInclude} />
                </td>
                <th dir="auto" scope="row">
                  {nameOf(row)}
                </th>
                <td>{emailsOf(row).join(", ")}</td>
                <td>{phonesOf(row).join(", ")}</td>
                <td className="con-import-notes">
                  <Notes row={row} index={index} />
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
function List({ sections, onInclude }: { sections: Section[]; onInclude: RowProps["onInclude"] }) {
  return sections.map(({ title, items }) => (
    <section key={title} aria-label={title} className="con-import-list">
      <h3>{title}</h3>
      <ul>
        {items.map(({ row, index }) => (
          <li key={index}>
            <Include row={row} index={index} onInclude={onInclude} />
            <div className="con-import-person">
              <p dir="auto" className="con-import-name">
                {nameOf(row)}
              </p>
              {[...emailsOf(row), ...phonesOf(row)].map((value) => (
                <p key={value}>{value}</p>
              ))}
              <div className="con-import-notes">
                <Notes row={row} index={index} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  ));
}

/** What the files hold: a summary, who is left out, then everyone, those to check first. */
export function ContactImportPreview({
  preview: { rows, skipped, emptyGroups, dates },
  unreadable,
  region,
  onInclude,
}: {
  preview: ImportPreview;
  /** The names of files with no contacts in them. */
  unreadable: readonly string[];
  /** The country that phone numbers without a country code are read in. */
  region: string | undefined;
  onInclude: RowProps["onInclude"];
}) {
  const narrow = useNarrow();
  const [shown, setShown] = useState(PAGE);
  const summary = useMemo(() => importSummary(rows), [rows]);
  const items = rows.map((row, index) => ({ row, index }));
  const check = items.filter(({ row }) => needsCheck(row));
  const ready = items.filter(({ row }) => !needsCheck(row));
  const sections = [
    { title: `To check (${check.length.toLocaleString("en-GB")})`, items: check.slice(0, shown) },
    {
      title: `Ready (${ready.length.toLocaleString("en-GB")})`,
      items: ready.slice(0, Math.max(0, shown - check.length)),
    },
  ].filter((section) => section.items.length);
  const more = rows.length - shown;
  const Rows = narrow ? List : Table;
  return (
    <>
      <p className="con-import-summary">{summary.join(", ")}.</p>
      {(skipped > 0 || unreadable.length > 0) && (
        <div role="alert">
          {skipped > 0 && (
            <p>
              {count(skipped, "contact")} couldn't be read, so{" "}
              {skipped === 1 ? "it isn't" : "they aren't"} listed. The file may be damaged: try to
              export it again.
            </p>
          )}
          {unreadable.length > 0 && <p>No contacts were found in {list.format(unreadable)}.</p>}
        </div>
      )}
      <LeftOut rows={rows} />
      <div className="con-field-help">
        <p>
          {region
            ? `Phone numbers without a country code are read as ${new Intl.DisplayNames(["en"], { type: "region" }).of(region)} numbers.`
            : "Phone numbers without a country code, such as +44, are kept as they are written."}
          {dates && ` Dates such as 2/1/1980 are read with the ${dates} first.`}
          {emptyGroups > 0 &&
            ` ${count(emptyGroups, "group")} with nobody from these files ${emptyGroups === 1 ? "was" : "were"} skipped.`}
        </p>
        <p>Details that Contacts has no place for, such as nicknames, go in the contact's note.</p>
      </div>
      <Rows sections={sections} onInclude={onInclude} />
      {more > 0 && (
        <Button variant="outline" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, more)} more{more > PAGE && ` of ${more.toLocaleString("en-GB")}`}
        </Button>
      )}
    </>
  );
}
