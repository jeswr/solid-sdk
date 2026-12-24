// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
"use client";
import type { BookmarkData } from "@jeswr/solid-bookmark";
import type { NetscapeImport } from "@jeswr/solid-bookmark/netscape";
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
import { useEffect, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { bookmarkImport, importSizeMessage } from "../lib/library";
import { linkKey } from "../lib/links";
import { useBookmarkSnapshot, useBookmarks } from "../state/bookmarks-context";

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
  const [parsed, setParsed] = useState<NetscapeImport | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const existing = new Set(snapshot.items.map((item) => linkKey(item.data.url)));
  const candidates: BookmarkData[] = [];
  for (const data of parsed?.bookmarks ?? [])
    if (!existing.has(linkKey(data.url))) {
      existing.add(linkKey(data.url));
      candidates.push(data);
    }
  const duplicates = (parsed?.bookmarks.length ?? 0) - candidates.length;
  const choose = async (file?: File) => {
    if (!file) return;
    // The picker shows the name of a file chosen in it, but not of one handed over.
    setName(file === given ? file.name : "");
    setReading(true);
    setError("");
    setParsed(null);
    try {
      if (file.size > 10_000_000) throw new Error(importSizeMessage);
      const result = bookmarkImport(await file.text());
      setParsed(result);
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
            Choose the HTML file that your browser, Pocket or Raindrop exports. Folders become tags.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="bkm-import">Bookmarks HTML file</Label>
        <Input
          id="bkm-import"
          type="file"
          accept=".html,.htm,text/html"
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
            {candidates.length} {candidates.length === 1 ? "bookmark" : "bookmarks"} to import.{" "}
            {duplicates} duplicates and {parsed.skipped} invalid links skipped.
          </p>
        )}
        {connection !== "online" && <p role="status">Reconnect to import your bookmarks.</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!store || !candidates.length || reading || connection !== "online"}
            onClick={() => {
              void store?.importBookmarks(
                candidates.map((data) => ({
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
