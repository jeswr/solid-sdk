// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { NO_ACCESS } from "@/lib/bin";
import { useConnectionState } from "@/shell/sync/connection-state";
import { DayOneError, type DayOneFile, entriesToImport, readDayOne } from "../lib/day-one";
import { useJournal } from "../state/journal-context";

const counted = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { controller, entries, photo } = useJournal();
  const online = useConnectionState() === "online";
  const [file, setFile] = useState<DayOneFile>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<Awaited<ReturnType<typeof entriesToImport>>>();
  useEffect(() => {
    setChecked(undefined);
    if (!file || !online) return;
    const stop = new AbortController();
    void entriesToImport(file, entries, photo, stop.signal).then(
      (result) => {
        if (!stop.signal.aborted) setChecked(result);
      },
      () => {
        if (!stop.signal.aborted) setError("Couldn't read the photos in this file. Try again.");
      },
    );
    return () => stop.abort();
  }, [entries, file, online, photo]);
  const fresh = checked?.fresh ?? [];
  const already = (file?.entries.length ?? 0) - fresh.length;
  const missing = fresh.reduce((total, item) => total + item.missing, 0);
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(undefined);
    setError("");
    setReading(true);
    try {
      setFile(await readDayOne(chosen));
    } catch (cause) {
      setError(
        cause instanceof DayOneError ? cause.message : "This file couldn't be read. Try again.",
      );
    } finally {
      setReading(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="jn-import">
        <DialogHeader>
          <DialogTitle>Import entries</DialogTitle>
          <DialogDescription>
            Choose the ZIP file from Day One's JSON export, or one exported from here. Words, dates,
            tags, places, weather and photos come with it. Entries you already have are left alone.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="jn-import-file">ZIP file</Label>
        <Input
          id="jn-import-file"
          type="file"
          accept=".zip,application/zip"
          disabled={reading}
          onChange={(event) => void choose(event.target.files?.[0])}
        />
        {reading && <p role="status">Reading the file…</p>}
        {error && (
          <p role="alert" className="jn-error">
            {error}
          </p>
        )}
        {file && online && !checked && !error && (
          <p role="status">Checking for entries you already have…</p>
        )}
        {file && checked && (
          <div role="status">
            <p>
              {fresh.length
                ? `${counted(fresh.length, "entry", "entries")} to import.`
                : "Nothing new to import."}
              {already > 0 && ` ${counted(already, "is", "are")} here already.`}
            </p>
            {checked.unchecked && (
              <p>
                {checked.denied && `${NO_ACCESS} `}
                Some saved photos couldn't be checked. Importing may give you extra copies.
              </p>
            )}
            {file.skipped > 0 && (
              <p className="jn-muted">
                {counted(file.skipped, "entry has", "entries have")} nothing that can be imported:
                no words, and no photo that Journal can keep.
              </p>
            )}
            {missing > 0 && (
              <p className="jn-muted">
                {counted(missing, "photo", "photos")} will be left out: missing from the file, over
                10 MB, or not a JPG, PNG, WebP or GIF.
              </p>
            )}
          </div>
        )}
        {!online && <p role="status">Reconnect to import entries.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!fresh.length || !online}
            onClick={() => {
              void controller.importEntries(fresh);
              onClose();
            }}
          >
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
