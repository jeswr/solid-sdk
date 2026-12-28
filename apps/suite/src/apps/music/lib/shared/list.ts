// AUTHORED-BY Claude Opus 5.6
/**
 * What a shared folder says about its list. Everything in it is named here, so nothing else about
 * the library can end up in it: no likes, plays, dates, genres, sources or addresses.
 */
import type { MusicTrack } from "../data/library";
import { Album, Artist, Playlist, Store, Track } from "../model";
import { MO, S } from "../model/vocab";
import { LIST_FILE, sharedFile } from "./address";

export interface SharedSong {
  /** Its name inside the description, which cannot be traced back to the library. */
  readonly key: string;
  readonly title: string;
  readonly artists: readonly string[];
  readonly album?: string | undefined;
  readonly seconds?: number | undefined;
  readonly track?: number | undefined;
  readonly disc?: number | undefined;
  /** Names of files in the folder. A song without audio has not been copied yet. */
  readonly audio?: string | undefined;
  readonly cover?: string | undefined;
  readonly lyrics?: string | undefined;
}
export interface SharedAlbum {
  readonly key: string;
  readonly title: string;
  readonly artists: readonly string[];
  readonly year?: number | undefined;
  readonly cover?: string | undefined;
}
export interface SharedList {
  readonly kind: "playlist" | "album";
  readonly name: string;
  readonly description: string;
  /** Song keys in playing order; a playlist can hold a song twice. */
  readonly order: readonly string[];
  readonly songs: readonly SharedSong[];
  readonly albums: readonly SharedAlbum[];
}
/** The key of the album that is the shared list itself. */
export const LIST_KEY = "it";
export const LIST_LIMITS = { songs: 5000, artists: 20, text: 500, description: 5000 } as const;

const plain = (text: string, limit: number) =>
  Array.from(
    text
      .toWellFormed()
      .replace(/\p{Cc}/gu, " ")
      .trim(),
  )
    .slice(0, limit)
    .join("")
    .trim();
/** Text as it is written and as it is read, so that the two can be compared. */
export const label = (text: string | undefined, fallback: string): string =>
  plain(text ?? "", LIST_LIMITS.text) || fallback;
export const paragraph = (text: string | undefined): string =>
  plain(text ?? "", LIST_LIMITS.description);
export const count = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : undefined;

type Ordered = Pick<SharedSong, "key" | "title" | "track" | "disc">;
/** An album's order comes from the numbers of its songs, for the owner and for others alike. */
export function albumOrder(songs: readonly Ordered[]): string[] {
  return songs
    .toSorted(
      (a, b) =>
        (a.disc ?? 1) - (b.disc ?? 1) ||
        (a.track ?? Number.MAX_SAFE_INTEGER) - (b.track ?? Number.MAX_SAFE_INTEGER) ||
        a.title.localeCompare(b.title) ||
        a.key.localeCompare(b.key),
    )
    .map(({ key }) => key);
}

/** The same text for two lists that say the same, however they were read. */
export function fingerprintOf(list: SharedList): string {
  const byKey = <T extends { key: string }>(items: readonly T[]) =>
    items
      .toSorted((a, b) => (a.key < b.key ? -1 : 1))
      .map((item) =>
        Object.entries(item)
          .filter(([, value]) => value !== undefined)
          // Several artists of one song have no order in the document.
          .map(([name, value]) => [name, Array.isArray(value) ? value.toSorted() : value])
          .sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)),
      );
  return JSON.stringify([
    list.kind,
    list.name,
    list.description,
    list.order,
    byKey(list.songs),
    byKey(list.albums),
  ]);
}
/** The files that a description names. */
export const filesOf = (list: SharedList | undefined): Set<string> =>
  new Set(
    [
      ...(list?.songs ?? []).flatMap(({ audio, cover, lyrics }) => [audio, cover, lyrics]),
      ...(list?.albums ?? []).map(({ cover }) => cover),
    ].flatMap((name) => name ?? []),
  );

const artistKeys = (list: SharedList) => {
  const keys = new Map<string, string>();
  for (const { artists } of [...list.songs, ...list.albums])
    for (const name of artists) if (!keys.has(name)) keys.set(name, `artist-${keys.size + 1}`);
  return keys;
};
/** The description as it is stored, in the terms of the library's own documents. */
export function writeList(folder: string, list: SharedList): Store {
  const dataset = new Store();
  const iri = (key: string) => `${folder}${LIST_FILE}#${key}`;
  const file = (name: string | undefined) => (name ? `${folder}${name}` : undefined);
  const artists = artistKeys(list);
  for (const [name, key] of artists) new Artist(iri(key), dataset).stampType().title = name;
  const credit = (
    node: Track | Album,
    view: "LibraryTrack" | "LibraryAlbum",
    names: readonly string[],
  ) => {
    for (const name of names) {
      const artist = iri(artists.get(name) as string);
      node.addQuads([
        ...node.modelQuads(view, "byArtist", artist),
        ...node.modelQuads(view, "performedByArtist", artist),
      ]);
    }
  };
  if (list.kind === "playlist") {
    const playlist = new Playlist(iri(LIST_KEY), dataset).stampType();
    playlist.title = list.name;
    if (list.description) playlist.writeString(`${S}description`, list.description);
    playlist.setTracks(list.order.map(iri));
  }
  for (const album of list.albums) {
    const node = new Album(iri(album.key), dataset).stampType();
    node.title = album.title;
    node.year = album.year;
    node.imageUrl = file(album.cover);
    credit(node, "LibraryAlbum", album.artists);
    if (album.key === LIST_KEY) for (const key of list.order) node.addTrack(iri(key));
  }
  for (const song of list.songs) {
    const node = new Track(iri(song.key), dataset).stampType();
    node.title = song.title;
    credit(node, "LibraryTrack", song.artists);
    if (song.album) node.setAlbum(iri(song.album));
    node.durationSeconds = song.seconds;
    if (song.track) node.writeString(`${S}trackNumber`, String(song.track));
    if (song.disc) node.writeString(`${S}discNumber`, String(song.disc));
    node.contentUrl = file(song.audio);
    node.imageUrl = file(song.cover);
    node.lyricsUrl = file(song.lyrics);
  }
  return dataset;
}

export class UnreadableListError extends Error {
  override name = "UnreadableListError";
}
/**
 * Reads a description, which another person may have written. Only names inside the description and
 * files inside its own folder count, and there is a limit to everything.
 */
export function readList(dataset: Store, folder: string): SharedList {
  const base = `${folder}${LIST_FILE}#`;
  const list = new Playlist(`${base}${LIST_KEY}`, dataset);
  const { types } = list;
  const kind = types.has(`${S}MusicPlaylist`)
    ? "playlist"
    : types.has(`${S}MusicAlbum`)
      ? "album"
      : undefined;
  if (!kind) throw new UnreadableListError("Not a shared list");
  const keyOf = (iri: string | undefined) =>
    iri?.startsWith(base) && /^[A-Za-z0-9-]{1,80}$/u.test(iri.slice(base.length))
      ? iri.slice(base.length)
      : undefined;
  const names = (node: Track | Album) => [
    ...new Set(
      node.artists.slice(0, LIST_LIMITS.artists).map(({ name }) => label(name, "Unknown artist")),
    ),
  ];
  const optional = <T extends object>(values: T) =>
    Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  const listed =
    kind === "playlist" ? list.tracks : new Album(`${base}${LIST_KEY}`, dataset).tracks;
  const order = listed.slice(0, LIST_LIMITS.songs).flatMap((iri) => keyOf(iri) ?? []);
  const songs = [...new Set(order)].flatMap((key): SharedSong[] => {
    const node = new Track(`${base}${key}`, dataset);
    if (!node.types.has(`${S}MusicRecording`)) return [];
    const number = (...terms: string[]) => count(Number(node.strings(...terms)[0]));
    const seconds = node.durationSeconds;
    return [
      {
        key,
        title: label(node.title, "Untitled"),
        artists: names(node),
        ...optional({
          album: keyOf(node.album?.iri),
          seconds: seconds === undefined ? undefined : Math.floor(seconds),
          track: number(`${S}trackNumber`, `${S}position`, `${MO}track_number`),
          disc: number(`${S}discNumber`),
          audio: sharedFile(folder, node.contentUrl),
          cover: sharedFile(folder, node.imageUrl),
          lyrics: sharedFile(folder, node.lyricsUrl),
        }),
      },
    ];
  });
  const albums = [...new Set(songs.flatMap(({ album }) => album ?? []))]
    .concat(kind === "album" && !songs.some(({ album }) => album === LIST_KEY) ? [LIST_KEY] : [])
    .map((key): SharedAlbum => {
      const node = new Album(`${base}${key}`, dataset);
      return {
        key,
        title: label(node.title, "Untitled"),
        artists: names(node),
        ...optional({ year: node.year, cover: sharedFile(folder, node.imageUrl) }),
      };
    });
  const known = new Set(songs.map(({ key }) => key));
  return {
    kind,
    name: label(list.title, "Untitled"),
    description: paragraph(list.strings(`${S}description`)[0]),
    order: kind === "album" ? albumOrder(songs) : order.filter((key) => known.has(key)),
    songs,
    albums,
  };
}

/** The list as the player and the song lists know songs, with addresses that only it has. */
export function sharedTracks(folder: string, list: SharedList): MusicTrack[] {
  const iri = (key: string) => `${folder}${LIST_FILE}#${key}`;
  const file = (name: string | undefined) => (name ? `${folder}${name}` : undefined);
  const albums = new Map(list.albums.map((album) => [album.key, album]));
  const songs = new Map(
    list.songs.map((song) => {
      const album = song.album ? albums.get(song.album) : undefined;
      const artist = song.artists.join(", ") || "Unknown artist";
      return [
        song.key,
        {
          id: iri(song.key),
          title: song.title,
          artist,
          artistId: iri(`artist-${artist}`),
          artistIds: [],
          albumId: iri(album?.key ?? "album"),
          albumTitle: album?.title ?? "Unknown album",
          loved: false,
          added: "",
          sourceUrl: undefined,
          imageUrl: file(song.cover ?? album?.cover),
          contentUrl: file(song.audio),
          lyricsUrl: file(song.lyrics),
          durationSeconds: song.seconds,
          ...(song.track ? { trackNumber: song.track } : {}),
          ...(song.disc ? { discNumber: song.disc } : {}),
          shared: folder,
        } satisfies MusicTrack,
      ];
    }),
  );
  return list.order.flatMap((key) => songs.get(key) ?? []);
}
