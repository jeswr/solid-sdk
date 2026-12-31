// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import type { Calendar, CalendarEvent, StoredItem } from "@jeswr/solid-scheduling/events";
import {
  buildCalendar,
  buildEvent,
  CALENDAR_CLASS,
  EVENT_CLASS,
  expandEvent,
  ModelNode,
  parseCalendar,
  parseEvent,
  serializeDataset,
} from "@jeswr/solid-scheduling/events";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { createConcurrentMapper } from "@/lib/parallel";

export function isEntryDocument(url: string): boolean {
  return /\/from-[0-9a-f]{40}\.ttl$/.test(url);
}

/** Entries made by another app reuse the same address. Give the document (not the
 * event) a fresh version so even a content-based ETag can't revive an old DELETE. */
export function versionEntry(url: string, dataset: DatasetCore, version = crypto.randomUUID()) {
  new ModelNode(url, dataset, DataFactory).setText(`${NS.SCHEMA}version`, version);
}

export class CalendarHttpError extends Error {
  constructor(
    readonly status: number,
    readonly etag: string | null,
  ) {
    super(`Calendar request failed (${status})`);
  }
}
function strongEtag(etag: string): string {
  if (!etag || etag === "*" || etag.startsWith("W/"))
    throw new TypeError("A strong ETag is required");
  return etag;
}
/** Event documents read at the same time, across every calendar read through one `calendarIO`. */
const READS_AT_ONCE = 12;
/** The dates of one series worked through at most: a daily event for 68 years. */
const MAX_DATES = 25_000;
export interface EventLimits {
  maxDates?: number;
  /** Event documents read at most; the rest are reported as unreadable. */
  maxEvents?: number;
  /** Leave out an event that this reader may not open, or that has just gone, without a word. */
  skipRefused?: boolean;
}
/** An answer that came but is no RDF, unlike one that never came or was refused. */
export function malformed(error: unknown): boolean {
  if (!(error instanceof RdfFetchError) || error.status !== undefined) return false;
  if (error.code === "REDIRECT") return false;
  for (let cause: unknown = error.cause; cause; cause = (cause as { cause?: unknown }).cause)
    if (cause instanceof TypeError || (cause as Error).name === "AbortError") return false;
  return true;
}
type Listing = {
  tooMany: boolean;
  reads: {
    url: string;
    item?: StoredItem<CalendarEvent> | undefined;
    unreadable: unknown[];
    failed?: { error: unknown };
  }[];
};
// A render can ask for the visible week, the next reminders and search at once.
// Only reads begun in the same turn share a listing. The next refresh (even during
// a slow read) must observe any new versions, and another account has its own fetch.
const reading = new WeakMap<typeof globalThis.fetch, Map<string, Promise<Listing>>>();
const REFUSED = new Set([401, 403, 404, 410]);
/** Explicit scope + fetch; no authentication or ambient global fetch assumptions. */
export function calendarIO(fetch: typeof globalThis.fetch, podRoot: string) {
  const scoped = createPodScopedFetch(podRoot, { fetch });
  const concurrently = createConcurrentMapper(READS_AT_ONCE);
  function document(url: string): string {
    assertWithinPodScope(podRoot, url, { allowRoot: false });
    const u = new URL(url);
    if (u.hash || u.search || u.pathname.endsWith("/"))
      throw new TypeError("Expected resource document URL");
    return u.href;
  }
  async function load<T>(
    url: string,
    parse: (url: string, ds: DatasetCore) => T | undefined,
  ): Promise<StoredItem<T> | undefined> {
    const {
      dataset,
      etag,
      url: finalUrl,
    } = await fetchRdf(document(url), {
      fetch: scoped,
      headers: { "Cache-Control": "no-cache" },
    });
    document(finalUrl);
    const data = parse(finalUrl, dataset);
    return data === undefined ? undefined : { url: finalUrl, etag, data };
  }
  async function current(url: string, expected: string) {
    strongEtag(expected);
    let latest: Awaited<ReturnType<typeof fetchRdf>>;
    try {
      latest = await fetchRdf(document(url), {
        fetch: scoped,
        headers: { "Cache-Control": "no-cache" },
      });
    } catch (error) {
      // Transport errors propagate as they are.
      if (!(error instanceof RdfFetchError && error.status !== undefined)) throw error;
      const gone = error.status === 404 || error.status === 410;
      throw new CalendarHttpError(gone ? 412 : error.status, null);
    }
    // Never merge another document's objects, or another version's, into this one.
    if (latest.url !== document(url) || latest.etag !== expected)
      throw new CalendarHttpError(412, latest.etag ?? null);
    return latest;
  }
  async function put(
    url: string,
    dataset: DatasetCore,
    precondition: { create: true } | { etag: string },
  ): Promise<string | null> {
    document(url);
    if (isEntryDocument(url)) versionEntry(url, dataset);
    const headers = new Headers({ "Content-Type": "text/turtle" });
    if ("create" in precondition) headers.set("If-None-Match", "*");
    else headers.set("If-Match", strongEtag(precondition.etag));
    const response = await scoped(url, {
      method: "PUT",
      redirect: "error",
      headers,
      body: await serializeDataset(dataset),
    });
    if (!response.ok) throw new CalendarHttpError(response.status, response.headers.get("etag"));
    return response.headers.get("etag");
  }
  async function listResources(containerUrl: string): Promise<string[]> {
    const { dataset } = await fetchRdf(containerUrl, { fetch: scoped });
    return containedResources(dataset, containerUrl)
      .map((r) => r.id)
      .filter((url) => {
        assertWithinPodScope(containerUrl, url, { allowRoot: false });
        return !new URL(url).pathname.endsWith("/");
      });
  }
  async function stored(url: string): Promise<DatasetCore | undefined> {
    try {
      const { dataset } = await fetchRdf(document(url), {
        fetch: scoped,
        headers: { "Cache-Control": "no-cache" },
      });
      return dataset;
    } catch (error) {
      if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
        return undefined;
      throw error;
    }
  }
  function readEvents(
    containerUrl: string,
    maxEvents: number | undefined,
    skipRefused: boolean | undefined,
  ): Promise<Listing> {
    let batch = reading.get(fetch);
    if (!batch) {
      batch = new Map();
      reading.set(fetch, batch);
      queueMicrotask(() => reading.delete(fetch));
    }
    const key = JSON.stringify([podRoot, containerUrl, maxEvents, skipRefused]);
    const pending = batch.get(key);
    if (pending) return pending;
    const request = (async () => {
      const listed = await listResources(containerUrl);
      const reads = await concurrently(listed.slice(0, maxEvents), async (url) => {
        // One event that can't be understood must not hide the rest of the range: other people
        // may be able to add to the folder. Network and scope errors still propagate.
        const unreadable: unknown[] = [];
        try {
          const item = await load(url, (target, dataset) => {
            try {
              return parseEvent(target, dataset);
            } catch (error) {
              unreadable.push(error);
              return undefined;
            }
          });
          return { url, item, unreadable };
        } catch (error) {
          if (malformed(error)) return { url, unreadable: [error] };
          if (skipRefused && REFUSED.has((error as { status?: number }).status ?? 0))
            return { url, unreadable };
          return { url, failed: { error }, unreadable };
        }
      });
      return { reads, tooMany: maxEvents !== undefined && listed.length > maxEvents };
    })();
    batch.set(key, request);
    return request;
  }
  return {
    loadCalendar: (url: string) => load(url, parseCalendar),
    loadEvent: (url: string) => load(url, parseEvent),
    /** The document as stored, for what the model cannot show; undefined once it is gone. */
    stored,
    saveCalendar: (
      url: string,
      data: Calendar,
      precondition: { create: true } | { etag: string },
    ) => put(url, buildCalendar(url, data), precondition),
    /**
     * An update re-reads the stored document first so objects the model cannot show (a Place
     * node or IRI location) are kept (sst-j7vy). The update is refused unless that read
     * returned exactly the `etag` version the If-Match PUT names: writing without it would
     * silently drop those objects. A document that is gone or has moved on is a conflict
     * (412, as the PUT would report); any other refusal (403, 5xx) keeps the server's status.
     * A create with `retainFrom` copies those objects from the series it was split off, read
     * through `origin` when that is in another person's calendar.
     */
    async saveEvent(
      url: string,
      data: CalendarEvent,
      precondition: { create: true } | { etag: string },
      origin?: { stored: typeof stored },
    ): Promise<string | null> {
      if ("create" in precondition) {
        // A document split off a series copies the series' retained objects (a Place
        // location); a series that is already gone has none left to copy.
        if (data.retainFrom === undefined) return put(url, buildEvent(url, data), precondition);
        const source = data.retainFrom;
        const series = await (origin?.stored ?? stored)(source);
        return put(url, buildEvent(url, data, series, source), precondition);
      }
      const latest = await current(url, precondition.etag);
      return put(url, buildEvent(url, data, latest.dataset), precondition);
    },
    /** Keep every statement, including ones the event editor cannot represent. */
    async renewEntry(url: string, etag: string) {
      const { dataset } = await current(url, etag);
      return put(url, dataset, { etag });
    },
    listResources,
    async eventsInRange(
      containerUrl: string,
      from: Date,
      to: Date,
      timeZone = "UTC",
      onUnreadable?: (url: string, error: unknown) => void,
      { maxDates = MAX_DATES, maxEvents, skipRefused }: EventLimits = {},
    ): Promise<StoredItem<CalendarEvent>[]> {
      const events: StoredItem<CalendarEvent>[] = [];
      const { reads, tooMany } = await readEvents(containerUrl, maxEvents, skipRefused);
      if (tooMany) onUnreadable?.(containerUrl, new RangeError("Too many events"));
      // Taken in listing order, so what is reported does not depend on which answer came first.
      for (const { url, item, failed, unreadable } of reads) {
        if (failed) throw failed.error;
        for (const error of unreadable) onUnreadable?.(url, error);
        if (!item) continue;
        try {
          for (const data of expandEvent(item.data, from, to, timeZone, { maxDates }))
            events.push({ ...item, data });
        } catch (error) {
          onUnreadable?.(url, error);
        }
      }
      return events.sort((a, b) => +new Date(a.data.start) - +new Date(b.data.start));
    },
    /**
     * Changes a document in place and saves it as the version that was read, starting again from
     * the new one when it changed meanwhile. `edit` returns false when there is nothing to save.
     */
    async editDocument(url: string, edit: (dataset: DatasetCore) => boolean): Promise<void> {
      for (let attempt = 0; ; attempt++) {
        const { dataset, etag } = await fetchRdf(document(url), {
          fetch: scoped,
          headers: { "Cache-Control": "no-cache" },
        });
        if (!edit(dataset)) return;
        try {
          await put(url, dataset, { etag: etag as string });
          return;
        } catch (error) {
          if (!(error instanceof CalendarHttpError && error.status === 412) || attempt >= 3)
            throw error;
        }
      }
    },
    async removeEvent(url: string, etag: string): Promise<void> {
      document(url);
      const response = await scoped(url, {
        method: "DELETE",
        redirect: "error",
        headers: { "If-Match": strongEtag(etag) },
      });
      if (!response.ok) throw new CalendarHttpError(response.status, response.headers.get("etag"));
    },
    /** Register into an existing caller-selected index; preserve unrelated data and legacy aliases. */
    async registerCalendar(
      indexUrl: string,
      calendarUrl: string,
      eventContainer: string,
    ): Promise<number> {
      document(indexUrl);
      document(calendarUrl);
      assertWithinPodScope(podRoot, eventContainer);
      const { dataset, etag } = await fetchRdf(indexUrl, {
        fetch: scoped,
        headers: { "Cache-Control": "no-cache" },
      });
      const subjects = [
        ...dataset.match(
          null,
          DataFactory.namedNode(`${NS.RDF}type`),
          DataFactory.namedNode(`${NS.SOLID}TypeRegistration`),
        ),
      ].map((q) => new ModelNode(q.subject, dataset, DataFactory));
      let added = 0;
      for (const [type, predicate, target] of [
        [CALENDAR_CLASS, "instance", `${calendarUrl}#it`],
        [EVENT_CLASS, "instanceContainer", eventContainer],
      ]) {
        if (
          subjects.some(
            (node) =>
              canonicalize(node.iri(`${NS.SOLID}forClass`) ?? "") === type &&
              node.iri(NS.SOLID + predicate) === target,
          )
        )
          continue;
        const node = new ModelNode(DataFactory.blankNode(), dataset, DataFactory);
        node.types.add(`${NS.SOLID}TypeRegistration`);
        node.setIri(`${NS.SOLID}forClass`, type);
        node.setIri(NS.SOLID + predicate, target);
        added++;
      }
      if (added) {
        if (!etag) throw new TypeError("A strong ETag is required");
        await put(indexUrl, dataset, { etag });
      }
      return added;
    },
  };
}
