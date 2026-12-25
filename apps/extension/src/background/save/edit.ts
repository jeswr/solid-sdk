// AUTHORED-BY Claude Opus 5.6
/**
 * Changes to a bookmark that is already in the pod: every write names the version the form
 * showed, only the fields the person changed are written, and everything else in the document
 * stays as it is.
 */
import { checkOwnerOnlyAuto } from '@jeswr/pod-access';
import { parseBookmark } from '@jeswr/solid-bookmark';
import {
  type BookmarkPatch,
  BookmarkPrivacyError,
  createBookmarkRepository,
  type StoredBookmark,
} from '@jeswr/solid-bookmark/pod';
import { type StorageClient, StorageError } from '@jeswr/storage-client';
import type { BookmarkChanges, SavedBookmark } from '../../shared/save';
import { line, paragraphs } from './details';
import { SaveError } from './errors';
import { type CollectionSettings, client, MAX_ENTRY_BYTES, type Seen } from './library';
import type { SavePod } from './pod';

/** Edited text is refused above this, never cut: the rest of it is the person's own. */
const MAX_TEXT = 100_000;
/** What a removal keeps for Undo. A larger document can be removed, not brought back from here. */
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
    URL.canParse(value) &&
    new URL(value).href === value &&
    !/\.(?:acl|acr|meta)$/.test(value)
  )
    return value;
  throw new SaveError('invalid');
}

async function readStored(
  storage: StorageClient,
  url: string,
  signal: AbortSignal,
): Promise<StoredBookmark> {
  const { dataset, etag } = await storage
    .readRdf(url, { maxBytes: MAX_ENTRY_BYTES, revalidate: true, signal })
    .catch((error) => {
      throw error instanceof StorageError && error.code === 'not-found'
        ? new SaveError('gone')
        : error;
    });
  const data = parseBookmark(url, dataset);
  if (!data) throw new SaveError('gone');
  return { url, etag, data };
}

/** What the form shows of a stored bookmark; undefined when the pod gives no version to edit. */
export async function readBookmark(pod: SavePod, url: string): Promise<SavedBookmark | undefined> {
  const storage = await client(pod);
  const { etag, data } = await readStored(storage, bookmarkFile(storage, url), pod.signal);
  if (!etag) return undefined;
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
  const typed = rest
    .split(/[,\n]/)
    .map((tag) => line(tag, 60))
    .filter(Boolean);
  return [...new Set([...kept, ...typed])].sort().slice(0, Math.max(30, stored.length + 30));
}

function patchOf(changes: BookmarkChanges, stored: StoredBookmark['data']): BookmarkPatch {
  const text = (value: unknown): string | undefined => {
    if (typeof value !== 'string' || value.length > MAX_TEXT)
      throw new SaveError('invalid', 'That text is too long to save.');
    return paragraphs(value, MAX_TEXT) || undefined;
  };
  const patch: BookmarkPatch = {};
  if (changes.title !== undefined)
    patch.title = line(changes.title, 300) || new URL(stored.url).host;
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
  if (!etag || stored.etag !== etag) throw new SaveError('changed');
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
  const stored = await sameVersion(storage, url, target.etag, pod.signal);
  const patch = patchOf(changes, stored.data);
  if (Object.keys(patch).length === 0) return;
  await createBookmarkRepository({
    storage,
    fetch: pod.fetch,
    profile: pod.webId,
    collectionStorage: settings,
  }).update(stored, patch);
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
  await sameVersion(storage, url, target.etag, pod.signal);
  const read = await storage.read(url, {
    accept: 'text/turtle',
    maxBytes: MAX_ENTRY_BYTES,
    revalidate: true,
    signal: pod.signal,
  });
  const document = await read.text();
  // Were it a newer version, the removal below would be refused.
  if (document.length <= MAX_KEPT_CHARACTERS && /^text\/turtle\b/.test(read.contentType ?? ''))
    await keep(document);
  await storage.delete(url, { ifMatch: target.etag });
}

/** Put a removed bookmark back at its own address, only where nothing has taken its place. */
export async function restoreBookmark(pod: SavePod, url: string, document: string): Promise<void> {
  const storage = await client(pod);
  const target = bookmarkFile(storage, url);
  const folder = bookmarkFolder(storage.root);
  // The file's own access rules went with it, so its folder's now decide who can see it.
  const access = await checkOwnerOnlyAuto({
    storage,
    url: folder,
    ownerWebId: pod.webId,
    signal: pod.signal,
  });
  if (!access.private) throw new BookmarkPrivacyError();
  try {
    await storage.create(folder, document, { exactUrl: target, contentType: 'text/turtle' });
  } catch (error) {
    if (
      error instanceof StorageError &&
      (error.code === 'conflict' || error.code === 'precondition-failed')
    )
      throw new SaveError('invalid', 'This bookmark is already back in your pod.');
    throw error;
  }
}
