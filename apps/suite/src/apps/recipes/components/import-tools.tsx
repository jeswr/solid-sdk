// AUTHORED-BY Claude Opus 5.6
"use client";
/** Importing and downloading, for the whole box: what keeps going while its dialog is closed. */
import { IconButton, toast } from "@jeswr/suite-ui";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { exportRecipes } from "../lib/export";
import type { ImportItem } from "../lib/import-file";
import { isoDay } from "../lib/recipes";
import { type ImportRun, startImport } from "../state/import-run";
import { useRecipes } from "../state/recipes-context";
import { count } from "./import-review";
import { shrinkPicture } from "./shrink-picture";

const UNDO_MS = 20_000;

/** One import at a time. `open` says whether its dialog shows. */
export function useImports() {
  const { actions } = useRecipes();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>();
  const [dropped, setDropped] = useState(0);
  const [run, setRun] = useState<ImportRun>();
  const [busy, setBusy] = useState(false);
  const shown = useRef(open);
  shown.current = open;
  const live = useRef(true);
  const offers = useRef(new Set<string | number>());
  useEffect(() => {
    live.current = true;
    const made = offers.current;
    return () => {
      live.current = false;
      for (const id of made) toast.dismiss(id);
    };
  }, []);
  useEffect(() => {
    if (busy) return warnBeforeLeaving(() => true, { within: "/recipes" });
  }, [busy]);
  useEffect(() => () => run?.stop(), [run]);

  const undo = async (done: ImportRun) => {
    const total = done.getSnapshot().added.length;
    setRun(undefined);
    setOpen(false);
    setBusy(true);
    const waiting = toast.loading(`Removing ${count(total, "recipe")}…`);
    const stayed = await done.undo();
    toast.dismiss(waiting);
    if (!live.current) return;
    setBusy(false);
    if (stayed)
      toast.warning(`Removed ${count(total - stayed, "recipe")}`, {
        description: `${count(stayed, "recipe")} stayed: changed or planned since, or your pod couldn't be reached.`,
      });
    else toast.success(`Removed ${count(total, "recipe")}`);
  };
  const offerUndo = (done: ImportRun) => {
    const { added } = done.getSnapshot();
    if (!added.length) return;
    offers.current.add(
      toast.success(`Added ${count(added.length, "recipe")}`, {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => void undo(done) },
      }),
    );
  };
  const finish = (done: ImportRun) => {
    setRun(undefined);
    setOpen(false);
    offerUndo(done);
  };
  const watch = async (going: ImportRun, round: Promise<void>) => {
    setBusy(true);
    await round;
    if (!live.current) return;
    setBusy(false);
    const { added, failed, left, withoutPhoto } = going.getSnapshot();
    if (!failed.length && !left && !withoutPhoto.length) finish(going);
    else if (!shown.current)
      toast.warning(
        `Added ${added.length} of ${count(added.length + failed.length + left, "recipe")}`,
        {
          duration: UNDO_MS,
          action: { label: "Show", onClick: () => setOpen(true) },
        },
      );
  };
  return {
    open,
    /** Files that were dropped on the page, for the dialog to read. */
    files,
    /** How many times files were dropped. */
    dropped,
    run,
    show: (files?: File[]) => {
      setFiles(files);
      if (files) setDropped((times) => times + 1);
      setOpen(true);
    },
    hide: () => setOpen(false),
    start: (items: readonly ImportItem[]) => {
      const begun = startImport(actions, items, shrinkPicture);
      const watched: ImportRun = {
        ...begun,
        retry: () => watch(watched, begun.retry()),
      };
      setRun(watched);
      void watch(watched, begun.ended);
    },
    finish,
    undo,
  };
}
export type Imports = ReturnType<typeof useImports>;

/** Files dropped anywhere in Recipes. Returns whether some are over the page now. */
export function useFileDrop(enabled: boolean, onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;
  useEffect(() => {
    if (!enabled) return;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const drag = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      clearTimeout(leaving);
      // This event repeats while files are over the page, and simply stops when they leave.
      leaving = setTimeout(() => setOver(false), 200);
      setOver(true);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setOver(false);
      const files = [...event.dataTransfer.files];
      if (files.length) latest.current(files);
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("drop", drop);
    return () => {
      clearTimeout(leaving);
      setOver(false);
      window.removeEventListener("dragover", drag);
      window.removeEventListener("drop", drop);
    };
  }, [enabled]);
  return over;
}

/** Everything in the box as one file, for a backup or another app. */
export function DownloadAll() {
  const { recipes, skipped, status, pictures } = useRecipes();
  const [preparing, setPreparing] = useState(false);
  const saved = recipes.filter(({ url }) => !url.startsWith("local:"));
  const download = async () => {
    setPreparing(true);
    const id = toast.loading("Preparing your download…");
    try {
      const { file, withoutPhoto } = await exportRecipes(
        saved.map(({ data }) => data),
        { owned: pictures.owned, read: pictures.read },
      );
      if (await saveBlob(file, `Recipes ${isoDay(new Date())}.zip`, "application/zip"))
        if (withoutPhoto.length || skipped.length)
          toast.warning(`Downloaded ${count(saved.length, "recipe")}`, {
            description: `${[
              skipped.length > 0 && `${count(skipped.length, "file")} in your recipes folder`,
              withoutPhoto.length > 0 && count(withoutPhoto.length, "photo"),
            ]
              .filter(Boolean)
              .join(
                " and ",
              )} couldn't be read, so ${withoutPhoto.length + skipped.length === 1 ? "it is" : "they are"} not in the download.`,
          });
        else toast.success(`Downloaded ${count(saved.length, "recipe")}`);
    } catch {
      toast.error("Couldn't make the download. Try again.");
    } finally {
      toast.dismiss(id);
      setPreparing(false);
    }
  };
  return (
    <IconButton
      variant="outline"
      label="Download all recipes"
      // What the device kept is only a part of the box, and no backup.
      disabled={preparing || status !== "ready" || !saved.length}
      onClick={() => void download()}
    >
      <Download aria-hidden="true" />
    </IconButton>
  );
}
