// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  decodeMediaCsv,
  isGuessedEnding,
  joinMediaImports,
  MAX_IMPORT_CHARS,
  type MediaCsvFormat,
  type MediaEntry,
  type MediaImport,
  type MediaRecord,
  mediaImportIndex,
  mediaImportKey,
  mediaImportRevisions,
  parseMediaCsv,
  serializeMediaCsv,
  UnknownMediaExportError,
  WATCHING_DAYS,
} from "@jeswr/solid-media-log";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { Download } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import { unpackImports } from "../lib/import-files";
import { KIND_LABELS, localMediaDate, statusLabel } from "../lib/view";
import { Stars } from "./stars";

const FORMATS: Record<MediaCsvFormat, string> = {
  letterboxd: "Letterboxd",
  goodreads: "Goodreads",
  storygraph: "StoryGraph",
  netflix: "Netflix",
  suite: "Media",
};
const SHOWN = 8;
interface Reading extends MediaImport {
  formats: MediaCsvFormat[];
  legacyEncoding: boolean;
  /** Files that could not be used: other parts of an export, or ones that are too large. */
  leftOut: { name: string; reason?: string }[];
}
async function readFiles(chosen: readonly File[]): Promise<Reading> {
  const { files, tooLarge } = await unpackImports(chosen);
  const size = () => new TypeError("Choose a CSV smaller than 4 MiB");
  const results = await Promise.allSettled(
    files.map(async (file) => {
      if (file.size > MAX_IMPORT_CHARS) throw size();
      const { text, legacyEncoding } = decodeMediaCsv(new Uint8Array(await file.arrayBuffer()));
      const parsed = parseMediaCsv(text, file.name);
      return {
        ...parsed,
        legacyEncoding,
        issues: parsed.issues.map((issue) =>
          files.length > 1 ? { ...issue, message: `${issue.message} (${file.name})` } : issue,
        ),
      };
    }),
  );
  const read = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const failures = [
    ...results.flatMap((result, index) =>
      result.status === "rejected"
        ? [{ name: files[index]?.name ?? "", error: result.reason as unknown }]
        : [],
    ),
    ...tooLarge.map((name) => ({ name, error: size() })),
  ];
  if (!read.length) throw failures[0]?.error;
  return {
    ...joinMediaImports(read),
    leftOut: failures.map(({ name, error }) => ({
      name,
      ...(error instanceof UnknownMediaExportError
        ? {}
        : { reason: error instanceof TypeError ? error.message : "Couldn't read this file" }),
    })),
    formats: [...new Set(read.map(({ format }) => format))],
    legacyEncoding: read.some((file) => file.legacyEncoding),
  };
}
export function MediaImportDialog({
  records,
  offline,
  onClose,
  onImport,
}: {
  records: MediaRecord[];
  offline: boolean;
  onClose: () => void;
  /** `own` names the entries that come from Media's own export. */
  onImport: (
    entries: MediaEntry[],
    skipped: number,
    own: ReadonlySet<MediaEntry> | undefined,
  ) => void;
}) {
  const id = useId();
  const [result, setResult] = useState<Reading | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const sequence = useRef(0);
  const known = useMemo(() => mediaImportIndex(records.map((record) => record.data)), [records]);
  const [skipping, setSkipping] = useState(true);
  const [finishing, setFinishing] = useState(true);
  const fresh = useMemo(
    () => result?.entries.filter((entry) => !known.has(entry, result.own?.has(entry))) ?? [],
    [result, known],
  );
  /** Rows of Media's own file whose item was changed here since. */
  const earlier = useMemo(
    () =>
      mediaImportRevisions(
        result?.own ?? [],
        records.map((record) => record.data),
      ),
    [result, records],
  );
  const entries = skipping ? fresh.filter((entry) => !earlier.has(entry)) : fresh;
  /** Series from Netflix whose end is a guess, as they were last watched a while ago. */
  const ended = entries.filter(isGuessedEnding).length;
  const importing = finishing
    ? entries
    : entries.map((entry) =>
        isGuessedEnding(entry)
          ? { ...entry, status: "in-progress" as const, finished: undefined }
          : entry,
      );
  const already = (result?.entries.length ?? 0) - entries.length;
  const equal = (result?.entries.length ?? 0) - fresh.length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        sequence.current++;
        onClose();
      }}
    >
      <DialogContent className="media-dialog media-import-dialog">
        <DialogHeader>
          <DialogTitle>Import and export</DialogTitle>
          <DialogDescription>
            Bring your films, series and books from Letterboxd, Goodreads, StoryGraph or Netflix.
            Export your data there and choose the file here, as a CSV or the whole ZIP. From
            Netflix, use “Download all” on your viewing activity page.
          </DialogDescription>
        </DialogHeader>
        <div className="media-field">
          <Label htmlFor={`${id}-file`}>Export files</Label>
          <Input
            type="file"
            id={`${id}-file`}
            multiple
            accept=".csv,text/csv,.zip,application/zip"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              const token = ++sequence.current;
              setResult(null);
              setSkipping(true);
              setError("");
              setReading(files.length > 0);
              if (!files.length) return;
              void readFiles(files)
                .then((read) => {
                  if (token === sequence.current) setResult(read);
                })
                .catch((cause: unknown) => {
                  if (token === sequence.current)
                    setError(
                      cause instanceof TypeError
                        ? cause.message
                        : "Couldn't read that file. Try exporting it again.",
                    );
                })
                .finally(() => {
                  if (token === sequence.current) setReading(false);
                });
            }}
          />
        </div>
        {reading && <p role="status">Reading your export…</p>}
        {error && (
          <p role="alert" className="media-form-error">
            {error}
          </p>
        )}
        {result && (
          <div className="media-import-preview">
            <p role="status">
              <strong>
                {entries.length} to add from{" "}
                {result.formats.map((format) => FORMATS[format]).join(" and ")}
              </strong>
              {equal > 0 && ` · ${equal} already on your shelf`}
              {result.issues.length > 0 && ` · ${result.issues.length} skipped`}
            </p>
            {earlier.size > 0 && (
              <div className="media-import-earlier">
                <p>
                  {earlier.size === 1
                    ? "1 row matches an item on your shelf by title and date, but its other details differ, such as a rating you changed since."
                    : `${earlier.size} rows match items on your shelf by title and date, but their other details differ, such as a rating you changed since.`}
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={skipping}
                    onChange={(event) => setSkipping(event.target.checked)}
                  />
                  {earlier.size === 1 ? "Skip it" : `Skip these ${earlier.size}`}
                </label>
                <p className="media-small">
                  {skipping
                    ? "What is on your shelf stays as it is."
                    : "They will be added beside what is on your shelf."}
                </p>
              </div>
            )}
            {ended > 0 && (
              <div className="media-import-earlier">
                <label>
                  <input
                    type="checkbox"
                    checked={finishing}
                    onChange={(event) => setFinishing(event.target.checked)}
                  />
                  Count {ended === 1 ? "1 series" : `${ended} series`} as finished
                </label>
                <p className="media-small">
                  Netflix doesn't say whether you saw a series to its end.{" "}
                  {ended === 1 ? "This one was" : "These were"} last watched more than{" "}
                  {WATCHING_DAYS} days before the file ends.
                </p>
              </div>
            )}
            {result.leftOut.length > 0 && (
              <p>
                Left out, because they hold no list to import:{" "}
                {result.leftOut
                  .map(({ name, reason }) => (reason ? `${name} (${reason})` : name))
                  .join(", ")}
              </p>
            )}
            {result.legacyEncoding && (
              <p>This file uses an older text encoding. Check that accented letters look right.</p>
            )}
            <ul hidden={!entries.length}>
              {importing.slice(0, SHOWN).map((entry, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the same work can be listed twice
                <li key={`${mediaImportKey(entry)}:${index}`}>
                  <span>
                    {entry.title}
                    {entry.year ? ` (${entry.year})` : ""}
                  </span>
                  <span className="media-small">
                    {KIND_LABELS[entry.kind]} ·{" "}
                    {entry.finished
                      ? `Finished ${formatDay(entry.finished)}`
                      : statusLabel(entry.status, entry.kind)}
                  </span>
                  {entry.rating !== undefined && <Stars rating={entry.rating} />}
                </li>
              ))}
            </ul>
            {entries.length > SHOWN && <p>And {entries.length - SHOWN} more.</p>}
            {result.issues.length > 0 && (
              <details>
                <summary>Why some rows were skipped</summary>
                <ul>
                  {result.issues.slice(0, 30).map((issue) => (
                    <li key={`${issue.row}:${issue.message}`}>
                      Row {issue.row}: {issue.message}
                    </li>
                  ))}
                </ul>
                {result.issues.length > 30 && <p>Showing the first 30 skipped rows.</p>}
              </details>
            )}
          </div>
        )}
        {offline && (
          <p role="status">You're offline. Reconnect to import; the preview stays open.</p>
        )}
        <div className="media-dialog-actions">
          <Button
            disabled={reading || !entries.length || offline}
            onClick={() => onImport(importing, already, result?.own)}
          >
            Import {entries.length || ""} {entries.length === 1 ? "item" : "items"}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
        <div className="media-export">
          <p>
            <strong>Export</strong>
            <span className="media-small">
              Everything on your shelf in one CSV file, which this page can also read back.
              {records.some(({ data }) => data.privateNote) &&
                " It includes your private notes, so think before you pass it on."}
            </span>
          </p>
          <Button
            variant="outline"
            disabled={!records.length}
            onClick={() =>
              void saveBlob(
                new Blob([serializeMediaCsv(records.map(({ data }) => data))], {
                  type: "text/csv;charset=utf-8",
                }),
                `media-${localMediaDate()}.csv`,
                "text/csv",
              )
            }
          >
            <Download size={16} aria-hidden="true" />
            Export {records.length} {records.length === 1 ? "item" : "items"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
