// AUTHORED-BY Claude Opus 5.6
"use client";
/** How a playlist's songs are shown, which changes nothing about the playlist itself. */
import { useCallback, useSyncExternalStore } from "react";

export type PlaylistSort = "own" | "title" | "artist" | "albumTitle";
const orders = new Map<string, PlaylistSort>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** The order is the same for the page's list and its Play button, and is kept for this visit. */
export function usePlaylistSort(id: string): [PlaylistSort, (sort: PlaylistSort) => void] {
  const now = () => orders.get(id) ?? "own";
  const sort = useSyncExternalStore(subscribe, now, now);
  const set = useCallback(
    (next: PlaylistSort) => {
      if (next === "own") orders.delete(id);
      else orders.set(id, next);
      for (const listener of listeners) listener();
    },
    [id],
  );
  return [sort, set];
}
