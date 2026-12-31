// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  Checkbox,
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
import { useEffect, useMemo, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { BookmarkImport } from "../lib/import-file";
import { newBookmarks } from "../lib/links";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

const count = (number: number, noun: string) =>
  `${number.toLocaleString("en-GB")} ${noun}${number === 1 ? "" : "s"}`;
export function ImportDialog({
  file: given,
  onClose,
}: {
  file?: File | undefined;
  onClose(): void;
}) {
  const store = useBookmarks();
  const snapshot = useBookmarkSnapshot();
  const connection = useConnectionState();
  const [parsed, setParsed] = useState<BookmarkImport | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [keepCopies, setKeepCopies] = useState(false);
  const { fresh, repeated, already, copies } = useMemo(
    () => newBookmarks(parsed?.bookmarks ?? [], snapshot.items),
    [parsed, snapshot.items],
  );
  const additions = keepCopies && copies ? [...fresh, ...copies] : fresh;
  const choose = async (file?: File) => {
    if (!file) return;
    // The picker shows the name of a file chosen in it, but not of one handed over.
    setName(file === given ? file.name : "");
    setReading(true);
    setKeepCopies(false);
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
  const first = useRef(given);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a file handed over is read once, on opening.
  useEffect(() => {
    void choose(first.current);
    first.current = undefined;
  }, []);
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
            Choose a bookmarks file exported from a browser, Raindrop, Pocket or Instapaper. Folders
            become tags. The file is read on this device without visiting the saved sites.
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
        {name && <p>{name}</p>}
        {reading && <LoadingSkeleton preset="list" label="Reading bookmark file" />}
        {error && <p role="alert">{error}</p>}
        {parsed && (
          <p role="status">
            {[
              `${count(additions.length, "bookmark")} to import.`,
              already && `${already} already saved.`,
              repeated && `${repeated} repeated in the file, with their tags put together.`,
              parsed.skipped && `${count(parsed.skipped, "link")} can't be opened, so left out.`,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
        {copies && (
          <div className="bkm-notice">
            <Checkbox
              id="bkm-import-copies"
              checked={keepCopies}
              onCheckedChange={(checked) => setKeepCopies(checked === true)}
            />
            <Label htmlFor="bkm-import-copies" className="min-w-0 flex-1">
              Keep different notes or descriptions for {count(copies.length, "saved link")} as{" "}
              {copies.length === 1 ? "a separate bookmark" : "separate bookmarks"}.
            </Label>
          </div>
        )}
        {connection !== "online" && <p role="status">Reconnect to import your bookmarks.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!store || !additions.length || reading || connection !== "online"}
            onClick={() => {
              void store?.importBookmarks(
                additions.map((data) => ({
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
