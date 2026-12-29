// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { newInlineId, type Reservation } from "@jeswr/solid-trips";
import { assert, expect, it, vi } from "vitest";
import {
  changeText,
  keptChanges,
  offlineStore,
  over,
  queued,
  replay,
  send,
} from "../src/apps/trips/lib/data/offline-changes";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { documentOf, MAIL, stay, tripsPod } from "./trips-pod";

type Pod = Awaited<ReturnType<typeof tripsPod>>;
function disconnect(kit: Pod) {
  const memory = new Map<string, string>();
  const edits = keptChanges(
    () => ({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, text) => void memory.set(key, text),
      removeItem: (key) => void memory.delete(key),
    }),
    "queue",
  );
  const shown = kit.state.getSnapshot();
  const offline = createTripsState(
    offlineStore(kit.session.storageUrl, shown, (before, after) => edits.add(before, after)),
    shown,
    vi.fn(),
  );
  const send = () =>
    replay(edits, kit.state, new AbortController().signal, {
      readers: kit.store.readers,
      retainMissing: true,
    });
  return { edits, offline, send };
}

async function copy(source: "Mail" | "inline") {
  const kit = await tripsPod();
  const trip = await kit.make("Porto", []);
  const item: Reservation = {
    id: source === "Mail" ? MAIL : newInlineId(trip),
    kind: "TrainReservation",
    title: "Morning train",
    provider: "Rail",
    reservationNumber: "IC88",
    trust: "unverified",
    ...(source === "Mail" && { source: "https://example.test/confirmation" }),
  };
  if (source === "Mail") {
    kit.state.link(trip, [item, { ...item, id: MAIL.replace("flight", "later") }]);
    await kit.settle();
  } else {
    await kit.store.saveTrip({ ...kit.trip(trip), reservations: [item.id], inline: [item] });
    await kit.state.refresh();
  }
  const device = disconnect(kit);
  device.offline.copyBooking(item.id, trip);
  await device.offline.finished();
  kit.calls.length = 0;
  return { ...kit, ...device, tripId: trip, item };
}

it.each([
  "Mail",
  "inline",
] as const)("replaces only the original %s links in one trip write and keeps the new file on reload", async (source) => {
  const t = await copy(source);
  const save = vi.spyOn(t.store, "saveTrip");
  expect(await t.send()).toEqual({ failed: [], gone: [], both: [] });
  const after = await t.store.load();
  expect(after.reservations).toMatchObject([
    { title: "Morning train", reservationNumber: "IC88", trust: "unverified" },
  ]);
  const [file] = after.reservations;
  assert.isDefined(file);
  expect(t.store.owns(file)).toBe(true);
  expect(file.source).toBeUndefined();
  expect(after.trips[0]?.reservations).toEqual([file.id]);
  expect(after.trips[0]?.inline).toBeUndefined();
  expect(t.calls.filter((line) => line.startsWith("DELETE"))).toEqual([]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(t.edits.read()).toBeUndefined();
});

it("keeps all the originals and one retryable copy if the create fails", async () => {
  const t = await copy("Mail");
  const before = t.trip(t.tripId).reservations;
  vi.spyOn(t.store, "addReservation").mockRejectedValueOnce(new Error("Refused"));
  expect((await t.send()).failed).toHaveLength(1);
  expect(t.trip(t.tripId).reservations).toEqual(before);
  expect(t.calls).not.toContain(`PUT ${documentOf(t.tripId)}`);
  expect(queued(t.edits.read())).toHaveLength(1);
  expect((await t.send()).failed).toEqual([]);
  expect((await t.store.load()).trips[0]?.reservations).toHaveLength(1);
});

it("does not remove another booking that acquired the same confirmation after the queued removal", async () => {
  const t = await tripsPod();
  const trip = await t.make("Lisbon", [{ ...stay, provider: "Hotel" }]);
  const room = t.booking("Casa Azul", trip);
  assert.isDefined(room);
  const device = disconnect(t);
  device.offline.removeBooking(room.id, trip);
  await device.offline.finished();
  t.state.addBooking(trip, { ...stay, provider: "Hotel", title: "New room" });
  await t.settle();
  const other = t.booking("New room", trip);
  assert.isDefined(other);
  expect((await device.send()).failed).toEqual([]);
  expect((await t.store.load()).trips[0]?.reservations).toEqual([other.id]);
});

it("keeps a move for recovery when the booking was deleted elsewhere and lets a later rename through", async () => {
  const t = await tripsPod();
  const from = await t.make("Lisbon", [stay]);
  const to = await t.make("Braga", []);
  const room = t.booking("Casa Azul", from);
  assert.isDefined(room);
  const device = disconnect(t);
  device.offline.move(room.id, from, to);
  await device.offline.finished();
  t.state.removeBooking(room.id, from);
  await t.settle();
  await t.state.refresh();
  t.calls.length = 0;
  const result = await device.send();
  expect(result.gone).toMatchObject([{ kind: "put", id: to }]);
  expect(result.gone.map(changeText).join()).toContain("HOTEL7");
  expect(t.trip(to).reservations).toEqual([]);
  expect(t.calls).not.toContain(`PUT ${documentOf(to)}`);
  expect((await t.store.load()).notice?.skipped).toBe(0);
  await t.state.refresh();
  device.offline.edit(to, { name: "Visit Braga" });
  await device.offline.finished();
  expect((await device.send()).failed).toEqual([]);
  expect(t.trip(to).name).toBe("Visit Braga");
  expect(queued(device.edits.read())).toHaveLength(1);
});

it.each([
  "replay",
  "move",
])("rechecks a link after an in-flight refresh removes its file (%s)", async (action) => {
  const t = await tripsPod();
  const from = await t.make("Lisbon", [stay]);
  const to = await t.make("Braga", []);
  const room = t.booking("Casa Azul", from);
  assert.isDefined(room);
  const device = disconnect(t);
  device.offline.move(room.id, from, to);
  await device.offline.finished();
  await t.store.saveTrip({ ...t.trip(from), reservations: [] });
  await t.store.removeReservation(room);
  const refreshing = t.state.refresh();
  const sending = action === "replay" ? device.send() : t.state.move(room.id, from, to);
  await refreshing;
  await sending;
  await t.settle();
  expect((await t.store.load()).trips.find(({ id }) => id === to)?.reservations).toEqual([]);
  expect((await device.send()).gone).toMatchObject([{ kind: "put", id: to }]);
});

it("waits for a choice when an inline original changed after the copy was requested", async () => {
  const t = await copy("inline");
  const changed = { ...t.item, title: "Later train" };
  await t.store.saveTrip({ ...t.trip(t.tripId), inline: [changed] });
  await t.state.refresh();
  const { both } = await t.send();
  expect(both).toMatchObject([{ kind: "put" }]);
  expect(t.trip(t.tripId).inline?.[0]?.title).toBe("Later train");
  expect(queued(t.edits.read())).toHaveLength(1);
});

it("retains a missing move even when replay runs without reader checks", async () => {
  const t = await tripsPod();
  const from = await t.make("Lisbon", [stay]);
  const to = await t.make("Braga", []);
  const room = t.booking("Casa Azul", from);
  assert.isDefined(room);
  const device = disconnect(t);
  device.offline.move(room.id, from, to);
  await device.offline.finished();
  await t.state.removeBooking(room.id, from).saved;
  const result = await replay(device.edits, t.state, new AbortController().signal);
  expect(result.gone).toMatchObject([{ kind: "put", id: to }]);
  expect(device.edits.read()?.waiting).toMatchObject([
    { kind: "put", item: { reservationNumber: "HOTEL7" } },
  ]);
  expect(t.trip(to).reservations).toEqual([]);
});

it("keeps only the replacement in the offline trip when reopening before reconnect", async () => {
  const t = await copy("inline");
  const edited = over(t.edits.read(), t.state.getSnapshot());
  const [trip] = edited.trips;
  expect(trip?.reservations).toHaveLength(1);
  expect(trip?.reservations).not.toContain(t.item.id);
  expect(trip?.inline ?? []).toEqual([]);
});

it("saves the chosen copy if another device has already removed the original", async () => {
  const t = await copy("inline");
  await t.state.removeBooking(t.item.id, t.tripId).saved;
  const { both } = await t.send();
  const [op] = both;
  assert.isDefined(op);
  expect(await send([op], t.state, new AbortController().signal, true, t.edits)).toBe(true);
  const after = await t.store.load();
  expect(after.reservations).toMatchObject([{ reservationNumber: "IC88" }]);
  expect(after.trips[0]?.reservations).toEqual([after.reservations[0]?.id]);
});

it("keeps an unconfirmed copy waiting if a refresh removed the original before replay could write", async () => {
  const t = await copy("inline");
  await t.store.saveTrip({ ...t.trip(t.tripId), reservations: [], inline: [] });
  const refreshed = t.state.refresh();
  const sending = t.send();
  await refreshed;
  expect((await sending).failed).toMatchObject([{ kind: "put" }]);
  expect(t.edits.read()?.waiting).toHaveLength(1);
  expect((await t.store.load()).trips[0]?.reservations).toEqual([]);
});

it("replays an external link when its mail result is no longer in the trip list", async () => {
  const t = await tripsPod();
  const id = await t.make("Gare", []);
  const item: Reservation = {
    id: MAIL,
    kind: "TrainReservation",
    title: "Connection",
    trust: "unverified",
  };
  const device = disconnect(t);
  device.offline.link(id, [item]);
  await device.offline.finished();
  expect((await device.send()).failed).toEqual([]);
  expect(t.trip(id).reservations).toEqual([MAIL]);
});

it("applies the same check to a missing file after choosing a queued move", async () => {
  const t = await tripsPod();
  const id = await t.make("Gare", []);
  const item: Reservation = {
    id: new URL("reservations/gone.ttl#it", id).href,
    ...stay,
    origin: "manual",
  };
  expect(t.state.owns(item)).toBe(true);
  expect(
    await send(
      [{ kind: "put", id, item, create: false }],
      t.state,
      new AbortController().signal,
      true,
    ),
  ).toBe(false);
  expect(t.trip(id).reservations).toEqual([]);
});

it("reinstates the inline details once when applying Undo over an older device copy", async () => {
  const t = await copy("inline");
  const item = t.item;
  const id = t.tripId;
  const restoring = {
    waiting: [
      { kind: "take off" as const, id, item, sending: true as const, restore: true as const },
    ],
    at: 2,
  };
  const empty = {
    trips: [{ ...t.trip(id), inline: undefined, reservations: [] }],
    reservations: [],
  };
  const restored = over(restoring, empty);
  expect(restored.trips[0]?.inline).toEqual([item]);
  expect(over(restoring, restored)).toEqual(restored);
});

it("keeps the mail link when accepting a suggestion just as the connection drops", async () => {
  const t = await tripsPod();
  const device = disconnect(t);
  const item: Reservation = {
    id: MAIL,
    kind: "TrainReservation",
    title: "Connection",
    trust: "unverified",
  };
  const plan = {
    id: "pending:scan",
    name: "By train",
    startDate: "2027-01-01",
    endDate: "2027-01-02",
    reservations: [MAIL],
  };
  device.offline.accept(plan, [item]);
  await device.offline.finished();
  expect(device.edits.read()?.waiting).toMatchObject([
    { kind: "new trip" },
    { kind: "put", create: false, item },
  ]);
  expect((await device.send()).failed).toEqual([]);
  expect(t.state.getSnapshot().trips[0]?.reservations).toEqual([MAIL]);
});

it("waits for an offline replacement to be confirmed before deleting its trip", async () => {
  const t = await copy("inline");
  await t.offline.removeTrip(t.tripId).saved;
  vi.spyOn(t.store, "addReservation").mockRejectedValueOnce(new Error("Copy refused"));
  const result = await t.send();
  expect(result.failed).toMatchObject([{ kind: "put" }, { kind: "delete trip" }]);
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.tripId)}`);
  expect((await t.store.load()).trips[0]?.inline).toMatchObject([{ id: t.item.id }]);
  expect(await t.send()).toEqual({ failed: [], gone: [], both: [] });
  expect((await t.store.load()).trips).toHaveLength(0);
  expect(t.edits.read()).toBeUndefined();
});
