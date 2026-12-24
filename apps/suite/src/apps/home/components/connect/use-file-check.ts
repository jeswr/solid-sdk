// AUTHORED-BY Claude Opus 5.6
"use client";
import { detectExport, type ExportDetection } from "@jeswr/pod-connectors";
import { useCallback, useEffect, useRef, useState } from "react";
import { fileWithSignal } from "./import-service";

export type FileCheck =
  | { readonly state: "none" }
  | { readonly state: "checking"; readonly file: File }
  | { readonly state: "checked"; readonly file: File; readonly detection: ExportDetection }
  | { readonly state: "several" }
  | { readonly state: "unreadable" };

/** Look at a chosen file without adding anything. A newer choice replaces an older one. */
export function useFileCheck() {
  const [check, setCheck] = useState<FileCheck>({ state: "none" });
  const controller = useRef<AbortController | null>(null);
  const clear = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setCheck({ state: "none" });
  }, []);
  useEffect(() => () => controller.current?.abort(), []);
  const look = useCallback(async (files: readonly File[]): Promise<FileCheck | undefined> => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const settle = (next: FileCheck) => {
      if (abort.signal.aborted) return undefined;
      setCheck(next);
      return next;
    };
    const [file, ...others] = files;
    if (!file || others.length) return settle({ state: "several" });
    settle({ state: "checking", file });
    try {
      const detection = await detectExport(fileWithSignal(file, abort.signal), abort.signal);
      return settle({ state: "checked", file, detection });
    } catch {
      return settle({ state: "unreadable" });
    }
  }, []);
  return { check, look, clear };
}
