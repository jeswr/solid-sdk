// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useState } from "react";
import { type Awareness, openPresence } from "@/lib/live/presence";
import type { DocumentPersistence } from "../editor/persistence";

/** A relay carries cursors with edits. Elsewhere only this account's tabs share cursors. */
export function useDocumentLive(runtime: DocumentPersistence): Awareness | undefined {
  const { collaboration, session } = runtime;
  const open =
    runtime.online &&
    !runtime.readOnly &&
    !runtime.trashed &&
    !runtime.refused &&
    !runtime.accessConflict &&
    !runtime.switchingLog &&
    session.active?.() !== false;
  const relay =
    open && collaboration?.mode === "live" ? collaboration.provider.awareness : undefined;
  const log = open && !relay ? runtime.log : undefined;
  const instance = log ? runtime.stored?.data.instanceId : undefined;
  const [local, setLocal] = useState<{
    runtime: DocumentPersistence;
    log: string;
    instance?: string;
    awareness: Awareness;
  }>();
  useEffect(() => {
    if (!log || typeof BroadcastChannel !== "function") return;
    try {
      const options = instance ? { instance } : {};
      const presence = openPresence(session, log, options);
      setLocal({ runtime, log, ...options, awareness: presence.awareness });
      return () => {
        setLocal(undefined);
        presence.destroy();
      };
    } catch {
      // Storage partitions can disable the channel. Edits follow the saved log as usual.
    }
  }, [session, log, instance, runtime]);
  return (
    relay ??
    (local?.runtime === runtime && local.log === log && local.instance === instance
      ? local.awareness
      : undefined)
  );
}
