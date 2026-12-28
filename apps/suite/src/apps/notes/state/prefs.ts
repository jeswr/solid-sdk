// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { type NotesPreferences, notesPreferencesSchema } from "../lib/model/prefs";
import { recordChanges } from "../lib/prefs/changes";
import {
  defaults,
  keyFor,
  listeners,
  loadChanges,
  loadPreferences,
  saveChanges,
  savePreferences,
} from "./prefs-device";
import { syncLooks } from "./prefs-sync";

/**
 * How a person sees their notes. This device's copy is what is shown, at once; with a `session`,
 * pins, colours and the order of cards follow the person through their pod (`prefs-sync.ts`).
 * Grid or list and whether ticked items show stay on the device: they depend on its screen.
 */
export function useNotesPreferences(webId: string, session?: PodSession) {
  const [state, setState] = useState(() => ({ webId, prefs: loadPreferences(webId) }));
  useEffect(() => {
    const sync = () => setState({ webId, prefs: loadPreferences(webId) });
    sync();
    listeners.add(sync);
    const onStorage = (event: StorageEvent) => {
      if (event.key === keyFor(webId) || event.key === null) sync();
    };
    addEventListener("storage", onStorage);
    return () => {
      listeners.delete(sync);
      removeEventListener("storage", onStorage);
    };
  }, [webId]);
  const pod = useRef<ReturnType<typeof syncLooks> | undefined>(undefined);
  useEffect(() => {
    if (!session) return;
    const started = syncLooks(session);
    pod.current = started;
    return () => {
      pod.current = undefined;
      started.stop();
    };
  }, [session]);
  const root = session?.storageUrl;
  const update = useCallback(
    (change: (prefs: NotesPreferences) => NotesPreferences) => {
      const before = loadPreferences(webId);
      const prefs = notesPreferencesSchema.parse(change(before));
      const changes = root === undefined ? undefined : loadChanges(webId, root);
      const next =
        changes &&
        recordChanges(changes, before, prefs, root as string, Date.now(), pod.current?.seen);
      if (next && next !== changes) saveChanges(webId, root as string, next);
      savePreferences(webId, prefs);
      if (next !== changes) pod.current?.changed();
    },
    [webId, root],
  );
  return [state.webId === webId ? state.prefs : defaults, update] as const;
}
