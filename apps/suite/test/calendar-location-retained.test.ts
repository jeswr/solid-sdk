// AUTHORED-BY Claude Opus 5.5
// sst-j7vy: a Place node or IRI `schema:location` survives the app's whole-document rewrite.
import { fetchRdf } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { describe, expect, it } from "vitest";
import {
  buildEvent,
  type CalendarEvent,
  calendarIO,
  deserializeDataset,
  parseEvent,
  serializeDataset,
} from "../src/apps/calendar/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const { namedNode, literal } = DataFactory;
const SCHEMA = "https://schema.org/";
const root = "https://pod.example/";
const url = `${root}calendar/work/event.ttl`;
const subject = namedNode(`${url}#it`);
const location = namedNode(`${SCHEMA}location`);
const event: CalendarEvent = {
  name: "Planning",
  start: new Date("2026-03-01T10:00:00Z"),
  end: new Date("2026-03-01T11:00:00Z"),
};

/** A stored event whose location is a Place node and a map IRI, written by another app. */
async function storedWithPlace(): Promise<DatasetCore> {
  const turtle = `${await serializeDataset(buildEvent(url, event))}
<${url}#it> <${SCHEMA}location> [ a <${SCHEMA}Place>; <${SCHEMA}name> "Room 4";
    <${SCHEMA}geo> [ a <${SCHEMA}GeoCoordinates>; <${SCHEMA}latitude> 51.5 ] ],
  <https://maps.example/p/1>.
`;
  return deserializeDataset(turtle, url);
}
function places(dataset: DatasetCore) {
  const objects = [...dataset.match(subject, location, null)].map((q) => q.object);
  const place = objects.find((o) => o.termType === "BlankNode");
  return {
    iris: objects.filter((o) => o.termType === "NamedNode").map((o) => o.value),
    literals: objects.filter((o) => o.termType === "Literal").map((o) => o.value),
    placeName: place && [...dataset.match(place, namedNode(`${SCHEMA}name`), null)][0]?.object,
    geo: place && [...dataset.match(place, namedNode(`${SCHEMA}geo`), null)][0]?.object,
  };
}

describe("retained location objects (sst-j7vy)", () => {
  it("keeps a Place node, its nested nodes and an IRI when an edit rebuilds the event", async () => {
    const previous = await storedWithPlace();
    const edited = buildEvent(url, { ...event, name: "Planning v2" }, previous);
    const kept = places(edited);
    expect(kept.iris).toEqual(["https://maps.example/p/1"]);
    expect(kept.literals).toEqual([]);
    expect(kept.placeName).toEqual(literal("Room 4"));
    expect(kept.geo?.termType).toBe("BlankNode");
    expect(parseEvent(url, edited)?.name).toBe("Planning v2");
    // Not shown as text, before or after the edit.
    expect(parseEvent(url, edited)?.location).toBeUndefined();
  });

  it("replaces only the text location and is stable across repeated edits", async () => {
    const previous = await storedWithPlace();
    const once = buildEvent(url, { ...event, location: "Room 5" }, previous);
    expect(places(once).literals).toEqual(["Room 5"]);
    expect(parseEvent(url, once)?.location).toBe("Room 5");
    const twice = buildEvent(url, { ...event, location: "Room 6" }, once);
    expect(places(twice).literals).toEqual(["Room 6"]);
    expect(places(twice).iris).toEqual(["https://maps.example/p/1"]);
    expect(places(twice).placeName).toEqual(literal("Room 4"));
    // Retaining is idempotent: the same edit over its own result writes the same graph.
    const again = buildEvent(url, { ...event, location: "Room 6" }, twice);
    expect(isomorphic([...again], [...twice])).toBe(true);
  });

  it("keeps nothing from other subjects or literal locations of the previous version", async () => {
    const previous = new Store([...(await storedWithPlace())]);
    previous.addQuad(namedNode(`${url}#other`), location, namedNode("https://maps.example/p/2"));
    previous.addQuad(subject, location, literal("Old text"));
    const edited = buildEvent(url, event, previous);
    expect([...edited.match(namedNode(`${url}#other`), null, null)]).toHaveLength(0);
    expect(places(edited).literals).toEqual([]);
  });

  it("saveEvent keeps the stored Place on an update, through the pod", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const io = calendarIO(pod.fetch, root);
    const created = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*" },
      body: await serializeDataset(await storedWithPlace()),
    });
    expect(created.ok).toBe(true);
    const loaded = await io.loadEvent(url);
    expect(loaded?.data.location).toBeUndefined();
    await io.saveEvent(
      url,
      { ...(loaded?.data as CalendarEvent), name: "Moved" },
      {
        etag: loaded?.etag as string,
      },
    );
    const { dataset } = await fetchRdf(url, { fetch: pod.fetch });
    expect(parseEvent(url, dataset)?.name).toBe("Moved");
    expect(places(dataset).iris).toEqual(["https://maps.example/p/1"]);
    expect(places(dataset).placeName).toEqual(literal("Room 4"));
  });

  it("an update with a stale ETag still fails as a conflict", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const io = calendarIO(pod.fetch, root);
    const etag = await io.saveEvent(url, event, { create: true });
    await io.saveEvent(url, { ...event, name: "Other tab" }, { etag: etag as string });
    await expect(
      io.saveEvent(url, { ...event, name: "Stale" }, { etag: etag as string }),
    ).rejects.toMatchObject({ status: 412 });
  });

  /** A pod whose GET of the event answers `status`; every other request reaches the pod. */
  async function refusingReads(status: number) {
    const pod = createDemoPod({ root, latency: 0 });
    await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*" },
      body: await serializeDataset(await storedWithPlace()),
    });
    const loaded = await calendarIO(pod.fetch, root).loadEvent(url);
    const puts: string[] = [];
    let refuse = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") puts.push(String(input));
      if (refuse && method === "GET") return new Response(null, { status });
      return pod.fetch(input, init);
    };
    refuse = true;
    return { pod, puts, io: calendarIO(fetch, root), etag: loaded?.etag as string };
  }

  it.each([
    [403, 403],
    [500, 500],
    [404, 412],
  ])("refuses an update whose re-read fails with %i, keeping the Place", async (status, reported) => {
    const { pod, puts, io, etag } = await refusingReads(status);
    await expect(io.saveEvent(url, { ...event, name: "Lost?" }, { etag })).rejects.toMatchObject({
      status: reported,
    });
    expect(puts).toEqual([]);
    const { dataset } = await fetchRdf(url, { fetch: pod.fetch });
    expect(places(dataset).placeName).toEqual(literal("Room 4"));
    expect(parseEvent(url, dataset)?.name).toBe("Planning");
  });

  it("keeps a blank node shared or cyclic within the Place closure once, without looping", async () => {
    const turtle = `${await serializeDataset(buildEvent(url, event))}
<${url}#it> <${SCHEMA}location> _:place.
_:place a <${SCHEMA}Place>; <${SCHEMA}containedInPlace> _:place;
  <${SCHEMA}geo> _:geo; <${SCHEMA}hasMap> _:geo.
_:geo <${SCHEMA}latitude> 51.5.
`;
    const previous = await deserializeDataset(turtle, url);
    const edited = buildEvent(url, { ...event, name: "Planning v2" }, previous);
    const place = places(edited);
    const placeNode = [...edited.match(subject, location, null)][0]?.object;
    expect(placeNode?.termType).toBe("BlankNode");
    // The self-reference points at the copied node, not a new one.
    expect(
      [...edited.match(placeNode as never, namedNode(`${SCHEMA}containedInPlace`), null)].map(
        (q) => q.object,
      ),
    ).toEqual([placeNode]);
    // Both edges to the shared node reach the same copy, which carries its triple once.
    const map = [...edited.match(placeNode as never, namedNode(`${SCHEMA}hasMap`), null)][0]
      ?.object;
    expect(map).toEqual(place.geo);
    expect([...edited.match(map as never, null, null)]).toHaveLength(1);
    expect(
      isomorphic([...buildEvent(url, { ...event, name: "Planning v2" }, edited)], [...edited]),
    ).toBe(true);
  });

  it("propagates a transport error from the re-read, before any PUT", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const puts: string[] = [];
    let offline = false;
    const io = calendarIO(async (input, init) => {
      const method = init?.method ?? "GET";
      if (method === "PUT") puts.push(String(input));
      if (offline && method === "GET") throw new TypeError("network down");
      return pod.fetch(input, init);
    }, root);
    const etag = await io.saveEvent(url, event, { create: true });
    offline = true;
    puts.length = 0;
    await expect(
      io.saveEvent(url, { ...event, name: "Offline" }, { etag: etag as string }),
    ).rejects.toThrow("network down");
    expect(puts).toEqual([]);
  });

  it("refuses an update whose re-read carries no ETag, as a conflict with no version", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const puts: string[] = [];
    let strip = false;
    const io = calendarIO(async (input, init) => {
      const response = await pod.fetch(input, init);
      if ((init?.method ?? "GET") === "PUT") puts.push(String(input));
      else if (strip && response.ok) {
        const headers = new Headers(response.headers);
        headers.delete("etag");
        return new Response(response.body, { status: response.status, headers });
      }
      return response;
    }, root);
    const etag = await io.saveEvent(url, event, { create: true });
    strip = true;
    puts.length = 0;
    await expect(
      io.saveEvent(url, { ...event, name: "Moved" }, { etag: etag as string }),
    ).rejects.toMatchObject({ status: 412, etag: null });
    expect(puts).toEqual([]);
  });

  it("refuses an update whose re-read returned another version, before any PUT", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const puts: string[] = [];
    const io = calendarIO(async (input, init) => {
      const response = await pod.fetch(input, init);
      if ((init?.method ?? "GET") === "PUT") puts.push(String(input));
      else if (response.ok) {
        // A read that reports a version the PUT does not name.
        const headers = new Headers(response.headers);
        headers.set("etag", '"elsewhere"');
        return new Response(response.body, { status: response.status, headers });
      }
      return response;
    }, root);
    const etag = await io.saveEvent(url, event, { create: true });
    puts.length = 0;
    await expect(
      io.saveEvent(url, { ...event, name: "Moved" }, { etag: etag as string }),
    ).rejects.toMatchObject({ status: 412, etag: '"elsewhere"' });
    expect(puts).toEqual([]);
  });

  it("propagates a transport failure of the re-read, before any PUT", async () => {
    const { puts, etag } = await refusingReads(200);
    const failure = new TypeError("offline");
    const io = calendarIO(async (input, init) => {
      if ((init?.method ?? "GET") === "PUT") puts.push(String(input));
      throw failure;
    }, root);
    await expect(io.saveEvent(url, event, { etag })).rejects.toMatchObject({
      name: "RdfFetchError",
      status: undefined,
    });
    expect(puts).toEqual([]);
  });

  it("refuses an update whose re-read carries no ETag", async () => {
    const pod = createDemoPod({ root, latency: 0 });
    const etag = await calendarIO(pod.fetch, root).saveEvent(url, event, { create: true });
    const io = calendarIO(async (input, init) => {
      const response = await pod.fetch(input, init);
      if ((init?.method ?? "GET") !== "GET") return response;
      const headers = new Headers(response.headers);
      headers.delete("etag");
      return new Response(response.body, { status: response.status, headers });
    }, root);
    await expect(io.saveEvent(url, event, { etag: etag as string })).rejects.toMatchObject({
      status: 412,
      etag: null,
    });
  });

  it("copies a blank node shared inside the Place closure once", async () => {
    const previous = await deserializeDataset(
      `<${url}#it> <${SCHEMA}location> _:p, _:q.
_:p <${SCHEMA}geo> _:g. _:q <${SCHEMA}geo> _:g. _:g <${SCHEMA}latitude> 51.5.`,
      url,
    );
    const edited = buildEvent(url, event, previous);
    const geos = new Set(
      [...edited.match(null, namedNode(`${SCHEMA}geo`), null)].map((q) => q.object.value),
    );
    expect(geos.size).toBe(1);
    expect([...edited.match(null, namedNode(`${SCHEMA}latitude`), null)]).toHaveLength(1);
  });

  describe("a document split off a series copies the series' retained objects", () => {
    const series = `${root}calendar/work/series.ttl`;
    const split = `${root}calendar/work/split.ttl`;
    async function podWithSeries() {
      const pod = createDemoPod({ root, latency: 0 });
      const stored = new Store();
      for (const q of await storedWithPlace())
        stored.addQuad(
          q.subject.equals(subject) ? namedNode(`${series}#it`) : q.subject,
          q.predicate,
          q.object,
        );
      await pod.fetch(series, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-none-match": "*" },
        body: await serializeDataset(stored),
      });
      return pod;
    }
    function splitPlaces(dataset: DatasetCore) {
      const objects = [...dataset.match(namedNode(`${split}#it`), location, null)].map(
        (q) => q.object,
      );
      const place = objects.find((o) => o.termType === "BlankNode");
      return {
        iris: objects.filter((o) => o.termType === "NamedNode").map((o) => o.value),
        placeName: place && [...dataset.match(place, namedNode(`${SCHEMA}name`), null)][0]?.object,
      };
    }

    it("keeps the Place node and IRI of the series on the new document", async () => {
      const pod = await podWithSeries();
      const io = calendarIO(pod.fetch, root);
      await io.saveEvent(
        split,
        { ...event, name: "Moved one", retainFrom: series },
        { create: true },
      );
      const { dataset } = await fetchRdf(split, { fetch: pod.fetch });
      expect(parseEvent(split, dataset)).toMatchObject({ name: "Moved one", location: undefined });
      expect(parseEvent(split, dataset)).not.toHaveProperty("retainFrom");
      expect(splitPlaces(dataset)).toEqual({
        iris: ["https://maps.example/p/1"],
        placeName: literal("Room 4"),
      });
      // Nothing is written about the series' own subject.
      expect([...dataset.match(namedNode(`${series}#it`), null, null)]).toHaveLength(0);
    });

    it("creates without them when the series is already gone", async () => {
      const pod = createDemoPod({ root, latency: 0 });
      const io = calendarIO(pod.fetch, root);
      await io.saveEvent(split, { ...event, retainFrom: series }, { create: true });
      const { dataset } = await fetchRdf(split, { fetch: pod.fetch });
      expect(splitPlaces(dataset).iris).toEqual([]);
      expect(parseEvent(split, dataset)?.name).toBe("Planning");
    });

    it("refuses, before any PUT, when the series cannot be read", async () => {
      const pod = await podWithSeries();
      const puts: string[] = [];
      const io = calendarIO(async (input, init) => {
        if ((init?.method ?? "GET") === "PUT") puts.push(String(input));
        else if (String(input) === series) return new Response(null, { status: 403 });
        return pod.fetch(input, init);
      }, root);
      await expect(
        io.saveEvent(split, { ...event, retainFrom: series }, { create: true }),
      ).rejects.toMatchObject({ status: 403 });
      expect(puts).toEqual([]);
    });

    it("never reads a series outside the pod", async () => {
      const pod = createDemoPod({ root, latency: 0 });
      const io = calendarIO(pod.fetch, root);
      await expect(
        io.saveEvent(
          split,
          { ...event, retainFrom: "https://elsewhere.example/a.ttl" },
          { create: true },
        ),
      ).rejects.toThrow();
    });
  });
});
