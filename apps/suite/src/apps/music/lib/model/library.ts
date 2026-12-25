// AUTHORED-BY Codex GPT-6.1-Sol
import type { Store } from "n3";
import { Album, Artist, Track } from "./entities";
import { Playlist } from "./playlists";
import { MusicNode } from "./rdf";
import { M, MO, S } from "./vocab";

export interface MusicLibrary {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

export function readLibrary(dataset: Store): MusicLibrary {
  const library: MusicLibrary = { tracks: [], albums: [], artists: [], playlists: [] };
  for (const subject of dataset.getSubjects(null, null, null)) {
    if (subject.termType !== "NamedNode") continue;
    const found = new MusicNode(subject, dataset).types;
    const has = (...types: string[]) => types.some((type) => found.has(type));
    if (has(`${MO}Track`, `${S}MusicRecording`, `${M}Track`, `${M}MusicRecording`))
      library.tracks.push(new Track(subject, dataset));
    if (has(`${MO}Record`, `${S}MusicAlbum`, `${M}Album`))
      library.albums.push(new Album(subject, dataset));
    if (has(`${MO}MusicArtist`, `${S}MusicGroup`, `${S}Person`, `${M}Artist`, `${M}MusicGroup`))
      library.artists.push(new Artist(subject, dataset));
    if (has(`${MO}Playlist`, `${S}MusicPlaylist`, `${M}Playlist`))
      library.playlists.push(new Playlist(subject, dataset));
  }
  return {
    tracks: byTitle(library.tracks),
    albums: byTitle(library.albums),
    artists: byTitle(library.artists),
    playlists: byTitle(library.playlists),
  };
}

const { compare } = new Intl.Collator();
/** Every title is a search through the data, so each is read once, not at every comparison. */
function byTitle<T extends MusicNode>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, title: item.title }))
    .sort((a, b) => compare(a.title, b.title) || compare(a.item.value, b.item.value))
    .map(({ item }) => item);
}

/** Search the supplied library only; server/history search belongs to the later SDK hook. */
export function searchLibrary(library: MusicLibrary, query: string): MusicLibrary {
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = (node: Track | Album | Artist | Playlist) => {
    const text = [node.title, ...node.artists.map((ref) => ref.name), node.album?.name]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return {
    tracks: library.tracks.filter(matches),
    albums: library.albums.filter(matches),
    artists: library.artists.filter(matches),
    playlists: library.playlists.filter(matches),
  };
}
