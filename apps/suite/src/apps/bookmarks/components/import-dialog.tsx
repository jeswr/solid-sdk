// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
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
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { BookmarkImport } from "../lib/import-file";
import { newBookmarks } from "../lib/links";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

const count = (number: number, noun: string) =>
  `${number.toLocaleString("en-GB")} ${noun}${number === 1 ? "" : "s"}`;
export function ImportDialog({ onClose }: { onClose(): void }) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const connection = useConnectionState();
  const [parsed, setParsed] = useState<BookmarkImport | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const { fresh, repeated, already } = useMemo(
    () => newBookmarks(parsed?.bookmarks ?? [], snapshot.items),
    [parsed, snapshot.items],
  );
  const choose = async (file?: File) => {
    if (!file) return;
    setReading(true);
    setError("");
    setParsed(null);
    try {
      const { readImportFile } = await import("../lib/import-file");
      setParsed(await readImportFile(file));
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setReading(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <DialogContent className="bkm-dialog">
        <DialogHeader>
          <DialogTitle>Import bookmarks</DialogTitle>
          <DialogDescription>
            Choose the file that your browser, Raindrop, Pocket or Instapaper exports. Folders
            become tags. The file is read in this browser, and no site is contacted.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="bkm-import">HTML, CSV or ZIP file</Label>
        <Input
          id="bkm-import"
          type="file"
          accept=".html,.htm,.csv,.zip,text/html,text/csv,application/zip"
          disabled={reading}
          onChange={(event) => {
            void choose(event.target.files?.[0]);
          }}
        />
        {reading && <LoadingSkeleton preset="list" label="Reading bookmark file" />}
        {error && <p role="alert">{error}</p>}
        {parsed && (
          <p role="status">
            {[
              `${count(fresh.length, "bookmark")} to import.`,
              already && `${already} already saved.`,
              repeated && `${repeated} repeated in the file, with their tags put together.`,
              parsed.skipped && `${count(parsed.skipped, "link")} can't be opened, so left out.`,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
        {connection !== "online" && <p role="status">Reconnect to import your bookmarks.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!store || !fresh.length || reading || connection !== "online"}
            onClick={() => {
              void store?.importBookmarks(
                fresh.map((data) => ({
                  id: crypto.randomUUID(),
                  data: { ...data, created: data.created ?? new Date() },
                })),
              );
              onClose();
            }}
          >
            Import bookmarks
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
