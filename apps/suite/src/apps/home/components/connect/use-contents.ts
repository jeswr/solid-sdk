// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ExportMatch,
  fileAdapterById,
  IntegrationSyncError,
  previewFileImport,
} from "@jeswr/pod-connectors";
import { useEffect, useState } from "react";
import { contentsCopy, UNCOUNTED } from "../../lib/connect/contents-copy";
import { connectorErrorCopy } from "../../lib/connect/copy";
import { entries } from "./config";
import { openMatched } from "./import-service";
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
/** Longer than this and a person would rather press Add. */
const MAX_WAIT_MS = 15_000;

/** What would be added from a file, read on this device. Nothing is saved. */
export function useContents(file: File, match: ExportMatch | undefined): FileContents {
  const [found, setFound] = useState<{ match: ExportMatch; contents: FileContents }>();
  const adapter =
    match && match.adapterId !== BANK_STATEMENTS_ID ? fileAdapterById(match.adapterId) : undefined;
  useEffect(() => {
    if (!match || !adapter) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(MAX_WAIT_MS)]);
    const settle = (contents: FileContents) => {
      if (!stop.signal.aborted) setFound({ match, contents });
    };
    void (async () => {
      try {
        const opened = await openMatched(file, match, signal);
        const files = opened.map((one) => one.file);
        const preview = await previewFileImport({ adapter, files, signal });
        if (!preview) return settle(UNKNOWN);
        const lines = contentsCopy(preview, match.adapterId);
        settle(
          preview.kinds.length
            ? {
                state: "known",
                lines,
                classes: preview.kinds
                  .map(({ forClass }) => forClass)
                  .filter((name) => !UNCOUNTED.has(name)),
              }
            : { state: "nothing", reason: "We found nothing in this file that can be added." },
        );
      } catch (error) {
        // The importer would refuse it in the same words. Anything else is left for it to say.
        const name = entries.find(({ id }) => id === match.adapterId)?.name ?? "";
        settle(
          error instanceof IntegrationSyncError
            ? { state: "nothing", reason: connectorErrorCopy(error, name) }
            : UNKNOWN,
        );
      }
    })();
    return () => stop.abort();
  }, [file, match, adapter]);
  if (!adapter) return UNKNOWN;
  // What was found out about another choice says nothing about this one.
  return found && found.match === match ? found.contents : { state: "looking" };
}
