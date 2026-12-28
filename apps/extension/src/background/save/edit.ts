// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Changes to a bookmark that is already in the pod: every write names the version the form
 * showed, only the fields the person changed are written, and everything else in the document
 * stays as it is.
 */
import { checkOwnerOnlyAuto } from '@jeswr/pod-access';
import { parseBookmark, parseBookmarkTtl } from '@jeswr/solid-bookmark';
import {
  type BookmarkPatch,
  BookmarkPrivacyError,
  type StoredBookmark,
} from '@jeswr/solid-bookmark/pod';
import { isAuxiliaryResource, type StorageClient, StorageError } from '@jeswr/storage-client';
import type { BookmarkChanges, SavedBookmark } from '../../shared/save';
import { safeTargetUrl } from '../core/class-path';
import { savableAddress } from './address';
import { line, paragraphs } from './details';
import { SaveError } from './errors';
import {
  bookmarks,
  type CollectionSettings,
  checkLength,
  checkTags,
  client,
  MAX_ENTRY_BYTES,
  removeVersion,
  type Seen,
  splitTags,
  strong,
} from './library';
import type { SavePod } from './pod';

/** Edited text is refused above this, never cut: the rest of it is the person's own. */
const MAX_TEXT = 100_000;
/** The largest document kept for Undo. Nothing is removed without a copy. */
const MAX_KEPT_CHARACTERS = 200_000;
const MAX_KNOWN_TAGS = 200;

/** The tags of every bookmark read so far, most used first. */
export function knownTags(seen: Record<string, Seen>): string[] {
  const uses = new Map<string, number>();
  for (const [, , , tags] of Object.values(seen))
    for (const tag of tags ?? []) uses.set(tag, (uses.get(tag) ?? 0) + 1);
  return [...uses]
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .slice(0, MAX_KNOWN_TAGS)
    .map(([tag]) => tag);
}

const bookmarkFolder = (root: string): string => new URL('bookmarks/', root).href;

/** One of the person's own bookmark files, from an address that came in a message. */
function bookmarkFile(storage: StorageClient, value: unknown): string {
  const folder = bookmarkFolder(storage.root);
  if (
    storage.protocol === 'solid' &&
    typeof value === 'string' &&
    value.startsWith(folder) &&
    /^[^/?#]+$/.test(value.slice(folder.length)) &&
    safeTargetUrl(value)?.href === value &&
    !isAuxiliaryResource(value)
  )
    return value;
  throw new SaveError('invalid');
}

function readFailed(error: unknown): never {
  if (error instanceof StorageError && error.code === 'not-found') throw new SaveError('gone');
  throw error;
}

async function readStored(
  storage: StorageClient,
  url: string,
  signal: AbortSignal,
): Promise<StoredBookmark> {
  const { dataset, etag } = await storage
    .readRdf(url, { maxBytes: MAX_ENTRY_BYTES, revalidate: true, signal })
    .catch(readFailed);
  const data = parseBookmark(url, dataset);
  if (!data) throw new SaveError('gone');
  return { url, etag, data };
}

/** What the form shows of a stored bookmark; undefined when the pod gives no version to edit. */
export async function readBookmark(
  pod: SavePod,
  url: string,
  page?: string,
): Promise<SavedBookmark | undefined> {
  const storage = await client(pod);
  const { etag, data } = await readStored(storage, bookmarkFile(storage, url), pod.signal);
  if (page && savableAddress(data.url) !== page) throw new SaveError('changed');
  if (!etag || !strong(etag)) return undefined;
  return {
    url,
    etag,
    title: data.title ?? '',
    description: data.description ?? '',
    note: data.notes ?? '',
    tags: data.tags ?? [],
  };
}

/** The form's tags. One that holds a comma of its own stays whole while it is still there. */
export function editedTags(value: string, stored: readonly string[]): string[] {
  let rest = value;
  const kept: string[] = [];
  for (const tag of stored)
    if ((/[,\n]/.test(tag) || line(tag, 60) !== tag) && rest.includes(tag)) {
      kept.push(tag);
      rest = rest.replace(tag, () => ',');
    }
  checkTags(rest);
  return [...new Set([...kept, ...splitTags(rest)])].sort();
}

function patchOf(changes: BookmarkChanges, stored: StoredBookmark['data']): BookmarkPatch {
  const text = (value: unknown): string | undefined => {
    if (typeof value !== 'string' || value.length > MAX_TEXT)
      throw new SaveError('invalid', 'That text is too long to save.');
    return paragraphs(value, MAX_TEXT) || undefined;
  };
  const patch: BookmarkPatch = {};
  if (changes.title !== undefined) {
    checkLength(changes.title, 300, 'The title');
    patch.title = line(changes.title, 300) || new URL(stored.url).host;
  }
  if (changes.description !== undefined) patch.description = text(changes.description);
  if (changes.note !== undefined) patch.notes = text(changes.note);
  if (changes.tags !== undefined)
    patch.tags = editedTags(text(changes.tags) ?? '', stored.tags ?? []);
  return patch;
}

/** The bookmark, only while it is still the version the form showed. */
async function sameVersion(
  storage: StorageClient,
  url: string,
  etag: string,
  signal: AbortSignal,
): Promise<StoredBookmark> {
  const stored = await readStored(storage, url, signal);
  if (!strong(etag) || stored.etag !== etag) throw new SaveError('changed');
  return stored;
}

export async function updateBookmark(
  pod: SavePod,
  target: { readonly url: string; readonly etag: string },
  changes: BookmarkChanges,
  settings: CollectionSettings,
): Promise<void> {
  const storage = await client(pod);
  const url = bookmarkFile(storage, target.url);
  pod.ahead?.(url);
  const stored = await sameVersion(storage, url, target.etag, pod.signal);
  const patch = patchOf(changes, stored.data);
  if (Object.keys(patch).length === 0) return;
  await bookmarks(pod, storage, settings).update(stored, patch);
}

/**
 * Remove a bookmark. `keep` is given its document first, so that it can be brought back even
 * when the answer to the removal is lost.
 */
export async function removeBookmark(
  pod: SavePod,
  target: { readonly url: string; readonly etag: string },
  keep: (document: string) => Promise<void>,
): Promise<void> {
  const storage = await client(pod);
  const url = bookmarkFile(storage, target.url);
  const read = await storage
    .read(url, {
      accept: 'text/turtle',
      maxBytes: MAX_ENTRY_BYTES,
      revalidate: true,
      signal: pod.signal,
    })
    .catch(readFailed);
  const document = await read.text();
  if (!strong(target.etag) || read.etag !== target.etag) throw new SaveError('changed');
  if (
    read.status !== 200 ||
    isAuxiliaryResource(url, read) ||
    document.length > MAX_KEPT_CHARACTERS ||
    !/^text\/turtle\b/i.test(read.contentType ?? '')
  )
    throw new SaveError('invalid', 'This bookmark can’t be kept for Undo, so it wasn’t removed.');
  if (!(await parseBookmarkTtl(url, document))) throw new SaveError('gone');
  await keep(document);
  pod.signal.throwIfAborted();
  await removeVersion(storage, url, target.etag, pod.signal);
}

/** Put a removed bookmark back at its own address, only where nothing has taken its place. */
export async function restoreBookmark(pod: SavePod, url: string, document: string): Promise<void> {
  const storage = await client(pod);
  const target = bookmarkFile(storage, url);
  const folder = bookmarkFolder(storage.root);
  const signal = pod.signal;
  const check = async (url: string) => {
    const access = await checkOwnerOnlyAuto({ storage, url, ownerWebId: pod.webId, signal });
    if (!access.private) throw new BookmarkPrivacyError();
  };
  await check(folder);
  const contentType = 'text/turtle';
  let version: string | null;
  try {
    // The pod may keep separate rules at this address even after a deletion.
    const made = await storage.create(folder, null, { exactUrl: target, contentType, signal });
    version = strong(made.etag);
  } catch (error) {
    if (
      error instanceof StorageError &&
      (error.code === 'conflict' || error.code === 'precondition-failed')
    )
      throw new SaveError(
        'invalid',
        'A file is already back at this address. Nothing was replaced.',
      );
    throw error;
  }
  const empty = async () => {
    const file = await storage.read(target, {
      accept: contentType,
      maxBytes: MAX_ENTRY_BYTES,
      revalidate: true,
      signal,
    });
    const etag = strong(file.etag);
    if (
      !etag ||
      (version && etag !== version) ||
      file.status !== 200 ||
      isAuxiliaryResource(target, file) ||
      (await file.bytes()).length !== 0
    )
      throw new SaveError('changed', 'The file changed before we could put your bookmark back.');
    return etag;
  };
  try {
    version = await empty();
    await check(target);
    await storage.write(target, document, { contentType, ifMatch: version, signal });
  } catch (error) {
    // The last write may have reached the pod. Only remove our unchanged, empty file.
    if (version)
      await empty()
        .then((ifMatch) => storage.delete(target, { ifMatch, signal }))
        .catch(() => {});
    throw error;
  }
}
