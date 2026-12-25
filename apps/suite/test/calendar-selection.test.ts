// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { deletedText, deleteEvent } from "../src/apps/calendar/state/deletion";
import { accountHolding, newEventHref, occurrenceSource } from "../src/apps/calendar/state/editing";
import type { EventWrite } from "../src/apps/calendar/state/repository";
import {
  entrySource,
  isSelected,
  loadSelection,
  selectionHref,
} from "../src/apps/calendar/state/selection";
import type { CalendarInfo, Occurrence } from "../src/apps/calendar/state/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { encodeRef } from "../src/lib/refs";
import { aclBody, OWNER, PUBLIC, ROOT, wacPod } from "./drive-wac-pod";

const NOW = Date.UTC(2026, 10, 1, 12);
const work: CalendarInfo = {
  url: `${DEMO_ROOT}calendar/work.ttl`,
  container: `${DEMO_ROOT}calendar/work/`,
  title: "Work",
  colour: "var(--app-calendar)",
  etag: null,
};
const url = `${DEMO_ROOT}calendar/work/plan.ttl`;
const single: CalendarEvent = {
  name: "Plan",
  uid: "plan",
  start: new Date("2026-11-02T10:00Z"),
  end: new Date("2026-11-02T11:00Z"),
  inCalendar: `${work.url}#it`,
};
const weekly: CalendarEvent = { ...single, recurrence: { frequency: "WEEKLY", count: 4 } };
const occurrence = (data: CalendarEvent, at = data.start): Occurrence => ({
  id: "x",
  url,
  etag: null,
  data: { ...data, start: at } as Occurrence["data"],
  calendar: work,
});
async function account() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW), now: () => NOW });
  return { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: pod.fetch };
}

describe("the open event in the address", () => {
  it("names the document, and which repeat, and keeps the rest of the address", () => {
    const base = "https://suite.example/calendar/week?d=2026-11-02&event=old&at=old#top";
    expect(selectionHref(base, undefined)).toBe("/calendar/week?d=2026-11-02#top");
    expect(selectionHref(base, occurrence(single))).toBe(
      `/calendar/week?d=2026-11-02&event=${encodeRef(url)}#top`,
    );
    expect(selectionHref(base, occurrence(weekly))).toBe(
      `/calendar/week?d=2026-11-02&event=${encodeRef(url)}&at=2026-11-02T10%3A00%3A00.000Z#top`,
    );
    expect(selectionHref(base, occurrence({ ...weekly, start: "2026-11-02" }))).toContain(
      "&at=2026-11-02#top",
    );
  });
  it("recognises the event that is already open", () => {
    const ref = encodeRef(url);
    expect(isSelected(undefined, ref, null)).toBe(false);
    expect(isSelected(occurrence(single), encodeRef(`${url}x`), null)).toBe(false);
    expect(isSelected(occurrence(single), ref, null)).toBe(true);
    expect(isSelected(occurrence(weekly), ref, "2026-11-02T10:00:00.000Z")).toBe(true);
    expect(isSelected(occurrence(weekly), ref, "2026-11-09T10:00:00.000Z")).toBe(false);
  });
  it("loads the event, or the repeat of it, that an address names", async () => {
    const pod = await account();
    const io = calendarIO(pod.fetch, pod.storageUrl);
    const load = (at: string | null) =>
      loadSelection(pod, [work], encodeRef(url), at, "Europe/London");
    expect(await load(null)).toBeUndefined();
    const etag = (await io.saveEvent(url, single, { create: true })) as string;
    // A leftover `at` on an event that does not repeat is ignored.
    expect(await load("2026-11-09T10:00:00.000Z")).toMatchObject({
      url,
      calendar: work,
      data: { name: "Plan", start: single.start },
    });
    await io.saveEvent(url, weekly, { etag });
    expect((await load("2026-11-09T10:00:00.000Z"))?.data.start).toEqual(
      new Date("2026-11-09T10:00Z"),
    );
    expect(await load("2026-11-10T10:00:00.000Z")).toBeUndefined();
    await expect(
      loadSelection(pod, [work], encodeRef(`${DEMO_ROOT}notes/a.ttl`), null, "UTC"),
    ).rejects.toThrow("outside your calendars");
    // Not being able to look is not the same as the event being gone.
    const answering = (status: number) => ({
      ...pod,
      fetch: (async () => new Response(null, { status })) as typeof pod.fetch,
    });
    const from = (account: typeof pod) => loadSelection(account, [work], encodeRef(url), null, "");
    expect(await from(answering(410))).toBeUndefined();
    await expect(from(answering(503))).rejects.toMatchObject({ status: 503 });
  });
  it("says which app an entry came from, only for the person's own storage", () => {
    expect(entrySource(`${DEMO_ROOT}trips/rome.ttl#it`, DEMO_ROOT)).toEqual({
      label: "in Trips",
      href: "/trips",
    });
    expect(entrySource(`${DEMO_ROOT}events/party.ttl`, DEMO_ROOT)).toEqual({
      label: "in Events",
      href: "/events",
    });
    expect(entrySource(`${DEMO_ROOT}notes/a.ttl`, DEMO_ROOT)).toBeUndefined();
    expect(entrySource("https://elsewhere.example/trips/a.ttl", DEMO_ROOT)).toBeUndefined();
    expect(entrySource(undefined, DEMO_ROOT)).toBeUndefined();
  });
});

it("uses the account of the person whose calendar holds an event, else the reader's own", async () => {
  const mine = await account();
  const theirs = { ...mine, storageUrl: "https://alice.example/calendar/" };
  const shared = { host: "alice.example", canEdit: true, account: theirs, reader: theirs };
  const team = { ...work, container: "https://alice.example/calendar/team/", shared };
  expect(accountHolding(mine, [work, team], `${team.container}a.ttl`)).toBe(theirs);
  expect(accountHolding(mine, [work, team], url)).toBe(mine);
  expect(accountHolding(mine, [work, team], `${DEMO_ROOT}notes/a.ttl`)).toBe(mine);
});
it("builds the address of the editor on a new event", () => {
  expect(newEventHref({ start: "2026-11-02" }, "/calendar/week?d=2026-11-02")).toBe(
    "/calendar/e/new?start=2026-11-02&return=%2Fcalendar%2Fweek%3Fd%3D2026-11-02",
  );
  expect(newEventHref(single, "/calendar/day")).toBe(
    `/calendar/e/new?${new URLSearchParams({
      start: "2026-11-02T10:00:00.000Z",
      end: "2026-11-02T11:00:00.000Z",
      cal: `${work.url}#it`,
      return: "/calendar/day",
    })}`,
  );
});

describe("the stored event behind an occurrence", () => {
  it("is read again for a series that was deleted from here and put back", async () => {
    const pod = await account();
    await calendarIO(pod.fetch, pod.storageUrl).saveEvent(url, weekly, { create: true });
    const gone = { kind: "delete", url, etag: '"1"' } as const;
    const of = (writes: EventWrite[]) => occurrenceSource(pod, [work], writes, occurrence(weekly));
    expect((await of([{ ...gone, confirmation: { etag: null } }])).data.name).toBe("Plan");
    await expect(of([gone])).rejects.toThrow("no longer here");
  });
  it("is the occurrence itself unless it repeats", async () => {
    const pod = { ...(await account()), fetch: vi.fn() };
    expect((await occurrenceSource(pod, [work], [], occurrence(single))).data.name).toBe("Plan");
    expect(pod.fetch).not.toHaveBeenCalled();
  });
  it("is the whole series for a repeat, from a waiting change first, then the pod", async () => {
    const pod = await account();
    const repeat = occurrence(weekly, new Date("2026-11-09T10:00Z"));
    await expect(occurrenceSource(pod, [work], [], repeat)).rejects.toThrow("no longer here");
    const waiting = { id: "1", kind: "create" as const, url, data: { ...weekly, name: "Waiting" } };
    expect((await occurrenceSource(pod, [work], [waiting], repeat)).data.name).toBe("Waiting");
    await calendarIO(pod.fetch, pod.storageUrl).saveEvent(url, weekly, { create: true });
    expect((await occurrenceSource(pod, [work], [], repeat)).data.start).toEqual(weekly.start);
  });
});

describe("deleting and undoing", () => {
  function mutations(pod: Awaited<ReturnType<typeof account>>) {
    const io = calendarIO(pod.fetch, pod.storageUrl);
    return {
      resolve: vi.fn(async (at: string) => (await io.loadEvent(at))?.etag as string),
      create: vi.fn(async (at: string, data: CalendarEvent) => {
        await io.saveEvent(at, data, { create: true });
      }),
      update: vi.fn(async (at: string, data: CalendarEvent, etag: string) => {
        await io.saveEvent(at, data, { etag });
      }),
      delete: vi.fn(async (at: string, etag: string) => {
        await pod.fetch(at, { method: "DELETE", headers: { "If-Match": etag } });
      }),
    };
  }
  const zone = "Europe/London";
  it("puts the very same document back, including what the calendar does not show", async () => {
    const pod = await account();
    const body = `<> <http://schema.org/name> "kept" . <#it> a <http://schema.org/Event>; <http://schema.org/name> "Plan"; <http://schema.org/startDate> "2026-11-02"^^<http://www.w3.org/2001/XMLSchema#date> .`;
    await pod.fetch(url, { method: "PUT", headers: { "Content-Type": "text/turtle" }, body });
    const source = { url, etag: null, data: single };
    const via = mutations(pod);
    const undo = await deleteEvent(pod, via, source, single.start, "all", zone);
    expect((await pod.fetch(url)).status).toBe(404);
    await undo?.();
    expect(await (await pod.fetch(url)).text()).toBe(body);
    expect(via.create).not.toHaveBeenCalled();
    // Something new at the address is not overwritten.
    await expect(undo?.()).rejects.toMatchObject({ status: 412 });
  });
  /** An event only its owner may read, in a calendar folder everyone may read. */
  async function narrowerEvent() {
    const wac = await wacPod();
    const at = `${PUBLIC}clinic.ttl`;
    wac.policies.set(`${PUBLIC}.policy`, await aclBody(PUBLIC, true));
    await wac.fetch(at, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: "secret contents",
    });
    const rules = await aclBody(at);
    wac.policies.set(`${at}.policy`, rules);
    const owner = { webId: OWNER, storageUrl: ROOT, fetch: wac.fetch };
    const via = {
      ...mutations(owner),
      resolve: async () => '"1"',
      delete: vi.fn(async (gone: string) => {
        await wac.fetch(gone, { method: "DELETE" });
      }),
    };
    const source = { url: at, etag: '"1"', data: single };
    const undo = await deleteEvent(owner, via, source, single.start, "all", zone);
    return { wac, at, rules, undo };
  }
  it("puts an event back with the access rules of its own that it had", async () => {
    const { wac, at, rules, undo } = await narrowerEvent();
    expect((await wac.pod.fetch(at)).status).toBe(404);
    wac.audit();
    await undo?.();
    expect(await (await wac.pod.fetch(at)).text()).toBe("secret contents");
    expect(wac.policies.get(`${at}.policy`)).toBe(rules);
    expect((await wac.anonymous(at)).status).toBe(403);
    // Not even between two requests could anyone else read it.
    expect(wac.exposures).toEqual([]);
  });
  it("restores access on a pod that sends no version with a write", async () => {
    const { wac, at, rules, undo } = await narrowerEvent();
    wac.intercept(async (to, init) => {
      if (init?.method !== "PUT" || to !== at) return undefined;
      const { status } = await wac.pod.fetch(to, init);
      return new Response(null, { status });
    });
    await undo?.();
    expect(await (await wac.pod.fetch(at)).text()).toBe("secret contents");
    expect(wac.policies.get(`${at}.policy`)).toBe(rules);
  });
  it("leaves nothing behind when the access rules can't be put back", async () => {
    for (const refuse of ["PUT", "GET"]) {
      const { wac, at, undo } = await narrowerEvent();
      wac.audit();
      wac.intercept(async (to, init) =>
        to.endsWith(".policy") && (init?.method ?? "GET") === refuse
          ? new Response(null, { status: refuse === "PUT" ? 403 : 404 })
          : undefined,
      );
      await expect(undo?.()).rejects.toThrow(refuse === "PUT" ? "403" : "access was not restored");
      expect((await wac.pod.fetch(at)).status).toBe(404);
      expect(wac.exposures).toEqual([]);
    }
  });
  it.each([
    ["the pod does not answer", async () => new Response(null, { status: 503 })],
    ["the pod names no access rules", async () => new Response("", { status: 200 })],
    [
      "the network is down",
      async () => {
        throw new TypeError("network");
      },
    ],
  ])("offers no undo when who could see the event is not known: %s", async (_, read) => {
    const pod = await account();
    const io = calendarIO(pod.fetch, pod.storageUrl);
    const etag = (await io.saveEvent(url, single, { create: true })) as string;
    const via = { ...mutations(pod), resolve: vi.fn(async () => etag) };
    const source = { url, etag, data: single };
    const blocked = { ...pod, fetch: read as typeof pod.fetch };
    expect(await deleteEvent(blocked, via, source, single.start, "all", zone)).toBeUndefined();
    expect((await pod.fetch(url)).status).toBe(404);
    expect(via.create).not.toHaveBeenCalled();
  });
  it("says so when neither the access rules nor the empty event can be put away", async () => {
    const { wac, at, undo } = await narrowerEvent();
    wac.intercept(async (to, init) => {
      if (to.endsWith(".policy") && init?.method === "PUT")
        return new Response(null, { status: 403 });
      if (init?.method === "DELETE") throw new TypeError("network");
      return undefined;
    });
    await expect(undo?.()).rejects.toThrow("403");
    // What is left says nothing.
    expect(await (await wac.pod.fetch(at)).text()).toBe("");
  });
  it.each([
    ["the event", (to: string) => !to.endsWith(".acl"), 503],
    ["the event, which has just gone", (to: string) => !to.endsWith(".acl"), 404],
    ["its access rules", (to: string) => to.endsWith(".acl"), 403],
  ])("offers no undo when it can't read %s", async (_, refused, status) => {
    const pod = await account();
    const etag = (await calendarIO(pod.fetch, pod.storageUrl).saveEvent(url, single, {
      create: true,
    })) as string;
    const via = { ...mutations(pod), resolve: async () => etag };
    const blocked = {
      ...pod,
      fetch: (async (input, init) =>
        (init?.method ?? "GET") === "GET" && refused(String(input))
          ? new Response(null, { status })
          : pod.fetch(input, init)) as typeof pod.fetch,
    };
    const source = { url, etag, data: single };
    expect(await deleteEvent(blocked, via, source, single.start, "all", zone)).toBeUndefined();
    expect((await pod.fetch(url)).status).toBe(404);
  });
  it("asks nothing about access in another person's calendar, and offers no undo", async () => {
    const pod = await account();
    const via = { ...mutations(pod), resolve: async () => '"1"', delete: vi.fn(async () => {}) };
    const fetch = vi.fn();
    const source = { url, etag: '"1"', data: single };
    expect(
      await deleteEvent({ ...pod, fetch }, via, source, single.start, "all", zone, {
        shared: true,
      }),
    ).toBeUndefined();
    expect(via.delete).toHaveBeenCalledWith(url, '"1"');
    expect(fetch).not.toHaveBeenCalled();
  });
  it("takes a deletion that is still waiting back, and says when it is too late", async () => {
    const pod = await account();
    const offline = { ...pod, fetch: vi.fn(async () => Promise.reject(new TypeError("network"))) };
    const withdraw = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    const via = {
      ...mutations(pod),
      resolve: async () => '"1"',
      delete: vi.fn(async () => {}),
      withdrawal: () => withdraw,
    };
    const source = { url, etag: '"1"', data: single };
    const undo = await deleteEvent(offline, via, source, single.start, "all", zone);
    await undo?.();
    await expect(undo?.()).rejects.toThrow("already deleted");
    expect(via.create).not.toHaveBeenCalled();
  });
  it("makes an event again that was still waiting to be created", async () => {
    const pod = await account();
    const via = { ...mutations(pod), resolve: async () => "", delete: vi.fn(async () => {}) };
    const source = { url, etag: null, data: single };
    await (await deleteEvent(pod, via, source, single.start, "all", zone))?.();
    expect(via.create).toHaveBeenCalledWith(url, single);
  });
  it("assumes Turtle when the server does not name the format", async () => {
    const pod = await account();
    const seen: RequestInit[] = [];
    const bare = {
      ...pod,
      fetch: (async (input, init = {}) => {
        const request = new Request(input, init);
        if (request.url.endsWith(".acl")) return new Response(null, { status: 404 });
        seen.push(init);
        const response = new Response(new Uint8Array([60]), {
          status: 200,
          headers: { Link: `<${url}.acl>; rel="acl"` },
        });
        response.headers.delete("content-type");
        return response;
      }) as typeof pod.fetch,
    };
    const via = {
      ...mutations(pod),
      resolve: vi.fn(async () => '"1"'),
      delete: vi.fn(async () => undefined),
    };
    const source = { url, etag: '"1"', data: single };
    await (await deleteEvent(bare, via, source, single.start, "all", zone))?.();
    expect(new Headers(seen.at(-1)?.headers).get("content-type")).toBe("text/turtle");
    expect(new Headers(seen.at(-1)?.headers).get("if-none-match")).toBe("*");
  });
  it("takes one repeat out of a series and puts the series back", async () => {
    const pod = await account();
    const io = calendarIO(pod.fetch, pod.storageUrl);
    const etag = await io.saveEvent(url, weekly, { create: true });
    const via = mutations(pod);
    const at = new Date("2026-11-09T10:00Z");
    const undo = await deleteEvent(pod, via, { url, etag, data: weekly }, at, "this", zone);
    expect((await io.loadEvent(url))?.data.recurrence?.exceptDate).toEqual([at]);
    await undo?.();
    expect((await io.loadEvent(url))?.data.recurrence?.exceptDate ?? []).toEqual([]);
  });
});

it("says what was deleted the way every app does", () => {
  const start = new Date("2026-12-24T09:00:00Z");
  const weekly: CalendarEvent = { name: "Stand-up", start, recurrence: { frequency: "WEEKLY" } };
  expect(deletedText({ name: "Dentist", start }, "all")).toBe("Deleted 'Dentist'");
  expect(deletedText(weekly, "this")).toBe("Deleted 'Stand-up'");
  expect(deletedText(weekly, "following")).toBe("Deleted 'Stand-up' and its repeats");
});
