// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Progress,
  toast,
} from "@jeswr/suite-ui";
import { FileArchive, FolderOpen } from "lucide-react";
import { useRef, useState } from "react";
import {
  isKeepArchive,
  KEEP_SKIP_REASONS,
  KeepImportError,
  type KeepImportItem,
  type KeepImportPlan,
  type KeepNoteFile,
  keepFingerprint,
  MAX_ARCHIVE_BYTES,
  MAX_KEEP_NOTE_BYTES,
  planKeepImport,
  readKeepArchive,
} from "../lib/keep";
import { useNotesContext } from "../state/notes-context";

type Phase =
  | { kind: "choose"; reading?: boolean }
  | { kind: "review"; plan: KeepImportPlan }
  | { kind: "importing"; total: number; done: number; stopping: boolean }
  | {
      kind: "finished";
      imported: number;
      failed: KeepImportItem[];
      remaining: KeepImportItem[];
    };

/** Notes saved at the same time. */
const AT_ONCE = 4;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Read only the small JSON files of a selection; Takeout also includes HTML copies and media. */
async function readSelection(list: FileList) {
  const files: KeepNoteFile[] = [];
  const oversized: { fileName: string; reason: string }[] = [];
  let ignored = 0;
  const media = new Map<string, File>();
  const chosen: { path: string; file: File }[] = [];
  // A large Takeout comes in several ZIPs, which can be chosen together.
  const room = { bytes: MAX_ARCHIVE_BYTES };
  for (const file of Array.from(list))
    if (isKeepArchive(file)) chosen.push(...(await readKeepArchive(file, room)));
    else chosen.push({ path: file.webkitRelativePath || file.name, file });
  for (const { path: fileName, file } of chosen) {
    if (!/\.json$/i.test(file.name)) {
      media.set(fileName, file);
      ignored++;
    } else if (file.size > MAX_KEEP_NOTE_BYTES)
      oversized.push({ fileName, reason: KEEP_SKIP_REASONS.NOTE_TOO_LARGE });
    else files.push({ fileName, json: await file.text() });
  }
  return { files, oversized, ignored, media };
}

export function KeepImportDialog({
  open,
  close,
  onCloseAutoFocus,
}: {
  open: boolean;
  close: () => void;
  /** Where the keyboard goes afterwards: the menu item that opened this has gone. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { notes, store, updatePrefs, refresh, active, archived, trashed } = useNotesContext();
  const lists = [active, archived, trashed];
  // Duplicates are found against every note, so wait until all three lists have loaded.
  const failedLists = lists.some((list) => list.error !== undefined);
  const loaded = lists.every((list) => list.data !== undefined && list.error === undefined);
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const stopped = useRef(false);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    setPhase({ kind: "choose", reading: true });
    try {
      const { files, oversized, ignored, media } = await readSelection(list);
      const plan = planKeepImport(
        files,
        notes.filter((note) => note.location !== "trashed"),
        media,
      );
      setPhase({
        kind: "review",
        plan: {
          ...plan,
          skipped: [...oversized, ...plan.skipped],
          ignored: Math.max(
            0,
            plan.ignored +
              ignored -
              plan.ready.reduce((sum, item) => sum + (item.images?.length ?? 0), 0),
          ),
        },
      });
    } catch (error) {
      setPhase({ kind: "choose" });
      toast.error(
        error instanceof KeepImportError && error.code === "BATCH_TOO_LARGE"
          ? "There is too much in that ZIP to read at once. Unpack it on this device, then choose the Keep folder inside it."
          : "Couldn't read those files. Try choosing them again.",
      );
    }
  };

  const run = async (selected: readonly KeepImportItem[]) => {
    stopped.current = false;
    // A failed save may still have reached the pod: never import a note that is now there.
    const present = new Set(
      notes.filter((note) => note.location !== "trashed").map(keepFingerprint),
    );
    const items = selected.filter((item) => !present.has(keepFingerprint(item.input)));
    const failed: KeepImportItem[] = [];
    let imported = 0;
    let done = 0;
    let started = 0;
    const progress = () =>
      setPhase({ kind: "importing", total: items.length, done, stopping: stopped.current });
    progress();
    // Write through the store and refresh the lists once at the end: the context's
    // mutations reload every note after each write, which a large import can't afford.
    const bring = async (item: KeepImportItem) => {
      try {
        let body = item.input.body;
        for (const file of item.images ?? []) {
          const src = await store.uploadImage(file);
          const image = document.createElement("img");
          image.src = src;
          image.alt = "";
          body += image.outerHTML;
        }
        const { url } = await store.create(
          { ...item.input, body },
          { created: item.created, updated: item.updated, archived: item.archived },
        );
        imported++;
        if (item.pinned || item.colour !== "default")
          updatePrefs((prefs) => ({
            ...prefs,
            pinned: item.pinned ? [...prefs.pinned, url] : prefs.pinned,
            colours:
              item.colour === "default" ? prefs.colours : { ...prefs.colours, [url]: item.colour },
          }));
      } catch {
        failed.push(item);
      }
      done++;
      progress();
    };
    const lane = async () => {
      while (!stopped.current && started < items.length)
        await bring(items[started++] as KeepImportItem);
    };
    // The first note makes the folders; then a few go at once, as each waits on the network.
    if (items.length) await bring(items[started++] as KeepImportItem);
    await Promise.all(Array.from({ length: AT_ONCE }, lane));
    const remaining = items.slice(started);
    await refresh().catch(() => undefined);
    setPhase({ kind: "finished", imported, failed, remaining });
  };

  const stop = () => {
    stopped.current = true;
    setPhase((current) =>
      current.kind === "importing" ? { ...current, stopping: true } : current,
    );
  };
  const dismiss = () => {
    if (phase.kind === "importing") {
      stop();
      return;
    }
    setPhase({ kind: "choose" });
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <DialogContent
        className="notes-keep-import"
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        <DialogTitle>Import from Google Keep</DialogTitle>
        <DialogDescription>
          Choose the ZIP you downloaded from Google Takeout, or the Keep folder inside it. Notes
          keeps the text and its formatting, checklists, labels, colours, pins, archive state and
          dates. Pictures come along without a description; you can add one in the note.
        </DialogDescription>
        {phase.kind === "choose" && (
          <div className="notes-keep-choose">
            <input
              ref={folderInput}
              type="file"
              hidden
              multiple
              aria-label="Keep folder"
              {...{ webkitdirectory: "" }}
              onChange={(event) => void choose(event.target.files)}
            />
            <input
              ref={filesInput}
              type="file"
              hidden
              multiple
              accept=".zip,.json,application/zip,application/json"
              aria-label="Takeout ZIP or note files"
              onChange={(event) => void choose(event.target.files)}
            />
            <Button disabled={phase.reading || !loaded} onClick={() => filesInput.current?.click()}>
              <FileArchive size={18} aria-hidden="true" />
              Choose ZIP or note files
            </Button>
            <Button
              variant="outline"
              disabled={phase.reading || !loaded}
              onClick={() => folderInput.current?.click()}
            >
              <FolderOpen size={18} aria-hidden="true" />
              Choose Keep folder
            </Button>
            {phase.reading && <p role="status">Reading your notes…</p>}
            {!loaded && !failedLists && <p role="status">Loading the notes you already have…</p>}
            {failedLists && (
              <p role="alert">
                Couldn't load all of your notes, so Notes can't check which ones you've already
                imported.{" "}
                <Button variant="link" onClick={() => void refresh().catch(() => undefined)}>
                  Try again
                </Button>
              </p>
            )}
          </div>
        )}
        {phase.kind === "review" && (
          <div className="notes-keep-review">
            <p role="status">
              {phase.plan.ready.length
                ? `${plural(phase.plan.ready.length, "note")} ready to import.`
                : "No notes to import from these files."}
            </p>
            <ul>
              {phase.plan.trashed > 0 && (
                <li>{plural(phase.plan.trashed, "note")} from Keep's Trash will be left out.</li>
              )}
              {phase.plan.attachments > 0 && (
                <li>
                  {plural(phase.plan.attachments, "image or recording", "images or recordings")}{" "}
                  will stay in Takeout. Choose the ZIP or the Keep folder to include pictures.
                </li>
              )}
              {phase.plan.adjusted > 0 && (
                <li>
                  {plural(phase.plan.adjusted, "note")} had a colour or link Notes can't use; the
                  rest of {phase.plan.adjusted === 1 ? "it" : "them"} will be imported.
                </li>
              )}
              {phase.plan.ignored > 0 && (
                <li>
                  {plural(phase.plan.ignored, "other file")} in the selection will be ignored.
                </li>
              )}
            </ul>
            {phase.plan.skipped.length > 0 && (
              <details>
                <summary>{plural(phase.plan.skipped.length, "file")} can't be imported</summary>
                <ul className="notes-keep-skipped">
                  {phase.plan.skipped.map((entry, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: Takeout file names can repeat.
                    <li key={index}>
                      <span>{entry.fileName}</span>: {entry.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="notes-keep-actions">
              <Button variant="ghost" onClick={() => setPhase({ kind: "choose" })}>
                Choose other files
              </Button>
              <Button
                disabled={!phase.plan.ready.length}
                onClick={() => void run(phase.plan.ready)}
              >
                {phase.plan.ready.length
                  ? `Import ${plural(phase.plan.ready.length, "note")}`
                  : "Import"}
              </Button>
            </div>
          </div>
        )}
        {phase.kind === "importing" && (
          <div className="notes-keep-progress">
            <p role="status">
              {phase.stopping
                ? "Stopping after the notes being saved…"
                : `Importing ${phase.done.toLocaleString()} of ${phase.total.toLocaleString()}…`}
            </p>
            <Progress value={phase.done} max={phase.total} aria-label="Import progress" />
            <Button variant="outline" disabled={phase.stopping} onClick={stop}>
              Stop
            </Button>
          </div>
        )}
        {phase.kind === "finished" && (
          <div className="notes-keep-review">
            <p role="status">
              {phase.imported
                ? `Imported ${plural(phase.imported, "note")}.`
                : "No notes were imported."}
            </p>
            {phase.remaining.length > 0 && (
              <p>Stopped with {plural(phase.remaining.length, "note")} still to import.</p>
            )}
            {phase.failed.length > 0 && (
              <p role="alert">
                {plural(phase.failed.length, "note")} couldn't be saved to your pod.
              </p>
            )}
            <div className="notes-keep-actions">
              {phase.failed.length + phase.remaining.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => void run([...phase.failed, ...phase.remaining])}
                >
                  {phase.failed.length ? "Try again" : "Import the rest"}
                </Button>
              )}
              <Button onClick={dismiss}>Done</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
