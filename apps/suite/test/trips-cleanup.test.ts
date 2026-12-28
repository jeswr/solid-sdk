// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { assert, expect, it, vi } from "vitest";
import { keptChanges, replay } from "../src/apps/trips/lib/data/offline-changes";
import { openTrips } from "../src/apps/trips/lib/data/open";
import { tripAccess } from "../src/apps/trips/lib/sharing";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { ANNA, dinner, documentOf, stay, tripsPod } from "./trips-pod";

async function reopened(shared = false, alsoUsed = false) {
  const kit = await tripsPod();
  const id = await kit.make("Faro", [stay, dinner]);
  const hotel = kit.booking("Casa Azul", id);
  const meal = kit.booking("Marisol", id);
  assert.isDefined(hotel);
  assert.isDefined(meal);
  const other = await kit.make("Return", []);
  if (alsoUsed) {
    kit.state.link(other, [hotel]);
    await kit.settle();
  }
  if (shared) await kit.allow(id, ANNA, "editor");
  const { store, snapshot } = await openTrips(kit.session);
  const state = createTripsState(
    store,
    snapshot,
    kit.failure,
    undefined,
    undefined,
    tripAccess(kit.session),
  );
  kit.calls.length = 0;
  return { ...kit, store, state, id, other, hotel, meal, snapshot };
}
it("removes a never-shared trip's own unused bookings after a fresh sign-in", async () => {
  const t = await reopened();
  const undo = t.state.removeTrip(t.id);
  expect(await undo.saved).toBe(true);
  const saved = await t.store.load();
  expect(saved.trips.map((trip) => trip.id)).toEqual([t.other]);
  expect(saved.reservations).toEqual([]);
  expect(t.state.getSnapshot().retained).toBeUndefined();
  expect(t.failure).not.toHaveBeenCalled();
  await undo();
  expect((await t.store.load()).reservations).toHaveLength(2);
});

it("counts the booking another trip uses and never offers that file for deletion", async () => {
  const t = await reopened(false, true);
  const undo = t.state.removeTrip(t.id);
  expect(await undo.saved).toBe(true);
  expect((await t.store.load()).reservations.map((item) => item.id)).toEqual([t.hotel.id]);
  const [notice] = t.state.getSnapshot().retained ?? [];
  expect(notice).toMatchObject({ name: "Faro", count: 1, unused: [] });
  expect(t.failure).not.toHaveBeenCalled();
  await undo();
  expect(t.state.getSnapshot().retained).toBeUndefined();
});
it("offers unused owner files for explicit cleanup after sharing, then rechecks other trips", async () => {
  const t = await reopened(true);
  await t.state.removeTrip(t.id).saved;
  expect((await t.store.load()).reservations).toHaveLength(2);
  const [notice] = t.state.getSnapshot().retained ?? [];
  assert.isDefined(notice);
  expect(notice.count).toBe(2);
  expect(notice.unused.map((item) => item.title).sort()).toEqual(["Casa Azul", "Marisol"]);
  await t.store.saveTrip({ ...t.trip(t.other), reservations: [t.hotel.id] });
  await notice.remove(t.hotel.id);
  expect(t.calls).not.toContain("DELETE " + documentOf(t.hotel.id));
  const [remaining] = t.state.getSnapshot().retained ?? [];
  expect(remaining).toMatchObject({ count: 2, unused: [{ id: t.meal.id }] });
  assert.isDefined(remaining);
  expect(await remaining.remove(t.meal.id)).toBe(true);
  expect((await t.store.load()).reservations.map((item) => item.id)).toEqual([t.hotel.id]);
  const [kept] = t.state.getSnapshot().retained ?? [];
  expect(kept).toMatchObject({ count: 1, unused: [] });
  kept?.dismiss();
  expect(t.state.getSnapshot().retained).toBeUndefined();
});

it("won't delete a different booking, a changed booking or one restored with Undo", async () => {
  const t = await reopened(true, true);
  const undo = t.state.removeTrip(t.id);
  await undo.saved;
  const [offer] = t.state.getSnapshot().retained ?? [];
  assert.isDefined(offer);
  expect(offer.unused).toMatchObject([{ id: t.meal.id }]);
  expect(await offer.remove(t.hotel.id)).toBe(false);
  await t.store.updateReservation(t.meal, { ...dinner, title: "Changed" });
  expect(await offer.remove(t.meal.id)).toBe(false);
  expect((await t.store.load()).reservations.some((item) => item.title === "Changed")).toBe(true);
  await undo();
  expect(await offer.remove(t.meal.id)).toBe(false);
  expect((await t.store.load()).reservations).toHaveLength(2);
});

it("keeps every booking and reports it when other uses cannot be checked", async () => {
  const t = await reopened();
  vi.spyOn(t.store, "bookingsInUse").mockResolvedValueOnce({ ids: new Set(), complete: false });
  await t.state.removeTrip(t.id).saved;
  expect(t.state.getSnapshot().retained).toMatchObject([{ count: 2, unused: [] }]);
  expect((await t.store.load()).reservations).toHaveLength(2);
  expect(t.failure).toHaveBeenCalledWith(expect.stringContaining("2 of its bookings"));
});

it("does not delete a booking changed on another device after an offline trip deletion", async () => {
  const t = await reopened();
  let text: string | null = null;
  const changes = keptChanges(
    () => ({
      getItem: () => text,
      setItem: (_, value) => {
        text = value;
      },
      removeItem: () => {
        text = null;
      },
    }),
    "k",
  );
  changes.add(t.snapshot, { ...t.snapshot, trips: [t.trip(t.other)] });
  await t.store.updateReservation(t.hotel, { ...stay, notes: "New details" });
  await t.state.refresh();
  const result = await replay(changes, t.state, new AbortController().signal);
  expect(result.both).toMatchObject([{ kind: "delete trip" }]);
  expect(t.calls).not.toContain("DELETE " + documentOf(t.id));
  expect((await t.store.load()).reservations.find((item) => item.id === t.hotel.id)?.notes).toBe(
    "New details",
  );
});

it("rechecks ownership and keeps the last unused file when Undo won the race", async () => {
  const t = await reopened(true, true);
  const undo = t.state.removeTrip(t.id);
  await undo.saved;
  const [offer] = t.state.getSnapshot().retained ?? [];
  assert.isDefined(offer);
  const requested = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  vi.spyOn(t.store, "bookingsInUse").mockImplementationOnce(async () => {
    requested.resolve();
    await done.promise;
    return { ids: new Set(), complete: true };
  });
  const removing = offer.remove(t.meal.id);
  await requested.promise;
  const back = undo();
  done.resolve();
  expect(await removing).toBe(false);
  expect(await back).toBe(true);
  offer.dismiss();
  expect(t.state.getSnapshot().retained).toBeUndefined();
  expect((await t.store.load()).reservations).toHaveLength(2);
});

it("does not risk any file when the latest list of uses cannot be loaded", async () => {
  const t = await reopened();
  vi.spyOn(t.store, "bookingsInUse").mockRejectedValueOnce(new Error("Interrupted"));
  expect(await t.state.removeTrip(t.id).saved).toBe(true);
  expect(t.state.getSnapshot().retained).toMatchObject([{ count: 2, unused: [] }]);
  expect((await t.store.load()).reservations).toHaveLength(2);
});

it("remembers the editor seen offline when the trip becomes private before replay in another session", async () => {
  const t = await reopened(true);
  let text: string | null = null;
  const changes = keptChanges(
    () => ({
      getItem: () => text,
      setItem: (_, value) => {
        text = value;
      },
      removeItem: () => {
        text = null;
      },
    }),
    "k",
  );
  const audience = t.store.readers(t.id);
  assert.isDefined(audience);
  changes.add(t.snapshot, { ...t.snapshot, trips: [t.trip(t.other)] }, 123, { [t.id]: audience });
  await t.allow(t.id, ANNA, null);
  const { store, snapshot } = await openTrips(t.session);
  const online = createTripsState(
    store,
    snapshot,
    t.failure,
    undefined,
    undefined,
    tripAccess(t.session),
  );
  await replay(changes, online, new AbortController().signal, {
    readers: store.readers,
    retainMissing: true,
  });
  expect((await store.load()).reservations).toHaveLength(2);
  expect(online.getSnapshot().retained).toMatchObject([{ count: 2 }]);
  expect(changes.read()).toBeUndefined();
});
