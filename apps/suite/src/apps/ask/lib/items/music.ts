// AUTHORED-BY Claude Opus 5.6
/** Music's songs and playlists, with who they are by and when each was played. */
import type { PodItem } from "@jeswr/pod-ask";
import { Store } from "n3";
import { type Playback, readHistory, readLibrary, type Track } from "@/apps/music/lib/model";
import { encodeRef } from "@/lib/refs";
import { fact, item, type PodSource } from "./source";

/** Where Music keeps its own files, and those that a streaming service was copied to. */
export const isMusic = (path: string) => /^(?:music|integrations\/[^/]+\/music)\//.test(path);

/** Far more plays than anyone asks about one by one. */
const MAX_PLAYS = 5000;

export function music(source: PodSource): PodItem[] {
  const dataset = new Store();
  const modified = new Map<string, string | undefined>();
  const plays: Playback[] = [];
  for (const document of source.documents) {
    if (!document.dataset || !isMusic(source.path(document.url))) continue;
    // Somebody else may have written in a folder that is shared.
    const store = new Store([...document.dataset]);
    modified.set(document.url, document.modified);
    try {
      plays.push(...readHistory(store));
      dataset.addQuads([...store]);
    } catch {
      // A file that Music could not read either.
    }
  }
  const { tracks, playlists } = readLibrary(dataset);
  const played = new Map<string, Playback[]>();
  for (const play of plays
    .sort((a, b) => b.startTime.getTime() - a.startTime.getTime())
    .slice(0, MAX_PLAYS))
    played.set(play.trackIri, [...(played.get(play.trackIri) ?? []), play]);

  const known = new Map(tracks.map((track) => [track.value, track]));
  const by = (track: Track | undefined, heard: readonly Playback[]) =>
    track?.artists
      .map(({ name }) => name)
      .filter(Boolean)
      .join(", ") || heard.find(({ artist }) => artist)?.artist;
  const songs = [...new Set([...known.keys(), ...played.keys()])].flatMap((iri) => {
    const track = known.get(iri);
    const heard = played.get(iri) ?? [];
    const title = track?.title ?? heard.find((play) => play.title)?.title;
    if (!title) return [];
    const document = iri.split("#")[0] as string;
    return [
      item({
        url: iri,
        kind: "media",
        app: "music",
        href: "/music",
        title,
        facts: [
          ...fact("type", "song"),
          ...fact("by", by(track, heard)),
          ...fact("album", track?.album?.name),
          ...fact("genre", track?.genre),
        ],
        plays: heard.map(({ startTime }) => startTime.toISOString()).reverse(),
        modified: modified.get(document),
      }),
    ];
  });
  const lists = playlists.map((playlist) =>
    item({
      url: playlist.value,
      kind: "media",
      app: "music",
      href: `/music/p/${encodeRef(playlist.value)}`,
      title: playlist.title,
      facts: [...fact("type", "playlist"), ...fact("songs", playlist.tracks.length)],
      text: playlist.tracks.flatMap((iri) => known.get(iri)?.title ?? []).join("\n"),
      modified: modified.get(playlist.value.split("#")[0] as string),
    }),
  );
  return [...songs, ...lists];
}
