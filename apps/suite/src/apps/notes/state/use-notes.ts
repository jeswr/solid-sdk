// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePodSessionState } from "../../../lib/session/pod-session";
import type { NoteLocation } from "../lib/model/note";
import { type NotesPreferences, notesPreferencesSchema } from "../lib/model/prefs";
import { type NotesFilter, selectNotes } from "../lib/model/query";
import type { NotesStore } from "../lib/model/store";

/** Least time between list reads started by change hints. */
export const HINT_INTERVAL = 1000;

/** Fence overlapping refreshes, unmounts and account/resource switches. */
export function useNotesResource<T>(store: NotesStore, load: () => Promise<T>) {
  const session = usePodSessionState();
  const [state, setState] = useState<{
    owner: typeof load;
    data: T | undefined;
    loading: boolean;
    error: unknown;
  }>({ owner: load, data: undefined, loading: true, error: undefined });
  const generation = useRef(0);
  /** Local changes made since the load in flight started; its answer may predate them. */
  const changes = useRef<((data: T) => T)[]>([]);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    changes.current = [];
    setState((previous) => ({
      owner: load,
      data: previous.owner === load ? previous.data : undefined,
      loading: true,
      error: undefined,
    }));
    try {
      const loaded = await load();
      if (current === generation.current)
        setState({
          owner: load,
          data: changes.current.reduce<T>((data, change) => change(data), loaded),
          loading: false,
          error: undefined,
        });
    } catch (error) {
      if (current === generation.current)
        setState({ owner: load, data: undefined, loading: false, error });
    }
  }, [load]);
  /** Put this device's own acknowledged write into the list without reading the list again. */
  const patch = useCallback(
    (change: (data: T) => T) => {
      changes.current.push(change);
      setState((previous) =>
        previous.owner === load && previous.data !== undefined
          ? { ...previous, data: change(previous.data) }
          : previous,
      );
    },
    [load],
  );
  useEffect(() => {
    void refresh();
    return () => {
      generation.current++;
    };
  }, [refresh]);
  const subscription = session.status === "ready" ? session.session.subscribe : undefined;
  useEffect(() => {
    if (!subscription) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A burst of hints (an import, a bulk move) reads the list at once and then once more.
    let again = false;
    const hint = () => {
      if (timer !== undefined) {
        again = true;
        return;
      }
      void refresh();
      timer = setTimeout(() => {
        timer = undefined;
        if (!again) return;
        again = false;
        hint();
      }, HINT_INTERVAL);
    };
    const unsubscribe = subscription((url) => {
      // Notifications are invalidation hints; only refresh the current store's tree.
      try {
        const changed = new URL(url);
        const root = new URL(store.containers.active);
        if (changed.origin === root.origin && changed.pathname.startsWith(root.pathname)) hint();
      } catch {
        /* Ignore malformed hints. */
      }
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [subscription, store, refresh]);
  return {
    data: state.owner === load ? state.data : undefined,
    loading: state.owner !== load || state.loading,
    error: state.owner === load ? state.error : undefined,
    refresh,
    patch,
  };
}

const defaults = notesPreferencesSchema.parse({});
export function useNotes(
  store: NotesStore,
  filter: NotesFilter & { location: NoteLocation },
  prefs: NotesPreferences = defaults,
) {
  const load = useCallback(() => store.list(filter.location), [store, filter.location]);
  const result = useNotesResource(store, load);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the filter is written out in each render
  const selected = useMemo(
    () => selectNotes(result.data ?? [], prefs, filter),
    [result.data, prefs, filter.location],
  );
  return { ...result, selected };
}
