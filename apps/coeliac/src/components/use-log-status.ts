// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useRef, useState } from "react";
import { podErrorMessage } from "@/lib/pod/errors";
import type { LogResult } from "@/lib/session/use-diary-actions";

type Phase = "idle" | "saving" | "pending" | "saved" | "error";

/** A successful local save frees the form while its outbox write is still pending. */
export function useLogStatus() {
  const latest = useRef(0);
  const [{ phase, message }, setStatus] = useState<{ phase: Phase; message: string }>({
    phase: "idle",
    message: "",
  });

  function reset() {
    latest.current++;
    setStatus({ phase: "idle", message: "" });
  }

  async function save(
    action: () => Promise<LogResult<unknown>>,
    onCached?: () => void,
    onLocalError?: () => void,
  ) {
    const id = ++latest.current;
    const report = (phase: Phase, message: string) => {
      if (latest.current === id) setStatus({ phase, message });
    };
    report("saving", "Saving…");
    let result: LogResult<unknown>;
    try {
      result = await action();
    } catch {
      // A view that can change selection while saving needs to retain
      // unsaved entries independently of the current selection's status.
      if (onLocalError) {
        report("idle", "");
        onLocalError();
      } else {
        report("error", "Couldn't save on this device. Please try again.");
      }
      return;
    }
    report("pending", "Saved on this device. Syncing…");
    onCached?.();
    try {
      await result.syncing;
      report("saved", "Saved to your pod");
    } catch (err) {
      report("error", `Couldn't sync: ${podErrorMessage(err)} (will retry)`);
    }
  }

  return { phase, message, save, reset };
}
