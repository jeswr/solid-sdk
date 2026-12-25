// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  neededTickets,
  SPARE_FOR,
  SPARE_TICKETS_PREFIX,
  spareTickets,
  TICKET_COPIES_PREFIX,
  ticketCopies,
} from "../src/apps/trips/lib/data/tickets";
import { createTripTickets } from "../src/apps/trips/state/trip-tickets";
import { DEVICE_DATABASES } from "../src/lib/session/device-databases";

const { IDBFactory: Factory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const ME = "https://me.example/profile#me";
const POD = "https://me.example/";
const at = (name: string) => `${POD}trips/tickets/${name}.pdf`;
const A = at("a");
const B = at("b");
const NAME = `${TICKET_COPIES_PREFIX}${JSON.stringify([ME, POD])}`;
const pdf = (text = "ticket") => new Blob([text], { type: "application/pdf" });
const booking = (id: string, ...urls: string[]): Reservation => ({
  id,
  kind: "FlightReservation",
  tickets: urls.map((url) => ({ name: "Seat", url })),
});
const trip = (id: string, endDate: string, more: Partial<Trip> = {}): Trip => ({
  id,
  name: id,
  startDate: "2027-01-01",
  endDate,
  reservations: [`${id}-booking`],
  ...more,
});
const names = async () => (await indexedDB.databases()).map(({ name }) => name);
function memory() {
  const items = new Map<string, string>();
  return {
    items,
    storage: () => ({
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    }),
  };
}
beforeEach(() => vi.stubGlobal("indexedDB", new Factory()));
afterEach(() => vi.unstubAllGlobals());

describe("copies on this device", () => {
  it("are exactly the ones asked for, each fetched once", async () => {
    const copies = ticketCopies(ME, POD);
    const read = vi.fn(async (url: string) => {
      if (url === B) throw new TypeError("no connection");
      return pdf(url);
    });
    await copies.keep([A, B], read);
    const kept = await copies.get(A);
    expect([kept?.type, await kept?.text()]).toEqual(["application/pdf", A]);
    expect(await copies.get(B)).toBeUndefined();
    read.mockImplementation(async () => pdf("b"));
    await copies.keep([A, B], read);
    expect(read.mock.calls.map(([url]) => url)).toEqual([A, B, B]);
    await copies.keep([B], read);
    expect(await copies.get(A)).toBeUndefined();
    expect(await (await copies.get(B))?.text()).toBe("b");
    copies.close();
    expect(await copies.get(B)).toBeUndefined();
    ticketCopies(ME, POD).close();
  });
  it("go at sign-out and when offline copies are turned off, and aren't made again", async () => {
    const copies = ticketCopies(ME, POD);
    await copies.keep([A], async () => pdf());
    const entry = DEVICE_DATABASES.find(({ prefix }) => NAME.startsWith(prefix));
    expect(entry?.read(NAME.slice(TICKET_COPIES_PREFIX.length))).toEqual({ webId: ME, item: POD });
    await new Promise((resolve) => {
      indexedDB.deleteDatabase(NAME).onsuccess = resolve;
    });
    await copies.keep([A], async () => pdf());
    expect(await names()).toEqual([]);
    const again = ticketCopies(ME, POD);
    await again.keep([A], async () => pdf());
    await again.forget();
    expect(await names()).toEqual([]);
    await ticketCopies(ME, POD).forget();
  });
  it("stop when closed on the way, and tell of a device that can't keep any", async () => {
    const copies = ticketCopies(ME, POD);
    const asked = copies.get(A);
    copies.close();
    expect(await asked).toBeUndefined();
    const full = ticketCopies(ME, POD);
    await full.keep([A], async () => pdf());
    const put = vi.spyOn(IDBObjectStoreOf(), "put").mockImplementation(function (
      this: IDBObjectStore,
    ) {
      this.transaction.abort();
      return {} as IDBRequest<IDBValidKey>;
    });
    await full.keep([A, B], async () => pdf());
    expect(put).toHaveBeenCalledOnce();
    put.mockRestore();
    expect(await full.get(B)).toBeUndefined();
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request = { error: new Error("blocked") } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.({} as Event));
        return request;
      },
    });
    const none = ticketCopies(ME, POD);
    await expect(none.get(A)).rejects.toThrow("blocked");
    none.close();
  });
});
const IDBObjectStoreOf = () =>
  (
    createRequire(new URL("../../../packages/solid-offline/package.json", import.meta.url))(
      "fake-indexeddb",
    ) as { IDBObjectStore: { prototype: IDBObjectStore } }
  ).IDBObjectStore.prototype;

it("keeps the tickets of trips that aren't over", () => {
  const now = new Date(2027, 0, 5, 12);
  const trips = [
    trip("today", "2027-01-05"),
    trip("over", "2027-01-04"),
    trip("archived", "2027-02-01", { archived: true }),
  ];
  const reservations = [
    booking("today-booking", A, B),
    booking("over-booking", at("c")),
    booking("archived-booking", at("d")),
    { id: "none", kind: "BusReservation" as const },
  ];
  expect(neededTickets({ trips, reservations }, now)).toEqual([A, B]);
});
describe("tickets on no booking", () => {
  it("are due a day after they were let go of, until settled", () => {
    const { items, storage } = memory();
    const spare = spareTickets(storage, ME, POD);
    spare.note([], 0);
    expect(items.size).toBe(0);
    spare.note([A], 0);
    spare.note([B], 10);
    expect(spare.due(SPARE_FOR - 1)).toEqual([]);
    expect(spare.due(SPARE_FOR)).toEqual([A]);
    spare.note([A], 20);
    expect(spare.due(SPARE_FOR + 10)).toEqual([B]);
    spare.settle([A, B]);
    expect(items.size).toBe(0);
  });
  it("are none when the list can't be read or written", () => {
    const { items, storage } = memory();
    const key = `${SPARE_TICKETS_PREFIX}${ME}\u0000${POD}`;
    const spare = spareTickets(storage, ME, POD);
    for (const text of ["{", "{}", '[1,["a","b"],[1,2]]']) {
      items.set(key, text);
      expect(spare.due(Number.MAX_VALUE)).toEqual([]);
    }
    const blocked = spareTickets(
      () => {
        throw new Error("blocked");
      },
      ME,
      POD,
    );
    blocked.note([A], 0);
    expect(blocked.due(Number.MAX_VALUE)).toEqual([]);
  });
});
describe("the tickets of an account", () => {
  function fixture(copy?: Blob) {
    let time = Date.UTC(2027, 0, 2);
    const store = {
      ownsTicket: (url: string) => url.startsWith(`${POD}trips/tickets/`),
      addTicket: vi.fn(async () => ({ name: "Seat", url: A })),
      readTicket: vi.fn(async () => pdf("pod")),
      removeUnusedTickets: vi.fn(async (urls: readonly string[]) => [...urls]),
    };
    const copies = {
      get: vi.fn(async (): Promise<Blob | undefined> => copy),
      keep: vi.fn(async (urls: readonly string[], read: (url: string) => Promise<Blob>) => {
        for (const url of urls) await read(url);
      }),
      forget: vi.fn(async () => {}),
      close: vi.fn(),
    };
    const spare = spareTickets(memory().storage, ME, POD);
    const parts = { store, copies, spare, keep: true, now: () => new Date(time) };
    const later = () => {
      time += SPARE_FOR;
      return time;
    };
    return { ...parts, parts, later, ...createTripTickets(parts) };
  }
  const file = new File(["x"], "seat.pdf");
  it("opens the copy on this device first, and else the pod's", async () => {
    const ticket = { name: "Seat", url: A };
    const here = fixture(pdf("copy"));
    expect(await (await here.tickets.open(ticket)).text()).toBe("copy");
    expect(here.store.readTicket).not.toHaveBeenCalled();
    const away = fixture();
    away.copies.get.mockRejectedValueOnce(new Error("blocked"));
    expect(await (await away.tickets.open(ticket)).text()).toBe("pod");
    const { tickets } = createTripTickets({ store: away.store, keep: false });
    expect(await (await tickets.open(ticket)).text()).toBe("pod");
    expect(tickets.owns(ticket)).toBe(true);
    expect(tickets.owns({ name: "", url: "https://other.example/a" })).toBe(false);
    expect((await tickets.add(file)).url).toBe(A);
  });
  it("deletes a file a day after its last booking let go of it, and not before", async () => {
    const all = fixture();
    const trips = [trip("t", "2027-01-05")];
    const withIt = [booking("t-booking", A)];
    all.follow({ trips, reservations: withIt });
    await all.tidy();
    all.follow({ trips, reservations: withIt });
    all.follow({ trips, reservations: [] });
    await all.tidy();
    expect(all.store.removeUnusedTickets).not.toHaveBeenCalled();
    all.later();
    all.store.removeUnusedTickets.mockRejectedValueOnce(new Error("no connection"));
    await all.tidy();
    await all.tidy();
    await all.tidy();
    expect(all.store.removeUnusedTickets.mock.calls).toEqual([[[A]], [[A]]]);
  });
  it("notes a file that is added, in case its booking is never saved", async () => {
    const { tickets, spare, later } = fixture();
    await tickets.add(file);
    expect(spare.due(later())).toEqual([A]);
  });
  it("copies what is needed ahead, only where that is wanted", async () => {
    const all = fixture();
    const shown = {
      trips: [trip("t", "2027-01-05")],
      reservations: [booking("t-booking", A, "https://other.example/a")],
    };
    all.copies.keep.mockRejectedValueOnce(new Error("blocked"));
    all.follow(shown);
    all.follow({ ...shown, reservations: [...shown.reservations] });
    await all.settled();
    expect(all.copies.keep.mock.calls.map(([urls]) => urls)).toEqual([[A], [A]]);
    expect(all.store.readTicket).toHaveBeenCalledOnce();
    const not = createTripTickets({ ...all.parts, keep: false });
    not.follow(shown);
    await not.settled();
    expect(all.copies.keep).toHaveBeenCalledTimes(2);
    const bare = createTripTickets({ store: all.store, keep: true });
    bare.follow(shown);
    bare.follow({ trips: [], reservations: [] });
    await bare.tidy();
  });
});
