// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import {
  aboutOf,
  addressed,
  apply,
  changeText,
  differences,
  keptChanges,
  offlineStore,
  over,
  queued,
  type Records,
  replay,
  savedElsewhere,
  send,
  standing,
  waitingBookings,
} from "../src/apps/trips/lib/data/offline-changes";
import { addItems, readWords, tickItem } from "../src/apps/trips/lib/packing";
import { tellReplayed } from "../src/apps/trips/state/replay-notices";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { dinner, lisbon, stay, tripsPod } from "./trips-pod";

const message = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: message } }));

const ROOT = "https://ana.example/";
const at = (name: string) => `${ROOT}trips/${name}.ttl#it`;
const lunch: Reservation = {
  id: `${ROOT}trips/reservations/lunch.ttl#it`,
  kind: "FoodEstablishmentReservation",
  title: "Lunch",
  origin: "manual",
};
const porto: Trip = {
  id: at("porto"),
  name: "Porto",
  startDate: "2027-01-01",
  endDate: "2027-01-03",
  notes: "Bring cash",
  checklist: "- [ ] Passport\n- [x] Charger",
  reservations: [lunch.id],
};
const base: Records = { trips: [porto], reservations: [lunch] };
const withTrip = (patch: Partial<Trip>, records = base): Records => ({
  ...records,
  trips: records.trips.map((trip) => (trip.id === porto.id ? { ...trip, ...patch } : trip)),
});
const device = () => localStorage;
const never = new AbortController().signal;
const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
});
beforeEach(() => memory.clear());

describe("what the person changed", () => {
  it("is nothing between the same records, or where only their versions differ", () => {
    expect(differences(base, withTrip({ etag: "2", modified: "later", destination: "" }))).toEqual(
      [],
    );
  });
  it("is the fields that differ, with the dates as one", () => {
    const now = withTrip({
      name: "Oporto",
      endDate: "2027-01-05",
      notes: undefined,
      archived: true,
    });
    expect(differences(base, now)).toEqual([
      { kind: "field", id: porto.id, field: "name", from: "Porto", to: "Oporto" },
      {
        kind: "field",
        id: porto.id,
        field: "dates",
        from: "2027-01-01 2027-01-03",
        to: "2027-01-01 2027-01-05",
      },
      { kind: "field", id: porto.id, field: "archived", from: undefined, to: true },
      { kind: "field", id: porto.id, field: "notes", from: "Bring cash", to: undefined },
    ]);
  });
  it("is each item added, removed or ticked on the packing list", () => {
    const now = withTrip({ checklist: "- [x] Passport\n- [ ] Socks\n- [ ] Socks" });
    expect(differences(base, now)).toMatchObject([
      { kind: "tick", text: "Passport", nth: 0, done: true },
      { kind: "unpack", text: "Charger", nth: 0 },
      { kind: "pack", text: "Socks", nth: 0 },
      { kind: "pack", text: "Socks", nth: 1 },
    ]);
  });
  it("is trips and bookings added, changed, taken off and deleted", () => {
    const tea = { ...lunch, id: `${ROOT}trips/reservations/tea.ttl#it`, title: "Tea" };
    const now: Records = {
      trips: [{ ...porto, id: at("faro"), name: "Faro", reservations: [tea.id, lunch.id] }],
      reservations: [{ ...lunch, title: "Brunch" }, tea],
    };
    expect(
      differences(base, now).map(({ kind, id, ...op }) => [kind, id, "create" in op && op.create]),
    ).toEqual([
      ["new trip", at("faro"), false],
      ["booking", lunch.id, false],
      ["put", at("faro"), true],
      ["put", at("faro"), false],
      ["delete trip", porto.id, false],
    ]);
    expect(differences(base, withTrip({ reservations: [] }))).toMatchObject([
      { kind: "take off", id: porto.id, item: lunch },
    ]);
  });
  it("gives the person's version when made to the trips as last read, once or twice", () => {
    const tea = { ...lunch, id: `${ROOT}trips/reservations/tea.ttl#it`, title: "Tea" };
    const now: Records = {
      trips: [
        {
          ...porto,
          name: "Oporto",
          notes: "Card",
          checklist: "- [x] Passport",
          reservations: [tea.id],
        },
        { ...porto, id: at("faro"), name: "Faro", reservations: [] },
      ],
      reservations: [{ ...lunch, title: "Brunch" }, tea],
    };
    const ops = differences(base, now);
    const once = ops.reduce(apply, base);
    expect(differences(once, now)).toEqual([]);
    expect(ops.reduce(apply, once)).toEqual(once);
  });
});

it("clears notes, and adds an item to the list only once", () => {
  const now = withTrip({ notes: undefined, checklist: `${porto.checklist}\n- [ ] Socks` });
  const once = differences(base, now).reduce(apply, base);
  expect(once).toEqual(now);
  expect(differences(base, now).reduce(apply, once)).toEqual(now);
});
it("leaves a list without the item as it is", () => {
  const gone = withTrip({ checklist: undefined });
  for (const kind of ["tick", "unpack"] as const)
    expect(apply(gone, { kind, id: porto.id, text: "Passport", nth: 0, done: true })).toEqual(gone);
});
it("takes changes to an item among the notes, where lists were kept at first", () => {
  const notes = "Hi\n\n- [ ] Passport";
  const old = withTrip({ notes, checklist: "- [ ] Passport" });
  const now = withTrip({ notes: "Hi\n\n- [x] Passport", checklist: "- [ ] Passport" });
  expect(differences(old, now).reduce(apply, old)).toEqual(now);
});

describe("how a change stands against the pod", () => {
  const only = (now: Records) => differences(base, now)[0] as ReturnType<typeof differences>[0];
  const stands = (now: Records, latest: Records) => standing(only(now), latest);
  const none: Records = { trips: [], reservations: [] };
  it("is ready where nothing else changed there, and done where the pod has it", () => {
    for (const now of [
      withTrip({ name: "Oporto" }),
      withTrip({ checklist: "- [x] Passport\n- [x] Charger" }),
      withTrip({ checklist: `${porto.checklist}\n- [ ] Socks` }),
      withTrip({ reservations: [] }),
      { ...base, reservations: [{ ...lunch, title: "Brunch" }] },
      { trips: [], reservations: [lunch] },
      { ...base, trips: [porto, { ...porto, id: at("faro"), reservations: [] }] },
    ]) {
      expect(stands(now, base)).toBe("ready");
      expect(stands(now, now)).toBe("done");
    }
  });
  it("is both where the same thing changed there", () => {
    expect(stands(withTrip({ name: "Oporto" }), withTrip({ name: "Braga" }))).toBe("both");
    expect(stands(withTrip({ name: "Oporto" }), withTrip({ notes: "Else" }))).toBe("ready");
    const brunch = { ...base, reservations: [{ ...lunch, title: "Brunch" }] };
    const dinner = { ...base, reservations: [{ ...lunch, title: "Dinner" }] };
    expect(stands(brunch, dinner)).toBe("both");
    expect(stands(withTrip({ reservations: [] }), dinner)).toBe("both");
    const deleted = { trips: [], reservations: [lunch] };
    expect(stands(deleted, withTrip({ notes: "Else" }))).toBe("both");
    expect(stands(deleted, withTrip({ checklist: "- [x] Passport\n- [x] Charger" }))).toBe("both");
    expect(stands(deleted, withTrip({ reservations: [lunch.id, "new"] }))).toBe("both");
  });
  it("is gone where its trip or booking was deleted", () => {
    expect(stands(withTrip({ name: "Oporto" }), none)).toBe("gone");
    expect(stands(withTrip({ checklist: undefined }), none)).toBe("gone");
    expect(stands({ ...base, reservations: [{ ...lunch, title: "Brunch" }] }, none)).toBe("gone");
    const tea = { ...lunch, id: "tea", title: "Tea" };
    const added = { ...withTrip({ reservations: [lunch.id, "tea"] }), reservations: [lunch, tea] };
    expect(stands(added, none)).toBe("gone");
  });
});

describe("what is kept on the device", () => {
  it("adds to what another tab kept, and is forgotten once nothing differs", () => {
    const kept = keptChanges(device, "k");
    expect(kept.read()).toBeUndefined();
    expect(kept.add(base, withTrip({ name: "Oporto" }), 5)).toBe(true);
    const faro = { ...porto, id: at("faro"), reservations: [] };
    const more = { ...base, trips: [porto, faro] };
    kept.add(more, withTrip({ notes: "Card" }, more), 6);
    expect(queued(kept.read()).map(({ label }) => label)).toEqual([
      "Change the name of “Oporto”",
      "Change the notes of “Oporto”",
    ]);
    expect(JSON.parse(memory.get("k") as string).waiting).toHaveLength(2);
    for (const op of differences(base, withTrip({ name: "Oporto", notes: "Card" })))
      kept.settle(op);
    expect(memory.size).toBe(0);
    kept.settle({ kind: "delete trip", id: porto.id, trip: porto, bookings: [lunch] });
    kept.readdress("a", "b");
    expect(memory.size).toBe(0);
    kept.add(base, withTrip({ name: "Oporto" }));
    kept.discard();
    expect(memory.size).toBe(0);
    expect(queued(undefined)).toEqual([]);
  });
  it("reads nothing from words that are not a record, and says when the device is full", () => {
    memory.set("k", "{");
    expect(keptChanges(device, "k").read()).toBeUndefined();
    memory.set("k", '{"base":{},"now":{},"at":1}');
    expect(keptChanges(device, "k").read()).toBeUndefined();
    const full = () => {
      throw new Error("Blocked");
    };
    expect(keptChanges(full, "k").add(base, withTrip({ name: "Oporto" }))).toBe(false);
  });
  it("lays the changes over the trips as last read", () => {
    expect(over(undefined, base)).toBe(base);
    const now = withTrip({ name: "Oporto" });
    expect(
      over({ waiting: differences(base, now), at: 1 }, withTrip({ notes: "Else" })).trips[0],
    ).toMatchObject({
      name: "Oporto",
      notes: "Else",
    });
  });
  it("gives new records the address they are to have", () => {
    const { trips, reservations } = addressed(
      {
        trips: [porto, { ...porto, id: "pending:a", reservations: ["pending:b"] }],
        reservations: [lunch, { ...lunch, id: "pending:b" }],
      },
      ROOT,
    );
    expect(trips[0]).toMatchObject({ id: porto.id });
    expect(trips[1]?.id).toMatch(/^https:\/\/ana\.example\/trips\/[\w-]+\.ttl#it$/);
    expect(trips[1]?.reservations).toEqual([reservations[1]?.id]);
    expect(reservations[1]?.id).toContain("/trips/reservations/");
  });
  it("names each change", () => {
    const named = (now: Records) => differences(base, now).map((op) => aboutOf(op, now));
    expect(named(withTrip({ cover: "sea", checklist: undefined, reservations: [] }))).toEqual([
      "the cover of “Porto”",
      "the packing list of “Porto”",
      "the packing list of “Porto”",
      "the booking “Lunch”",
    ]);
    const plain = { ...lunch, title: undefined };
    expect(named({ ...base, reservations: [plain] })).toEqual(["the booking “Booking”"]);
    expect(named({ ...base, reservations: [{ ...plain, kind: "LodgingReservation" }] })).toEqual([
      "the booking “Stay”",
    ]);
    expect(named({ trips: [], reservations: [] })).toEqual(["the trip “Porto”"]);
    const op = differences(base, withTrip({ name: "Oporto" }))[0];
    expect(aboutOf(op as NonNullable<typeof op>, { trips: [], reservations: [] })).toBe(
      "the name of “a trip”",
    );
  });
});

/** A pod with a trip, and Trips on this device with no connection. */
async function away() {
  const live = await tripsPod();
  const id = await live.make("Lisbon", [stay]);
  live.state.editWords(id, (now) => addItems(now, [{ text: "Passport", done: false }]));
  await live.settle();
  const kept = keptChanges(device, "k");
  const { trips, reservations } = live.state.getSnapshot();
  const root = live.store.base.replace(/trips\/$/, "");
  const told = vi.fn();
  const store = offlineStore(root, { trips, reservations }, (a, b) => kept.add(a, b));
  const state = createTripsState(store, { trips, reservations }, told);
  const idle = async () => {
    while (state.getSnapshot().saving) await new Promise((done) => setTimeout(done, 0));
  };
  const back = () => replay(kept, live.state, never);
  return { ...live, id, kept, offline: state, idle, back, told };
}
const nothing = { both: [], gone: [], failed: [] };

describe("saving the changes once the pod answers", () => {
  it("saves every kind of change, and nothing twice", async () => {
    const t = await away();
    const casa = t.booking("Casa Azul", t.id) as Reservation;
    t.offline.edit(t.id, { name: "Lisboa", endDate: "2027-01-12" });
    t.offline.editWords(t.id, (now) =>
      tickItem(
        addItems(now, [{ text: "Socks", done: false }]),
        {
          field: "checklist",
          text: "Passport",
          nth: 0,
        },
        true,
      ),
    );
    t.offline.editWords(t.id, (now) => ({ ...now, notes: "Tram 28" }));
    t.offline.editBooking(casa.id, { ...stay, reservationNumber: "HOTEL8" });
    t.offline.addBooking(t.id, dinner);
    t.offline.add({ ...lisbon, id: "pending:new", name: "Evora" });
    await t.idle();
    const evora = t.offline.resolveId("pending:new");
    t.offline.addBooking(evora, { ...dinner, title: "Fialho" });
    await t.idle();
    expect(t.told).not.toHaveBeenCalled();
    const copy = memory.get("k") as string;
    expect(await t.back()).toEqual(nothing);
    expect(memory.size).toBe(0);
    const check = () => {
      const { trips } = t.state.getSnapshot();
      expect(trips.filter(({ name }) => name === "Evora")).toHaveLength(1);
      expect(t.trip(evora).reservations).toHaveLength(1);
      expect(t.trip(t.id)).toMatchObject({
        name: "Lisboa",
        endDate: "2027-01-12",
        notes: "Tram 28",
      });
      expect(t.trip(t.id).reservations).toHaveLength(2);
      expect(readWords(t.trip(t.id)).packing).toMatchObject([
        { text: "Passport", done: true },
        { text: "Socks", done: false },
      ]);
      expect(t.booking("Casa Azul", t.id)?.reservationNumber).toBe("HOTEL8");
      expect(t.booking("Marisol", t.id)).toBeDefined();
      expect(t.booking("Fialho", evora)).toBeDefined();
    };
    check();
    // Closed before the record was cleared: everything is there already.
    memory.set("k", copy);
    t.calls.length = 0;
    expect(await t.back()).toEqual(nothing);
    expect(t.calls.filter((call) => !/^(GET|HEAD)/.test(call))).toEqual([]);
    expect(memory.size).toBe(0);
    check();
  });
  it("deletes what was deleted, and moves a booking without deleting it", async () => {
    const t = await away();
    const other = await t.make("Braga", [dinner]);
    await t.settle();
    const { trips, reservations } = t.state.getSnapshot();
    const casa = t.booking("Casa Azul", t.id) as Reservation;
    const now: Records = {
      trips: trips.map((trip) =>
        trip.id === t.id
          ? { ...trip, reservations: [] }
          : trip.id === other
            ? { ...trip, reservations: [casa.id] }
            : trip,
      ),
      reservations,
    };
    t.kept.add({ trips, reservations }, now);
    expect(await t.back()).toEqual(nothing);
    expect(t.trip(t.id).reservations).toEqual([]);
    expect(t.booking("Casa Azul", other)?.id).toBe(casa.id);
    const after = t.state.getSnapshot();
    t.kept.add(after, { ...after, trips: after.trips.filter(({ id }) => id !== other) });
    expect(await t.back()).toEqual(nothing);
    expect(t.state.getSnapshot().trips.some(({ id }) => id === other)).toBe(false);
  });
  it("keeps the pod's version of what changed there too, until the person chooses", async () => {
    const t = await away();
    t.offline.edit(t.id, { name: "Mine", destination: "Portugal" });
    await t.idle();
    t.state.edit(t.id, { name: "Theirs" });
    await t.settle();
    const { both, gone, failed } = await t.back();
    expect([both.length, gone, failed]).toEqual([1, [], []]);
    expect(t.trip(t.id)).toMatchObject({ name: "Theirs", destination: "Portugal" });
    expect(queued(t.kept.read())).toHaveLength(1);
    expect(await send(both, t.state, never, true)).toBe(true);
    expect(t.trip(t.id).name).toBe("Mine");
  });
  it("tells of a trip that was deleted somewhere else, and lets the changes go", async () => {
    const t = await away();
    t.offline.edit(t.id, { name: "Mine" });
    await t.idle();
    t.state.removeTrip(t.id);
    await t.settle();
    expect((await t.back()).gone).toHaveLength(1);
    expect(memory.size).toBe(0);
  });
  it("keeps what the pod refused", async () => {
    const t = await away();
    t.offline.edit(t.id, { name: "Mine" });
    await t.idle();
    t.wire.refuse = (method) =>
      method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    expect((await t.back()).failed).toHaveLength(1);
    expect(queued(t.kept.read())).toHaveLength(1);
  });
  it("takes deletions back on the device, and deletes for good only what stays deleted", async () => {
    const t = await away();
    const casa = t.booking("Casa Azul", t.id) as Reservation;
    const undo = t.offline.removeBooking(casa.id, t.id);
    await t.idle();
    expect(queued(t.kept.read()).map(({ label }) => label)).toEqual([
      "Remove the booking “Casa Azul”",
    ]);
    undo();
    await t.idle();
    expect(memory.size).toBe(0);
    const back = t.offline.removeTrip(t.id);
    await t.idle();
    expect(queued(t.kept.read())[0]?.label).toBe("Delete the trip “Lisbon”");
    back();
    await t.idle();
    expect(memory.size).toBe(0);
    t.offline.removeBooking(casa.id, t.id);
    await t.idle();
    expect(await t.back()).toEqual(nothing);
    expect(t.trip(t.id).reservations).toEqual([]);
    expect(t.state.getSnapshot().reservations.some(({ id }) => id === casa.id)).toBe(false);
  });
  it("keeps the marks of a booking from an email, new or changed", async () => {
    const store = offlineStore(ROOT, base, () => true);
    const mail = { ...dinner, trust: "unverified" as const };
    const added = await store.addReservation(mail);
    expect(added).not.toHaveProperty("origin");
    const changed = await store.updateReservation(added, { ...mail, title: "Tasca" });
    expect(changed).toMatchObject({ id: added.id, title: "Tasca", trust: "unverified" });
    expect(await store.load()).toEqual({ ...base, reservations: [lunch, changed] });
  });
  it("says so when the device can't keep a change", async () => {
    const told = vi.fn();
    const state = createTripsState(
      offlineStore(ROOT, base, () => false),
      base,
      told,
    );
    state.edit(porto.id, { name: "Oporto" });
    await vi.waitFor(() => expect(told).toHaveBeenCalledOnce());
    expect(state.getSnapshot().trips[0]?.name).toBe("Porto");
  });
  it("never deletes a booking whose move to another trip couldn't be saved", async () => {
    for (const gone of [true, false]) {
      memory.clear();
      const t = await away();
      const other = await t.make("Braga", []);
      const casa = t.booking("Casa Azul", t.id) as Reservation;
      const { trips, reservations } = t.state.getSnapshot();
      const reserved = (id: string) => (id === t.id ? [] : [casa.id]);
      t.kept.add(
        { trips, reservations },
        {
          trips: trips.map((trip) =>
            trip.id === t.id || trip.id === other
              ? { ...trip, reservations: reserved(trip.id) }
              : trip,
          ),
          reservations,
        },
      );
      if (gone) {
        t.state.removeTrip(other);
        await t.settle();
      } else
        t.wire.refuse = (method) =>
          method === "PUT" ? new Response(null, { status: 403 }) : undefined;
      const result = await t.back();
      expect([result.gone.length, result.failed.length]).toEqual(gone ? [1, 0] : [0, 2]);
      expect(t.booking("Casa Azul", t.id)?.id).toBe(casa.id);
      expect(memory.size).toBe(gone ? 0 : 1);
    }
  });
  it("leaves notes that were written somewhere else while these were on their way", async () => {
    const t = await away();
    const [op] = differences(
      { trips: [t.trip(t.id)], reservations: [] },
      { trips: [{ ...t.trip(t.id), notes: "Mine" }], reservations: [] },
    );
    t.state.editWords(t.id, (now) => ({ ...now, notes: "Theirs" }));
    await t.settle();
    expect(await send([op as NonNullable<typeof op>], t.state, never)).toBe(false);
    expect(t.trip(t.id).notes).toBe("Theirs");
  });
  it("follows a new trip and booking to the addresses the pod chose for them", async () => {
    const t = await away();
    t.wire.refuse = (method, url) =>
      method === "PUT" && /mine/.test(url) ? new Response(null, { status: 409 }) : undefined;
    const root = t.store.base;
    const { trips, reservations } = t.state.getSnapshot();
    const item: Reservation = { ...dinner, id: `${root}reservations/mine.ttl#it` };
    const made = { ...lisbon, id: `${root}mine.ttl#it`, name: "Evora", reservations: [item.id] };
    t.kept.add(
      { trips, reservations },
      { trips: [...trips, made], reservations: [...reservations, item] },
    );
    expect(await t.back()).toEqual(nothing);
    const evora = t.state.getSnapshot().trips.filter(({ name }) => name === "Evora");
    expect(evora).toHaveLength(1);
    expect(evora[0]?.id).not.toBe(made.id);
    expect(evora[0]?.reservations).toHaveLength(1);
    expect(memory.size).toBe(0);
  });
  it("takes up a new trip an earlier try saved at another address", async () => {
    const t = await away();
    const { trips, reservations } = t.state.getSnapshot();
    const created = "2026-12-01T10:00:00.000Z";
    const made = { ...lisbon, id: `${t.store.base}mine.ttl#it`, name: "Evora", created };
    t.kept.add({ trips, reservations }, { trips: [...trips, made], reservations });
    t.state.add({ ...made, id: "pending:first" });
    await t.settle();
    expect(await t.back()).toEqual(nothing);
    expect(t.state.getSnapshot().trips.filter(({ name }) => name === "Evora")).toHaveLength(1);
    expect(memory.size).toBe(0);
  });
  it("takes up a new booking an earlier try saved at another address", async () => {
    const t = await away();
    t.offline.addBooking(t.id, dinner);
    await t.idle();
    t.state.addBooking(t.id, dinner);
    await t.settle();
    expect(await t.back()).toEqual(nothing);
    expect(t.trip(t.id).reservations).toHaveLength(2);
    expect(memory.size).toBe(0);
  });
  it("stops where it is when Trips closes, and keeps the rest", async () => {
    const t = await away();
    t.offline.edit(t.id, { name: "Mine" });
    t.offline.addBooking(t.id, dinner);
    await t.idle();
    const closing = new AbortController();
    const replayed = replay(t.kept, t.state, closing.signal);
    closing.abort();
    expect(await replayed).toEqual(nothing);
    expect(queued(t.kept.read())).toHaveLength(2);
  });
  it("recognises a new record that was saved at another address", () => {
    const made = { ...porto, id: at("server"), created: "2027-01-01T10:00:00.000Z" };
    const op = { kind: "new trip", id: at("mine"), trip: { ...made, id: at("mine") } } as const;
    expect(savedElsewhere(op, { ...base, trips: [porto, made] })).toBe(at("server"));
    const tea = { ...lunch, id: "mine", title: "Tea" };
    const put = { kind: "put", id: porto.id, item: tea, create: true } as const;
    const latest = {
      ...withTrip({ reservations: [lunch.id, "theirs"] }),
      reservations: [lunch, { ...tea, id: "theirs" }],
    };
    expect(savedElsewhere(put, latest)).toBe("theirs");
    const kept = keptChanges(device, "k");
    kept.add(base, {
      ...withTrip({ reservations: [lunch.id, "mine"] }),
      reservations: [lunch, tea],
    });
    kept.readdress("mine", "theirs");
    expect(over(kept.read(), base).trips[0]?.reservations).toEqual([lunch.id, "theirs"]);
  });
});

it("keeps a new trip and its new bookings together if creating the trip is refused", async () => {
  const kit = await tripsPod();
  const fresh = addressed(
    {
      trips: [{ ...lisbon, reservations: ["pending:meal"] }],
      reservations: [{ ...dinner, id: "pending:meal" }],
    },
    kit.session.storageUrl,
  );
  const kept = keptChanges(device, "k");
  kept.add({ trips: [], reservations: [] }, fresh);
  kit.wire.refuse = (method) =>
    ["POST", "PUT"].includes(method) ? new Response(null, { status: 403 }) : undefined;
  const result = await replay(kept, kit.state, never);
  expect(result.failed.map((op) => op.kind)).toEqual(["new trip", "put"]);
  expect(result.gone).toHaveLength(0);
  expect(queued(kept.read())).toHaveLength(2);
  kit.wire.refuse = undefined;
  expect((await replay(kept, kit.state, never)).failed).toHaveLength(0);
  assert.isDefined(fresh.trips[0]);
  expect(kit.booking("Marisol", fresh.trips[0].id)).toBeDefined();
});
it("keeps offline changes if a partial read misses the trip", async () => {
  const kept = keptChanges(device, "k");
  kept.add(base, withTrip({ notes: "Keep this" }));
  const kit = await tripsPod();
  const state = createTripsState(
    kit.store,
    { trips: [], reservations: [], incomplete: true },
    vi.fn(),
  );
  const result = await replay(kept, state, never);
  expect(result.failed).toHaveLength(1);
  expect(over(kept.read(), base).trips[0]?.notes).toBe("Keep this");
});

it("recognises an online creation when the confirmation never came back", async () => {
  const t = await tripsPod();
  const { store } = t;
  const snapshot = await store.load();
  const kept = keptChanges(device, "k");
  const save = vi.fn(store.saveTrip);
  const state = createTripsState(
    {
      ...store,
      saveTrip: async (...args: Parameters<typeof save>) => {
        await save(...args);
        await new Promise((done) => setTimeout(done, 5));
        throw new TypeError("Disconnected after the write");
      },
    },
    snapshot,
    vi.fn(),
    undefined,
    undefined,
    undefined,
    {
      keepUnsent: (confirmed, now) => kept.add(confirmed, addressed(now, t.session.storageUrl)),
    },
  );
  state.add({ ...lisbon, name: "Coastal path" });
  await state.finished();
  const latest = await store.load();
  expect(over(kept.read(), snapshot).trips[0]?.created).toBe(latest.trips[0]?.created);
  const reopened = createTripsState({ ...store, saveTrip: save }, latest, vi.fn());
  expect(await replay(kept, reopened, never)).toEqual(nothing);
  expect(save).toHaveBeenCalledTimes(1);
  expect(kept.read()).toBeUndefined();
  expect((await store.load()).trips).toHaveLength(1);
});

it("does not attach a booking to an unrelated trip created at the same time", () => {
  const created = "2027-01-01T08:00:00.000Z";
  const item = { ...porto, created, id: at("mine") };
  expect(
    savedElsewhere(
      { kind: "new trip", id: item.id, trip: item },
      {
        ...base,
        trips: [porto, { ...item, id: at("other"), name: "Separate holiday" }],
      },
    ),
  ).toBeUndefined();
});

it("gives a person plain details to copy without internal names and ticket URLs", () => {
  const plan = changeText({ kind: "new trip", id: porto.id, trip: porto });
  expect(plan).toContain("New trip");
  expect(plan).toContain("start date: 2027-01-01");
  expect(plan).not.toContain(porto.id);
  const entry = {
    kind: "put",
    id: porto.id,
    create: true,
    item: {
      ...lunch,
      reservationNumber: "TICKET9",
      underName: "Lee",
      tickets: [{ name: "Private", url: "https://private.example/ticket" }],
    },
  } as const;
  const text = changeText({ ...entry, item: { ...entry.item, tickets: [...entry.item.tickets] } });
  expect(text).toContain("Add booking");
  expect(text).toContain("Restaurant");
  expect(text).toContain("confirmation number: TICKET9");
  expect(text).toContain("under name: Lee");
  expect(text).not.toMatch(/Reservation|private.example|Private/);
  expect(
    changeText({ kind: "booking", id: lunch.id, from: lunch, to: { ...lunch, title: "Supper" } }),
  ).toBe("Edit booking\ntitle: Supper");
  expect(changeText({ kind: "take off", id: porto.id, item: lunch })).toContain("Remove booking");
  expect(
    changeText({ kind: "delete trip", id: porto.id, trip: porto, bookings: [lunch] }),
  ).toContain("Delete trip");
});
it("waits for consent when a copy has no usable record of the previous audience", async () => {
  const t = await away();
  t.offline.edit(t.id, { name: "Books and cafés" });
  await t.idle();
  const result = await replay(t.kept, t.state, never, {
    readers: () => ({ people: [], editors: [], link: true }),
    retainMissing: true,
  });
  expect(result.wider).toHaveLength(1);
  expect(t.trip(t.id).name).toBe("Lisbon");
  expect(over(t.kept.read(), t.state.getSnapshot()).trips[0]?.name).toBe("Books and cafés");
});

it.each([
  true,
  false,
])("follows an interrupted trip creation even if another tab edited the draft while it was saving (renamed %s)", async (renamed) => {
  const t = await away();
  t.offline.add({ ...lisbon, id: "pending:walk", name: "First day" });
  await t.idle();
  const original = t.offline.resolveId("pending:walk");
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  const save = t.store.saveTrip;
  const requests = vi.spyOn(t.store, "saveTrip").mockImplementationOnce(async (trip, options) => {
    const accepted = await save(renamed ? { ...trip, id: "pending:server" } : trip, options);
    started.resolve();
    await reply.promise;
    return accepted;
  });
  const tab = new AbortController();
  const first = replay(t.kept, t.state, tab.signal);
  await started.promise;
  t.offline.edit(original, { name: "Trail with lunch", notes: "Pack a raincoat" });
  await t.idle();
  tab.abort();
  reply.resolve();
  await first;
  await t.settle();
  expect(
    over(t.kept.read(), t.state.getSnapshot()).trips.find(({ id }) => id === original)?.name,
  ).toBe("Trail with lunch");
  expect(await t.back()).toEqual(nothing);
  const saved = (await t.store.load()).trips.filter(({ id }) => id !== t.id);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ name: "Trail with lunch", notes: "Pack a raincoat" });
  expect(requests.mock.calls.filter(([trip]) => !trip.etag)).toHaveLength(1);
  expect(t.kept.read()).toBeUndefined();
});

it("keeps the only copy if there is no room to record a trip about to be sent", async () => {
  const t = await away();
  t.offline.add({ ...lisbon, id: "pending:walk", name: "Trail" });
  await t.idle();
  const request = vi.spyOn(t.store, "saveTrip");
  const full = keptChanges(
    () => ({
      ...device(),
      setItem: () => {
        throw new Error("Full");
      },
    }),
    "k",
  );
  const before = memory.get("k");
  const result = await replay(full, t.state, never);
  expect(result.failed).toMatchObject([{ kind: "new trip" }]);
  expect(memory.get("k")).toBe(before);
  expect(request).not.toHaveBeenCalled();
  expect(await t.back()).toEqual(nothing);
  expect(request).toHaveBeenCalledOnce();
});

it("keeps the previous offers of two waiting trips separate if one address changes", () => {
  const a = { ...lisbon, id: at("a") };
  const b = { ...lisbon, id: at("b") };
  const kept = keptChanges(device, "k");
  kept.add(base, { ...base, trips: [porto, a, b] });
  for (const trip of [a, b]) {
    const changes = kept.read();
    assert.isDefined(changes);
    const op = changes.waiting.find((op) => op.id === trip.id);
    assert.isDefined(op);
    expect(kept.begin([op])).toEqual([{ ...op, sending: expect.any(String) }]);
  }
  kept.readdress(a.id, at("server"));
  const sent = kept.read()?.waiting;
  expect(sent).toEqual([
    {
      kind: "new trip",
      sending: expect.any(String),
      id: at("server"),
      trip: { ...a, id: at("server") },
    },
    { kind: "new trip", sending: expect.any(String), id: b.id, trip: b },
  ]);
  const [first, second] = sent ?? [];
  assert.isDefined(first);
  expect(first.sending).not.toBe(second?.sending);
  expect(kept.settle(first)).toBe(true);
  expect(kept.read()?.waiting).toEqual([second]);
});

it.each([
  "cancel",
  "action",
] as const)("keeps the original booking safe when deciding on a move to a newly shared trip (%s)", async (choice) => {
  const t = await away();
  const other = await t.make("Braga", []);
  const hotel = t.booking("Casa Azul", t.id);
  assert.isDefined(hotel);
  const { trips, reservations } = t.state.getSnapshot();
  t.kept.add(
    { trips, reservations },
    {
      reservations,
      trips: trips.map((trip) =>
        trip.id === t.id
          ? { ...trip, reservations: [] }
          : trip.id === other
            ? { ...trip, reservations: [hotel.id] }
            : trip,
      ),
    },
  );
  const back = () =>
    replay(t.kept, t.state, never, {
      readers: (id) => (id === other ? { people: [], editors: [], link: true } : undefined),
      retainMissing: true,
    });
  t.calls.length = 0;
  const result = await back();
  expect(result.wider).toMatchObject([{ kind: "put", id: other }]);
  expect(t.booking("Casa Azul", t.id)).toBeDefined();
  message.mockClear();
  const retry = vi.fn();
  tellReplayed(result, t.kept, t.state, never, vi.fn(), retry);
  const [text, options] = message.mock.lastCall ?? [];
  expect(text).toContain("More people can now open");
  options[choice].onClick();
  await t.settle();
  expect(await back()).toEqual(nothing);
  expect(t.calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  expect(t.trip(t.id).reservations).toEqual(choice === "cancel" ? [hotel.id] : []);
  expect(t.trip(other).reservations).toEqual(choice === "cancel" ? [] : [hotel.id]);
  expect(t.kept.read()).toBeUndefined();
  expect(retry).toHaveBeenCalledTimes(choice === "cancel" ? 0 : 1);
  expect(message).toHaveBeenCalledOnce();
});

it.each([
  true,
  false,
])("settles a replayed rename only from its own result (refused %s)", async (refused) => {
  const t = await away();
  const other = await t.make("Braga", []);
  t.offline.edit(t.id, { name: "My new name" });
  await t.idle();
  const save = t.store.saveTrip;
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  vi.spyOn(t.store, "saveTrip").mockImplementation(async (trip, options) => {
    if (trip.id === t.id) {
      started.resolve();
      await response.promise;
    }
    if ((trip.id === t.id) === refused) throw new Error("Refused");
    return save(trip, options);
  });
  const sending = t.back();
  await started.promise;
  t.state.edit(other, { archived: true });
  response.resolve();
  const result = await sending;
  await t.settle();
  const stored = (await t.store.load()).trips;
  expect(stored.find((trip) => trip.id === t.id)?.name).toBe(refused ? "Lisbon" : "My new name");
  expect(!!stored.find((trip) => trip.id === other)?.archived).toBe(refused);
  expect(result.failed).toHaveLength(refused ? 1 : 0);
  expect(queued(t.kept.read())).toHaveLength(refused ? 1 : 0);
});

describe("the information a waiting edit needs", () => {
  const other = { ...porto, id: at("unrelated"), name: "Private itinerary", reservations: [] };
  const loaded = {
    trips: [porto, other],
    reservations: [{ ...lunch, reservationNumber: "TABLE-SECRET" }],
  };
  const readers = {
    [porto.id]: { people: ["seen"], editors: [], link: false },
    [lunch.id]: { people: ["other reader"], editors: [], link: false },
    [other.id]: { people: ["former editor"], editors: [], link: false },
  };
  const renamed = withTrip({ name: "Oporto" }, loaded);
  const edit = { kind: "field", id: porto.id, field: "name", from: "Porto", to: "Oporto" };
  it("persists a rename and its audience alone, including after a second edit settles", () => {
    const kept = keptChanges(device, "k");
    kept.add(loaded, renamed, 1, readers);
    const verify = () => {
      const text = memory.get("k") as string;
      expect(text).not.toMatch(
        /TABLE-SECRET|Bring cash|Charger|Private itinerary|other reader|former editor|lunch/,
      );
      expect(JSON.parse(text)).toMatchObject({
        waiting: [edit],
        readers: { [porto.id]: readers[porto.id] },
      });
      expect(over(kept.read(), loaded)).toEqual(renamed);
    };
    verify();
    const changed = { ...renamed, reservations: [{ ...lunch, title: "Brunch" }] };
    kept.add(renamed, changed, 2, readers);
    expect(memory.get("k")).toContain("TABLE-SECRET");
    const [booking] = differences(renamed, changed);
    assert.isDefined(booking);
    kept.settle(booking);
    verify();
  });
  it("migrates a legacy queue on read without losing its time, pause, or pending values", () => {
    const kept = keptChanges(device, "k");
    memory.set(
      "k",
      JSON.stringify({ at: 1, base: loaded, now: renamed, paused: "access", readers }),
    );
    const pending = kept.read();
    expect(pending).toMatchObject({ at: 1, paused: "access" });
    expect(over(pending, loaded)).toEqual(renamed);
    expect(memory.get("k")).not.toMatch(
      /TABLE-SECRET|Bring cash|Private itinerary|other reader|former editor/,
    );
    expect(JSON.parse(memory.get("k") as string).waiting).toEqual([edit]);
  });
  it("composes edits from separate tabs and rebases later typing on the exact settled value", () => {
    const kept = keptChanges(device, "k");
    kept.add(loaded, renamed);
    const [original] = kept.begin(differences(loaded, renamed)) ?? [];
    assert.isDefined(original);
    kept.add(loaded, withTrip({ name: "Douro" }, loaded));
    expect(queued(kept.read())).toHaveLength(1);
    expect(kept.read()?.waiting[0]).toEqual(original);
    expect(kept.settle(original)).toBe(true);
    expect(over(kept.read(), renamed).trips[0]?.name).toBe("Douro");
    expect(JSON.parse(memory.get("k") as string).waiting).toEqual([
      { ...edit, from: "Oporto", to: "Douro" },
    ]);
    kept.add(withTrip({ name: "Douro" }, loaded), renamed);
    expect(kept.read()).toBeUndefined();
  });
});

describe("composing and settling individual edits", () => {
  it("keeps the first value of a booking until the last edit is acknowledged", () => {
    const kept = keptChanges(device, "k");
    const brunch = { ...base, reservations: [{ ...lunch, title: "Brunch" }] };
    const tea = { ...base, reservations: [{ ...lunch, title: "Tea" }] };
    kept.add(base, brunch);
    kept.add(brunch, tea);
    expect(kept.read()?.waiting).toEqual(differences(base, tea));
    kept.add(tea, brunch);
    const [sent] = kept.begin(differences(base, brunch)) ?? [];
    assert.isDefined(sent);
    kept.add(base, tea);
    expect(kept.read()?.waiting).toEqual([sent, ...differences(brunch, tea)]);
    expect(kept.settle(sent)).toBe(true);
    expect(kept.read()?.waiting).toEqual(differences(brunch, tea));
    kept.add(tea, brunch);
    expect(kept.read()).toBeUndefined();
  });
  it("keeps a new booking and later edits together when moving before its first save", async () => {
    const live = await tripsPod();
    const from = await live.make("Start", []);
    const to = await live.make("End", []);
    const saved = live.state.getSnapshot();
    const kept = keptChanges(device, "k");
    const store = offlineStore(live.session.storageUrl, saved, (a, b) => kept.add(a, b));
    const state = createTripsState(store, saved, vi.fn());
    state.addBooking(from, stay);
    await state.finished();
    const [item] = state.getSnapshot().reservations;
    assert.isDefined(item);
    state.editBooking(item.id, { ...stay, title: "Later check-in" });
    state.move(item.id, from, to);
    await state.finished();
    expect(kept.read()?.waiting).toMatchObject([
      { kind: "put", create: true, id: to, item: { title: "Later check-in" } },
    ]);
    expect(await replay(kept, live.state, never)).toEqual(nothing);
    expect(live.trip(from).reservations).toEqual([]);
    expect(live.booking("Later check-in", to)).toBeDefined();
  });
  it("keeps only the later change to a newly saved booking, even if the server chose its address", () => {
    const kept = keptChanges(device, "k");
    const blank = { ...withTrip({ reservations: [] }), reservations: [] };
    kept.add(blank, base);
    const [sent] = kept.begin(differences(blank, base)) ?? [];
    assert.isDefined(sent);
    kept.add(base, { ...base, reservations: [{ ...lunch, title: "Tea" }] });
    expect(kept.read()?.waiting[0]).toEqual(sent);
    expect(kept.settle(sent)).toBe(true);
    kept.readdress(lunch.id, at("accepted"));
    const id = at("accepted");
    expect(kept.read()?.waiting).toEqual([
      { kind: "booking", id, from: { ...lunch, id }, to: { ...lunch, id, title: "Tea" } },
    ]);
  });
  it("distinguishes removing a checked item, re-adding it and ticking it again", () => {
    const kept = keptChanges(device, "k");
    const removed = withTrip({ checklist: "- [ ] Passport" });
    const unticked = withTrip({ checklist: "- [ ] Passport\n- [ ] Charger" });
    kept.add(base, removed);
    kept.add(removed, unticked);
    expect(kept.read()?.waiting).toEqual(differences(base, unticked));
    kept.add(unticked, removed);
    const [sent] = kept.begin(differences(base, removed)) ?? [];
    assert.isDefined(sent);
    kept.add(removed, unticked);
    expect(kept.read()?.waiting).toEqual([sent, ...differences(removed, unticked)]);
    expect(kept.settle(sent)).toBe(true);
    expect(kept.read()?.waiting).toEqual(differences(removed, unticked));
    kept.add(unticked, base);
    expect(kept.read()?.waiting).toEqual(differences(removed, base));
    kept.add(base, removed);
    expect(kept.read()).toBeUndefined();
    kept.add(removed, base);
    const [adding] = kept.begin(differences(removed, base)) ?? [];
    assert.isDefined(adding);
    kept.add(base, unticked);
    expect(kept.read()?.waiting[0]).toEqual(adding);
    expect(kept.settle(adding)).toBe(true);
    expect(kept.read()?.waiting).toEqual(differences(base, unticked));
    kept.add(unticked, removed);
    expect(kept.read()?.waiting).toEqual(differences(base, removed));
  });
  it("compares a delete with the original trip after unrelated tabs and earlier offline changes", () => {
    const kept = keptChanges(device, "k");
    const tea = { ...lunch, id: at("tea"), title: "Tea" };
    const edited = {
      ...withTrip({
        name: "Later",
        checklist: "- [x] Passport\n- [ ] Bag",
        reservations: [tea.id],
      }),
      reservations: [lunch, tea],
    };
    kept.add(base, edited);
    kept.add(edited, { ...edited, trips: [] });
    const waiting = kept.read()?.waiting;
    expect(waiting).toHaveLength(1);
    const [deletion] = waiting ?? [];
    assert.isDefined(deletion);
    expect(standing(deletion, base)).toBe("ready");
    expect(standing(deletion, edited)).toBe("both");
    expect(memory.get("k")).not.toMatch(/Later|Bag|Tea/);
    const fresh = { ...porto, name: "A plan", id: at("new"), reservations: [] };
    const empty = { trips: [], reservations: [] };
    kept.add(empty, { ...empty, trips: [fresh] });
    kept.add({ ...empty, trips: [fresh] }, empty);
    expect(kept.read()?.waiting).toEqual(waiting);
  });
  it("doesn't treat a pre-existing matching trip or booking as a successful retry", () => {
    const fresh = {
      ...porto,
      id: at("another"),
      created: "2027-01-01T12:00:00Z",
      reservations: [],
    };
    const old = { ...porto, created: fresh.created };
    const other = { ...lunch, id: at("another-lunch") };
    const before = { ...base, trips: [old] };
    const [added, put] = differences(before, {
      trips: [{ ...old, reservations: [lunch.id, other.id] }, fresh],
      reservations: [lunch, other],
    });
    assert.isDefined(added);
    assert.isDefined(put);
    expect(savedElsewhere(added, before)).toBeUndefined();
    expect(savedElsewhere(put, before)).toBeUndefined();
  });
  it("keeps a legacy booking edit and excludes a version-only change", () => {
    const seat = { ...lunch, id: at("seat"), title: "Private seat" };
    const before = { ...base, reservations: [lunch, seat] };
    const now = {
      ...base,
      reservations: [
        { ...lunch, title: "Tea" },
        { ...seat, etag: "2" },
      ],
    };
    memory.set("k", JSON.stringify({ base: before, now, waiting: [`booking ${lunch.id}`], at: 1 }));
    expect(keptChanges(device, "k").read()?.waiting).toEqual(differences(before, now));
    expect(memory.get("k")).not.toContain("Private seat");
  });
  it("reads the only copy even if the browser refuses to rewrite a legacy queue", () => {
    const now = withTrip({ name: "Oporto" });
    const raw = JSON.stringify({ base, now, at: 32 });
    const kept = keptChanges(
      () => ({
        getItem: () => raw,
        setItem: () => {
          throw new Error("blocked");
        },
        removeItem: vi.fn(),
      }),
      "k",
    );
    expect(over(kept.read(), base)).toEqual(now);
    memory.set("k", JSON.stringify({ base, now: base, at: 1 }));
    expect(keptChanges(device, "k").read()).toBeUndefined();
    expect(memory.size).toBe(0);
    memory.set("k", JSON.stringify({ waiting: ["old list"], at: 1 }));
    expect(keptChanges(device, "k").read()).toBeUndefined();
  });
});

it("does not replay a delete without the original booking records", () => {
  const text = JSON.stringify({
    at: 1,
    waiting: [{ kind: "delete trip", id: porto.id, trip: porto }],
  });
  memory.set("k", text);
  expect(keptChanges(device, "k").read()).toBeUndefined();
  expect(memory.get("k")).toBe(text);
});

describe("reading only what a pending edit depends on", () => {
  it("migrates old additions without mistaking a similar booking for an interrupted save", () => {
    const sameTitle = { ...lunch, id: at("other"), reservationNumber: "SECOND" };
    const train: Reservation = {
      id: at("train"),
      kind: "TrainReservation",
      title: "Private train",
    };
    const old = { ...base, reservations: [lunch, sameTitle, train] };
    const more = { ...lunch, id: at("later") };
    const now = {
      ...withTrip({ reservations: [lunch.id, more.id] }),
      reservations: [...old.reservations, more],
    };
    memory.set(
      "k",
      JSON.stringify({ base: old, now, at: 2, waiting: [`put ${porto.id} ${more.id}`] }),
    );
    const kept = keptChanges(device, "k");
    expect(kept.read()?.waiting).toEqual(differences(old, now));
    expect(memory.get("k")).not.toMatch(/Private train|SECOND/);
  });
  it("unlinks just the source of a copy without a confirmation number", () => {
    const mail: Reservation = {
      kind: lunch.kind,
      title: "Lunch from Mail",
      id: at("mail"),
      trust: "unverified",
      source: at("message"),
    };
    const other = { ...mail, title: "Another email", id: at("other") };
    const copy = { ...mail, id: at("ours"), source: undefined };
    const extra = { ...copy, title: "Another", id: at("extra") };
    const before = {
      ...withTrip({ reservations: [lunch.id, mail.id, other.id] }),
      reservations: [mail, other, lunch],
    };
    const after = {
      ...withTrip({ reservations: [copy.id, extra.id] }),
      reservations: [...before.reservations, copy, extra],
    };
    expect(differences(before, after)).toMatchObject([
      { kind: "put", item: { id: copy.id }, replaces: [mail] },
      { kind: "put", item: { id: extra.id } },
      { kind: "take off", item: lunch },
      { kind: "take off", item: other },
    ]);
    const kept = keptChanges(device, "k");
    const first = { ...withTrip({ reservations: [copy.id] }), reservations: [lunch, copy] };
    const original = { ...withTrip({ reservations: [mail.id] }), reservations: [mail] };
    kept.add(original, first);
    kept.add(first, withTrip({ reservations: [] }, first));
    expect(kept.read()?.waiting).toEqual([{ kind: "take off", id: porto.id, item: mail }]);
  });
  it("keeps tickets for the latest edit of each booking without retaining the whole trip", () => {
    const kept = keptChanges(device, "k");
    const ticket = (name: string) => ({ name, url: `pending-ticket:${name}` });
    const extra = { ...lunch, id: at("extra"), tickets: [ticket("Lunch")] };
    const edited = { ...lunch, tickets: [ticket("Receipt")] };
    const renamed = {
      ...withTrip({ name: "A meal", reservations: [lunch.id, extra.id] }),
      reservations: [edited, extra],
    };
    kept.add(base, renamed);
    const revised = { ...extra, tickets: [ticket("Bill")] };
    kept.add(renamed, { ...renamed, reservations: [edited, revised] });
    expect(waitingBookings(kept.read())).toEqual([edited, revised]);
    kept.discard();
    expect(waitingBookings(kept.read())).toEqual([]);
  });
  it("follows a renamed trip and its audience to a server-assigned address", () => {
    const kept = keptChanges(device, "k");
    const audience = { people: ["Pat"], editors: [], link: false };
    kept.add(base, withTrip({ name: "Tour" }), 1, { [porto.id]: audience });
    const id = at("server");
    kept.readdress(porto.id, id);
    expect(kept.read()?.waiting).toMatchObject([{ kind: "field", id, to: "Tour" }]);
    expect(kept.read()?.readers).toEqual({ [id]: audience });
  });
  it("keeps concurrent additions separate and applies a new trip only once", () => {
    const kept = keptChanges(device, "k");
    const extra = { ...porto, id: at("new"), name: "New", reservations: [] };
    const before = withTrip({ name: "First" });
    kept.add(base, before);
    const added = { ...base, trips: [porto, extra] };
    kept.add(base, added);
    const changed = { ...extra, name: "Renamed" };
    kept.add(added, { ...added, trips: [porto, changed] });
    const saved = { ...extra, name: "Newer" };
    expect(over(kept.read(), { ...base, trips: [porto, saved] }).trips).toEqual([
      before.trips[0],
      saved,
    ]);
    const pending = kept.read();
    assert.isDefined(pending);
    // Existing queues kept a separate copy of the trip sent before later typing.
    memory.set("k", JSON.stringify({ ...pending, creating: [extra] }));
    expect(kept.read()?.waiting).toMatchObject([
      { kind: "new trip", sending: true, trip: extra },
      { kind: "field", from: extra.name, to: changed.name },
      { kind: "field", to: "First" },
    ]);
    expect(over(kept.read(), added).trips).toEqual([before.trips[0], changed]);
  });
  it("applies repeated removals once and still checks an inline original held with the bookings", () => {
    const kept = keptChanges(device, "k");
    const none = withTrip({ reservations: [] });
    kept.add(base, none);
    kept.add(base, none);
    expect(kept.read()?.waiting).toEqual(differences(base, none));
    kept.add(none, { ...none, trips: [] });
    expect(over(kept.read(), base).trips).toEqual([]);
    const [deletion] = kept.read()?.waiting ?? [];
    assert.isDefined(deletion);
    const changed = withTrip({ inline: [{ ...lunch, title: "Tea" }] });
    expect(standing(deletion, changed)).toBe("both");
  });
  it("shows the latest saved trip while Undo checks whether a deletion was refused", () => {
    const kept = keptChanges(device, "k");
    const gone = { ...base, trips: [] };
    kept.add(base, gone);
    const [op] = kept.read()?.waiting ?? [];
    assert(op?.kind === "delete trip");
    const sent = kept.begin([op]);
    expect(sent).toEqual([{ ...op, sending: expect.any(String) }]);
    kept.add(gone, base);
    const current = withTrip({ notes: "Newer plans" });
    expect(over(kept.read(), current)).toEqual(current);
    kept.add(base, gone);
    expect(kept.read()?.waiting).toEqual(sent);
  });
});

it("keeps original booking values matched with their links after the pod chooses an address", () => {
  const kept = keptChanges(device, "k");
  kept.add(base, { ...base, trips: [] });
  const id = at("pod-chosen");
  kept.readdress(lunch.id, id);
  const [op] = kept.read()?.waiting ?? [];
  assert(op?.kind === "delete trip");
  expect(op.trip.reservations).toEqual([id]);
  expect(op.bookings).toEqual([{ ...lunch, id }]);
  const now = {
    ...withTrip({ reservations: [id] }),
    reservations: [{ ...lunch, id, title: "Changed" }],
  };
  expect(standing(op, now, () => true)).toBe("both");
});

it("keeps unrelated typing when an unsent addition is taken off", () => {
  const kept = keptChanges(device, "k");
  const none = { ...withTrip({ reservations: [] }), reservations: [] };
  kept.add(none, base);
  const renamed = withTrip({ name: "Porto by train" });
  kept.add(base, renamed);
  kept.add(renamed, withTrip({ name: "Porto by train" }, none));
  expect(kept.read()?.waiting).toEqual(differences(base, renamed));
});

it("describes a cleared note, a new destination and each packing change for copying", () => {
  const edited = withTrip({
    notes: undefined,
    destination: "Portugal",
    checklist: "- [x] Passport\n- [ ] Hat",
  });
  expect(differences(base, edited).map(changeText)).toEqual([
    "destination: Portugal",
    "notes: (cleared)",
    "Packed: Passport",
    "Remove: Charger",
    "Pack: Hat",
  ]);
});

it.each([
  "rename",
  "booking",
])("checks the record again if a live read won the race with an offline %s", async (kind) => {
  const t = await away();
  const original = t.booking("Casa Azul", t.id);
  assert.isDefined(original);
  if (kind === "rename") {
    t.offline.edit(t.id, { name: "Mine" });
    await t.store.saveTrip({ ...t.trip(t.id), name: "Theirs" });
  } else {
    t.offline.editBooking(original.id, { ...stay, title: "My stay" });
    await t.store.updateReservation(original, { ...stay, title: "Their stay" });
  }
  await t.idle();
  const loading = t.state.refresh();
  const replaying = t.back();
  await loading;
  expect.soft((await replaying).failed).toHaveLength(1);
  expect
    .soft(t.kept.read()?.waiting.map(changeText).join())
    .toContain(kind === "rename" ? "Mine" : "My stay");
  const latest = await t.store.load();
  if (kind === "rename") expect.soft(latest.trips[0]?.name).toBe("Theirs");
  else expect.soft(latest.reservations[0]?.title).toBe("Their stay");
  expect.soft((await t.back()).both).toHaveLength(1);
});

it("asks to restore when an Undo would reach more readers", async () => {
  const t = await away();
  const undo = t.offline.removeTrip(t.id);
  await t.idle();
  const [op] = t.kept.read()?.waiting ?? [];
  assert(op?.kind === "delete trip");
  expect(t.kept.begin([op])).toEqual([{ ...op, sending: expect.any(String) }]);
  await undo();
  await t.idle();
  const result = await replay(t.kept, t.state, never, {
    readers: () => ({ people: [], editors: [], link: true }),
    retainMissing: true,
  });
  expect(result.wider).toMatchObject([{ kind: "delete trip", restore: true }]);
  message.mockClear();
  const restore = vi.spyOn(t.state, "restore");
  tellReplayed(result, t.kept, t.state, never, vi.fn(), vi.fn());
  const [text, options] = message.mock.lastCall ?? [];
  expect(text).toContain("More people can now open");
  expect(options.action.label).toBe("Restore");
  expect(restore).not.toHaveBeenCalled();
  options.action.onClick();
  await t.settle();
  expect(restore).toHaveBeenCalledOnce();
  expect(t.kept.read()).toBeUndefined();
});

it("refuses an old conflict decision after the field has changed in another tab", () => {
  const kept = keptChanges(device, "k");
  const first = withTrip({ name: "First try" });
  const latest = withTrip({ name: "Latest name" });
  kept.add(base, first);
  const [prompt] = kept.read()?.waiting ?? [];
  assert.isDefined(prompt);
  kept.add(first, latest);
  expect(kept.begin([prompt])).toBeUndefined();
  expect(kept.settle(prompt, "declined")).toBe(false);
  expect(kept.settle(prompt)).toBe(false);
  expect(kept.read()?.waiting).toEqual(differences(base, latest));
});

it("shows the latest name once and bases it on the value in flight, even from a stale tab", () => {
  const kept = keptChanges(device, "k");
  const first = withTrip({ name: "First try" });
  const latest = withTrip({ name: "Latest name" });
  kept.add(base, first);
  const [sent] = kept.begin(differences(base, first)) ?? [];
  assert.isDefined(sent);
  kept.add(base, latest);
  expect(queued(kept.read()).map((op) => op.label)).toEqual(["Change the name of “Latest name”"]);
  expect(kept.read()?.waiting).toEqual([sent, ...differences(first, latest)]);
  expect(kept.settle(sent)).toBe(true);
  expect(kept.settle(sent)).toBe(false);
  expect(kept.read()?.waiting).toEqual(differences(first, latest));
});

it("shows a fresh Delete behind a restore being sent and leaves it waiting for its own result", () => {
  const kept = keptChanges(device, "k");
  const gone = { ...base, trips: [] };
  kept.add(base, gone);
  const [sent] = kept.begin(differences(base, gone)) ?? [];
  assert.isDefined(sent);
  kept.add(gone, base);
  expect(kept.settle(sent)).toBe(true);
  const [restore] = kept.begin(kept.read()?.waiting ?? []) ?? [];
  assert.isDefined(restore);
  kept.add(base, gone);
  expect(over(kept.read(), gone).trips).toEqual([]);
  expect(queued(kept.read()).map((op) => op.label)).toEqual(["Delete the trip “Porto”"]);
  expect(kept.settle(restore)).toBe(true);
  expect(kept.read()?.waiting).toEqual(differences(base, gone));
});

it("keeps a confirmed booking for another read if storage fails while matching its address", async () => {
  const t = await away();
  t.offline.addBooking(t.id, dinner);
  await t.idle();
  t.state.addBooking(t.id, dinner);
  await t.settle();
  const fail = () => {
    throw new Error("Device unavailable");
  };
  for (const block of [{ setItem: fail }, { removeItem: fail }]) {
    const full = keptChanges(() => ({ ...device(), ...block }), "k");
    expect((await replay(full, t.state, never)).failed).toMatchObject([{ kind: "put", id: t.id }]);
    expect(full.read()?.waiting).toHaveLength(1);
  }
  expect(await t.back()).toEqual(nothing);
  expect(t.trip(t.id).reservations).toHaveLength(2);
  expect(t.kept.read()).toBeUndefined();
});

it("keeps the first deletion's shown files when a second tab repeats the deletion", () => {
  const kept = keptChanges(device, "k");
  const unseen = { trips: [porto], reservations: [] };
  const gone = { trips: [], reservations: [] };
  kept.add(unseen, gone);
  kept.add(base, gone);
  expect(kept.read()?.waiting).toEqual(differences(unseen, gone));
});

it("lets a new Delete cancel a pending restore after the original removal settled", () => {
  const kept = keptChanges(device, "k");
  const gone = { ...base, trips: [] };
  kept.add(base, gone);
  const [sent] = kept.begin(differences(base, gone)) ?? [];
  assert.isDefined(sent);
  kept.add(gone, base);
  expect(kept.settle(sent)).toBe(true);
  expect(kept.read()?.waiting).toMatchObject([{ restore: true }]);
  kept.add(base, gone);
  expect(kept.read()?.waiting).toEqual(differences(base, gone));
});

it("keeps the submitted creation alone from an older queue before splitting its later edits", () => {
  const original = { ...porto, id: at("draft"), name: "Before", reservations: [] };
  const revised = { ...original, name: "After" };
  const now = { ...base, trips: [porto, revised] };
  memory.set("k", JSON.stringify({ base, now, creating: [porto, original], at: 20 }));
  const kept = keptChanges(device, "k");
  expect(kept.read()?.waiting).toMatchObject([
    { kind: "new trip", trip: original, sending: true },
    { kind: "field", from: original.name, to: revised.name },
  ]);
  expect(JSON.parse(memory.get("k") as string).creating).toEqual([original]);
  expect(over(kept.read(), base)).toEqual(now);
});
