// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { isomorphic } from "rdf-isomorphic";
import { isStrongEtag } from "@/lib/strong-etag";
import {
  DataFactory,
  loadMusic,
  MusicNode,
  MusicWriteError,
  Playlist,
  Store,
  saveMusic,
  type WriteCondition,
} from "../model";
import { S } from "../model/vocab";
import { deletionConfirmed, documentUrl, type Library, musicRoot, requireEtag } from "./library";

export interface MusicPlaylist {
  id: string;
  name: string;
  description: string;
  tracks: string[];
  etag: string | null;
}

/** A successful PUT may omit a usable version. Accept one from a read only
 * when the complete saved document, including the other lists, is ours. */
async function savePlaylist(
  fetch: typeof globalThis.fetch,
  storage: string,
  url: string,
  dataset: Store,
  condition: WriteCondition,
): Promise<string | null> {
  const tag = await saveMusic(fetch, storage, url, dataset, condition);
  if (isStrongEtag(tag)) return tag;
  try {
    const saved = await loadMusic(createPodScopedFetch(storage, { fetch, maxRedirects: 0 }), url);
    if (isStrongEtag(saved.etag) && isomorphic([...saved.dataset], [...dataset])) return saved.etag;
  } catch {
    // The write completed. Leave subsequent changes conditional on a refresh.
  }
  return null;
}
export function listPlaylists(library: Library): MusicPlaylist[] {
  return library.models.playlists
    .filter((p) => !new URL(p.value).pathname.endsWith("/playlists/liked.ttl"))
    .map((p) => ({
      id: p.value,
      name: p.title,
      description: p.strings(`${S}description`)[0] ?? "",
      tracks: p.tracks,
      etag: library.documents.get(p.value.split("#")[0] as string)?.etag ?? null,
    }));
}
export async function createPlaylist(
  fetch: typeof globalThis.fetch,
  storage: string,
  id: string,
  name: string,
  description: string,
  tracks: readonly string[] = [],
): Promise<MusicPlaylist> {
  const url = new URL(`playlists/${encodeURIComponent(id)}.ttl`, musicRoot(storage)).href;
  const dataset = new Store();
  const p = new Playlist(`${url}#it`, dataset).stampType();
  p.title = name.trim();
  p.writeString(`${S}description`, description.trim());
  if (tracks.length) p.setTracks(tracks);
  const etag = await savePlaylist(fetch, storage, url, dataset, { ifNoneMatch: "*" });
  return { id: p.value, name: p.title, description: description.trim(), tracks: p.tracks, etag };
}
export type PlaylistEdit =
  | { kind: "rename"; name?: string; description?: string }
  | { kind: "add"; tracks: string[] }
  | { kind: "remove"; position: number | readonly number[] }
  /** Puts removed songs back where they were, or at the end of a playlist that is shorter now. */
  | { kind: "insert"; songs: readonly { position: number; track: string }[] }
  | { kind: "move"; from: number; to: number };
/** The songs of a playlist after a change that is about them. */
export function editedTracks(
  tracks: readonly string[],
  edit: Exclude<PlaylistEdit, { kind: "rename" | "move" }>,
): string[] {
  if (edit.kind === "add") return [...tracks, ...edit.tracks];
  if (edit.kind === "remove") {
    const gone = new Set([edit.position].flat());
    return tracks.filter((_track, position) => !gone.has(position));
  }
  const songs = [...tracks];
  for (const { position, track } of edit.songs.toSorted((a, b) => a.position - b.position))
    songs.splice(position, 0, track);
  return songs;
}
export async function editPlaylist(
  fetch: typeof globalThis.fetch,
  storage: string,
  current: MusicPlaylist,
  edit: PlaylistEdit,
): Promise<MusicPlaylist> {
  const url = documentUrl(storage, current.id);
  const ifMatch = requireEtag(current.etag);
  const doc = await loadMusic(createPodScopedFetch(storage, { fetch, maxRedirects: 0 }), url);
  if (doc.etag !== ifMatch) throw new MusicWriteError(412, doc.etag);
  const p = new Playlist(current.id, doc.dataset);
  if (edit.kind === "rename") {
    if (edit.name !== undefined) p.title = edit.name.trim();
    if (edit.description !== undefined) p.writeString(`${S}description`, edit.description.trim());
  } else if (edit.kind === "move") p.reorder(edit.from, edit.to);
  else p.setTracks(editedTracks(p.tracks, edit));
  const etag = await savePlaylist(fetch, storage, url, doc.dataset, { ifMatch });
  return {
    id: current.id,
    name: p.title,
    description: p.strings(`${S}description`)[0] ?? "",
    tracks: p.tracks,
    etag,
  };
}
/** What a deletion took out of a document, so that it can be put back exactly. */
export interface DeletedPlaylist {
  readonly playlist: MusicPlaylist;
  readonly statements: Store;
}
/** Collect exactly what this playlist owns, including metadata on its entries. */
function detachPlaylist(id: string, dataset: Store) {
  const statements = new Store([...dataset]);
  const shared = new Store();
  const entries = new Playlist(id, dataset).objects(`${S}itemListElement`);
  dataset.removeQuads(dataset.getQuads(DataFactory.namedNode(id), null, null, null));
  for (const entry of entries) {
    if (entry.termType !== "NamedNode" && entry.termType !== "BlankNode") continue;
    const term =
      entry.termType === "NamedNode"
        ? DataFactory.namedNode(entry.value)
        : DataFactory.blankNode(entry.value);
    if (!new MusicNode(term, dataset).types.has(`${S}ListItem`)) continue;
    const details = dataset.getQuads(term, null, null, null);
    // A shared blank entry loses its identity across documents. Keep its
    // contents in the copy as well as in the other list. Named entries
    // need their original contents to check for reassignment on restore.
    if (dataset.countQuads(null, null, term, null)) shared.addQuads(details);
    else dataset.removeQuads(details);
  }
  statements.removeQuads([...dataset]);
  statements.addQuads([...shared]);
  return statements;
}
export async function deletePlaylist(
  fetch: typeof globalThis.fetch,
  storage: string,
  current: MusicPlaylist,
  protect?: (deleted: DeletedPlaylist) => Promise<void>,
): Promise<DeletedPlaylist> {
  const url = documentUrl(storage, current.id);
  const ifMatch = requireEtag(current.etag);
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const doc = await loadMusic(scoped, url);
  if (doc.etag !== ifMatch) throw new MusicWriteError(412, doc.etag);
  const statements = detachPlaylist(current.id, doc.dataset);
  const deleted = { playlist: current, statements };
  await protect?.(deleted);
  if (doc.dataset.size) {
    await saveMusic(fetch, storage, url, doc.dataset, { ifMatch });
    return deleted;
  }
  const response = await scoped(url, {
    method: "DELETE",
    headers: { "If-Match": ifMatch },
  });
  if (!deletionConfirmed(response.status))
    throw new MusicWriteError(response.status, response.headers.get("etag"));
  return deleted;
}
/** Undo a deletion. Whatever has been saved in that document since then stays. */
export async function restorePlaylist(
  fetch: typeof globalThis.fetch,
  storage: string,
  { playlist, statements }: DeletedPlaylist,
): Promise<MusicPlaylist> {
  const url = documentUrl(storage, playlist.id);
  const scoped = createPodScopedFetch(storage, { fetch, maxRedirects: 0 });
  const doc = await loadMusic(scoped, url).catch((error: unknown) => {
    if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
      return undefined;
    throw error;
  });
  if (doc) {
    // A previous restore may have succeeded even though its reply was lost.
    const existing = detachPlaylist(playlist.id, doc.dataset);
    if (existing.size) {
      if (!isomorphic([...existing], [...statements])) throw new MusicWriteError(412, doc.etag);
      return { ...playlist, etag: doc.etag };
    }
  }
  // A named entry may have been reassigned while the playlist was away.
  if (doc)
    for (const subject of statements.getSubjects(null, null, null)) {
      if (subject.termType !== "NamedNode") continue;
      const there = doc.dataset.getQuads(subject, null, null, null);
      if (there.length && !isomorphic(there, statements.getQuads(subject, null, null, null)))
        throw new MusicWriteError(412, doc.etag);
    }
  const dataset = new Store([...(doc?.dataset ?? []), ...statements]);
  const etag = await savePlaylist(
    fetch,
    storage,
    url,
    dataset,
    doc ? { ifMatch: requireEtag(doc.etag) } : { ifNoneMatch: "*" },
  );
  return { ...playlist, etag };
}
