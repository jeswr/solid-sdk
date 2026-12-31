// AUTHORED-BY Codex GPT-6
/** Only documents that belong to the music library can be put back from Trash. */
import { normalizePodBase, podScopedUrl, readBoundedText } from "@jeswr/guarded-fetch";
import { completeRepresentation, documentIndex, matchingPaths, type mediaIndex, mediaListing, mediaPath, mediaPaths } from "@/lib/media-references";
import { mapConcurrent } from "@/lib/parallel";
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
export const TRASH_ID = /^\d{13}-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/u;
export const MAX_DESCRIPTION = 16 * 1024 * 1024;
/** A stored work list may name a folder, a metadata file or a different app's
 * file. Apply the same rule before deleting as before copying to Trash. */
export function isMusicFile(storage: string, url: string) {
  const folder = filesRoot(storage);
  const name = url.slice(folder.length);
  return (
    url === folder + name &&
    /^[\w-]+(?:\.[\w-]+)*\.(?:mp3|m4a|mp4|flac|ogg|oga|opus|wav|webm|aac|jpg|jpeg|png|webp|lrc|txt)$/iu.test(
      name,
    )
  );
}
export function fileName(storage: string, url: string) {
  check(isMusicFile(storage, url));
  return url.slice(filesRoot(storage).length);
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

export interface PendingReceipt {
  readonly etag: string;
  readonly files: ReadonlySet<string>;
}

type TrashReferences = {
  etag: string | null;
  restored: boolean;
  paths: Set<string>;
  copies: Map<string, { copy: Copy; index: number }>;
};
export const trashIndex = () => documentIndex<TrashReferences>(16 * 1024 * 1024);

export interface TrashCheck {
  readonly webId: string;
  readonly receipts?: ReadonlyMap<string, PendingReceipt>;
  readonly library?: ReturnType<typeof mediaIndex>;
  readonly trash?: ReturnType<typeof trashIndex>;
  readonly active?: () => boolean;
}

/** A playlist can still need its artwork after deletion. A deleted song only
 * has an independent copy when its recorded version is still in Trash. */
export async function neededInTrash(
  fetch: typeof globalThis.fetch,
  storage: string,
  account: TrashCheck | undefined,
  files: readonly string[],
  pinned: Readonly<Record<string, string>>,
) {
  const folder = `${musicRoot(storage)}trash/`;
  const signal = AbortSignal.timeout(60_000);
  const fresh: typeof fetch = async (input, init) => {
    signal.throwIfAborted();
    const response = await fetch(input, { ...init, cache: "no-store", signal });
    if (response.ok && !completeRepresentation(response)) {
      void response.body?.cancel();
      check(false);
    }
    return response;
  };
  const members = await mediaListing(fresh, folder, signal);
  const held = new Set<string>();
  const records = members.filter(
    ({ url }) => url.endsWith(".json") && TRASH_ID.test(url.slice(folder.length, -5)),
  );
  check(records.length <= 50_000);
  const required = new Map(account?.receipts);
  const matches = matchingPaths(files);
  const backups = new Map<string, { record: string; etag: string; url: string; version: string }[]>();
  let budget = 64 * 1024 * 1024;
  async function read(url: string, stamp: string | undefined, id: string) {
    const response = await fresh(url);
    check(response.ok);
    const body = await readBoundedText(response, MAX_DESCRIPTION, signal);
    const size = new TextEncoder().encode(body).length;
    budget -= size;
    check(budget >= 0);
    const raw: SavedItem = JSON.parse(body);
    check(typeof raw?.owner === "string");
    const saved = validate(storage, account?.webId ?? raw.owner, id, raw);
    const paths = new Set<string>();
    const copies = new Map<string, { copy: Copy; index: number }>();
    if (!saved.restored) {
      const base = filesRoot(storage);
      for (const doc of saved.documents ?? []) {
        signal.throwIfAborted();
        for (const path of mediaPaths(await parseMusic(doc.data, doc.url), base)) paths.add(path);
      }
      for (const [index, copy] of saved.copies.entries()) {
        paths.add(mediaPath(base + copy.name));
        copies.set(base + copy.name, { copy, index });
      }
    }
    const result = { etag: response.headers.get("etag"), restored: !!saved.restored, paths, copies };
    account?.trash?.set(url, stamp, result, size);
    return result;
  }
  async function unchanged(url: string, version: string) {
    const current = await fresh(url, { method: "HEAD" });
    if (!current.ok) return false;
    const etag = current.headers.get("etag");
    if (isStrongEtag(etag)) return etag === version;
    const response = await fresh(url);
    void response.body?.cancel();
    return response.ok && response.headers.get("etag") === version;
  }
  await mapConcurrent(
    records,
    async ({ url, stamp }) => {
      const id = url.slice(folder.length, -5);
      const receipt = required.get(id);
      required.delete(id);
      const known = !receipt && account?.trash?.get(url, stamp);
      const saved = known || await read(url, stamp, id);
      if (receipt && (saved.restored || saved.etag !== receipt.etag))
        for (const file of receipt.files) held.add(file);
      if (saved.restored) return;
      for (const file of matches(saved.paths)) {
        const entry = saved.copies.get(file);
        // Reimports can reuse a name with a new validator. An older
        // deletion needs its own verified backup, not the newer version.
        if (entry && isStrongEtag(saved.etag) && (!receipt?.files.has(file) || entry.copy.original === pinned[file])) {
          const backup = `${folder}${id}-${entry.index}.bin`;
          if (await unchanged(backup, entry.copy.etag)) {
            const checks = backups.get(file) ?? [];
            checks.push({ record: url, etag: saved.etag, url: backup, version: entry.copy.etag });
            backups.set(file, checks);
            continue;
          }
        }
        held.add(file);
      }
    },
    4,
  );
  for (const { files } of required.values()) for (const file of files) held.add(file);
  return async (file: string) => {
    if (held.has(file)) return true;
    // A restore or expiry can remove the backup while the live library
    // is being read. Confirm both versions immediately before DELETE.
    for (const copy of backups.get(file) ?? []) {
      if (!(await unchanged(copy.record, copy.etag)) || !(await unchanged(copy.url, copy.version))) return true;
    }
    return false;
  };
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
