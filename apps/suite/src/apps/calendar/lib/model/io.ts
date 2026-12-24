// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch } from "@jeswr/guarded-fetch";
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
import { ContainerDataset } from "@solid/object";
import { DataFactory } from "n3";
import { createConcurrentMapper } from "@/lib/parallel";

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
  async function put(
    url: string,
    dataset: DatasetCore,
    precondition: { create: true } | { etag: string },
  ): Promise<string | null> {
    document(url);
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
    const container = new ContainerDataset(dataset, DataFactory).container;
    return [...(container?.contains ?? [])]
      .map((r) => r.id)
      .filter((url) => {
        assertWithinPodScope(containerUrl, url, { allowRoot: false });
        return !new URL(url).pathname.endsWith("/");
      });
  }
  return {
    loadCalendar: (url: string) => load(url, parseCalendar),
    loadEvent: (url: string) => load(url, parseEvent),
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
     * A create with `retainFrom` copies those objects from the series it was split off.
     */
    async saveEvent(
      url: string,
      data: CalendarEvent,
      precondition: { create: true } | { etag: string },
    ): Promise<string | null> {
      if ("create" in precondition) {
        // A document split off a series copies the series' retained objects (a Place
        // location); a series that is already gone has none left to copy.
        if (data.retainFrom === undefined) return put(url, buildEvent(url, data), precondition);
        const source = document(data.retainFrom);
        let series: DatasetCore | undefined;
        try {
          series = (
            await fetchRdf(source, { fetch: scoped, headers: { "Cache-Control": "no-cache" } })
          ).dataset;
        } catch (error) {
          if (!(error instanceof RdfFetchError && (error.status === 404 || error.status === 410)))
            throw error;
        }
        return put(url, buildEvent(url, data, series, source), precondition);
      }
      const expected = strongEtag(precondition.etag);
      let stored: Awaited<ReturnType<typeof fetchRdf>>;
      try {
        stored = await fetchRdf(document(url), {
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
      if (stored.url !== document(url) || stored.etag !== expected)
        throw new CalendarHttpError(412, stored.etag ?? null);
      return put(url, buildEvent(url, data, stored.dataset), precondition);
    },
    listResources,
    async eventsInRange(
      containerUrl: string,
      from: Date,
      to: Date,
      timeZone = "UTC",
      onUnreadable?: (url: string, error: unknown) => void,
    ): Promise<StoredItem<CalendarEvent>[]> {
      const events: StoredItem<CalendarEvent>[] = [];
      const reads = await concurrently(await listResources(containerUrl), async (url) => {
        // One event that fails validation must not hide the rest of the range. Network, scope
        // and RDF syntax errors still propagate.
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
          return { url, failed: { error }, unreadable };
        }
      });
      // Taken in listing order, so what is reported does not depend on which answer came first.
      for (const { url, item, failed, unreadable } of reads) {
        if (failed) throw failed.error;
        for (const error of unreadable) onUnreadable?.(url, error);
        if (item)
          for (const data of expandEvent(item.data, from, to, timeZone))
            events.push({ ...item, data });
      }
      return events.sort((a, b) => +new Date(a.data.start) - +new Date(b.data.start));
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
