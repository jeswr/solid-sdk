// AUTHORED-BY Codex GPT-6
/** Music's private Trash. Each deletion owns independent, create-only files. */
import { checkOwnerOnlyAuto, checkPresetAccess } from "@jeswr/pod-access";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { isomorphic } from "rdf-isomorphic";
import { binaryChunks } from "@/lib/matches-binary";
import { mediaIndex } from "@/lib/media-references";
import { mapConcurrent } from "@/lib/parallel";
import { PrivateContainerError, privateContainerCheck } from "@/lib/private-container";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import { deleteUnused, restoreTracks } from "../../lib/data/catalog";
import { documentUrl, musicRoot } from "../../lib/data/library";
import { usingMusicFiles } from "../../lib/data/media-use";
import { audioType, createMusicBinary, matchesMusicBinary } from "../../lib/data/owned";
import { restorePlaylist } from "../../lib/data/playlists";
import { ShownError } from "../../lib/errors";
import { MusicWriteError, parseMusic, putConfirmed } from "../../lib/model";
import { smartStore } from "../../lib/smart/saved";
import type { DeletedFiles } from "../unfinished";
import {
  type Copy,
  check,
  type Deletion,
  describe,
  fileName,
  filesRoot,
  TRASH_ID as ID,
  MAX_DESCRIPTION,
  type PendingReceipt,
  readItem,
  type SavedItem,
  type TrashItem,
  tag,
  trashIndex,
  unpack,
} from "./item";

export const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FILE = 1024 * 1024 * 1024;
const when = (id: string) => Number(id.slice(0, 13));
const absent = (error: unknown) => error instanceof StorageError && error.code === "not-found";

export function trashProblem(error: unknown) {
  if (error instanceof ShownError) return error.message;
  if (error instanceof PrivateContainerError)
    return "Music couldn’t check that only you have access. Check your Music folder and try again.";
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403)
    return "You don’t have access. Check that you’re signed in to the right account.";
  if (status === 507)
    return "There isn’t enough space in your pod. Free up some space and try again.";
  if (status === 413 || (error instanceof StorageError && error.code === "payload-too-large"))
    return "This is too large to copy safely. Try fewer songs at a time.";
  if (status === 412) return "Something changed on another device. Refresh and try again.";
  return "Music couldn’t finish. Check your connection and try again.";
}

async function head(storage: StorageClient, url: string) {
  try {
    return await storage.head(url, { revalidate: true });
  } catch (error) {
    if (!absent(error)) throw error;
    return undefined;
  }
}

export function musicTrash(
  session: PodSession,
  needed: (urls: readonly string[]) => Promise<void>,
) {
  const { webId, storageUrl } = session;
  const root = musicRoot(storageUrl);
  const folder = `${root}trash/`;
  const library = mediaIndex(filesRoot(storageUrl));
  const trash = trashIndex();
  // A demo song is stored as a recipe. Keep that representation on both sides of a copy.
  const fetch: typeof globalThis.fetch =
    session.mode !== "demo"
      ? session.fetch
      : (input, init) => {
          const request = input instanceof Request ? input : undefined;
          const url = request?.url ?? String(input);
          if (
            (init?.method ?? request?.method ?? "GET") !== "GET" ||
            !(url.startsWith(folder) || url.startsWith(filesRoot(storageUrl)))
          )
            return session.fetch(input, init);
          const headers = new Headers(init?.headers ?? request?.headers);
          headers.set("X-Solid-Demo-Copy", "stored");
          return session.fetch(input, { ...init, headers });
        };
  const file = (id: string) => `${folder + id}.json`;
  const binary = (id: string, index: number) => `${folder + id}-${index}.bin`;
  const active = () => {
    if (session.active?.() === false) throw new Error("This account has closed");
  };
  const client = async () => {
    active();
    const { storage } = await openPodClient(session, { send: fetch });
    if (storage.protocol !== "solid" || musicRoot(storage.root) !== root)
      throw new PrivateContainerError("Music");
    return storage;
  };
  const privateFolder = privateContainerCheck(session, "Music");
  const open = async (storage: StorageClient, create: boolean) => {
    const existing = await head(storage, folder);
    if (!existing && !create) return false;
    if (!existing) {
      await privateFolder(root, false);
      active();
      await storage.create(root, null, { kind: "container", exactUrl: folder });
    }
    await privateFolder(folder, !existing);
    return true;
  };
  // The parent being private is not enough. New names may have preset permissions, and
  // an existing document may have its own policy. Never change either to get a write through.
  const prove = async (storage: StorageClient, url: string, exists: boolean) => {
    const options = { storage, url, ownerWebId: webId };
    const safe =
      exists && session.mode !== "demo"
        ? (await checkOwnerOnlyAuto(options)).private
        : await checkPresetAccess({ ...options, acpDialect: "detect" });
    if (!safe) throw new PrivateContainerError("Music");
    active();
  };
  /** A follow-up HEAD may name a different writer's bytes. Compare those
   * bytes in bounded pieces when the PUT itself didn't identify our copy. */
  async function confirmFile(
    storage: StorageClient,
    url: string,
    body: Blob,
    supplied?: string | null,
  ) {
    const version = supplied ?? null;
    if (isStrongEtag(version)) {
      const current = await head(storage, url);
      check(current);
      if (isStrongEtag(current.etag)) {
        check(current.etag === version);
        return version;
      }
    }
    const copy = await storage.read(url, { revalidate: true, maxBytes: Math.max(1, body.size) });
    check(await matchesMusicBinary(copy.body, body));
    check(!isStrongEtag(version) || version === copy.etag);
    return tag(copy.etag);
  }
  const read = async (storage: StorageClient, id: string, etag?: string) => {
    check(ID.test(id));
    const url = file(id);
    await prove(storage, url, true);
    const saved = await storage.read(url, { revalidate: true, maxBytes: MAX_DESCRIPTION });
    const body = await saved.text();
    if (etag && saved.etag !== etag) throw new MusicWriteError(412, saved.etag);
    const data = readItem(storageUrl, webId, id, body);
    const { name, kind, count } = data;
    const item: TrashItem = { id, at: when(id), name, kind, count, etag: tag(saved.etag) };
    return { data, item };
  };
  const remove = async (storage: StorageClient, url: string, etag: string) => {
    active();
    try {
      await storage.delete(url, { ifMatch: tag(etag) });
      check(!(await head(storage, url)));
    } catch (error) {
      // If-Match on an already absent file can answer 412 on a retry.
      if (absent(error)) {
        check(!(await head(storage, url)));
        return;
      }
      if (!(error instanceof StorageError && error.status === 412) || (await head(storage, url)))
        throw error;
    }
  };
  /** A pod may supply its strong validator only on GET. */
  async function fileVersion(storage: StorageClient, url: string) {
    const current = await head(storage, url);
    if (!current || isStrongEtag(current.etag)) return current?.etag;
    const saved = await storage.read(url, { revalidate: true, maxBytes: MAX_FILE });
    await saved.body?.cancel();
    return tag(saved.etag);
  }
  async function clearCopies(storage: StorageClient, id: string, copies: Copy[]) {
    for (const [i, copy] of copies.entries()) await remove(storage, binary(id, i), copy.etag);
  }
  async function retire(storage: StorageClient, item: TrashItem, data: SavedItem) {
    // Leave the recorded versions in place until every file is gone.
    // If cleanup stops, a later visit can finish without offering a
    // half-removed backup for restore or deleting a replacement file.
    let version = item.etag;
    if (data.copies.length) {
      const url = file(item.id);
      const body = JSON.stringify({ ...data, restored: true });
      check(new TextEncoder().encode(body).length <= MAX_DESCRIPTION);
      await prove(storage, url, true);
      await storage.write(url, body, { contentType: "application/json", ifMatch: version });
      const saved = await storage.read(url, { revalidate: true, maxBytes: MAX_DESCRIPTION });
      check((await saved.text()) === body);
      version = tag(saved.etag);
      await clearCopies(storage, item.id, data.copies);
    }
    await remove(storage, file(item.id), version);
  }

  async function save(deletion: Deletion) {
    const id = `${Date.now()}-${crypto.randomUUID()}`;
    const storage = await client();
    await open(storage, true);
    const data = await describe(storageUrl, webId, id, deletion);
    // Check that this version of Music can actually put the copy back before deleting anything.
    await unpack(data);
    const versions: Record<string, string> = {};
    let sending = false;
    try {
      if (deletion.kind === "songs" || deletion.kind === "album") {
        for (const url of deletion.data.files) {
          const name = fileName(storageUrl, url);
          const original = await storage
            .read(url, { revalidate: true, maxBytes: MAX_FILE })
            .catch((error: unknown) => {
              if (absent(error)) return undefined;
              throw error;
            });
          // A broken link or a song stored in Drive has no Music file to move.
          if (!original) continue;
          const body = await original.blob();
          const etag = tag(original.etag);
          const target = binary(id, data.copies.length);
          await prove(storage, target, false);
          await needed([target]);
          active();
          const copy = await storage.create(folder, body, {
            contentType: "application/octet-stream",
            exactUrl: target,
          });
          const type = original.contentType ?? "application/octet-stream";
          const version = await confirmFile(
            storage,
            target,
            body,
            copy.etagSource === "response" ? copy.etag : undefined,
          );
          data.copies.push({ name, type, original: etag, etag: version });
          versions[url] = etag;
        }
      }
      const body = JSON.stringify(data);
      if (new TextEncoder().encode(body).length > MAX_DESCRIPTION)
        throw new ShownError("This is too large to put in Trash. Try fewer songs at a time.");
      readItem(storageUrl, webId, id, body);
      await prove(storage, file(id), false);
      sending = true;
      await storage.create(folder, body, {
        contentType: "application/json",
        exactUrl: file(id),
      });
      const result = await storage.read(file(id), { revalidate: true, maxBytes: MAX_DESCRIPTION });
      check((await result.text()) === body);
      const { name, kind, count } = data;
      const item: TrashItem = { id, at: when(id), name, kind, count, etag: tag(result.etag) };
      active();
      return { item, versions };
    } catch (error) {
      // A lost reply can mean a complete, recoverable record. Never pull files out from under it.
      if (!sending) await clearCopies(storage, id, data.copies).catch(() => {});
      throw error;
    }
  }

  /** Reread each destination before a write. An earlier attempt may have restored some of it. */
  async function restore(item: TrashItem) {
    const storage = await client();
    if (!(await open(storage, false)))
      throw new ShownError("This item is no longer in Trash. Refresh to see what’s there.");
    const { data } = await read(storage, item.id, tag(item.etag));
    check(!data.restored);
    if (Date.now() - when(item.id) >= KEEP_MS)
      throw new ShownError("The 30 days for this item have passed.");
    const deletion = await unpack(data);
    const parents = new Set<string>();
    const restoredFiles = new Map<string, string>();
    async function destination(url: string) {
      const parent = new URL(".", url).href;
      if (!parents.has(parent)) {
        await privateFolder(parent, false);
        parents.add(parent);
      }
      const there = await head(storage, url);
      await prove(storage, url, Boolean(there));
      return there;
    }
    // Don't retire the last recoverable copy on a successful status alone.
    // Reads still go through the normal model. Confirm each restore write
    // while its exact representation is available, before starting the next.
    const restoring: typeof fetch = async (input, init) => {
      active();
      const response = await fetch(input, init);
      active();
      const url = input instanceof Request ? input.url : String(input);
      if (init?.method !== "PUT" || !putConfirmed(response.status)) {
        // createMusicBinary also accepts an identical file on a retry. It
        // compares the bytes from this GET before returning successfully.
        if ((init?.method ?? "GET") === "GET" && url.startsWith(filesRoot(storageUrl)) && response.ok)
          restoredFiles.set(url, tag(response.headers.get("etag")));
        return response;
      }
      const body = init.body;
      if (body instanceof Blob) {
        restoredFiles.set(url, await confirmFile(storage, url, body, response.headers.get("etag")));
      } else {
        check(typeof body === "string");
        const saved = await storage.read(url, { revalidate: true, maxBytes: MAX_DESCRIPTION });
        const actual = await saved.text();
        if (url === `${root}smart-playlists.json`) check(actual === body);
        else if (actual !== body)
          check(
            isomorphic([...(await parseMusic(actual, url))], [...(await parseMusic(body, url))]),
          );
      }
      active();
      return response;
    };
    if (deletion.kind === "smart") {
      await destination(`${root}smart-playlists.json`);
      const store = smartStore(restoring, storageUrl);
      const current = await store.load();
      const prior = current.playlists.find((list) => list.id === deletion.data.id);
      if (prior && JSON.stringify(prior) !== JSON.stringify(deletion.data))
        throw new MusicWriteError(412, null);
      if (!prior) await store.save(current, [...current.playlists, deletion.data]);
    } else if (deletion.kind === "playlist") {
      await destination(documentUrl(storageUrl, deletion.data.playlist.id));
      await restorePlaylist(restoring, storageUrl, deletion.data);
    } else {
      const docs = new Set([
        ...deletion.data.statements.map(({ url }) => url),
        ...deletion.data.places.map(({ id }) => documentUrl(storageUrl, id)),
      ]);
      for (const url of docs) await destination(url);
      for (const [i, copy] of data.copies.entries()) {
        const url = filesRoot(storageUrl) + copy.name;
        const there = await destination(url);
        if (there?.etag === copy.original) {
          await needed([url]);
          // A cleanup that already held the lock may have finished in the meantime.
          if ((await head(storage, url))?.etag === copy.original) {
            restoredFiles.set(url, copy.original);
            continue;
          }
        }
        const source = binary(item.id, i);
        await prove(storage, source, true);
        const saved = await storage.read(source, {
          maxBytes: MAX_FILE,
          revalidate: true,
        });
        const bytes = await saved.blob();
        check(saved.etag === copy.etag);
        active();
        await createMusicBinary(restoring, storageUrl, url, bytes, copy.type, needed);
      }
      active();
      await restoreTracks(restoring, storageUrl, deletion.data);
      // Another device may finish a pending removal while the descriptions
      // are being put back. Keep the backup if the published song lost a file.
      await mapConcurrent([...restoredFiles], async ([url, version]) => {
        if ((await fileVersion(storage, url)) !== version) throw new MusicWriteError(412, null);
      });
    }
    return retire(storage, item, data).then(
      () => true,
      () => false,
    );
  }
  /** Lookup is deliberately limited to Music's timestamped records. Never follow a nested listing. */
  async function list(expireOnly = false) {
    const storage = await client();
    const items: TrashItem[] = [];
    let incomplete = false;
    if (!(await open(storage, false))) return { items, incomplete };
    const records = new Set<string>();
    const oldCopies: string[] = [];
    for await (const entry of storage.listAll(folder, { revalidate: true })) {
      if (!entry.url.startsWith(folder)) continue;
      const name = entry.url.slice(folder.length);
      const id = name.slice(0, 50);
      if (!ID.test(id)) continue;
      if (name === `${id}.json`) records.add(id);
      else if (/^-\d+\.bin$/u.test(name.slice(id.length)) && Date.now() - when(id) >= KEEP_MS)
        oldCopies.push(entry.url);
    }
    for (const id of records) {
      const expired = Date.now() - when(id) >= KEEP_MS;
      if (expireOnly && !expired) continue;
      try {
        const { item, data } = await read(storage, id);
        if (expired || data.restored) {
          // Preserve the recorded validators until every copy has gone.
          // A replaced file must not become an orphan swept by its new ETag.
          await clearCopies(storage, id, data.copies);
          await remove(storage, file(id), item.etag);
        } else items.push(item);
      } catch (error) {
        if (!absent(error)) incomplete = true;
      }
    }
    for (const url of oldCopies) {
      const id = url.slice(folder.length, folder.length + 50);
      if (records.has(id)) continue;
      try {
        // A stale listing may have missed the record that owns this file.
        if (await head(storage, file(id))) continue;
        const stale = await head(storage, url);
        if (stale) await remove(storage, url, tag(stale.etag));
      } catch {
        incomplete = true;
      }
    }
    return { items: items.sort((a, b) => b.at - a.at), incomplete };
  }
  /** A legacy queue entry may have lost the validators from its Trash record.
   * Older imports predate Trash. Only audio names identify their own bytes,
   * never the artwork or lyrics that happen to share their stem. */
  async function finishBatch(
    entries: readonly Pick<DeletedFiles, "id" | "files" | "versions">[],
    warn: (urls: string[]) => void,
  ) {
    const pinned: Record<string, string> = {};
    const receipts = new Map<string, PendingReceipt>();
    const targets = new Set(entries.flatMap(({ files }) => files));
    let opened: Promise<StorageClient> | undefined;
    for (const { id, files, versions = {} } of entries) {
      if (!files.length) continue;
      const archived = ID.test(id);
      const missing = [];
      for (const url of files) {
        // A song saved to Trash needs its own backup even with a local
        // validator. An import or a replaced cover has no Trash entry.
        const known = versions[url];
        if (!archived && isStrongEtag(known)) pinned[url] = known;
        else missing.push(url);
      }
      if (!missing.length) continue;
      try {
        active();
        const storage = await (opened ??= client());
        const saved = archived ? await read(storage, id) : undefined;
        const copies = new Map(saved?.data.copies.map((copy, index) => [copy.name, { copy, index }]));
        const checked = new Set<string>();
        for (const url of missing) {
          try {
            const name = fileName(storageUrl, url);
            if (saved) {
              const current = await fileVersion(storage, url);
              if (!current) {
                targets.delete(url);
                continue;
              }
              check(!saved.data.restored && (!versions[url] || versions[url] === current));
              const source = copies.get(name);
              check(source?.copy.original === current);
              await prove(storage, binary(id, source.index), true);
              checked.add(url);
              pinned[url] = current;
            } else {
              check(/^[a-f0-9]{32}\.\w+$/.test(name) && audioType(name, ""));
              const current = await storage.read(url, { revalidate: true, maxBytes: MAX_FILE });
              if (!isStrongEtag(current.etag)) await current.body?.cancel();
              const version = tag(current.etag);
              const hash = sha256.create();
              check(current.body);
              for await (const bytes of binaryChunks(current.body)) hash.update(bytes);
              check(bytesToHex(hash.digest()).slice(0, 32) === name.slice(0, 32));
              pinned[url] = version;
            }
          } catch (error) {
            if (absent(error) && !(await head(storage, url))) targets.delete(url);
          }
        }
        if (saved && checked.size) receipts.set(id, { etag: saved.item.etag, files: checked });
      } catch {
        // No usable receipt. Missing versions remain pending.
      }
    }
    active();
    const kept = new Set<string>();
    const left = await deleteUnused(
      fetch,
      storageUrl,
      [...targets],
      pinned,
      (url) => kept.add(url),
      { webId, library, trash, receipts, ...(session.active && { active: session.active }) },
    );
    for (const url of left) kept.add(url);
    if (kept.size) warn([...kept]);
    return left;
  }
  function finishPending(
    id: string,
    files: readonly string[],
    versions: Readonly<Record<string, string>>,
    warn: (urls: string[]) => void,
  ) {
    return finishBatch([{ id, files, versions }], warn);
  }
  return {
    save: (deletion: Deletion) => usingMusicFiles(storageUrl, () => save(deletion)),
    restore: (item: TrashItem) => usingMusicFiles(storageUrl, () => restore(item)),
    list,
    finishBatch,
    finishPending,
  };
}
