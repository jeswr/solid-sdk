// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { createPodScopedFetch, podScopedUrl, refuseRedirects } from "@jeswr/guarded-fetch";
import { createOwnerOnlyDestinationChecks } from "@jeswr/pod-access";
import { verifyPrivateDemoAccess } from "@jeswr/pod-access/roles";
import { createPodClient } from "@jeswr/storage-client";
import { termsEqual } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { containerExists } from "@/lib/existing-container";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import {
  ensureTypeRegistrations,
  ProfileTypeIndexAnchor,
  TypeIndexDataset,
} from "../../docs/lib/model/type-index";
import {
  CALENDAR_CLASS,
  type CalendarEvent,
  CalendarHttpError,
  calendarIO,
  type EventLimits,
} from "../lib/model";
import { type AddedCalendar, mergeAdded, readAdded } from "./added";
import { IMPORTED_EVENT_CLASS, importedEventsInRange, isImportFolder } from "./imported";
import { type CalendarInfo, calendarColour, type Occurrence } from "./view";

export interface CalendarAccount {
  webId: string;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  /** Pristine public transport, never an authenticated session fetch. */
  publicFetch?: typeof globalThis.fetch;
  /**
   * The trusted session's mode (`PodSession["mode"]`, set by shell code). Only "demo" may use
   * the demo pod's marker, never a real pod.
   */
  mode?: PodSession["mode"];
}
/** Owner-only verification before a write and confirmation of the stored version after it. */
export interface CalendarPrivacyChecks {
  verify(url: string): Promise<boolean>;
  confirm(url: string, version: { etag?: string }): Promise<boolean>;
}
/** Thrown, with a safe user-facing message, when a calendar cannot be proven owner-only. */
export class CalendarPrivacyError extends Error {
  constructor() {
    super(
      "Your pod could not confirm that this calendar would stay private, so it was not created.",
    );
    this.name = "CalendarPrivacyError";
  }
}
/**
 * Thrown when a calendar could not be proven private and the cleanup could not be confirmed
 * either, so something may remain in the pod. The message names no URL or policy.
 */
export class CalendarUnconfirmedError extends CalendarPrivacyError {
  constructor() {
    super();
    this.message =
      "Your pod could not confirm that this calendar is private, and it could not be removed. Check its sharing in your pod.";
    this.name = "CalendarUnconfirmedError";
  }
}
function privacyChecks(account: CalendarAccount): CalendarPrivacyChecks {
  if (account.mode === "demo") {
    const verify = (url: string) =>
      verifyPrivateDemoAccess({ ...account, mode: "demo" }, url, account.webId);
    return { verify, confirm: verify };
  }
  const checks = createOwnerOnlyDestinationChecks({
    podRoot: account.storageUrl,
    ownerWebId: account.webId,
    openStorage: async () =>
      (await createPodClient({ fetch: account.fetch, storage: account.storageUrl })).storage,
  });
  return { verify: checks.verifyPrivateDestination, confirm: checks.confirmPrivateWrite };
}
/** Whether a new event in the calendar would be the owner's alone. Not known counts as no. */
export async function isPrivateCalendar(
  account: CalendarAccount,
  calendar: Pick<CalendarInfo, "container">,
): Promise<boolean> {
  try {
    return await privacyChecks(account).verify(new URL("events.ttl", calendar.container).href);
  } catch {
    return false;
  }
}
/** Any refusal, rejection or unreadable policy fails closed. */
async function requirePrivate(prove: () => Promise<boolean>): Promise<void> {
  try {
    if (await prove()) return;
  } catch {
    // An unavailable access policy is a refusal too.
  }
  throw new CalendarPrivacyError();
}
// Capture before sign-in can patch the global. Foreign profile reads omit cookies and refuse redirects.
const publicFetch = globalThis.fetch.bind(globalThis);
export interface CalendarWarning {
  calendarUrl: string;
  title: string;
  error: unknown;
  /** None of the calendar's events could be loaded. */
  whole?: true;
}
export function calendarDocument(url: string): string {
  const parsed = new URL(url);
  parsed.hash = "";
  parsed.search = "";
  return parsed.href;
}
export function eventContainer(url: string): string {
  return `${calendarDocument(url).replace(/\.ttl$/, "")}/`;
}
export function calendarSlug(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) throw new TypeError("Enter a calendar name containing letters or numbers");
  return slug;
}
/** Public profile GETs are the only requests allowed outside storage. */
export function calendarFetch(account: CalendarAccount): typeof globalThis.fetch {
  const fetch = createPodScopedFetch(account.storageUrl, { fetch: account.fetch });
  const profileUrl = calendarDocument(account.webId);
  const profileFetch = refuseRedirects((input, init) =>
    (account.publicFetch ?? publicFetch)(input, { ...init, credentials: "omit" }),
  );
  return (input, init) => {
    const request = new Request(input, init);
    return request.method === "GET" &&
      calendarDocument(request.url) === profileUrl &&
      !podScopedUrl(account.storageUrl, profileUrl)
      ? profileFetch(profileUrl, init)
      : fetch(input, init);
  };
}
/** Calendar documents read at the same time. */
const READS_AT_ONCE = 12;
/** Start a read now; its failure is handled when its result is awaited, in the original order. */
function begin<T>(read: Promise<T>): Promise<T> {
  read.catch(() => {});
  return read;
}
export async function discoverCalendars(account: CalendarAccount): Promise<{
  calendars: CalendarInfo[];
  /** Folders that hold imported events (`discoverImports` reads them); no request is made here. */
  importFolders: string[];
  /** Other people's calendars on this person's list; none of them has been asked for anything. */
  added: AddedCalendar[];
  warnings: CalendarWarning[];
}> {
  const fetch = createPodScopedFetch(account.storageUrl, { fetch: account.fetch });
  const io = calendarIO(account.fetch, account.storageUrl);
  const profileUrl = calendarDocument(account.webId);
  const { dataset } = await fetchRdf(profileUrl, { fetch: calendarFetch(account) });
  // Only after the profile: nothing is asked with the session until the account is readable.
  const listed = begin(io.listResources(new URL("calendar/", account.storageUrl).href));
  const anchor = new ProfileTypeIndexAnchor(account.webId, dataset, DataFactory);
  const indexes = new Set(anchor.privateIndexes);
  const preferencesFiles = [...anchor.preferencesFiles].map((prefs) =>
    begin(fetchRdf(prefs, { fetch })),
  );
  for (const file of preferencesFiles) {
    const { dataset: preferences } = await file;
    for (const index of new ProfileTypeIndexAnchor(account.webId, preferences, DataFactory)
      .privateIndexes)
      indexes.add(index);
  }
  const urls = new Set<string>();
  const importFolders = new Set<string>();
  const added: AddedCalendar[] = [];
  for (const [index, read] of [...indexes].map(
    (index) => [index, begin(fetchRdf(index, { fetch }))] as const,
  )) {
    try {
      const { dataset: graph } = await read;
      added.push(...readAdded(graph, account.storageUrl, calendarDocument(index)));
      const registered = new TypeIndexDataset(graph, DataFactory).all();
      for (const { forClass, container } of registered)
        if (
          container &&
          termsEqual(forClass, IMPORTED_EVENT_CLASS) &&
          isImportFolder(account.storageUrl, container)
        )
          importFolders.add(container);
      const locations = registered
        .filter((location) => termsEqual(location.forClass, CALENDAR_CLASS))
        .map(({ instance, container }) => ({
          instance,
          members:
            container && podScopedUrl(account.storageUrl, container)
              ? begin(io.listResources(container))
              : undefined,
        }));
      for (const { instance, members } of locations) {
        if (instance && podScopedUrl(account.storageUrl, instance)) {
          urls.add(calendarDocument(instance));
        }
        if (members) for (const url of await members) urls.add(url);
      }
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    }
  }
  try {
    for (const url of await listed) {
      if (url.endsWith(".ttl")) {
        urls.add(url);
      }
    }
  } catch (error) {
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
  }
  const calendars: CalendarInfo[] = [];
  const warnings: CalendarWarning[] = [];
  const held = unconfirmed.get(accountKey(account));
  const reads = await createConcurrentMapper(READS_AT_ONCE)([...urls], async (url) => {
    if (held?.has(url)) return { url, held: true };
    try {
      return { url, item: await io.loadCalendar(url) };
    } catch (error) {
      return { url, failed: { error } };
    }
  });
  for (const { url, held, item, failed } of reads) {
    if (held) {
      // Not listed, so no event is written into a calendar that may be readable by others.
      warnings.push({
        calendarUrl: url,
        title: "A calendar that could not be confirmed private is not shown",
        error: new CalendarUnconfirmedError(),
      });
      continue;
    }
    if (failed)
      warnings.push({
        calendarUrl: url,
        title: "A calendar could not be loaded",
        error: failed.error,
      });
    else if (item)
      calendars.push({
        url: item.url,
        title: item.data.title,
        colour: calendarColour(url, item.data.color),
        etag: item.etag,
        container: eventContainer(item.url),
      });
  }
  return { calendars, importFolders: [...importFolders], added: mergeAdded(added), warnings };
}
/** What an incomplete attempt created: the document's ETag, and the events folder's if it made one. */
interface Creation {
  etag: string | null;
  folder?: { etag: string | null };
}
// Only resume resources created by this account's own incomplete attempt, and only once the
// document was confirmed owner-only.
const creations = new WeakMap<CalendarAccount, Map<string, Creation>>();
const accountKey = (account: CalendarAccount) =>
  JSON.stringify([account.webId, account.storageUrl]);
/**
 * Calendar documents that could not be confirmed private and could not be removed, per pod
 * account, for the life of the page: discovery keeps them out of the calendar list.
 */
const unconfirmed = new Map<string, Set<string>>();
function holdUnconfirmed(account: CalendarAccount, url: string) {
  const key = accountKey(account);
  unconfirmed.set(key, (unconfirmed.get(key) ?? new Set<string>()).add(url));
}
export interface CreateCalendarOptions {
  /**
   * A fresh calendar that never adopts existing resources: a random slug, and an existing
   * events folder is refused instead of reused (412). For calendars that are shared on creation.
   */
  exclusive?: boolean;
  /**
   * Replaces the owner-only checks, for tests only. A separate argument, never a field of the
   * account, so spreading a wider object into the account cannot replace them (review B6).
   */
  privacy?: CalendarPrivacyChecks;
}
/**
 * Deletes a resource this call created, only while it still has the ETag this call obtained.
 * Returns whether the resource is confirmed gone; a missing validator or a changed resource
 * is never deleted. A weak validator or `*` is no proof that the resource is the one this call
 * wrote (a lenient server could delete on either), so neither is sent.
 */
async function removeCreated(
  account: CalendarAccount,
  url: string,
  etag: string | null | undefined,
): Promise<boolean> {
  if (!etag || etag === "*" || etag.startsWith("W/")) return false;
  try {
    const response = await createPodScopedFetch(account.storageUrl, { fetch: account.fetch })(url, {
      method: "DELETE",
      headers: { "If-Match": etag },
      redirect: "error",
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}
/**
 * The refusal, or the distinct unconfirmed state when the document could not be removed. The
 * document that stays is remembered, so discovery does not list it as a usable calendar.
 */
function refusal(account: CalendarAccount, url: string, error: unknown, removed: boolean): unknown {
  if (removed || !(error instanceof CalendarPrivacyError)) return error;
  holdUnconfirmed(account, url);
  return new CalendarUnconfirmedError();
}
/**
 * Creates (or resumes creating) a calendar and returns its document URL.
 *
 * A refusal can leave two harmless things behind, neither holding private data: the empty
 * `calendar/` container, which the privacy check creates when it is missing before it can
 * judge the access the document would inherit, and (when the events folder is refused) the
 * Type Index setup that had already run (review B9).
 */
export async function createCalendar(
  account: CalendarAccount,
  title: string,
  colour: string,
  options: CreateCalendarOptions = {},
): Promise<string> {
  const io = calendarIO(account.fetch, account.storageUrl);
  const slug = calendarSlug(title);
  const url = new URL(
    `calendar/${options.exclusive ? `${slug}-${crypto.randomUUID()}` : slug}.ttl`,
    account.storageUrl,
  ).href;
  const container = eventContainer(url);
  let attempts = creations.get(account);
  if (!attempts) {
    attempts = new Map();
    creations.set(account, attempts);
  }
  const attempt = JSON.stringify([url, title.trim(), colour]);
  const privacy = options.privacy ?? privacyChecks(account);
  let creation = attempts.get(attempt);
  if (!creation) {
    // Prove the destination owner-only before any private byte is sent.
    await requirePrivate(() => privacy.verify(url));
    const etag = await io.saveCalendar(
      url,
      { title: title.trim(), color: colour },
      { create: true },
    );
    try {
      await requirePrivate(() => privacy.confirm(url, etag ? { etag } : {}));
    } catch (error) {
      throw refusal(account, url, error, await removeCreated(account, url, etag));
    }
    // A document held back earlier was removed and has now been created afresh and confirmed.
    unconfirmed.get(accountKey(account))?.delete(url);
    // Recorded only once confirmed: an identical call made meanwhile (a double submit) takes
    // the checks itself and stops at the conditional create, instead of skipping them.
    creation = { etag: etag ?? null };
    attempts.set(attempt, creation);
  }
  const made = creation;
  /** Remove what this attempt created; the folder only if this attempt made it. */
  const undo = async () => {
    if (made.folder) await removeCreated(account, container, made.folder.etag);
    const removed = await removeCreated(account, url, made.etag);
    attempts.delete(attempt);
    return removed;
  };
  let indexUrl: string;
  try {
    // An empty LDP BasicContainer is represented by the request Link header, no invented RDF.
    const response = await createPodScopedFetch(account.storageUrl, { fetch: account.fetch })(
      container,
      {
        method: "PUT",
        headers: {
          "If-None-Match": "*",
          "Content-Type": "text/turtle",
          Link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        },
        body: "",
      },
    );
    if (!response.ok && (options.exclusive || !containerExists(response)))
      throw new CalendarHttpError(response.status, response.headers.get("etag"));
    // Only a folder this attempt created may be removed; a 412 adopted an existing one, unless
    // an earlier call of this same attempt made it.
    if (response.ok) made.folder = { etag: response.headers.get("etag") };
    ({ indexUrl } = await ensureTypeRegistrations({
      webId: account.webId,
      podRoot: account.storageUrl,
      registrations: [],
      fetchImpl: calendarFetch(account),
    }));
  } catch (error) {
    // An exclusive slug is never used again, so nothing could resume or remove this attempt:
    // take back what it created. Other calendars keep the attempt, to be resumed by a retry.
    if (options.exclusive) await undo();
    throw error;
  }
  // The events folder must also inherit owner-only access before events are stored in it.
  try {
    await requirePrivate(() => privacy.verify(new URL("events.ttl", container).href));
  } catch (error) {
    throw refusal(account, url, error, await undo());
  }
  try {
    await io.registerCalendar(indexUrl, url, container);
  } catch (error) {
    if (options.exclusive) await undo();
    throw error;
  }
  attempts.delete(attempt);
  return url;
}
/** Range order: by start, then by URL so ties are stable. */
export function compareOccurrences(a: Occurrence, b: Occurrence): number {
  return +new Date(a.data.start) - +new Date(b.data.start) || a.url.localeCompare(b.url);
}
/** What another person's calendar may ask of this device: anyone they trust can add to it. */
const SHARED_LIMITS: EventLimits = { maxEvents: 1_000, maxDates: 2_000, skipRefused: true };
const MAX_SHARED_DATES = 5_000;
export async function loadRange(
  account: CalendarAccount,
  calendars: CalendarInfo[],
  from: Date,
  to: Date,
  timeZone: string,
): Promise<{ events: Occurrence[]; warnings: CalendarWarning[] }> {
  // One reader for all of the person's own calendars, so that together they stay within its limit.
  const own = calendarIO(account.fetch, account.storageUrl);
  const events: Occurrence[] = [];
  const warnings: CalendarWarning[] = [];
  await Promise.all(
    calendars.map(async (calendar) => {
      try {
        const { shared } = calendar;
        const io = shared ? calendarIO(shared.reader.fetch, shared.reader.storageUrl) : own;
        const warn = (title: string, error: unknown) =>
          warnings.push({ calendarUrl: calendar.url, title, error });
        // The screen says this once however many there are: an address would tell nobody which.
        const unreadable = (_url: string, error: unknown) =>
          warn(`Some events in ${calendar.title} could not be read`, error);
        // Both expand each series exactly once with expandEvent, retaining source identity/ETag.
        const items = calendar.imported
          ? importedEventsInRange(account, calendar, from, to, timeZone, unreadable)
          : io.eventsInRange(
              calendar.container,
              from,
              to,
              timeZone,
              unreadable,
              shared ? SHARED_LIMITS : {},
            );
        const found = await items;
        if (shared && found.length > MAX_SHARED_DATES) {
          warn(`${calendar.title} has too many events`, new RangeError("Too many events"));
          found.length = MAX_SHARED_DATES;
        }
        for (const item of found)
          events.push({ ...item, id: JSON.stringify([item.url, item.data.start]), calendar });
      } catch (error) {
        // Someone's calendar made without a folder has no events yet.
        const { status } = error as { status?: number };
        if (calendar.shared && (status === 404 || status === 410)) return;
        warnings.push({
          calendarUrl: calendar.url,
          title: `Could not load events from ${calendar.title}`,
          error,
          whole: true,
        });
      }
    }),
  );
  events.sort(compareOccurrences);
  return { events, warnings };
}
export type EventWrite = (
  | { kind: "create"; url: string; data: CalendarEvent }
  | { kind: "update"; url: string; data: CalendarEvent; etag: string }
  | {
      kind: "delete";
      url: string;
      etag: string;
      /** Where in Trash a copy goes before the event does (`trash.ts`). */
      keep?: string;
    }
) & {
  confirmation?: { etag: string | null };
  /** A change refused after the editor closed. It stays local until reviewed. */
  stopped?: "access" | "changed" | "failed";
};
/** Serial per resource; each queued intent remains visible when an older write fails. */
export function eventMutations(
  account: CalendarAccount,
  changed: (writes: EventWrite[]) => void,
  invalidate: () => void,
  failed: (error: unknown, conflict: boolean) => void,
  /** The account for an address that is in another person's calendar. */
  elsewhere: (url: string) => CalendarAccount | undefined = () => undefined,
) {
  const at = (url: string) => {
    const { fetch, storageUrl } = elsewhere(url) ?? account;
    return calendarIO(fetch, storageUrl);
  };
  const pending = new Map<number, EventWrite>();
  // A range acknowledges these by identity only after its own revalidation finishes.
  const confirmed = new Map<string, EventWrite>();
  const publish = () => changed([...confirmed.values(), ...pending.values()]);
  const tails = new Map<string, Promise<unknown>>();
  const etags = new Map<string, string>();
  const conflicts = new Map<string, number>();
  let next = 0;
  return async (write: EventWrite): Promise<string | null> => {
    const id = ++next;
    pending.set(id, write);
    publish();
    const queued = tails.has(write.url);
    const conflictVersion = conflicts.get(write.url) ?? 0;
    const prior = tails.get(write.url) ?? Promise.resolve();
    const task = prior.then(async () => {
      const etag = queued ? etags.get(write.url) : undefined;
      try {
        const io = at(write.url);
        if ((conflicts.get(write.url) ?? 0) !== conflictVersion)
          throw new CalendarHttpError(412, null);
        let savedEtag: string | null = null;
        if (write.kind === "delete") {
          await io.removeEvent(write.url, etag ?? write.etag);
          etags.delete(write.url);
        } else {
          const saved = await io.saveEvent(
            write.url,
            write.data,
            write.kind === "create" ? { create: true } : { etag: etag ?? write.etag },
            write.data.retainFrom === undefined ? undefined : at(write.data.retainFrom),
          );
          savedEtag = saved;
          if (saved) etags.set(write.url, saved);
          else etags.delete(write.url);
        }
        confirmed.set(write.url, { ...write, confirmation: { etag: savedEtag } });
        return savedEtag;
      } catch (error) {
        const conflict = error instanceof CalendarHttpError && error.status === 412;
        if (conflict) {
          confirmed.delete(write.url);
          etags.delete(write.url);
          // Fetch the changed master; never replay a stale resource after a conflict.
          conflicts.set(write.url, conflictVersion + 1);
          await at(write.url)
            .loadEvent(write.url)
            .catch(() => undefined);
        }
        failed(error, conflict);
        throw error;
      } finally {
        pending.delete(id);
        publish();
        invalidate();
      }
    });
    const settled = task.catch(() => undefined);
    tails.set(write.url, settled);
    try {
      return await task;
    } finally {
      if (tails.get(write.url) === settled) tails.delete(write.url);
    }
  };
}
