// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Writes a save with the same package, folder and Type Index entry as the Suite app that shows
 * it: Bookmarks and Recipes through their packages, events through the Suite's own calendar
 * repository. Nothing is overwritten: every write is create-only, and undo deletes only the
 * version this save made.
 */

import { checkOwnerOnlyAuto } from '@jeswr/pod-access';
import { buildBookmark, parseBookmark } from '@jeswr/solid-bookmark';
import { createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { openRecipeStore, parseRecipe, type RecipeData } from '@jeswr/solid-recipe';
import { buildEvent, type CalendarEvent } from '@jeswr/solid-scheduling/events';
import { createPodClient, type StorageClient, StorageError } from '@jeswr/storage-client';
import { encodeRef } from '@jeswr/suite-sdk/refs';
import { calendarIO } from '../../../../suite/src/apps/calendar/lib/model/io';
import {
  type CalendarAccount,
  calendarSlug,
  createCalendar,
  discoverCalendars,
  eventContainer,
} from '../../../../suite/src/apps/calendar/state/repository';
import {
  type CalendarInfo,
  calendarHref,
  PALETTE,
} from '../../../../suite/src/apps/calendar/state/view';
import { containerExists } from '../../../../suite/src/lib/existing-container';
import type { CalendarAudience, SavedBookmark, SaveItem, SaveKind } from '../../shared/save';
import { SUITE_URL } from '../../shared/suite';
import { savableAddress } from './address';
import { boundedRecipe, isDay, line, paragraphs } from './details';
import { SaveError } from './errors';
import type { SavePod } from './pod';
import { addressOf, methodOf } from './recent';

export const FIRST_CALENDAR = 'My calendar';
const MAX_ENTRIES = 2_000;
export const MAX_ENTRY_BYTES = 1_048_576;
const PARALLEL_READS = 6;
const AUDIENCE_TIMEOUT_MS = 8_000;
const MAX_FOLDERS = 10;

export interface SavedResource {
  readonly kind: SaveKind;
  readonly url: string;
  /** Null when the pod gave no version, so the save cannot be taken back safely. */
  readonly etag: string | null;
  readonly openUrl: string;
}
export interface ExistingSave {
  readonly url: string;
  readonly openUrl: string;
  readonly savedAt?: string;
}

/** Remembers which page each listed resource holds, so only new or changed ones are read. */
export interface SeenStore {
  get(folder: string): Promise<Record<string, Seen>>;
  set(folder: string, seen: Record<string, Seen>): Promise<void>;
}
/** The listing's version of a resource, the page it was saved from and when, and its tags. */
export type Seen = readonly [
  version: string,
  page: string | null,
  savedAt: string | null,
  tags?: readonly string[],
];

/** Durable settings for LWS pods, whose server chooses the bookmark folder's address. */
export interface CollectionSettings {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A single strong validator. A wildcard, list or weak validator cannot identify one version. */
export function strong(etag: string | null | undefined): string | null {
  return etag && /^"[!#-~\u0080-\u00ff]*"$/.test(etag) ? etag : null;
}

/** A server can omit the ETag on a write. Never offer to delete someone else's later edit. */
async function versionForUndo(
  storage: StorageClient,
  url: string,
  signal: AbortSignal,
  written: () => ReturnType<typeof buildBookmark>,
): Promise<string | null> {
  try {
    const { dataset, etag } = await storage.readRdf(url, {
      maxBytes: MAX_ENTRY_BYTES,
      revalidate: true,
      signal,
    });
    const expected = written();
    if (dataset.size === expected.size && [...expected].every((quad) => dataset.has(quad)))
      return strong(etag);
  } catch {
    // The save stands, but it cannot be taken back here.
  }
  return null;
}

export function splitTags(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const tags = value
    .slice(0, 8_000)
    .split(/[,\n]/)
    .map((tag) => line(tag.trim(), 60))
    .filter(Boolean);
  return [...new Set(tags)].sort().slice(0, 30);
}

/** Page suggestions are bounded on extraction. Never silently cut a person's own edits. */
export function checkLength(value: string, maximum: number, label: string): void {
  if (typeof value !== 'string') throw new SaveError('invalid');
  if (value.length > maximum && (value.length > maximum * 2 || [...value].length > maximum))
    throw new SaveError(
      'invalid',
      `${label} is too long. Use up to ${maximum.toLocaleString()} characters.`,
    );
}

export function checkTags(value: string): void {
  checkLength(value, 4_000, 'The list of tags');
  const tags = value
    .split(/[,\n]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (new Set(tags).size > 30) throw new SaveError('invalid', 'Use up to 30 tags.');
  for (const tag of tags) checkLength(tag, 60, 'A tag');
}

function checkFields(item: SaveItem): void {
  checkLength(item.title, 300, item.kind === 'bookmark' ? 'The title' : 'The name');
  checkLength(item.description, item.kind === 'event' ? 4_000 : 2_000, 'The description');
  if (item.kind === 'event') checkLength(item.location ?? '', 300, 'The location');
  else checkTags(item.tags);
  if (item.kind === 'bookmark') checkLength(item.note, 10_000, 'The note');
}

function address(value: unknown): string {
  const url = savableAddress(value);
  if (!url) throw new SaveError('invalid', 'Enter a full web address, starting with https://.');
  return url;
}

export async function client(pod: SavePod): Promise<StorageClient> {
  return (await createPodClient({ fetch: pod.fetch, storage: pod.storageUrl, signal: pod.signal }))
    .storage;
}

/** The same collection for new and edited bookmarks. Register it after the write. */
export function bookmarks(
  pod: SavePod,
  storage: StorageClient,
  settings: CollectionSettings,
  register = false,
) {
  return createBookmarkRepository({
    storage,
    fetch: pod.fetch,
    profile: pod.webId,
    collectionStorage: settings,
    ...(!register && storage.protocol === 'solid'
      ? { index: { register: async () => undefined } }
      : {}),
  });
}

const account = (pod: SavePod): CalendarAccount => ({
  webId: pod.webId,
  storageUrl: pod.storageUrl,
  fetch: pod.fetch,
  // A profile on another host is public; this fetch reads it without the token.
  publicFetch: pod.fetch,
});

/**
 * The person's calendars, in the order the Suite lists them, and whether some exist that could
 * not be read. Having none and not knowing are different answers: only the first may create one.
 */
export async function listCalendars(
  pod: SavePod,
): Promise<{ calendars: CalendarInfo[]; incomplete: boolean }> {
  const { calendars, warnings } = await discoverCalendars(account(pod));
  return { calendars, incomplete: warnings.length > 0 };
}

// A known group of readers cannot settle who else an unreadable rule would allow.
const AUDIENCES: readonly CalendarAudience[] = ['private', 'shared', 'public', 'unknown'];
const widest = (audiences: readonly CalendarAudience[]): CalendarAudience =>
  audiences.reduce((a, b) => (AUDIENCES.indexOf(b) > AUDIENCES.indexOf(a) ? b : a), 'private');

/** Who can use one existing resource, from its access rules. Not knowing is never `private`. */
async function audienceOf(
  storage: StorageClient,
  url: string,
  ownerWebId: string,
  signal: AbortSignal,
  forNewMember = false,
): Promise<CalendarAudience> {
  const access = await checkOwnerOnlyAuto({ storage, url, ownerWebId, signal, forNewMember });
  if (access.private) return 'private';
  return widest(
    access.reasons.map(({ reason, subject, modes }) => {
      if (reason !== 'non-owner') return 'unknown';
      const everyone = subject === 'public' || subject === 'authenticated';
      return everyone && modes.includes('read') ? 'public' : 'shared';
    }),
  );
}

/**
 * Who can see what goes in a calendar: the calendar itself and the folder its events are stored
 * in, or the nearest existing folder above when that one has not been made yet. Read from the
 * pod each time, so it also covers a calendar whose privacy an earlier worker could not confirm.
 */
export async function calendarAudience(
  pod: SavePod,
  calendar: CalendarInfo,
): Promise<CalendarAudience> {
  const signal = AbortSignal.any([pod.signal, AbortSignal.timeout(AUDIENCE_TIMEOUT_MS)]);
  try {
    const storage = await client({ ...pod, signal });
    if (storage.protocol !== 'solid') return 'unknown';
    // The form and the save each have their own fresh view of both sets of rules.
    pod.ahead?.(calendar.url);
    pod.ahead?.(calendar.container);
    let folder = calendar.container;
    for (let level = 0; level < MAX_FOLDERS && folder !== storage.root; level++) {
      const missing = await storage.head(folder, { revalidate: true, signal }).then(
        () => false,
        (error) => {
          if (error instanceof StorageError && error.code === 'not-found') return true;
          throw error;
        },
      );
      if (!missing) break;
      folder = new URL('../', folder).href;
    }
    // The folder's own policy can say nothing about what a new event inherits.
    return widest(
      await Promise.all([
        audienceOf(storage, calendar.url, pod.webId, signal),
        audienceOf(storage, folder, pod.webId, signal),
        audienceOf(storage, folder, pod.webId, signal, true),
      ]),
    );
  } catch {
    pod.signal.throwIfAborted();
    return 'unknown';
  }
}

const folderOf = (storageUrl: string, kind: 'bookmark' | 'recipe') =>
  new URL(kind === 'recipe' ? 'recipes/' : 'bookmarks/', storageUrl).href;

/**
 * Read what a save will need while the person fills in the form. It only reads. An event's
 * calendars are read by the form itself.
 */
export async function prepareSave(pod: SavePod, kind: SaveKind): Promise<void> {
  if (kind === 'event') return;
  if ((await client(pod)).protocol !== 'solid') return;
  pod.ahead?.(folderOf(pod.storageUrl, kind), true);
  if (kind === 'recipe') pod.ahead?.(new URL('meal-plans/', pod.storageUrl).href, true);
}

/** The value two saves of the same page share. An event page can list more than one date. */
function pageKey(url: string, start?: string): string {
  return start === undefined ? url : `${url} ${start}`;
}
function eventStart(value: CalendarEvent['start']): string {
  return typeof value === 'string' ? value : value.toISOString();
}

async function readRecipe(storage: StorageClient, url: string, signal: AbortSignal) {
  const read = await storage.read(url, {
    accept: 'text/turtle',
    revalidate: true,
    maxBytes: MAX_ENTRY_BYTES,
    signal,
  });
  return parseRecipe(url, await read.text(), read.contentType ?? 'text/turtle');
}

/** Read what a listed resource holds with the package that owns the format. */
async function describe(
  storage: StorageClient,
  kind: SaveKind,
  url: string,
  events: ReturnType<typeof calendarIO>,
  signal: AbortSignal,
): Promise<readonly [string | null, string | null, (readonly string[])?]> {
  if (kind === 'event') {
    const item = await events.loadEvent(url);
    return [item?.data.uid ? pageKey(item.data.uid, eventStart(item.data.start)) : null, null];
  }
  if (kind === 'recipe') {
    const recipe = await readRecipe(storage, url, signal);
    return [recipe?.url ?? null, recipe?.created?.toISOString() ?? null];
  }
  const { dataset } = await storage.readRdf(url, { maxBytes: MAX_ENTRY_BYTES, signal });
  const bookmark = parseBookmark(url, dataset);
  // Bounded like the tags of a new save, because these are remembered.
  const tags = (bookmark?.tags ?? [])
    .slice(0, 30)
    .map((tag) => line(tag, 60))
    .filter((tag) => tag && !tag.includes(','));
  return [savableAddress(bookmark?.url), bookmark?.created?.toISOString() ?? null, tags];
}

/**
 * Whether this page is already saved: null when it is not, undefined when that could not be
 * established. What was read is remembered even when the time runs out, so asking again goes on
 * from there and a large library gets its answer in the end.
 */
export async function findSaved(
  pod: SavePod,
  request: { kind: SaveKind; url: string; start?: string },
  seenStore: SeenStore,
  calendars: readonly CalendarInfo[] = [],
): Promise<ExistingSave | null | undefined> {
  const storage = await client(pod);
  // An LWS server chooses its folders' addresses, so there is no folder to list by name.
  if (storage.protocol !== 'solid') return undefined;
  const { kind } = request;
  const wanted =
    kind === 'event'
      ? pageKey(request.url, eventStart(eventInstant(request.start ?? '')))
      : request.url;
  const folders =
    kind === 'event'
      ? calendars.map((calendar) => calendar.container)
      : [folderOf(storage.root, kind)];
  const events = calendarIO(pod.fetch, pod.storageUrl);
  const found = (seen: Record<string, Seen>): ExistingSave | undefined => {
    const match = Object.entries(seen).find(([, [, page]]) => page === wanted);
    if (!match) return undefined;
    const [url, [, , savedAt]] = match;
    return { url, openUrl: openUrl(kind, url, request.start), ...(savedAt ? { savedAt } : {}) };
  };
  let complete = true;
  for (const folder of folders) {
    const known = await seenStore.get(folder);
    const now: Record<string, Seen> = {};
    const unread: { url: string; version: string }[] = [];
    let count = 0;
    try {
      for await (const entry of storage.listAll(folder, {
        maxBytes: 4_000_000,
        revalidate: true,
        signal: pod.signal,
      })) {
        if (entry.kind === 'container') continue;
        if (++count > MAX_ENTRIES) {
          complete = false;
          continue;
        }
        const version = entry.modified ? `${+entry.modified}:${entry.size ?? ''}` : '';
        const previous = known[entry.url];
        if (version && previous?.[0] === version) now[entry.url] = previous;
        else unread.push({ url: entry.url, version });
      }
    } catch (error) {
      if (error instanceof StorageError && error.code === 'not-found') continue;
      throw error;
    }
    const match = found(now);
    if (match) return match;
    const queue = unread.values();
    const reads = Promise.all(
      Array.from({ length: PARALLEL_READS }, async () => {
        for (const { url, version } of queue) {
          pod.signal.throwIfAborted();
          try {
            now[url] = [version, ...(await describe(storage, kind, url, events, pod.signal))];
          } catch (error) {
            if (error instanceof StorageError && error.code === 'rate-limited') throw error;
            // Often a file that isn't a bookmark, recipe or event, but it might be this page.
            complete = false;
          }
        }
      }),
    );
    try {
      await reads;
    } finally {
      // The listing is complete here, so entries it no longer names are dropped.
      await seenStore.set(folder, { ...now });
    }
    const read = found(now);
    if (read) return read;
  }
  return complete ? null : undefined;
}

/** Where the Suite shows one saved item. Bookmarks has a page for the whole list only. */
function openUrl(kind: SaveKind, url: string, start?: string): string {
  // The same addresses as the Suite's `appItemPage` and the Calendar's `selectionHref`.
  if (kind === 'recipe') return `${SUITE_URL}/recipes?recipe=${encodeRef(url)}`;
  if (kind === 'event')
    return `${SUITE_URL}${start ? `${calendarHref('day', start.slice(0, 10))}&event=${encodeRef(url)}` : '/calendar'}`;
  return `${SUITE_URL}/bookmarks`;
}

/** The form's local date or time as the calendar stores it: a civil date or an instant. */
function eventInstant(value: string): string | Date {
  if (isDay(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) && isDay(value.slice(0, 10))) {
    const date = new Date(value);
    if (
      date.getHours() === Number(value.slice(11, 13)) &&
      date.getMinutes() === Number(value.slice(14))
    )
      return date;
  }
  throw new SaveError('invalid', 'Choose when the event starts.');
}
function dayAfter(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Check the form's event and turn it into the calendar's model. */
export function calendarEvent(item: Extract<SaveItem, { kind: 'event' }>): CalendarEvent {
  const url = address(item.url);
  const name = line(item.title, 300);
  if (!name) throw new SaveError('invalid', 'Give the event a name.');
  const start = eventInstant(String(item.start ?? ''));
  const allDay = typeof start === 'string';
  if (allDay !== (item.allDay === true))
    throw new SaveError('invalid', 'Choose when the event starts.');
  let end: string | Date | undefined;
  if (item.end) {
    end = eventInstant(String(item.end));
    if (typeof end !== typeof start || end < start)
      throw new SaveError('invalid', 'The event has to end after it starts.');
    // The form names the last day; the calendar stores the day after it.
    if (typeof end === 'string') end = dayAfter(end);
    else if (+end === +(start as Date)) end = undefined;
  } else if (allDay) end = dayAfter(start);
  const description = paragraphs(item.description, 4_000);
  return {
    name,
    start,
    end,
    ...(allDay ? {} : { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    location: line(item.location, 300) || undefined,
    description: description ? `${description}\n\n${url}` : url,
    uid: url,
  };
}

function bookmarkData(item: Extract<SaveItem, { kind: 'bookmark' }>) {
  const url = address(item.url);
  return {
    url,
    title: line(item.title, 300) || new URL(url).host,
    description: paragraphs(item.description, 2_000),
    notes: paragraphs(item.note, 10_000),
    tags: splitTags(item.tags),
  };
}

async function saveBookmark(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'bookmark' }>,
  settings: CollectionSettings,
): Promise<SavedResource> {
  const data = bookmarkData(item);
  const storage = await client(pod);
  if (storage.protocol === 'solid') pod.ahead?.(folderOf(pod.storageUrl, 'bookmark'), true);
  const saved = await bookmarks(pod, storage, settings).create(data);
  const etag =
    strong(saved.etag) ??
    (await versionForUndo(storage, saved.url, pod.signal, () =>
      buildBookmark(saved.url, saved.data),
    ));
  return { kind: 'bookmark', url: saved.url, etag, openUrl: openUrl('bookmark', saved.url) };
}

function checkedRecipe(item: Extract<SaveItem, { kind: 'recipe' }>) {
  try {
    return boundedRecipe({ ...item.recipe, name: item.title });
  } catch {
    throw new SaveError('invalid', 'Give the recipe a name.');
  }
}

/** What can be said about a save without asking the pod. */
export function checkItem(item: SaveItem): void {
  checkFields(item);
  address(item.url);
  if (item.kind === 'recipe') checkedRecipe(item);
  else if (item.kind === 'event') calendarEvent(item);
  else if (item.kind !== 'bookmark') throw new SaveError('invalid');
}

function recipeData(item: Extract<SaveItem, { kind: 'recipe' }>): RecipeData {
  const url = address(item.url);
  const recipe = checkedRecipe(item);
  const now = new Date();
  return {
    ...recipe,
    ingredients: [...recipe.ingredients],
    instructions: [...recipe.instructions],
    keywords: splitTags(item.tags),
    description: paragraphs(item.description, 2_000) || undefined,
    // The page it came from, never an address the page claims for itself.
    url,
    favourite: false,
    created: now,
    modified: now,
  };
}

async function saveRecipe(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'recipe' }>,
): Promise<SavedResource> {
  const data = recipeData(item);
  const solid = (await client(pod)).protocol === 'solid';
  const folders = ['recipes/', 'meal-plans/'].map((name) => new URL(name, pod.storageUrl).href);
  // The store doesn't take back an empty file it made in a folder others can read, so unlike for
  // a bookmark nothing is made until the folder has been read again.
  if (solid) for (const folder of folders) pod.ahead?.(folder);
  const profile = pod.webId.split('#')[0];
  const profileFolder = new URL('./', profile).href;
  const store = await openRecipeStore({
    // The Type Index is found through the profile; `registerSaved` does that after the save.
    fetch: async (input, init) => {
      const url = addressOf(input);
      const read = ['GET', 'HEAD', 'OPTIONS'].includes(methodOf(input, init));
      // The WebID document or its parent can itself be a folder the recipe
      // store must inspect for storage discovery and access checks.
      const forIndex =
        (url === profile || url === profileFolder) &&
        url !== pod.storageUrl &&
        !folders.includes(url);
      if (solid && (read ? forIndex : !folders.some((folder) => url.startsWith(folder))))
        throw new TypeError('After the save');
      return pod.fetch(input, init);
    },
    storageUrl: pod.storageUrl,
    webId: pod.webId,
    deferRegistration: true,
  });
  const saved = await store.create(data);
  return {
    kind: 'recipe',
    url: saved.url,
    etag: strong(saved.etag),
    openUrl: openUrl('recipe', saved.url),
  };
}

/**
 * Make the person's first calendar as the Suite does. The Suite's check also asks for the pod's
 * root to be private before it will create the `calendar/` folder, and most pods let anyone
 * read their root listing. So the empty folder is made first; the Suite then checks that
 * folder's own access, and nothing is stored in it unless only the person can see it.
 */
async function createFirstCalendar(pod: SavePod): Promise<string> {
  const storage = await client(pod);
  const folder = new URL('calendar/', storage.root).href;
  let created = false;
  if (storage.protocol === 'solid') {
    try {
      await storage.create(storage.root, null, { exactUrl: folder, kind: 'container' });
      created = true;
    } catch (error) {
      // It exists already; making the calendar below still checks who can read it.
      if (!(error instanceof StorageError && containerExists({ status: error.status ?? 0 })))
        throw error;
    }
  }
  try {
    pod.ahead?.(new URL(`${calendarSlug(FIRST_CALENDAR)}.ttl`, folder).href);
    return await createCalendar(account(pod), FIRST_CALENDAR, PALETTE[0]);
  } catch (error) {
    if (created) {
      // Take back only our own folder, and only while it is still empty.
      const listing = await storage.list(folder).catch(() => undefined);
      if (listing?.etag && strong(listing.etag) && listing.items.length === 0)
        await storage.delete(folder, { ifMatch: listing.etag }).catch(() => {});
    }
    throw error;
  }
}

const AUDIENCE_CHANGED =
  'More people may be able to see this calendar than before. Check it, then save again.';

async function saveEvent(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'event' }>,
): Promise<SavedResource> {
  const data = calendarEvent(item);
  // Only the list that identifies an existing choice may come from the form.
  // Before making a first calendar, check again that the pod still has none.
  if (!item.calendarUrl) pod.ahead?.(new URL('calendar/', pod.storageUrl).href);
  const { calendars, incomplete } = await listCalendars(pod);
  let calendar: Pick<CalendarInfo, 'url' | 'container'> | undefined;
  if (item.calendarUrl) {
    const chosen = calendars.find(({ url }) => url === item.calendarUrl);
    if (!chosen && incomplete) throw new SaveError('calendars');
    if (chosen) {
      const audience = await calendarAudience(pod, chosen);
      if (audience === 'unknown')
        throw new SaveError('calendars', 'We couldn’t check who can see this calendar. Try again.');
      // More people than the person was told about, or than they could be told about.
      const shown = item.audience === 'unknown' ? 'private' : (item.audience ?? 'private');
      if (widest([shown, audience]) !== shown) throw new SaveError('invalid', AUDIENCE_CHANGED);
      calendar = chosen;
    }
  } else if (calendars.length === 0) {
    if (incomplete) throw new SaveError('calendars');
    // Made private, and checked, by the Suite's own code.
    const url = await createFirstCalendar(pod);
    calendar = { url, container: eventContainer(url) };
  }
  // Never pick one of several for the person.
  if (!calendar) throw new SaveError('invalid', 'Choose a calendar.');
  const io = calendarIO(pod.fetch, pod.storageUrl);
  const url = new URL(`${crypto.randomUUID()}.ttl`, calendar.container).href;
  const event = { ...data, inCalendar: `${calendar.url}#it` };
  const etag =
    strong(await io.saveEvent(url, event, { create: true })) ??
    (await versionForUndo(await client(pod), url, pod.signal, () => buildEvent(url, event)));
  return { kind: 'event', url, etag, openUrl: openUrl('event', url, item.start) };
}

/**
 * Both repositories reserve a file by POST, read it and fill it with If-Match. A
 * wildcard is an unconditional write in the storage client. Stop before handing
 * an unusable version to either the fill or its empty-file cleanup. A missing
 * version after a completed PUT only affects Undo.
 */
function forReservation(pod: SavePod): SavePod {
  let reservation: { url: string; version: string | null; attempted: boolean } | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = methodOf(input, init);
    const url = addressOf(input);
    const file = reservation?.url === url ? reservation : undefined;
    if (file && (method === 'PUT' || method === 'DELETE')) {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      // A failed fill can trigger a second read. A different empty file still belongs to someone else.
      if (!file.version || headers.get('if-match') !== file.version) throw new SaveError('version');
      if (method === 'PUT') file.attempted = true;
    }
    const response = await pod.fetch(input, init);
    if (method === 'POST' && response.ok) {
      const location = response.headers.get('location');
      if (location && URL.canParse(location, url))
        reservation = {
          url: addressOf(new URL(location, url)),
          version: strong(response.headers.get('etag')),
          attempted: false,
        };
    }
    if (file && !file.attempted && method === 'GET' && response.status === 200) {
      const version = strong(response.headers.get('etag'));
      if (!version || (file.version && file.version !== version)) {
        void response.body?.cancel().catch(() => {});
        throw new SaveError('version');
      }
      file.version = version;
    }
    return response;
  };
  return { ...pod, fetch };
}

export async function saveItem(
  pod: SavePod,
  item: SaveItem,
  settings: CollectionSettings,
): Promise<SavedResource> {
  checkFields(item);
  switch (item.kind) {
    case 'bookmark':
      return saveBookmark(forReservation(pod), item, settings);
    case 'recipe':
      return saveRecipe(forReservation(pod), item);
    case 'event':
      return saveEvent(pod, item);
    default:
      throw new SaveError('invalid');
  }
}

/** After losing a write's reply, a page address alone cannot settle what happened to the edits. */
export async function matchesSave(
  pod: SavePod,
  item: SaveItem,
  file: string,
  bookmark?: SavedBookmark,
  calendars?: readonly CalendarInfo[],
): Promise<boolean> {
  const tags = (values: readonly string[] = []) => JSON.stringify([...values].sort());
  if (item.kind === 'bookmark') {
    const sent = bookmarkData(item);
    // readBookmark already checked the page address against this version.
    return (
      !!bookmark &&
      bookmark.title === sent.title &&
      bookmark.description === sent.description &&
      bookmark.note === sent.notes &&
      tags(bookmark.tags) === tags(sent.tags)
    );
  }
  if (item.kind === 'recipe') {
    const sent = recipeData(item);
    const current = await readRecipe(await client(pod), file, pod.signal);
    return (
      !!current &&
      current.url === sent.url &&
      current.name === sent.name &&
      current.description === sent.description &&
      tags(current.keywords) === tags(sent.keywords) &&
      JSON.stringify(current.ingredients) === JSON.stringify(sent.ingredients) &&
      JSON.stringify(current.instructions) === JSON.stringify(sent.instructions)
    );
  }
  const sent = calendarEvent(item);
  const current = (await calendarIO(pod.fetch, pod.storageUrl).loadEvent(file))?.data;
  const calendar = calendars?.find(({ url }) => current?.inCalendar === `${url}#it`);
  return (
    !!current &&
    !!calendar &&
    (item.calendarUrl ? calendar.url === item.calendarUrl : calendar.title === FIRST_CALENDAR) &&
    current.name === sent.name &&
    current.uid === sent.uid &&
    eventStart(current.start) === eventStart(sent.start) &&
    (current.end && eventStart(current.end)) === (sent.end && eventStart(sent.end)) &&
    current.location === sent.location &&
    current.description === sent.description
  );
}

/**
 * List the folder a save went to in the person's Type Index, which only helps other apps find
 * it. The packages check that the index is private first. A failure leaves the save as it is,
 * and the next save of the same kind tries again. An event's calendar is listed when it is made.
 */
export async function registerSaved(
  pod: SavePod,
  kind: SaveKind,
  settings: CollectionSettings,
): Promise<void> {
  if (kind === 'event') return;
  const storage = await client(pod);
  if (storage.protocol !== 'solid') return;
  const { fetch, webId, storageUrl } = pod;
  if (kind === 'recipe') await openRecipeStore({ fetch, storageUrl, webId });
  else await bookmarks(pod, storage, settings, true).initialize();
}

/** Deletion and Undo both need to know whether that exact file is gone. */
export async function removeVersion(
  storage: StorageClient,
  url: string,
  etag: string,
  signal: AbortSignal,
): Promise<void> {
  if (!strong(etag)) throw new SaveError('changed');
  await storage.delete(url, { ifMatch: etag, signal });
  try {
    await storage.head(url, { revalidate: true, signal });
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not-found') return;
  }
  throw new SaveError('unconfirmed');
}

/** Take a save back, only while the pod still holds the version this save made. */
export async function undoSave(pod: SavePod, url: string, etag: string): Promise<void> {
  if (!strong(etag)) throw new SaveError('changed');
  await removeVersion(await client(pod), url, etag, pod.signal);
}
