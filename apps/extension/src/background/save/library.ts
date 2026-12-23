// AUTHORED-BY Claude Opus 5.6
/**
 * Writes a save with the same package, folder and Type Index entry as the Suite app that shows
 * it: Bookmarks and Recipes through their packages, events through the Suite's own calendar
 * repository. Nothing is overwritten: every write is create-only, and undo deletes only the
 * version this save made.
 */
import { parseBookmark } from '@jeswr/solid-bookmark';
import { createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { openRecipeStore, parseRecipe, type RecipeData } from '@jeswr/solid-recipe';
import type { CalendarEvent } from '@jeswr/solid-scheduling/events';
import { createPodClient, type StorageClient, StorageError } from '@jeswr/storage-client';
import { calendarIO } from '../../../../suite/src/apps/calendar/lib/model/io';
import {
  type CalendarAccount,
  createCalendar,
  discoverCalendars,
} from '../../../../suite/src/apps/calendar/state/repository';
import {
  type CalendarInfo,
  calendarHref,
  PALETTE,
} from '../../../../suite/src/apps/calendar/state/view';
import type { SaveItem, SaveKind } from '../../shared/save';
import { SUITE_URL } from '../../shared/suite';
import { savableAddress } from './address';
import { boundedRecipe, isDay, line, paragraphs } from './details';
import { SaveError } from './errors';
import type { SavePod } from './pod';

export const FIRST_CALENDAR = 'My calendar';
const MAX_ENTRIES = 2_000;
const MAX_ENTRY_BYTES = 1_048_576;
const PARALLEL_READS = 6;

export interface SavedResource {
  readonly kind: SaveKind;
  readonly url: string;
  /** Null when the pod gave no version, so the save cannot be taken back safely. */
  readonly etag: string | null;
  readonly openUrl: string;
}
export interface ExistingSave {
  readonly openUrl: string;
  readonly savedAt?: string;
}

/** Remembers which page each listed resource holds, so only new or changed ones are read. */
export interface SeenStore {
  get(folder: string): Promise<Record<string, Seen>>;
  set(folder: string, seen: Record<string, Seen>): Promise<void>;
}
/** The listing's version of a resource, then the page it was saved from and when. */
export type Seen = readonly [version: string, page: string | null, savedAt: string | null];

/** Durable settings for LWS pods, whose server chooses the bookmark folder's address. */
export interface CollectionSettings {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function strong(etag: string | null | undefined): string | null {
  return etag && etag !== '*' && !etag.startsWith('W/') ? etag : null;
}

export function splitTags(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const tags = value
    .slice(0, 4_000)
    .split(/[,\n]/)
    .map((tag) => line(tag, 60))
    .filter(Boolean);
  return [...new Set(tags)].sort().slice(0, 30);
}

function address(value: unknown): string {
  const url = savableAddress(value);
  if (!url) throw new SaveError('invalid', 'Enter a full web address, starting with https://.');
  return url;
}

async function client(pod: SavePod): Promise<StorageClient> {
  return (await createPodClient({ fetch: pod.fetch, storage: pod.storageUrl, signal: pod.signal }))
    .storage;
}

const account = (pod: SavePod): CalendarAccount => ({
  webId: pod.webId,
  storageUrl: pod.storageUrl,
  fetch: pod.fetch,
  // A profile on another host is public; this fetch reads it without the token.
  publicFetch: pod.fetch,
});

/** The person's calendars, in the order the Suite lists them. */
export async function listCalendars(pod: SavePod): Promise<CalendarInfo[]> {
  return (await discoverCalendars(account(pod))).calendars;
}

/** The value two saves of the same page share. An event page can list more than one date. */
function pageKey(url: string, start?: string): string {
  return start === undefined ? url : `${url} ${start}`;
}
function eventStart(value: CalendarEvent['start']): string {
  return typeof value === 'string' ? value : value.toISOString();
}

/** Read what a listed resource holds with the package that owns the format. */
async function describe(
  storage: StorageClient,
  kind: SaveKind,
  url: string,
  events: ReturnType<typeof calendarIO>,
  signal: AbortSignal,
): Promise<readonly [string | null, string | null]> {
  if (kind === 'event') {
    const item = await events.loadEvent(url);
    return [item?.data.uid ? pageKey(item.data.uid, eventStart(item.data.start)) : null, null];
  }
  if (kind === 'recipe') {
    const read = await storage.read(url, {
      accept: 'text/turtle',
      maxBytes: MAX_ENTRY_BYTES,
      signal,
    });
    const recipe = await parseRecipe(url, await read.text(), read.contentType ?? 'text/turtle');
    return [recipe?.url ?? null, recipe?.created?.toISOString() ?? null];
  }
  const { dataset } = await storage.readRdf(url, { maxBytes: MAX_ENTRY_BYTES, signal });
  const bookmark = parseBookmark(url, dataset);
  return [savableAddress(bookmark?.url), bookmark?.created?.toISOString() ?? null];
}

/**
 * Whether this page is already saved. Returns undefined both when it is not and when the pod
 * gave no answer in time: a missed match only means a second copy, never a lost save.
 */
export async function findSaved(
  pod: SavePod,
  request: { kind: SaveKind; url: string; start?: string },
  seenStore: SeenStore,
  calendars: readonly CalendarInfo[] = [],
): Promise<ExistingSave | undefined> {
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
      : [new URL(kind === 'recipe' ? 'recipes/' : 'bookmarks/', storage.root).href];
  const events = calendarIO(pod.fetch, pod.storageUrl);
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
        if (entry.kind === 'container' || ++count > MAX_ENTRIES) continue;
        const version = entry.modified ? `${+entry.modified}:${entry.size ?? ''}` : '';
        const previous = known[entry.url];
        if (version && previous?.[0] === version) now[entry.url] = previous;
        else unread.push({ url: entry.url, version });
      }
    } catch (error) {
      if (error instanceof StorageError && error.code === 'not-found') continue;
      throw error;
    }
    const queue = unread.values();
    await Promise.all(
      Array.from({ length: PARALLEL_READS }, async () => {
        for (const { url, version } of queue) {
          pod.signal.throwIfAborted();
          try {
            const [page, savedAt] = await describe(storage, kind, url, events, pod.signal);
            now[url] = [version, page, savedAt];
          } catch (error) {
            // A file that isn't a bookmark, recipe or event can't be this page.
            if (error instanceof StorageError && error.code === 'rate-limited') throw error;
          }
        }
      }),
    );
    await seenStore.set(folder, now);
    const match = Object.values(now).find(([, page]) => page === wanted);
    if (match)
      return {
        openUrl: openUrl(kind, request.start),
        ...(match[2] ? { savedAt: match[2] } : {}),
      };
  }
  return undefined;
}

function openUrl(kind: SaveKind, start?: string): string {
  if (kind === 'recipe') return `${SUITE_URL}/recipes`;
  if (kind === 'event')
    return `${SUITE_URL}${start ? calendarHref('day', start.slice(0, 10)) : '/calendar'}`;
  return `${SUITE_URL}/bookmarks`;
}

/** The form's local date or time as the calendar stores it: a civil date or an instant. */
function eventInstant(value: string): string | Date {
  if (isDay(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) && isDay(value.slice(0, 10))) {
    const date = new Date(value);
    if (!Number.isNaN(+date)) return date;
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

async function saveBookmark(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'bookmark' }>,
  settings: CollectionSettings,
): Promise<SavedResource> {
  const url = address(item.url);
  const data = {
    url,
    title: line(item.title, 300) || new URL(url).host,
    description: paragraphs(item.description, 2_000),
    notes: paragraphs(item.note, 10_000),
    tags: splitTags(item.tags),
  };
  const storage = await client(pod);
  const repository = createBookmarkRepository({
    storage,
    fetch: pod.fetch,
    profile: pod.webId,
    collectionStorage: settings,
  });
  const saved = await repository.create(data);
  let etag = strong(saved.etag);
  if (!etag) {
    // Servers that return no version from a write give one on read. Trust it for undo only
    // when the resource still holds exactly what was just saved.
    try {
      const read = await storage.readRdf(saved.url, {
        maxBytes: MAX_ENTRY_BYTES,
        revalidate: true,
        signal: pod.signal,
      });
      if (JSON.stringify(parseBookmark(saved.url, read.dataset)) === JSON.stringify(saved.data))
        etag = strong(read.etag);
    } catch {
      // Saved, but it cannot be taken back from here.
    }
  }
  return { kind: 'bookmark', url: saved.url, etag, openUrl: openUrl('bookmark') };
}

async function saveRecipe(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'recipe' }>,
): Promise<SavedResource> {
  const url = address(item.url);
  let recipe: ReturnType<typeof boundedRecipe>;
  try {
    recipe = boundedRecipe({ ...item.recipe, name: item.title });
  } catch {
    throw new SaveError('invalid', 'Give the recipe a name.');
  }
  const now = new Date();
  const data: RecipeData = {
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
  const store = await openRecipeStore({
    fetch: pod.fetch,
    storageUrl: pod.storageUrl,
    webId: pod.webId,
  });
  const saved = await store.create(data);
  return {
    kind: 'recipe',
    url: saved.url,
    etag: strong(saved.etag),
    openUrl: openUrl('recipe'),
  };
}

/**
 * Make the person's first calendar as the Suite does. The Suite's check also asks for the pod's
 * root to be private before it will create the `calendar/` folder, and most pods let anyone
 * read their root listing. So the empty folder is made first; the Suite then checks that
 * folder's own access, and nothing is stored in it unless only the person can see it.
 */
async function createFirstCalendar(pod: SavePod): Promise<void> {
  const storage = await client(pod);
  const folder = new URL('calendar/', storage.root).href;
  let created = false;
  if (storage.protocol === 'solid') {
    try {
      await storage.create(storage.root, null, { exactUrl: folder, kind: 'container' });
      created = true;
    } catch (error) {
      // It exists already.
      if (!(error instanceof StorageError && error.code === 'precondition-failed')) throw error;
    }
  }
  try {
    await createCalendar(account(pod), FIRST_CALENDAR, PALETTE[0]);
  } catch (error) {
    if (created) {
      // Take back only our own folder, and only while it is still empty.
      const listing = await storage.list(folder).catch(() => undefined);
      if (listing?.etag && listing.items.length === 0)
        await storage.delete(folder, { ifMatch: listing.etag }).catch(() => {});
    }
    throw error;
  }
}

async function saveEvent(
  pod: SavePod,
  item: Extract<SaveItem, { kind: 'event' }>,
): Promise<SavedResource> {
  const data = calendarEvent(item);
  let calendars = await listCalendars(pod);
  if (!item.calendarUrl && calendars.length === 0) {
    await createFirstCalendar(pod);
    calendars = await listCalendars(pod);
  }
  const calendar = item.calendarUrl
    ? calendars.find(({ url }) => url === item.calendarUrl)
    : calendars.at(0);
  if (!calendar) throw new SaveError('invalid', 'Choose a calendar.');
  const io = calendarIO(pod.fetch, pod.storageUrl);
  const url = new URL(`${crypto.randomUUID()}.ttl`, calendar.container).href;
  let etag = strong(
    await io.saveEvent(url, { ...data, inCalendar: `${calendar.url}#it` }, { create: true }),
  );
  if (!etag) {
    const read = await io.loadEvent(url).catch(() => undefined);
    if (read?.data.uid === data.uid && read?.data.name === data.name) etag = strong(read?.etag);
  }
  return { kind: 'event', url, etag, openUrl: openUrl('event', item.start) };
}

export function saveItem(
  pod: SavePod,
  item: SaveItem,
  settings: CollectionSettings,
): Promise<SavedResource> {
  switch (item.kind) {
    case 'bookmark':
      return saveBookmark(pod, item, settings);
    case 'recipe':
      return saveRecipe(pod, item);
    case 'event':
      return saveEvent(pod, item);
    default:
      throw new SaveError('invalid');
  }
}

/** Take a save back, only while the pod still holds the version this save made. */
export async function undoSave(pod: SavePod, url: string, etag: string): Promise<void> {
  await (await client(pod)).delete(url, { ifMatch: etag });
}
