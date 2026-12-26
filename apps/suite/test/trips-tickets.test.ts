// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { createRequire } from "node:module";
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeText,
  differences,
  keptChanges,
  replay,
} from "../src/apps/trips/lib/data/offline-changes";
import {
  TICKET_UPLOADS_PREFIX,
  ticketsWait,
  tripChangesKey,
} from "../src/apps/trips/lib/data/offline-key";
import { seenReaders } from "../src/apps/trips/lib/data/saved";
import { sharedChanges } from "../src/apps/trips/lib/data/shared-changes";
import {
  neededTickets,
  pendingTicket,
  SPARE_FOR,
  SPARE_TICKETS_PREFIX,
  spareTickets,
  TICKET_COPIES_PREFIX,
  TicketStorageError,
  ticketCopies,
  ticketUploads,
} from "../src/apps/trips/lib/data/tickets";
import { TripSharingAdapter, tripAccess } from "../src/apps/trips/lib/sharing";
import { createSharedTripState } from "../src/apps/trips/state/shared-trip-state";
import { createTripTickets } from "../src/apps/trips/state/trip-tickets";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { DEVICE_DATABASES } from "../src/lib/session/device-databases";
import { ANNA, BEN, documentOf, stay, tripsPod } from "./trips-pod";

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

describe("tickets added offline", () => {
  const file = new File(["%PDF-1.7 seat"], " Aisle 1.pdf", { type: "text/html" });
  it("validates bytes before keeping them and sends each file once, including after a retry", async () => {
    const held = ticketUploads(ME, POD);
    const spare = spareTickets(memory().storage, ME, POD);
    const server = {
      addTicket: vi.fn(async (blob: Blob) => {
        expect(blob.type).toBe("application/pdf");
        expect(await blob.text()).toBe("%PDF-1.7 seat");
        return { url: B, name: "Ticket" };
      }),
      ownsTicket: (url: string) => url === B,
    };
    await held.tidy(() => new Set());
    await expect(held.add(new File(["<html>"], "pass.pdf"))).rejects.toThrow();
    const ticket = await held.add(file);
    expect(pendingTicket(ticket)).toBe(true);
    expect(ticket.name).toBe("Aisle 1");
    expect(await (await held.open(ticket.url)).text()).toBe("%PDF-1.7 seat");
    const old = { url: A, name: "Already there" };
    const plain = { kind: "FlightReservation" as const, tickets: [old] };
    expect(await held.prepare(plain, server, spare)).toBe(plain);
    const withBoth = { ...plain, tickets: [old, ticket] };
    const prepared = await held.prepare(withBoth, server, spare);
    expect(prepared.tickets).toEqual([old, { url: B, name: "Aisle 1" }]);
    held.close();
    const later = ticketUploads(ME, POD);
    expect(await later.prepare(withBoth, server, spare)).toEqual(prepared);
    expect(server.addTicket).toHaveBeenCalledOnce();
    expect(spare.due(Number.MAX_VALUE)).toContain(B);
    await expect(
      later.prepare(withBoth, { ...server, ownsTicket: () => false }, spare),
    ).rejects.toThrow("Unexpected ticket location");
    const other = ticketUploads("someone-else", POD);
    await expect(other.open(ticket.url)).rejects.toThrow("no longer has");
    other.close();
    await later.tidy(() => new Set());
    await later.tidy(() => new Set([ticket.url]), Number.MAX_VALUE);
    expect((await later.open(ticket.url)).size).toBe(file.size);
    await later.tidy(() => new Set(), Number.MAX_VALUE);
    await expect(later.open(ticket.url)).rejects.toThrow();
    later.close();
    await later.tidy(() => new Set());
    await expect(later.add(file)).rejects.toBeInstanceOf(TicketStorageError);
  });
  it("keeps waiting uploads when saved copies are cleared, counted with their booking", async () => {
    const { items, storage } = memory();
    vi.stubGlobal("localStorage", {
      ...storage(),
      key: (at: number) => [...items.keys()][at],
      get length() {
        return items.size;
      },
    });
    const held = ticketUploads(ME, POD);
    const pending = await held.add(file);
    const name = (await names()).find((name) => name?.startsWith(TICKET_UPLOADS_PREFIX)) as string;
    const entry = DEVICE_DATABASES.find(({ prefix }) => name.startsWith(prefix));
    expect(entry?.read(name.slice(TICKET_UPLOADS_PREFIX.length))).toEqual({ webId: ME, item: POD });
    expect(entry?.waits?.(ME)).toBe(false);
    items.set(tripChangesKey("other", POD), JSON.stringify(pending));
    items.set(tripChangesKey(ME, POD), "{}");
    expect(ticketsWait(ME)).toBe(false);
    items.set(tripChangesKey(ME, POD), JSON.stringify(pending));
    expect(ticketsWait(ME)).toBe(true);
    vi.stubGlobal("localStorage", undefined);
    expect(ticketsWait(ME)).toBe(true);
    held.close();
  });
  it("switches a dropped connection to a local file only when allowed", async () => {
    const uploads = ticketUploads(ME, POD);
    const down = vi.fn(async () => {
      throw new TypeError("Not connected");
    });
    const store = {
      ownsTicket: () => false,
      addTicket: down,
      readTicket: down,
      removeUnusedTickets: down,
    };
    const live = createTripTickets({ uploads, store, keep: true }).tickets;
    const local = await live.add(file);
    expect(live.owns(local)).toBe(true);
    expect(await (await live.open(local)).text()).toBe("%PDF-1.7 seat");
    const off = createTripTickets({ uploads, store, keep: true, offline: true }).tickets;
    expect(pendingTicket(await off.add(file))).toBe(true);
    expect(down).toHaveBeenCalledOnce();
    const disabled = createTripTickets({ uploads, store, keep: false, offline: true }).tickets;
    expect(disabled.canWait).toBe(false);
    await expect(disabled.add(file)).rejects.toThrow("Not connected");
    await expect(createTripTickets({ store, keep: true }).tickets.add(file)).rejects.toThrow();
    store.addTicket.mockRejectedValueOnce(new Error("Not private"));
    await expect(live.add(file)).rejects.toThrow("Not private");
    uploads.close();
  });
});

it("replays the owner's offline ticket without restoring an editor whose booking is still waiting", async () => {
  const kit = await tripsPod();
  const { webId, storageUrl } = kit.session;
  const id = await kit.make("Lisbon", [stay]);
  const url = documentOf(id);
  const hotel = kit.booking("Casa Azul", id);
  assert.isDefined(hotel);
  const signal = new AbortController().signal;
  const sharing = new TripSharingAdapter(
    kit.session,
    kit.trip(id),
    [hotel],
    kit.store,
    kit.files,
    kit.state.added,
  );
  await sharing.load(url, signal);
  await sharing.setPerson(url, ANNA, "editor");
  await sharing.setPerson(url, BEN, "viewer");
  await kit.state.lookAgain(id);
  expect(await kit.who(hotel.id)).toEqual([ANNA, BEN]);
  const { storage } = memory();
  const waiting = keptChanges(storage, tripChangesKey(webId, storageUrl));
  const uploads = ticketUploads(webId, storageUrl);
  const spare = spareTickets(storage, webId, storageUrl);
  const saved = kit.state.getSnapshot();
  const editorMode = { keep: true, active: true, offline: false };
  const edit = sharedChanges(storage, ANNA, "https://anna.example/", url, () => editorMode);
  // Simulate the other account using only the roles currently in the demo pod.
  const puts = vi.fn();
  const guest: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "PUT") puts();
    const access = await kit.files.load(request.url, signal);
    const person = access.people.find(({ webId }) => webId === ANNA);
    if (!person) return new Response(null, { status: 403 });
    const response = await kit.pod.fetch(request);
    const headers = new Headers(response.headers);
    headers.set("WAC-Allow", person.role === "editor" ? 'user="read write"' : 'user="read"');
    return new Response(response.body, { status: response.status, headers });
  };
  const editor = createSharedTripState(guest, url, await edit.open(guest), kit.failure, edit);
  expect(editor.getSnapshot().found.editable).toBe(true);
  editorMode.offline = true;
  editor.addBooking(id, {
    kind: "TrainReservation",
    title: "Overnight train",
    reservationNumber: "WAIT42",
  });
  const queued = await uploads.add(new File(["%PDF-1.7 seat"], "Window seat.pdf"));
  const reservations = saved.reservations.map((item) =>
    item.id === hotel.id ? { ...item, tickets: [queued], reservationNumber: "ROOM97" } : item,
  );
  expect(
    waiting.add(
      saved,
      { trips: saved.trips, reservations },
      Date.now(),
      seenReaders(saved, kit.store),
    ),
  ).toBe(true);
  await sharing.setPerson(url, ANNA, null);
  for (const document of [id, hotel.id]) expect(await kit.who(document)).toEqual([BEN]);
  const owner = createTripsState(
    kit.store,
    await kit.store.load(),
    kit.failure,
    vi.fn(),
    vi.fn(),
    tripAccess(kit.session),
    {
      prepareTickets: (input) => uploads.prepare(input, kit.store, spare),
    },
  );
  expect(
    await replay(waiting, owner, signal, { readers: kit.store.readers, retainMissing: true }),
  ).toEqual({ failed: [], gone: [], both: [] });
  expect(waiting.read()).toBeUndefined();
  editorMode.offline = false;
  await editor.refresh();
  expect(puts).not.toHaveBeenCalled();
  const held = edit.changes.read();
  assert.isDefined(held);
  expect(held.paused).toBe("access");
  expect(differences(held.base, held.now).map(changeText).join(" ")).toContain("WAIT42");
  const now = await kit.store.load();
  expect(now.trips[0]?.reservations).toEqual([hotel.id]);
  const room = now.reservations.find((item) => item.id === hotel.id);
  assert.isDefined(room);
  expect(room.reservationNumber).toBe("ROOM97");
  expect(room.tickets).toMatchObject([{ name: "Window seat" }]);
  const file = room.tickets?.[0];
  assert.isDefined(file);
  expect(await (await kit.store.readTicket(file.url)).text()).toBe("%PDF-1.7 seat");
  const visible = await (await kit.pod.fetch(documentOf(room.id))).text();
  expect(visible).toContain("ROOM97");
  expect(visible).not.toMatch(/Window seat|ticketToken|pending-ticket:|\/tickets\//);
  expect(await kit.who(file.url)).toEqual([]);
  for (const document of [id, hotel.id]) expect(await kit.who(document)).toEqual([BEN]);
  expect(kit.failure).not.toHaveBeenCalled();
  editor.dispose();
  owner.dispose();
  uploads.close();
});

it("finishes linking a private offline booking after its file was saved but the reply was lost", async () => {
  const kit = await tripsPod();
  const { webId, storageUrl } = kit.session;
  const tripId = await kit.make("Lisbon", []);
  const id = storageUrl + "trips/reservations/seat.ttl#it";
  const { storage } = memory();
  const waiting = keptChanges(storage, tripChangesKey(webId, storageUrl));
  const uploads = ticketUploads(webId, storageUrl);
  const spare = spareTickets(storage, webId, storageUrl);
  const ticket = await uploads.add(new File(["%PDF-1.7 seat"], "Window seat.pdf"));
  const item: Reservation = { ...stay, id, tickets: [ticket] };
  const original = await kit.store.load();
  expect(
    waiting.add(original, {
      trips: [{ ...kit.trip(tripId), reservations: [id] }],
      reservations: [item],
    }),
  ).toBe(true);
  const store = {
    ...kit.store,
    addReservation: vi.fn(async (...args: Parameters<typeof kit.store.addReservation>) => {
      await kit.store.addReservation(...args);
      throw new TypeError("Reply lost");
    }),
    addTicket: vi.fn(kit.store.addTicket),
  };
  const send = async () => {
    const state = createTripsState(
      store,
      await store.load(),
      kit.failure,
      vi.fn(),
      vi.fn(),
      tripAccess(kit.session),
      {
        prepareTickets: (input) => uploads.prepare(input, store, spare),
      },
    );
    const { failed } = await replay(waiting, state, new AbortController().signal);
    return { failed, state };
  };

  expect((await send()).failed).toHaveLength(1);
  const [file] = (await store.load()).reservations;
  expect(file).toMatchObject({ id, tickets: [{ name: "Window seat" }] });
  kit.calls.length = 0;
  kit.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(tripId)
      ? new Response(null, { status: 403 })
      : undefined;
  expect((await send()).failed).toHaveLength(1);
  expect(kit.calls).not.toContain("DELETE " + documentOf(id));
  expect((await store.load()).reservations).toEqual([file]);
  kit.wire.refuse = undefined;
  const last = await send();
  expect(last.failed).toHaveLength(0);
  expect(waiting.read()).toBeUndefined();
  expect((await store.load()).trips[0]?.reservations).toEqual([id]);
  expect(store.addReservation).toHaveBeenCalledOnce();
  expect(store.addTicket).toHaveBeenCalledOnce();
  expect(last.state.added(id, tripId)).toBe(false);
  uploads.close();
});

it.each([
  "other details",
  "other trust",
  "shared",
  "another trip",
  "unknown access",
  "unverified location",
  "outside",
])("never adopts a different file at an offline booking address (%s)", async (reason) => {
  const kit = await tripsPod();
  const first = await kit.make("Lisbon", []);
  const saved = await kit.store.addReservation({
    ...stay,
    ...(reason === "other details" && { title: "Another stay" }),
    ...(reason === "other trust" && { trust: "unverified" as const }),
  });
  if (reason === "shared") await kit.allow(saved.id, BEN);
  if (reason === "another trip") {
    const other = await kit.make("Porto", []);
    kit.state.link(other, [saved]);
    await kit.settle();
  }
  const fresh = await kit.store.load();
  const store = {
    ...kit.store,
    addReservation: vi.fn(kit.store.addReservation),
    readers: reason === "unknown access" ? () => undefined : kit.store.readers,
    owns: reason === "outside" ? () => false : kit.store.owns,
  };
  const loaded =
    reason === "unverified location"
      ? { ...fresh, reservations: [{ ...saved, origin: undefined }] }
      : fresh;
  const state = createTripsState(store, loaded, kit.failure);
  state.put(first, [{ ...stay, id: saved.id }], []);
  await state.finished();
  expect(store.addReservation).not.toHaveBeenCalled();
  expect(kit.failure).toHaveBeenCalled();
  const after = await kit.store.load();
  expect(after.trips.find(({ id }) => id === first)?.reservations).toEqual([]);
  expect(after.reservations).toEqual(fresh.reservations);
});
