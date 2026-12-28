// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { TripSnapshot } from "@jeswr/solid-trips";
import { assert, expect, it, vi } from "vitest";
import {
  addressed,
  keptChanges,
  offlineStore,
  over,
  replay,
  send,
} from "../src/apps/trips/lib/data/offline-changes";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { documentOf, stay, tripsPod } from "./trips-pod";

/** Two tabs share storage. Each opens its own Trips state and keeps its own view. */
async function twoTabs() {
  const pod = await tripsPod();
  const a = await pod.make("Faro", [stay]);
  const b = await pod.make("Porto", []);
  const room = pod.booking("Casa Azul", a);
  assert.isDefined(room);
  const memory = new Map<string, string>();
  const device = () => ({
    getItem: (name: string) => memory.get(name) ?? null,
    setItem: (name: string, value: string) => void memory.set(name, value),
    removeItem: (name: string) => void memory.delete(name),
  });
  const queue = () => keptChanges(device, "queue");
  const { storageUrl } = pod.session;
  function disconnected(snapshot: TripSnapshot) {
    const edits = queue();
    const shown = over(edits.read(), snapshot);
    const store = offlineStore(storageUrl, shown, (was, now) => edits.add(was, now));
    return createTripsState(store, shown, vi.fn());
  }
  async function reopen() {
    const edits = queue();
    const stop = new AbortController();
    const state = createTripsState(
      pod.store,
      await pod.store.load(),
      vi.fn(),
      undefined,
      undefined,
      undefined,
      {
        keepUnsent: (confirmed, now) => {
          if (!edits.add(confirmed, addressed(now, storageUrl))) return false;
          stop.abort();
          state.dispose();
          return true;
        },
      },
    );
    const send = () =>
      replay(edits, state, stop.signal, { readers: pod.store.readers, retainMissing: true });
    return { edits, state, send, stop };
  }
  const offline = disconnected(pod.state.getSnapshot());
  return { ...pod, a, b, room, queue, disconnected, offline, reopen };
}

it("keeps the source trip and its only booking when saving a move before Delete is refused", async () => {
  const t = await twoTabs();
  t.offline.move(t.room.id, t.a, t.b);
  await t.offline.finished();
  await t.offline.removeTrip(t.a).saved;
  t.calls.length = 0;
  t.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(t.b) ? new Response(null, { status: 403 }) : undefined;
  await (await t.reopen()).send();
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.a)}`);
  expect((await t.store.load()).trips.find(({ id }) => id === t.a)?.reservations).toEqual([
    t.room.id,
  ]);
  t.wire.refuse = undefined;
  expect((await (await t.reopen()).send()).gone).toEqual([]);
  const current = await t.store.load();
  expect(current.trips).toMatchObject([{ id: t.b, reservations: [t.room.id] }]);
  expect(current.reservations).toMatchObject([{ id: t.room.id }]);
  expect(t.queue().read()).toBeUndefined();
});

it.each([
  "offline",
  "refresh",
])("keeps and reports the file behind an unreadable booking link on delete (%s)", async (how) => {
  const t = await twoTabs();
  const partial = { trips: t.state.getSnapshot().trips, reservations: [] };
  await t.store.updateReservation(t.room, { ...stay, notes: "Use door 7" });
  t.calls.length = 0;
  const state = createTripsState(t.store, partial, vi.fn());
  if (how === "refresh") {
    const reading = state.refresh();
    const deletion = state.removeTrip(t.a);
    await reading;
    expect(await deletion.saved).toBe(true);
  } else {
    await t.disconnected(partial).removeTrip(t.a).saved;
    await state.refresh();
    await replay(t.queue(), state, new AbortController().signal);
  }
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  const latest = await t.store.load();
  expect(latest.trips.map(({ id }) => id)).toEqual([t.b]);
  expect(latest.reservations).toMatchObject([{ id: t.room.id, notes: "Use door 7" }]);
  expect(state.getSnapshot().retained).toMatchObject([{ count: 1, unused: [{ id: t.room.id }] }]);
});

it("keeps another tab's Undo when the delete committed but its reply was lost", async () => {
  const t = await twoTabs();
  const undo = t.offline.removeTrip(t.a);
  await undo.saved;
  const tab = await t.reopen();
  const remove = t.store.deleteTrip;
  vi.spyOn(t.store, "deleteTrip").mockImplementationOnce(async (trip) => {
    await remove(trip);
    await undo();
    throw new TypeError("Lost the reply");
  });
  await tab.send();
  expect(tab.stop.signal.aborted).toBe(true);
  const next = await t.reopen();
  await next.send();
  const latest = await t.store.load();
  expect(latest.trips.find(({ id }) => id === t.a)).toMatchObject({
    name: "Faro",
    reservations: [t.room.id],
  });
  expect(latest.reservations).toMatchObject([{ id: t.room.id }]);
  expect(t.store.deleteTrip).toHaveBeenCalledOnce();
  expect(next.edits.read()).toBeUndefined();
});

it("never takes an optimistic archive as confirmation of a waiting archive", async () => {
  const t = await twoTabs();
  await t.offline.edit(t.a, { name: "My Faro" });
  await t.offline.edit(t.b, { archived: true });
  const tab = await t.reopen();
  const write = t.store.saveTrip;
  vi.spyOn(t.store, "saveTrip").mockImplementationOnce(async (trip, options) => {
    void tab.state.edit(t.b, { archived: true });
    return write(trip, options);
  });
  t.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(t.b) ? new Response(null, { status: 403 }) : undefined;
  await tab.send();
  await tab.state.finished();
  expect(tab.edits.read()?.waiting).toMatchObject([
    { kind: "field", id: t.b, field: "archived", to: true },
  ]);
  expect((await t.store.load()).trips.find(({ id }) => id === t.b)?.archived).toBeFalsy();
  t.wire.refuse = undefined;
  await (await t.reopen()).send();
  expect((await t.store.load()).trips.find(({ id }) => id === t.b)?.archived).toBe(true);
  expect(tab.edits.read()).toBeUndefined();
});

it("sends a reversal typed in another tab after the first rename is confirmed", async () => {
  const t = await twoTabs();
  await t.offline.edit(t.a, { name: "My Faro" });
  await t.offline.edit(t.b, { archived: true });
  const tab = await t.reopen();
  const write = t.store.saveTrip;
  vi.spyOn(t.store, "saveTrip").mockImplementationOnce(async (trip, options) => {
    await t.offline.edit(t.a, { name: "Faro" });
    return write(trip, options);
  });
  await tab.send();
  await (await t.reopen()).send();
  const latest = await t.store.load();
  expect(latest.trips.find(({ id }) => id === t.a)?.name).toBe("Faro");
  expect(latest.trips.find(({ id }) => id === t.b)?.archived).toBe(true);
  expect(tab.edits.read()).toBeUndefined();
});

it("offers cleanup instead of silently removing an owned file that changed during refresh", async () => {
  const t = await twoTabs();
  await t.store.updateReservation(t.room, { ...stay, notes: "New instructions" });
  const read = t.state.refresh();
  const deleting = t.state.removeTrip(t.a);
  await read;
  expect(await deleting.saved).toBe(true);
  expect((await t.store.load()).reservations).toMatchObject([{ notes: "New instructions" }]);
  expect(t.state.getSnapshot().retained).toMatchObject([{ count: 1, unused: [{ id: t.room.id }] }]);
});

it("does not use Delete anyway to remove an updated file the owner never reviewed", async () => {
  const t = await twoTabs();
  await t.offline.removeTrip(t.a).saved;
  await t.store.updateReservation(t.room, { ...stay, notes: "New instructions" });
  const tab = await t.reopen();
  const [conflict] = (await tab.send()).both;
  assert.isDefined(conflict);
  expect(await send([conflict], tab.state, tab.stop.signal, true, tab.edits)).toBe(true);
  expect((await t.store.load()).reservations).toMatchObject([{ notes: "New instructions" }]);
  expect(tab.state.getSnapshot().retained).toMatchObject([
    { count: 1, unused: [{ id: t.room.id }] },
  ]);
});

/** Reproducible interleavings. The oracle is the last text entered and the set of files the
 * person never saw. It reads the pod and a newly opened tab, never queue implementation flags. */
it.each([
  19, 44, 70, 101,
])("retains typing and unseen files across two tabs and interrupted replies (seed %i)", async (seed) => {
  let n = seed;
  const random = (size: number) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return Math.floor((n / 2 ** 32) * size);
  };
  const t = await twoTabs();
  const source = await t.make("Coimbra", [
    { ...stay, title: "Riverside", reservationNumber: "MOVE1" },
  ]);
  const moving = t.booking("Riverside", source);
  assert.isDefined(moving);
  const moveAt = random(101) % 8;
  const expected = { name: "Porto", notes: "", destination: "" };
  const read = () => t.store.load();
  const check = (snapshot: TripSnapshot) => {
    const trip = snapshot.trips.find(({ id }) => id === t.b);
    assert.isDefined(trip);
    expect({
      name: trip.name,
      notes: trip.notes ?? "",
      destination: trip.destination ?? "",
    }).toEqual(expected);
    expect(snapshot.reservations.find(({ id }) => id === t.room.id)).toMatchObject({
      reservationNumber: "HOTEL7",
    });
    expect(snapshot.reservations.find(({ id }) => id === moving.id)).toMatchObject({
      reservationNumber: "MOVE1",
    });
    expect(snapshot.trips.some((trip) => trip.reservations.includes(moving.id))).toBe(true);
    expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
    expect(t.calls).not.toContain(`DELETE ${documentOf(moving.id)}`);
  };
  const outcomes = ["ok", "lost", "refused", "closed"] as const;
  const fields = ["name", "notes", "destination"] as const;
  const save = t.store.saveTrip;
  const remove = t.store.deleteTrip;
  const saves = vi.spyOn(t.store, "saveTrip");
  const removals = vi.spyOn(t.store, "deleteTrip");
  const ending = seed % outcomes.length;
  for (let step = 0; step < 8; step++) {
    const latest = await read();
    const offline = t.disconnected({ trips: latest.trips, reservations: [] });
    const field = fields[random(fields.length)];
    assert.isDefined(field);
    const before = expected[field];
    expected[field] = `Plan ${seed} at ${step}`;
    await offline.edit(t.b, { [field]: expected[field] });
    const tab = await t.reopen();
    const result = outcomes[(step + ending) % outcomes.length];
    saves.mockImplementationOnce(async (trip, options) => {
      expected[field] = random(2) ? before : `Revised ${seed} at ${step}`;
      await offline.edit(t.b, { [field]: expected[field] });
      if (result === "refused") throw new Error("Refused");
      const saved = await save(trip, options);
      if (result === "lost") throw new TypeError("Lost reply");
      if (result === "closed") tab.stop.abort();
      return saved;
    });
    await tab.send();
    check(over(t.queue().read(), await read()));
    const retry = await t.reopen();
    await retry.send();
    check(await read());
    expect(retry.edits.read()).toBeUndefined();
    if (step === moveAt) {
      const snapshot = await read();
      const mover = t.disconnected({
        trips: snapshot.trips,
        reservations: snapshot.reservations.filter((item) => item.id === moving.id),
      });
      mover.move(moving.id, source, t.b);
      await mover.finished();
      await mover.removeTrip(source).saved;
      const sender = await t.reopen();
      const reply = outcomes[ending];
      saves.mockImplementationOnce(async (trip, options) => {
        if (reply === "refused") throw new Error("Refused link");
        const saved = await save(trip, options);
        if (reply === "lost") throw new TypeError("Lost link reply");
        if (reply === "closed") sender.stop.abort();
        return saved;
      });
      await sender.send();
      const current = await read();
      check(current);
      if (reply !== "ok")
        expect(current.trips.find((trip) => trip.id === source)?.reservations).toContain(moving.id);
      await (await t.reopen()).send();
      const moved = await read();
      check(moved);
      expect(moved.trips.find((trip) => trip.id === source)).toBeUndefined();
      expect(moved.trips.find((trip) => trip.id === t.b)?.reservations).toContain(moving.id);
      expect(sender.edits.read()).toBeUndefined();
    }
    if (random(2) && step !== 7) continue;
    const away = t.disconnected({ trips: (await read()).trips, reservations: [] });
    const undo = away.removeTrip(t.a);
    await undo.saved;
    const sender = await t.reopen();
    removals.mockImplementationOnce(async (trip) => {
      await undo();
      if (result === "refused") throw new Error("Refused");
      await remove(trip);
      if (result === "lost") throw new TypeError("Lost reply");
      if (result === "closed") sender.stop.abort();
    });
    await sender.send();
    await (await t.reopen()).send();
    const now = await read();
    check(now);
    expect(now.trips.find(({ id }) => id === t.a)?.reservations).toEqual([t.room.id]);
    expect(sender.edits.read()).toBeUndefined();
  }
  // Finally let a deletion stand. The only view that asked for it could
  // never read the booking file, including these freshly added notes.
  const away = t.disconnected({ trips: (await read()).trips, reservations: [] });
  await away.removeTrip(t.a).saved;
  const notes = `Check-in ${random(1000)}`;
  await t.store.updateReservation(t.room, { ...stay, notes });
  const last = await t.reopen();
  await last.send();
  const current = await read();
  check(current);
  expect(current.trips.some((trip) => trip.id === t.a)).toBe(false);
  expect(current.reservations.find((item) => item.id === t.room.id)?.notes).toBe(notes);
  expect(last.state.getSnapshot().retained).toMatchObject([{ count: 1 }]);
  expect(last.edits.read()).toBeUndefined();
});

it("keeps the unseen file out of automatic cleanup even when Delete must be retried", async () => {
  const t = await twoTabs();
  const partial = { trips: t.state.getSnapshot().trips, reservations: [] };
  await t.disconnected(partial).removeTrip(t.a).saved;
  vi.spyOn(t.store, "deleteTrip").mockRejectedValueOnce(new Error("Refused"));
  expect((await (await t.reopen()).send()).failed).toHaveLength(1);
  const next = await t.reopen();
  await next.send();
  expect((await t.store.load()).reservations).toMatchObject([{ id: t.room.id }]);
  expect(next.state.getSnapshot().retained).toMatchObject([
    { count: 1, unused: [{ id: t.room.id }] },
  ]);
});

it("does not send Delete while a booking edit is refused, even with an older view of the trip", async () => {
  const t = await twoTabs();
  const older = t.disconnected(t.state.getSnapshot());
  await t.offline.editBooking(t.room.id, { ...stay, notes: "Use side entrance" });
  await older.removeTrip(t.a).saved;
  t.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(t.room.id)
      ? new Response(null, { status: 403 })
      : undefined;
  t.calls.length = 0;
  await (await t.reopen()).send();
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.a)}`);
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  t.wire.refuse = undefined;
  const again = await t.reopen();
  expect((await again.send()).both).toMatchObject([{ kind: "delete trip", id: t.a }]);
  expect((await t.store.load()).reservations).toMatchObject([{ notes: "Use side entrance" }]);
});

it("keeps a move and Delete waiting together when the destination is gone", async () => {
  const t = await twoTabs();
  t.offline.move(t.room.id, t.a, t.b);
  await t.offline.finished();
  await t.offline.removeTrip(t.a).saved;
  await t.state.removeTrip(t.b).saved;
  t.calls.length = 0;
  for (let retry = 0; retry < 2; retry++) {
    const next = await t.reopen();
    expect((await next.send()).gone).toMatchObject([{ kind: "put", id: t.b }]);
    expect((await t.store.load()).trips).toMatchObject([{ id: t.a, reservations: [t.room.id] }]);
    expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  }
});

it("does not remove the source booking if the destination itself was deleted after a move", async () => {
  const t = await twoTabs();
  t.offline.move(t.room.id, t.a, t.b);
  await t.offline.finished();
  await t.offline.removeTrip(t.b).saved;
  t.calls.length = 0;
  t.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(t.b) ? new Response(null, { status: 403 }) : undefined;
  await (await t.reopen()).send();
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.b)}`);
  expect((await t.store.load()).trips.find(({ id }) => id === t.a)?.reservations).toEqual([
    t.room.id,
  ]);
  t.wire.refuse = undefined;
  await (await t.reopen()).send();
  expect((await t.store.load()).trips).toMatchObject([{ id: t.a, reservations: [] }]);
  expect(t.queue().read()).toBeUndefined();
});

it("keeps the booking for review if the owner declines the move before deleting the source", async () => {
  const t = await twoTabs();
  const disconnected = t.disconnected(await t.store.load());
  disconnected.move(t.room.id, t.a, t.b);
  await disconnected.finished();
  await disconnected.removeTrip(t.a).saved;
  const tab = await t.reopen();
  const result = await replay(tab.edits, tab.state, tab.stop.signal, {
    readers: (id) => (id === t.b ? { people: [], editors: [], link: true } : undefined),
    retainMissing: true,
  });
  const [move] = result.wider ?? [];
  assert(move?.kind === "put");
  expect(tab.edits.settle(move, "declined")).toBe(true);
  t.calls.length = 0;
  const next = await t.reopen();
  const retry = await next.send();
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
  expect((await t.store.load()).reservations).toMatchObject([{ id: t.room.id }]);
  expect(retry.both).toMatchObject([{ kind: "delete trip", id: t.a }]);
});

it("keeps a file rewritten elsewhere with identical details during refresh", async () => {
  const t = await twoTabs();
  expect(t.state.added(t.room.id, t.a)).toBe(true);
  const newer = await t.store.updateReservation(t.room, stay);
  expect(newer.etag).not.toBe(t.room.etag);
  const remove = vi.spyOn(t.store, "removeReservation");
  const refresh = t.state.refresh();
  const deletion = t.state.removeTrip(t.a);
  await refresh;
  expect(await deletion.saved).toBe(true);
  expect(remove).not.toHaveBeenCalled();
  expect((await t.store.load()).reservations).toMatchObject([{ id: t.room.id }]);
  expect(t.state.getSnapshot().retained).toMatchObject([{ count: 1, unused: [{ id: t.room.id }] }]);
});

it("keeps a missing destination and its deletion together even without reader checks", async () => {
  const t = await twoTabs();
  t.offline.move(t.room.id, t.a, t.b);
  await t.offline.finished();
  await t.offline.removeTrip(t.b).saved;
  await t.state.removeTrip(t.b).saved;
  t.calls.length = 0;
  const next = await t.reopen();
  const result = await replay(next.edits, next.state, next.stop.signal);
  expect(result.gone).toMatchObject([{ kind: "put", id: t.b }]);
  expect(next.edits.read()?.waiting).toMatchObject([
    { kind: "put", id: t.b },
    { kind: "take off", id: t.a },
    { kind: "delete trip", id: t.b },
  ]);
  expect((await t.store.load()).trips).toMatchObject([{ id: t.a, reservations: [t.room.id] }]);
  expect(t.calls).not.toContain(`DELETE ${documentOf(t.room.id)}`);
});

// Undo used to drop the edits that Delete had been waiting for, and the moved booking's file went.
it.each([
  "destination",
  "source",
])("Undo of an offline Delete keeps an earlier move (%s)", async (which) => {
  const t = await twoTabs();
  if (which === "source") {
    t.offline.edit(t.a, { name: "Faro in May" });
    await t.offline.finished();
  }
  t.offline.move(t.room.id, t.a, t.b);
  await t.offline.finished();
  const undo = t.offline.removeTrip(which === "source" ? t.a : t.b);
  await undo.saved;
  await undo();
  await t.offline.finished();
  await (await t.reopen()).send();
  const { trips, reservations } = await t.store.load();
  expect(trips.find(({ id }) => id === t.a)?.reservations).toEqual([]);
  expect(trips.find(({ id }) => id === t.b)?.reservations).toEqual([t.room.id]);
  expect(reservations).toMatchObject([{ id: t.room.id }]);
  if (which === "source") expect(trips.find(({ id }) => id === t.a)?.name).toBe("Faro in May");
  expect(t.queue().read()).toBeUndefined();
});
