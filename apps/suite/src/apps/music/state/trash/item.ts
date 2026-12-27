// AUTHORED-BY Codex GPT-6
/** Only documents that belong to the music library can be put back from Trash. */
import { normalizePodBase, podScopedUrl } from "@jeswr/guarded-fetch";
import { isStrongEtag } from "@/lib/strong-etag";
import type { RemovedTracks } from "../../lib/data/catalog";
import { documentUrl, musicRoot } from "../../lib/data/library";
import type { DeletedPlaylist } from "../../lib/data/playlists";
import { ShownError } from "../../lib/errors";
import { parseMusic, readLibrary, serializeMusic } from "../../lib/model";
import { S } from "../../lib/model/vocab";
import { parseEntry, type SavedSmartPlaylist } from "../../lib/smart/saved";

export type Deletion =
  | { kind: "songs" | "album"; name: string; count: number; data: RemovedTracks }
  | { kind: "playlist"; data: DeletedPlaylist }
  | { kind: "smart"; data: SavedSmartPlaylist };

export interface TrashItem {
  id: string;
  at: number;
  name: string;
  kind: Deletion["kind"];
  count: number;
  etag: string;
}
export interface Copy {
  /** The name under music/files/. Trash file names are derived from the entry ID and index. */
  name: string;
  type: string;
  original: string;
  etag: string;
}
export interface SavedItem {
  version: 1;
  owner: string;
  id: string;
  kind: Deletion["kind"];
  name: string;
  count: number;
  copies: Copy[];
  /** The library was restored. Only removal of the recorded versions remains. */
  restored?: true;
  documents?: { url: string; data: string }[];
  places?: RemovedTracks["places"];
  playlist?: string;
  smart?: SavedSmartPlaylist;
}

export function check(ok: unknown): asserts ok {
  if (!ok) throw new ShownError("Music can’t read this copy in Trash. It’s been left in place.");
}

export function tag(etag: string | null): string {
  check(isStrongEtag(etag));
  return etag;
}

export const filesRoot = (storage: string) => `${musicRoot(storage)}files/`;
export function fileName(storage: string, url: string) {
  const folder = filesRoot(storage);
  const name = url.slice(folder.length);
  check(
    url === folder + name &&
      /^[\w-]+(?:\.[\w-]+)*\.(?:mp3|m4a|mp4|flac|ogg|oga|opus|wav|webm|aac|jpg|jpeg|png|webp|lrc|txt)$/iu.test(
        name,
      ),
  );
  return name;
}

function libraryDocument(storage: string, url: string) {
  const base = musicRoot(storage);
  const imported = new URL("integrations/spotify/music/", normalizePodBase(storage)).href;
  const root = url.startsWith(base) ? base : imported;
  const path = url.slice(root.length);
  check(podScopedUrl(root, url, { allowRoot: false }) === url && !/[?#]/u.test(url));
  // A damaged record cannot write into history, a shared copy, the access rules or another app.
  check(/^(?:[\w-]+\/)*[\w-][\w.-]*\.ttl$/u.test(path));
  if (root === base) check(!/^(?:files|history|playback|shared|trash)\//u.test(path));
  return url;
}

function validate(storage: string, owner: string, id: string, data: SavedItem) {
  check(data?.version === 1 && data.owner === owner && data.id === id);
  check(typeof data.name === "string" && Number.isSafeInteger(data.count) && data.count >= 0);
  check(Array.isArray(data.copies) && (data.restored === undefined || data.restored === true));
  for (const copy of data.copies) {
    check(fileName(storage, filesRoot(storage) + copy.name) === copy.name);
    check(
      typeof copy.type === "string" &&
        /^(?:audio\/[\w.+-]+|image\/(?:jpeg|png|webp)|text\/plain|application\/octet-stream)(?:;[ ]*charset=utf-8)?$/iu.test(
          copy.type,
        ),
    );
    tag(copy.original);
    tag(copy.etag);
  }
  if (data.kind === "smart") {
    check(parseEntry(data.smart) && !data.copies.length);
  } else {
    check(Array.isArray(data.documents) && data.documents.length);
    for (const { url, data: body } of data.documents) {
      check(typeof url === "string" && typeof body === "string" && body.length);
      libraryDocument(storage, url);
    }
    if (data.kind === "playlist") {
      check(
        !data.copies.length && typeof data.playlist === "string" && data.documents.length === 1,
      );
      check(data.documents[0]?.url === documentUrl(storage, data.playlist));
    } else {
      check((data.kind === "songs" || data.kind === "album") && Array.isArray(data.places));
      for (const place of data.places) {
        check(typeof place.id === "string" && Array.isArray(place.songs));
        libraryDocument(storage, documentUrl(storage, place.id));
        for (const song of place.songs) {
          check(
            Number.isSafeInteger(song.position) &&
              song.position >= 0 &&
              typeof song.track === "string",
          );
          libraryDocument(storage, documentUrl(storage, song.track));
        }
      }
    }
  }
  return data;
}

export function readItem(storage: string, owner: string, id: string, body: string): SavedItem {
  return validate(storage, owner, id, JSON.parse(body));
}

export async function describe(
  storage: string,
  owner: string,
  id: string,
  deletion: Deletion,
): Promise<SavedItem> {
  const base = { version: 1 as const, owner, id, copies: [] };
  const { kind, data } = deletion;
  let item: SavedItem;
  if (kind === "smart") {
    item = { ...base, kind, name: data.name, count: 0, smart: data };
  } else if (kind === "playlist") {
    const { playlist, statements } = data;
    item = {
      ...base,
      kind,
      name: playlist.name,
      count: playlist.tracks.length,
      playlist: playlist.id,
      documents: [
        { url: documentUrl(storage, playlist.id), data: await serializeMusic(statements) },
      ],
    };
  } else {
    const documents = [];
    for (const { url, quads } of data.statements)
      documents.push({ url, data: await serializeMusic(quads) });
    item = {
      ...base,
      kind,
      name: deletion.name,
      count: deletion.count,
      places: data.places,
      documents,
    };
  }
  return validate(storage, owner, id, item);
}

export async function unpack(item: SavedItem): Promise<Deletion> {
  if (item.kind === "smart") {
    const data = parseEntry(item.smart);
    check(data);
    return { kind: item.kind, data };
  }
  const statements = [];
  for (const { url, data } of item.documents ?? []) {
    const quads = await parseMusic(data, url);
    check(quads.size);
    statements.push({ url, quads });
  }
  if (item.kind === "playlist") {
    const doc = statements[0];
    check(doc && item.playlist);
    const p = readLibrary(doc.quads).playlists.find((list) => list.value === item.playlist);
    check(p && p.title === item.name && p.tracks.length === item.count);
    return {
      kind: item.kind,
      data: {
        playlist: {
          id: item.playlist,
          name: p.title,
          description: p.strings(`${S}description`)[0] ?? "",
          tracks: p.tracks,
          etag: null,
        },
        statements: doc.quads,
      },
    };
  }
  // Only the original recording IDs can go back into a playlist.
  const ids = new Set(
    statements.flatMap(({ quads }) => readLibrary(quads).tracks.map((track) => track.value)),
  );
  check(ids.size === item.count);
  const places = item.places ?? [];
  for (const place of places) check(place.songs.every((song) => ids.has(song.track)));
  return {
    kind: item.kind,
    name: item.name,
    count: item.count,
    data: { statements, places, albums: [], files: [] },
  };
}
