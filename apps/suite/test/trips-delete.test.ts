// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { newInlineId, type Reservation } from "@jeswr/solid-trips";
import { assert, expect, it, vi } from "vitest";
import {
  keptChanges,
  offlineStore,
  queued,
  replay,
} from "../src/apps/trips/lib/data/offline-changes";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { documentOf, stay, tripsPod } from "./trips-pod";

async function itinerary() {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", []);
  const train: Reservation = {
    kind: "TrainReservation",
    id: newInlineId(id),
    title: "IC 1",
    trust: "unverified",
    start: "2027-01-08",
  };
  const write = (item: Reservation) =>
    kit.store.saveTrip({ ...kit.trip(id), reservations: [item.id], inline: [item] });
  return { ...kit, id, train, write };
}

it("asks before replaying a trip deletion when an editor changed the same inline booking", async () => {
  const t = await itinerary();
  await t.write(t.train);
  await t.state.refresh();
  const initial = t.state.getSnapshot();
  const memory = new Map<string, string>();
  const pending = keptChanges(
    () => ({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, text) => void memory.set(key, text),
      removeItem: (key) => void memory.delete(key),
    }),
    "queue",
  );
  const offline = createTripsState(
    offlineStore(t.session.storageUrl, initial, (a, b) => pending.add(a, b)),
    initial,
    vi.fn(),
  );
  offline.removeTrip(t.id);
  await offline.finished();
  expect(queued(pending.read())).toHaveLength(1);

  await t.write({ ...t.train, title: "IC 2" });
  await t.state.refresh();
  const result = await replay(pending, t.state, new AbortController().signal);
  expect(result.both).toMatchObject([{ kind: "delete trip", id: t.id }]);
  expect(queued(pending.read())).toHaveLength(1);
  expect((await t.store.load()).trips[0]?.inline).toMatchObject([{ title: "IC 2" }]);
  expect(t.calls).not.toContain("DELETE " + documentOf(t.id));
});

it.each([
  "new booking",
  "changed booking",
  "changed name",
])("refuses the first delete after a refresh brought an unseen %s", async (change) => {
  const t = await itinerary();
  if (change === "changed booking") {
    await t.write(t.train);
    await t.state.refresh();
  }
  if (change === "changed name") await t.store.saveTrip({ ...t.trip(t.id), name: "Elsewhere" });
  else await t.write({ ...t.train, title: "IC 2" });
  const reading = t.state.refresh();
  t.state.removeTrip(t.id);
  await reading;
  await t.settle();
  expect(t.calls).not.toContain("DELETE " + documentOf(t.id));
  expect(t.failure).toHaveBeenCalledWith(expect.stringContaining("edited somewhere else"));
  const current = (await t.store.load()).trips[0];
  assert.isDefined(current);
  if (change === "changed name") expect(current.name).toBe("Elsewhere");
  else expect(current.inline).toMatchObject([{ title: "IC 2" }]);
});

it("doesn't use a refreshed booking version to remove an unseen change", async () => {
  const t = await tripsPod();
  const id = await t.make("Lisbon", [stay]);
  const room = t.booking("Casa Azul", id);
  assert.isDefined(room);
  await t.store.updateReservation(room, { ...stay, notes: "Late arrival" });
  const reading = t.state.refresh();
  t.state.removeBooking(room.id, id);
  await reading;
  await t.settle();
  expect(t.calls).not.toContain("DELETE " + documentOf(room.id));
  expect((await t.store.load()).reservations).toMatchObject([{ notes: "Late arrival" }]);
  expect(t.trip(id).reservations).toEqual([room.id]);
});
