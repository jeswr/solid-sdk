// AUTHORED-BY Claude Opus 5.6
"use client";
/** Finding a song in a playlist, and seeing the playlist in another order. */
import { IconButton, Input } from "@jeswr/suite-ui";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";
import { type MusicTrack, matcher, trackOrder } from "../lib/data/library";
import { type PlaylistSort, usePlaylistSort } from "../state/playlist-view";

/** A song and its place in the playlist, which is what an edit names. */
export interface Placed {
  readonly track: MusicTrack;
  readonly position: number;
}
export const inOrder = <T,>(
  items: readonly T[],
  sort: PlaylistSort,
  of: (item: T) => MusicTrack,
) => {
  if (sort === "own") return items;
  const order = trackOrder(sort);
  return [...items].sort((a, b) => order(of(a), of(b)));
};
export function usePlaylistView(id: string, tracks: readonly MusicTrack[]) {
  const [sort, setSort] = usePlaylistSort(id);
  /** Undefined while nobody is looking for a song. */
  const [query, setQuery] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const matches = query?.trim() ? matcher(query) : undefined;
  const placed: readonly Placed[] = tracks.map((track, position) => ({ track, position }));
  const shown = inOrder(
    matches
      ? placed.filter(({ track }) => matches(`${track.title} ${track.artist} ${track.albumTitle}`))
      : placed,
    sort,
    ({ track }) => track,
  );
  return {
    shown,
    /** Whether it is the playlist as it is, whose songs can be moved. */
    own: sort === "own" && !matches,
    sort,
    setSort,
    query,
    setQuery,
    field,
    /** Looks for nothing in particular, ready for other words. */
    clear() {
      setQuery("");
      field.current?.focus();
    },
    total: tracks.length,
  };
}
export type PlaylistView = ReturnType<typeof usePlaylistView>;

const ORDERS: Record<PlaylistSort, string> = {
  own: "Playlist order",
  title: "Title",
  artist: "Artist",
  albumTitle: "Album",
};
export function PlaylistTools({ view }: { view: PlaylistView }) {
  const { query, setQuery, field, sort, setSort, shown, total } = view;
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setQuery(undefined);
    // The button takes the place of the field, so it is there from the next frame on.
    requestAnimationFrame(() => button.current?.focus());
  };
  return (
    <>
      {query === undefined ? (
        <IconButton
          ref={button}
          label="Find in this playlist"
          variant="ghost"
          onClick={() => setQuery("")}
        >
          <Search size={18} aria-hidden="true" />
        </IconButton>
      ) : (
        <search className="mus-find">
          <Search size={16} aria-hidden="true" />
          <Input
            ref={field}
            autoFocus
            type="text"
            aria-label="Find in this playlist"
            placeholder="Find in this playlist"
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              close();
            }}
          />
          <IconButton label="Stop searching" variant="ghost" onClick={close}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </search>
      )}
      <p role="status" className="mus-muted mus-found">
        {query?.trim() ? `${shown.length.toLocaleString()} of ${total.toLocaleString()}` : ""}
      </p>
      <label className="mus-sort">
        <span>Sort by</span>
        <select
          aria-label="Sort playlist"
          value={sort}
          onChange={(event) => setSort(event.target.value as PlaylistSort)}
        >
          {Object.entries(ORDERS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
