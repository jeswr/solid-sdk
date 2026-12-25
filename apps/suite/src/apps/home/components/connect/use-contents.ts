// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ExportMatch, fileAdapterById } from "@jeswr/pod-connectors";
import { useEffect, useState } from "react";
import { contentsCopy, UNCOUNTED } from "../../lib/connect/contents-copy";
import { entries } from "./config";
import { readContentsInWorker } from "./contents-client";
import { BANK_STATEMENTS_ID } from "./statement-panel";

export type FileContents =
  /** Not known, or not worth waiting for. Adding the file still works. */
  | { readonly state: "unknown" }
  | { readonly state: "looking" }
  | {
      readonly state: "known";
      readonly lines: readonly string[];
      readonly classes: readonly string[];
    }
  /** Adding it would fail, and why. */
  | { readonly state: "nothing"; readonly reason: string };

const UNKNOWN: FileContents = { state: "unknown" };
const NOTHING = "We found nothing in this file that can be added.";
const UNREADABLE =
  "This file is damaged, or it didn't finish downloading. Get it again, then add the new one.";
/** Longer than this and a person would rather press Add. */
const MAX_WAIT_MS = 15_000;

/** What would be added from a file, read on this device. Nothing is saved. */
export function useContents(file: File, match: ExportMatch | undefined): FileContents {
  const [found, setFound] = useState<{ match: ExportMatch; contents: FileContents }>();
  const known =
    !!match && match.adapterId !== BANK_STATEMENTS_ID && !!fileAdapterById(match.adapterId);
  useEffect(() => {
    if (!match || !known) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(MAX_WAIT_MS)]);
    const service = entries.find(({ id }) => id === match.adapterId)?.name ?? "";
    void readContentsInWorker({ file, match, service }, signal).then(({ preview, reason }) => {
      if (stop.signal.aborted) return;
      const lines = preview && contentsCopy(preview, match.adapterId);
      setFound({
        match,
        contents: reason
          ? { state: "nothing", reason }
          : !preview || !lines
            ? UNKNOWN
            : preview.kinds.length
              ? {
                  state: "known",
                  lines,
                  classes: preview.kinds
                    .map(({ forClass }) => forClass)
                    .filter((name) => !UNCOUNTED.has(name)),
                }
              : { state: "nothing", reason: preview.unread ? UNREADABLE : NOTHING },
      });
    });
    return () => stop.abort();
  }, [file, match, known]);
  if (!known) return UNKNOWN;
  // What was found out about another choice says nothing about this one.
  return found && found.match === match ? found.contents : { state: "looking" };
}
