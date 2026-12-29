// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import {
  buildEvent,
  type CalendarEvent,
  calendarIO,
  type StoredItem,
  serializeDataset,
} from "../src/apps/calendar/lib/model";
import { deleteEvent } from "../src/apps/calendar/state/deletion";
import { createEventOutbox } from "../src/apps/calendar/state/outbox";
import { type EventWrite, eventMutations } from "../src/apps/calendar/state/repository";
import { undoChange, undoUpdate } from "../src/apps/calendar/state/undo-change";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const url = "https://pod.example/calendar/work/series.ttl";
const createdUrl = "https://pod.example/calendar/work/one.ttl";
const data: CalendarEvent = { name: "Stand-up", start: new Date("2026-11-02T09:30:00Z") };
const source: StoredItem<CalendarEvent> = { url, etag: '"1"', data };
const moved = { ...data, start: new Date("2026-11-03T09:30:00Z") };

function setup(etags: Record<string, string | null | undefined> = {}) {
  const calls: unknown[][] = [];
  return {
    calls,
    mutations: {
      update: async (...args: unknown[]) => void calls.push(["update", ...args]),
      delete: async (...args: unknown[]) => void calls.push(["delete", ...args]),
    },
    load: vi.fn(async (at: string) => {
      const etag = etags[at];
      return etag === undefined
        ? null
        : { url: at, etag, data: at === createdUrl ? { ...moved, uid: "own" } : data };
    }),
  };
}

describe("undoing a change", () => {
  it("puts a changed event back over the version the change wrote", async () => {
    const { calls, ...given } = setup();
    const written = () => ({ etag: () => '"2"', takeBack: async () => false });
    const mutations = { ...given.mutations, written };
    const plan = { original: moved };
    await undoChange({ ...given, mutations, source, plan, createdUrl: undefined })?.();
    expect(calls).toEqual([["update", url, data, '"2"', false, true]]);
    expect(given.load).not.toHaveBeenCalled();
  });
  it("makes a series whole before the event that left it goes", async () => {
    const { calls, ...given } = setup({ [url]: '"8"', [createdUrl]: '"9"' });
    const plan = { original: data, created: moved };
    const preview = (write: unknown) => {
      calls.push(["preview", write]);
      return () => void calls.push(["release"]);
    };
    const mutations = { ...given.mutations, preview };
    await undoChange({ ...given, mutations, source, plan, createdUrl })?.();
    // The event that left is out of sight from the start, so it never stands beside the series.
    expect(calls.shift()).toEqual(["preview", { kind: "delete", url: createdUrl, etag: '"9"' }]);
    expect(calls.pop()).toEqual(["release"]);
    expect(calls).toEqual([
      ["update", url, data, '"8"', true, true],
      ["delete", createdUrl, '"9"', true, true],
    ]);
  });
  it.each([
    { [url]: '"8"' },
    { [url]: null, [createdUrl]: '"9"' },
    { [createdUrl]: '"9"' },
    { [url]: '"8"', [createdUrl]: null },
  ])("changes nothing when a version can't be named (%#)", async (etags) => {
    const { calls, ...given } = setup(etags);
    const undo = undoChange({
      ...given,
      source,
      plan: { original: data, created: moved },
      createdUrl,
    });
    await expect(undo?.()).rejects.toThrow("can't be put back");
    expect(calls).toEqual([]);
  });
  it("works where nothing can be shown ahead", async () => {
    const { calls, ...given } = setup({ [url]: '"8"', [createdUrl]: '"9"' });
    await undoChange({
      ...given,
      source,
      plan: { original: data, created: moved },
      createdUrl,
    })?.();
    expect(calls.map(([kind]) => kind)).toEqual(["update", "delete"]);
  });
  it("reports a failed look at what was written only when it is asked to undo", async () => {
    const { calls, ...given } = setup();
    const load = () => Promise.reject(new TypeError("Failed to fetch"));
    const undo = undoChange({
      ...given,
      load,
      source,
      plan: { original: data, created: moved },
      createdUrl,
    });
    await expect(undo?.()).rejects.toThrow("Failed to fetch");
    expect(calls).toEqual([]);
  });
  it("offers none where the event itself was replaced", () => {
    const { calls: _, ...given } = setup();
    expect(
      undoChange({ ...given, source, plan: { original: null, created: moved }, createdUrl }),
    ).toBeUndefined();
    expect(undoChange({ ...given, source, plan: { original: moved }, createdUrl })).toBeUndefined();
  });
});

describe("undoing with the outbox and a pod", () => {
  const at = `${DEMO_ROOT}calendar/work/plan.ttl`;
  const part = `${DEMO_ROOT}calendar/work/part.ttl`;
  const unmoved: CalendarEvent = {
    name: "Plan",
    uid: "plan",
    start: new Date("2026-11-02T10:00Z"),
    end: new Date("2026-11-02T11:00Z"),
    description: "",
    inCalendar: `${DEMO_ROOT}calendar/work.ttl#it`,
  };
  const movedTo = (hour: number, name = "Plan"): CalendarEvent => ({
    ...unmoved,
    name,
    start: new Date(Date.UTC(2026, 10, 3, hour)),
    end: new Date(Date.UTC(2026, 10, 3, hour + 1)),
  });
  /** One tab on a pod; `silent`: the pod names no version for what it saves. */
  async function tab({ silent = false } = {}) {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(0) });
    const net = {
      online: true,
      gate: undefined as Promise<void> | undefined,
      refuse: false,
      puts: 0,
    };
    const send: typeof fetch = async (input, init) => {
      if (!net.online) throw new TypeError("Calendar network unavailable");
      if (init?.method === "PUT") {
        net.puts++;
        await net.gate;
        if (net.refuse) return new Response(null, { status: 403 });
      }
      const response = await pod.fetch(input, init);
      if (!silent || init?.method !== "PUT") return response;
      return new Response(null, { status: response.status });
    };
    const mutate = eventMutations(
      { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: send },
      () => {},
      () => {},
      () => {},
    );
    const kept = new Map<string, string>();
    const queue: EventWrite[][] = [];
    const box = createEventOutbox(
      DEMO_WEBID,
      { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) },
      mutate,
      (writes) => queue.push(writes),
      () => {},
    );
    /** Another device, which is always online. */
    const io = calendarIO(pod.fetch, DEMO_ROOT);
    const mutations = {
      update: (to: string, data: CalendarEvent, etag: string, sure?: boolean, exact?: boolean) =>
        box.save({ kind: "update", url: to, data, etag }, sure, exact),
      delete: (to: string, etag: string, sure?: boolean, exact?: boolean) =>
        box.save({ kind: "delete", url: to, etag }, sure, exact),
      written: (_: string, data: CalendarEvent) => box.written(data),
    };
    const load = (to: string) => calendarIO(send, DEMO_ROOT).loadEvent(to);
    const move = async (next: CalendarEvent, from = unmoved) => {
      const etag = (await io.loadEvent(at))?.etag as string;
      await mutations.update(at, next, etag);
      return undoUpdate({ mutations, load, url: at, before: from, written: next });
    };
    const says = async () => {
      const data = (await io.loadEvent(at))?.data;
      return [data?.name, data?.start];
    };
    const etag = (await io.saveEvent(at, unmoved, { create: true })) as string;
    return { net, box, io, mutations, load, move, says, queue, etag };
  }
  const Was = ["Plan", unmoved.start];

  describe.each([
    ["names the version it saved", false],
    ["names none", true],
  ])("a pod that %s", (_, silent) => {
    it("takes back exactly the move", async () => {
      const { move, says } = await tab({ silent });
      const undo = await move(movedTo(9));
      expect(await says()).toEqual(["Plan", movedTo(9).start]);
      await undo();
      expect(await says()).toEqual(Was);
      // Once: nothing is left to take back.
      await expect(undo()).rejects.toThrow();
    });
    it("leaves a later edit from this tab alone", async () => {
      const { move, says } = await tab({ silent });
      const undo = await move(movedTo(9));
      await move(movedTo(9, "Renamed"));
      await expect(undo()).rejects.toThrow();
      expect(await says()).toEqual(["Renamed", movedTo(9).start]);
    });
    it("leaves a later edit from another device alone", async () => {
      const { move, says, io } = await tab({ silent });
      const undo = await move(movedTo(9));
      const etag = (await io.loadEvent(at))?.etag as string;
      await io.saveEvent(at, movedTo(9, "Elsewhere"), { etag });
      await expect(undo()).rejects.toThrow();
      expect(await says()).toEqual(["Elsewhere", movedTo(9).start]);
    });
    it("leaves an edit that is on its way alone", async () => {
      const { move, says, net } = await tab({ silent });
      const undo = await move(movedTo(9));
      let open = () => {};
      net.gate = new Promise((resolve) => {
        open = resolve;
      });
      const puts = net.puts;
      const later = move(movedTo(9, "Renamed"));
      await vi.waitFor(() => expect(net.puts).toBe(puts + 1));
      const undone = expect(undo()).rejects.toThrow();
      open();
      await Promise.all([later, undone]);
      expect(await says()).toEqual(["Renamed", movedTo(9).start]);
    });
    it("takes a move made offline back once it has been sent", async () => {
      const { move, says, net, box } = await tab({ silent });
      net.online = false;
      const undo = await move(movedTo(9));
      net.online = true;
      await box.flush();
      expect(await says()).toEqual(["Plan", movedTo(9).start]);
      await undo();
      expect(await says()).toEqual(Was);
    });
    it("leaves the edit of a sent move alone, though the move was made offline", async () => {
      const { move, says, net, box } = await tab({ silent });
      net.online = false;
      const undo = await move(movedTo(9));
      net.online = true;
      await box.flush();
      await move(movedTo(9, "Renamed"));
      await expect(undo()).rejects.toThrow();
      expect(await says()).toEqual(["Renamed", movedTo(9).start]);
    });
    it("puts one date of a series back, unless the series changed since", async () => {
      const { io, mutations, load, box } = await tab({ silent });
      const weekly = { ...unmoved, recurrence: { frequency: "WEEKLY", count: 4 } } as CalendarEvent;
      const url = `${DEMO_ROOT}calendar/work/weekly.ttl`;
      await io.saveEvent(url, weekly, { create: true });
      const account = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: vi.fn() };
      account.fetch.mockImplementation(async (to: string) => {
        const item = await load(String(to));
        return new Response(await serializeDataset(buildEvent(url, item?.data as CalendarEvent)), {
          headers: { "content-type": "text/turtle", etag: item?.etag as string },
        });
      });
      const remove = async (day: number) => {
        const { etag, data } = (await io.loadEvent(url)) as StoredItem<CalendarEvent>;
        const all = { ...mutations, resolve: box.resolve, create: vi.fn() };
        const when = new Date(Date.UTC(2026, 10, day, 10));
        return deleteEvent(account, all, { url, etag, data }, when, "this", "Europe/London");
      };
      const left = async () => (await io.loadEvent(url))?.data.recurrence?.exceptDate ?? [];
      const undo = await remove(9);
      expect(await left()).toHaveLength(1);
      await undo?.();
      expect(await left()).toEqual([]);
      const first = await remove(9);
      await remove(16);
      await expect(first?.()).rejects.toThrow();
      expect(await left()).toHaveLength(2);
    });
    it("makes a series whole again, unless the part that left it was changed", async () => {
      const { io, mutations, load } = await tab({ silent });
      const first = (await io.loadEvent(at)) as StoredItem<CalendarEvent>;
      const plan = { original: movedTo(9), created: { ...movedTo(12), uid: undefined } };
      await mutations.update(at, plan.original, first.etag as string);
      const partEtag = await io.saveEvent(part, { ...plan.created, uid: "own" }, { create: true });
      const undo = () => undoChange({ mutations, load, source: first, plan, createdUrl: part });
      const refused = undo();
      await vi.waitFor(async () => expect((await load(part))?.etag).toBe(partEtag));
      await new Promise((resolve) => setTimeout(resolve, 50));
      const etag = await io.saveEvent(
        part,
        { ...plan.created, uid: "own", name: "Kept" },
        { etag: partEtag as string },
      );
      await expect(refused?.()).rejects.toThrow("can't be put back");
      expect((await io.loadEvent(at))?.data.start).toEqual(movedTo(9).start);
      expect((await io.loadEvent(part))?.data.name).toBe("Kept");
      await io.saveEvent(part, { ...plan.created, uid: "own" }, { etag: etag as string });
      await undo()?.();
      expect((await io.loadEvent(at))?.data.start).toEqual(unmoved.start);
      await expect(io.loadEvent(part)).rejects.toMatchObject({ status: 404 });
    });
  });

  it("refuses when the event changed between the save and the look at it", async () => {
    const { mutations, load, io, says, etag } = await tab({ silent: true });
    const next = movedTo(9);
    await mutations.update(at, next, etag);
    const latest = (await io.loadEvent(at))?.etag as string;
    await io.saveEvent(at, movedTo(9, "Elsewhere"), { etag: latest });
    const undo = undoUpdate({ mutations, load, url: at, before: unmoved, written: next });
    await expect(undo()).rejects.toThrow("can't be put back");
    expect(await says()).toEqual(["Elsewhere", next.start]);
  });
  it("asks for the version where only a weak one was named", async () => {
    const update = vi.fn(async () => {});
    const written = () => ({ etag: () => 'W/"2"', takeBack: async () => false });
    const load = async () => ({ url: at, etag: '"2"', data: movedTo(9) });
    await undoUpdate({
      mutations: { update, written },
      load,
      url: at,
      before: unmoved,
      written: movedTo(9),
    })();
    expect(update).toHaveBeenCalledWith(at, unmoved, '"2"', false, true);
  });
  it("takes a move that waits out of the queue, and sends nothing", async () => {
    const { move, says, net, box, queue } = await tab();
    net.online = false;
    const undo = await move(movedTo(9));
    expect(queue.at(-1)).toHaveLength(1);
    await undo();
    expect(queue.at(-1)).toEqual([]);
    net.online = true;
    const { puts } = net;
    await box.flush();
    expect(net.puts).toBe(puts);
    expect(await says()).toEqual(Was);
  });
  it("leaves an edit that waits behind the move in the queue", async () => {
    const { move, says, net, box } = await tab();
    net.online = false;
    const undo = await move(movedTo(9));
    await move(movedTo(9, "Renamed"));
    await expect(undo()).rejects.toThrow("changed again since");
    net.online = true;
    await box.flush();
    expect(await says()).toEqual(["Renamed", movedTo(9).start]);
  });
  it("waits for a move that is being sent just then", async () => {
    const { move, says, net, box } = await tab();
    net.online = false;
    const undo = await move(movedTo(9));
    net.online = true;
    let open = () => {};
    net.gate = new Promise((resolve) => {
      open = resolve;
    });
    const sending = box.flush();
    await vi.waitFor(() => expect(net.puts).toBe(1));
    const undone = undo();
    open();
    await Promise.all([sending, undone]);
    expect(await says()).toEqual(Was);
  });
  it("moves an event that still waits to be made back where it was, unless edited since", async () => {
    const { net, box, mutations, load, queue, io } = await tab();
    net.online = false;
    await box.save({ kind: "create", url: part, data: unmoved });
    const undoOf = async (from: CalendarEvent, next: CalendarEvent) => {
      await mutations.update(part, next, "");
      return undoUpdate({ mutations, load, url: part, before: from, written: next });
    };
    const first = await undoOf(unmoved, movedTo(9));
    const second = await undoOf(movedTo(9), movedTo(12));
    await expect(first()).rejects.toThrow("changed again since");
    await second();
    expect(queue.at(-1)).toMatchObject([{ kind: "create", data: { start: movedTo(9).start } }]);
    net.online = true;
    await box.flush();
    expect((await io.loadEvent(part))?.data.start).toEqual(movedTo(9).start);
  });
  it("has nothing to take back when the pod refused the move", async () => {
    const { move, says, net, box } = await tab();
    net.online = false;
    const undo = await move(movedTo(9));
    net.online = true;
    net.refuse = true;
    await box.flush();
    net.refuse = false;
    await expect(undo()).rejects.toThrow("changed again since");
    expect(await says()).toEqual(Was);
  });
});
