// AUTHORED-BY Claude Opus 5.6
import type { TripSnapshot } from "@jeswr/solid-trips";
import { expect, it, vi } from "vitest";
import {
  forgetTrips,
  keepTrips,
  MAX_SAVED,
  recallTrips,
  savedStore,
  savedTripsKey,
  unreachable,
} from "../src/apps/trips/lib/data/saved";
import { DEVICE_KEYS } from "../src/lib/session/device-storage";

const webId = "https://ana.example/card#me";
const root = "https://ana.example/";
const key = savedTripsKey(webId, root);
const snapshot: TripSnapshot = {
  trips: [
    {
      id: `${root}trips/a.ttl#it`,
      name: "Porto",
      startDate: "2027-01-01",
      endDate: "2027-01-03",
      reservations: [`${root}trips/reservations/b.ttl#it`],
    },
  ],
  reservations: [{ id: `${root}trips/reservations/b.ttl#it`, kind: "FlightReservation" }],
};
function box() {
  const data = new Map<string, string>();
  return {
    data,
    storage: () => ({
      getItem: (name: string) => data.get(name) ?? null,
      setItem: (name: string, value: string) => void data.set(name, value),
      removeItem: (name: string) => void data.delete(name),
    }),
  };
}

it("keeps the trips last read and gives them back with their time", () => {
  const { storage, data } = box();
  expect(recallTrips(storage, key)).toBeUndefined();
  keepTrips(storage, key, snapshot, 5);
  expect(recallTrips(storage, key)).toEqual({ at: 5, snapshot });
  forgetTrips(storage, key);
  expect(data.size).toBe(0);
});
it("never lets a read that missed something replace a whole one", () => {
  const { storage } = box();
  keepTrips(storage, key, snapshot, 5);
  keepTrips(storage, key, { trips: [], reservations: [], incomplete: true }, 6);
  keepTrips(storage, key, { trips: [], reservations: [], outdated: true }, 7);
  expect(recallTrips(storage, key)?.at).toBe(5);
});
it("drops the copy rather than leave an old one when the new one can't be kept", () => {
  const { storage, data } = box();
  keepTrips(storage, key, snapshot, 5);
  const long = {
    ...snapshot,
    trips: snapshot.trips.map((trip) => ({ ...trip, notes: "x".repeat(MAX_SAVED) })),
  };
  keepTrips(storage, key, long, 6);
  expect(data.size).toBe(0);
  const blocked = () => {
    throw new Error("blocked");
  };
  expect(() => keepTrips(blocked, key, snapshot, 6)).not.toThrow();
  expect(recallTrips(blocked, key)).toBeUndefined();
});
it("leaves out what isn't a trip or a booking", () => {
  const { storage, data } = box();
  for (const text of [
    "{",
    "null",
    "[]",
    '{"at":1,"trips":[]}',
    '{"at":"1","trips":[],"reservations":[]}',
  ]) {
    data.set(key, text);
    expect(recallTrips(storage, key)).toBeUndefined();
  }
  data.set(
    key,
    JSON.stringify({
      at: 1,
      trips: [null, { id: 1 }, { ...snapshot.trips[0], reservations: "" }, snapshot.trips[0]],
      reservations: [{}, ...snapshot.reservations],
    }),
  );
  expect(recallTrips(storage, key)?.snapshot).toEqual(snapshot);
});
it("goes with the account at sign-out and with the saved copies", () => {
  const entry = DEVICE_KEYS.find(({ prefix }) => key.startsWith(prefix));
  expect(entry).toMatchObject({ atSignOut: "delete", copy: true });
  const account = { id: "1", webId, storageUrl: root, kind: "solid" } as never;
  const rest = key.slice(entry?.prefix.length);
  expect(entry?.owns(rest, account, () => null)).toBe(true);
  expect(
    entry?.owns(
      rest,
      { ...(account as object), webId: "https://bo.example/#me" } as never,
      () => null,
    ),
  ).toBe(false);
});
it("takes only a pod that didn't answer for one that can't be reached", () => {
  expect(unreachable(new TypeError("fetch failed"))).toBe(true);
  expect(unreachable(new Error("wrapped", { cause: new TypeError("fetch failed") }))).toBe(true);
  expect(unreachable(Object.assign(new Error("no"), { code: "network" }))).toBe(true);
  expect(unreachable(new DOMException("slow", "TimeoutError"))).toBe(true);
  expect(unreachable(Object.assign(new Error("no"), { status: 403, code: "forbidden" }))).toBe(
    false,
  );
  expect(unreachable(undefined)).toBe(false);
});
it("refuses every request, and says whose a booking is", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const store = savedStore(root);
  expect(store.owns({ id: `${root}trips/reservations/b.ttl#it` })).toBe(true);
  expect(store.owns({ id: `${root}mail/b.ttl#it` })).toBe(false);
  expect(store.readers("x")).toBeUndefined();
  await store.look([]);
  await expect(store.deleteTrip(snapshot.trips[0] as never)).rejects.toThrow("only be read");
  expect(fetch).not.toHaveBeenCalled();
});
it("knows which tickets are Trips' own while the pod can't be reached", () => {
  const { ownsTicket } = savedStore("https://pod.example/");
  expect(ownsTicket("https://pod.example/trips/tickets/a.pdf")).toBe(true);
  expect(ownsTicket("https://pod.example/trips/tickets/a/b.pdf")).toBe(false);
  expect(ownsTicket("https://pod.example/trips/a.pdf")).toBe(false);
});
