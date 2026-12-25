// AUTHORED-BY Claude Opus 5.6
import type { MusicSnapshot } from "../state/music-context";
import type { MusicTrack } from "./data/library";
import {
  BUILT_IN,
  type BuiltIn,
  builtInTracks,
  type SavedSmartPlaylist,
  smartId,
  smartTracks,
} from "./smart/saved";

/** A playlist that fills itself, with the songs that fit now. */
export interface SmartList {
  id: string;
  name: string;
  description: string;
  tracks: MusicTrack[];
  /** Absent for the ones Music makes, which cannot be changed. */
  saved?: SavedSmartPlaylist;
}
/** The key of the list of songs on this device. It is there once there are any. */
export const DOWNLOADED = "downloaded";
export function smartLists(snapshot: MusicSnapshot, storage: string): SmartList[] {
  const { library, history, smart, downloaded } = snapshot;
  return [
    ...BUILT_IN.map((list: BuiltIn) => ({
      id: smartId(storage, list.key),
      name: list.name,
      description: list.description,
      tracks: builtInTracks(list.key, library, history),
    })),
    ...(downloaded?.size
      ? [
          {
            id: smartId(storage, DOWNLOADED),
            name: "Downloaded",
            description: "Songs on this device, which play without a connection.",
            tracks: library.tracks.filter(({ contentUrl }) =>
              Boolean(contentUrl && downloaded.has(contentUrl)),
            ),
          },
        ]
      : []),
    ...(smart?.playlists ?? []).map((saved) => ({
      id: smartId(storage, saved.id),
      name: saved.name,
      description: "",
      tracks: smartTracks(library, history, saved),
      saved,
    })),
  ];
}
/** The key of the page with every song that has a heart. */
export const LIKED = "liked";
/** The songs of any list that can be downloaded, and none for a list that is gone. */
export function listSongs(
  snapshot: MusicSnapshot,
  storage: string,
  id: string,
): readonly MusicTrack[] {
  if (id === LIKED) return snapshot.library.tracks.filter((track) => track.loved);
  const playlist = snapshot.playlists.find((playlist) => playlist.id === id);
  if (playlist) return playlistSongs(snapshot, playlist.tracks);
  const album = snapshot.library.albums.find((album) => album.id === id);
  if (album) return album.tracks as MusicTrack[];
  return smartLists(snapshot, storage).find((list) => list.id === id)?.tracks ?? [];
}
/** The songs of an ordinary playlist that the library still holds, in order. */
export function playlistSongs(snapshot: MusicSnapshot, ids: readonly string[]): MusicTrack[] {
  const byId = new Map(snapshot.library.tracks.map((track) => [track.id, track]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
