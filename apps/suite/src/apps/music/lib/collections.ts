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
export function smartLists(snapshot: MusicSnapshot, storage: string): SmartList[] {
  const { library, history, smart } = snapshot;
  return [
    ...BUILT_IN.map((list: BuiltIn) => ({
      id: smartId(storage, list.key),
      name: list.name,
      description: list.description,
      tracks: builtInTracks(list.key, library, history),
    })),
    ...(smart?.playlists ?? []).map((saved) => ({
      id: smartId(storage, saved.id),
      name: saved.name,
      description: "",
      tracks: smartTracks(library, history, saved),
      saved,
    })),
  ];
}
/** The songs of an ordinary playlist that the library still holds, in order. */
export function playlistSongs(snapshot: MusicSnapshot, ids: readonly string[]): MusicTrack[] {
  const byId = new Map(snapshot.library.tracks.map((track) => [track.id, track]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
