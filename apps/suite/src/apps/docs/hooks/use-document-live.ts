// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Editor } from "@tiptap/react";
import { useEffect, useState } from "react";
import type { Awareness } from "y-protocols/awareness";
import type { DocumentPersistence } from "../editor/persistence";

/**
 * Who else has the document open now, for the editor's cursors: through a relay where the storage
 * has one, and otherwise by way of the pod itself. Undefined while nobody can be seen.
 */
export function useDocumentLive(
  runtime: DocumentPersistence,
  editor: Editor | null,
): Awareness | undefined {
  const [found, setFound] = useState<Awareness>();
  const { collaboration, readOnly, online } = runtime;
  // A relay does all this itself.
  const relayed = collaboration?.mode === "live" || collaboration?.mode === "reconnecting";
  const open =
    online && !runtime.trashed && !runtime.refused && !runtime.accessConflict && !relayed;
  const log = open ? runtime.log : undefined;
  const provider = readOnly ? undefined : collaboration;
  const writes = !!provider && !provider.destroyed;
  useEffect(() => {
    if (!log || !editor || (!readOnly && !writes)) return;
    let ended = false;
    let close = () => {};
    void Promise.all([import("../editor/live"), import("../editor/reader-live")]).then(
      ([{ DocumentLive }, { ReaderLive }]) => {
        if (ended || editor.isDestroyed) return;
        const { session } = runtime;
        const reader = readOnly
          ? new ReaderLive(runtime, log, editor, (peer, cursor) => live.show(peer, cursor))
          : undefined;
        const live = new DocumentLive({
          session,
          log,
          ...(provider && { writing: provider }),
          ...(reader && { reader }),
          follow: () => runtime.follow(),
        });
        close = () => {
          reader?.close();
          // The word it left in the pod is taken back; if that fails the others see to it.
          void live.close().catch(() => {});
        };
        setFound(live.awareness);
      },
      // Without it the document works as it does alone.
      () => {},
    );
    return () => {
      ended = true;
      setFound(undefined);
      close();
    };
  }, [log, editor, readOnly, writes, provider, runtime]);
  return relayed ? collaboration?.provider.awareness : found;
}
