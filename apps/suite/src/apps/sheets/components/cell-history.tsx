// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { useDateFormat } from "@/lib/use-date-format";
import type { SheetVersion, VersionHistory } from "../lib/versions";
import {
  type CellPlace,
  type CellSaying,
  changedHere,
  firstCell,
  readCell,
} from "../lib/versions/cell-history";
import "./cell-history.css";

/** Versions read at a time: each one is a whole spreadsheet. */
export const VERSIONS_AT_ONCE = 10;

const words = (said: string | undefined) =>
  said === undefined ? "This sheet wasn't there yet" : said || "Empty";

/** What one cell said in each saved version, the newest first. */
export function CellHistory({
  history,
  place,
  sheetName,
  now,
  close,
}: {
  history: Pick<VersionHistory, "list" | "load">;
  place: CellPlace;
  sheetName: string;
  /** What the cell says now. */
  now: string | undefined;
  close: () => void;
}) {
  const { sheetId, cell } = place;
  const [list, setList] = useState<{
    history: typeof history;
    sheetId: string;
    cell: string;
    versions: SheetVersion[];
  }>();
  const versions =
    list?.history === history && list.sheetId === sheetId && list.cell === cell
      ? list.versions
      : undefined;
  const [sayings, setSayings] = useState<CellSaying[]>([]);
  const [wanted, setWanted] = useState(VERSIONS_AT_ONCE);
  const [error, setError] = useState(false);
  const read = useRef(0);
  const nameOf = useDisplayNames(
    (versions ?? []).slice(0, wanted).flatMap(({ author }) => author ?? []),
  );
  const { formatDay, formatTime } = useDateFormat();
  useEffect(() => {
    let live = true;
    read.current = 0;
    setList(undefined);
    setSayings([]);
    setError(false);
    setWanted(VERSIONS_AT_ONCE);
    history.list().then(
      (versions) => live && setList({ history, sheetId, cell, versions }),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, [history, sheetId, cell]);
  useEffect(() => {
    if (!versions) return;
    const stop = new AbortController();
    void readCell(
      history,
      versions.slice(read.current, wanted),
      { sheetId, cell },
      (saying) => {
        read.current++;
        setSayings((known) => [...known, saying]);
      },
      stop.signal,
    );
    return () => stop.abort();
  }, [history, versions, wanted, sheetId, cell]);
  const loading = !error && (!versions || sayings.length < Math.min(wanted, versions.length));
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sht-cell-history">
        <DialogTitle>
          Edit history of {sheetName} {firstCell(cell)}
        </DialogTitle>
        <DialogDescription>
          What this cell said in each saved version. It looks in the same place in every version,
          also when rows or columns have moved since.
        </DialogDescription>
        {error && <p role="alert">Couldn't load version history. Close and try again.</p>}
        {versions?.length === 0 && (
          <p>No earlier versions yet. One is kept now and then while you edit.</p>
        )}
        <ol aria-label="What the cell said" aria-busy={loading}>
          <li>
            <strong>{words(now)}</strong>
            <small>Now</small>
          </li>
          {versions &&
            sayings.map((saying, index) => {
              const { version } = saying;
              const at = new Date(version.created);
              return (
                <li key={version.url}>
                  {"failed" in saying ? (
                    <em>Couldn't read this version</em>
                  ) : (
                    <strong>
                      {words(saying.said)}
                      {saying.entered && ` (${saying.entered})`}
                    </strong>
                  )}
                  <small>
                    {version.name && `${version.name}, `}
                    <time dateTime={version.created}>
                      {formatDay(at)}, {formatTime(at)}
                    </time>
                    {version.author && `, ${nameOf(version.author)}`}
                  </small>
                  {changedHere(sayings, index) && <span>Changed</span>}
                </li>
              );
            })}
        </ol>
        {loading && <p role="status">Loading versions…</p>}
        {!loading && versions && versions.length > wanted && (
          <Button variant="outline" onClick={() => setWanted(wanted + VERSIONS_AT_ONCE)}>
            Show earlier versions
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
