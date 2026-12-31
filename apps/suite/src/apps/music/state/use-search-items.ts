// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { useAppSearchItems } from "@/shell/search/search-context";
import { smartLists } from "../lib/collections";
import { albumHref, artistHref, playlistHref, songHref } from "../lib/navigation";
import { facts } from "../lib/words";
import { useMusic } from "./music-context";

/** Lets the header's box find music while someone types: artists, albums, playlists and songs. */
export function useMusicSearchItems() {
  const session = usePodSessionState();
  const { snapshot, storage } = useMusic();
  const items = useMemo(() => {
    if (!snapshot || snapshot.libraryError) return undefined;
    const { library, playlists } = snapshot;
    const about = { type: "data", app: "music" } as const;
    return [
      ...library.artists.map(({ id, name }) => ({
        ...about,
        id,
        title: name,
        parent: "Artist",
        href: artistHref(id),
      })),
      ...library.albums.map(({ id, title, artist }) => ({
        ...about,
        id,
        title,
        body: artist,
        parent: facts("Album", artist),
        href: albumHref(id),
      })),
      ...[...playlists, ...smartLists(snapshot, storage)].map(({ id, name }) => ({
        ...about,
        id,
        title: name,
        parent: "Playlist",
        href: playlistHref(id),
      })),
      ...library.tracks.map(({ id, title, artist, albumTitle, albumId }) => ({
        ...about,
        id,
        title,
        body: `${artist} ${albumTitle}`,
        parent: facts("Song", artist),
        href: songHref({ id, albumId }),
      })),
    ];
  }, [snapshot, storage]);
  useAppSearchItems(session.status === "ready" ? session.session.webId : "", "music", items);
}
