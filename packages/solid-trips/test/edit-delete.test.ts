// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  BookingChangedError,
  createTripsStore,
  sameDetails,
  serializeReservation,
  type Trip,
  TripsPrivacyError,
  UnconfirmedWriteError,
} from "../src/index.js";

const root = "https://pod.example/";
const trip: Trip = {
  id: "pending:one",
  name: "Example",
  startDate: "2026-12-01",
  endDate: "2026-12-02",
  reservations: [],
};
const input = {
  kind: "FlightReservation" as const,
  title: "Example",
  provider: "Example Air",
  start: "2026-12-01T12:00:00+01:00",
};
const documentOf = (id: string) => id.split("#")[0] as string;
async function fixture() {
  const original = createMemoryStorage({ protocol: "lws", root });
  const storage = { ...original };
  const protect = vi.fn(async (_url: string, _folder: boolean) => {});
  const index = { register: vi.fn(async () => undefined), findAll: vi.fn(async () => new Map()) };
  const store = createTripsStore({ storage, protect, index });
  await store.initialise();
  return { store, storage, original, protect };
}
const refused = (status: number) =>
  new StorageError(status === 412 ? "precondition-failed" : "network", {
    status,
    method: "PUT",
    url: root,
  });

describe("changing a booking the person added", () => {
  it("replaces its fields at the version just read, and keeps the original offset", async () => {
    const { store, storage } = await fixture();
    const added = await store.addReservation(input);
    // Bookings loaded with the trips carry no version of their own.
    const [loaded] = (await store.load()).reservations;
    if (!loaded) throw new Error("no booking");
    const write = vi.spyOn(storage, "write");
    const saved = await store.updateReservation(loaded, { ...input, title: "Renamed" });
    expect(saved).toMatchObject({ id: added.id, title: "Renamed", start: input.start });
    expect(saved.origin).toBe("manual");
    expect(write.mock.calls[0]?.[2]?.ifMatch).toBe(added.etag);
    expect((await store.load()).reservations).toMatchObject([
      { id: added.id, title: "Renamed", provider: "Example Air" },
    ]);
  });
  it("does not write over an edit made somewhere else", async () => {
    const { store, storage, original } = await fixture();
    const added = await store.addReservation(input);
    const other = await store.updateReservation(added, { ...input, title: "Elsewhere" });
    const write = vi.spyOn(storage, "write");
    const remove = vi.spyOn(storage, "delete");
    await expect(store.updateReservation(added, input)).rejects.toThrow(BookingChangedError);
    await expect(store.removeReservation(added)).rejects.toThrow(BookingChangedError);
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect((await original.read(documentOf(other.id))).etag).toBe(other.etag);
  });
  it("never edits or deletes a document that belongs to the mail connector", async () => {
    const { store, storage, original } = await fixture();
    const url = `${root}booking`;
    await original.create(root, await serializeReservation(url, input), {
      name: "booking",
      contentType: "text/turtle",
    });
    const theirs = { ...input, id: `${url}#it` };
    const nested = { ...input, id: `${root}trips/reservations/deep/one#it` };
    const second = { ...input, id: `${root}trips/reservations/one#other` };
    const write = vi.spyOn(storage, "write");
    const remove = vi.spyOn(storage, "delete");
    for (const booking of [theirs, nested, second]) {
      expect(store.owns(booking)).toBe(false);
      await expect(store.updateReservation(booking, input)).rejects.toThrow(TypeError);
      await expect(store.removeReservation(booking)).rejects.toThrow(TypeError);
    }
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
  it("refuses to save into a folder or document that is shared", async () => {
    const { store, protect, storage } = await fixture();
    const added = await store.addReservation(input);
    expect(store.owns(added)).toBe(true);
    const write = vi.spyOn(storage, "write");
    for (const shared of [`${root}trips/reservations/`, documentOf(added.id)]) {
      protect.mockImplementation(async (url) => {
        if (url === shared) throw new TripsPrivacyError("shared", "shared");
      });
      await expect(store.updateReservation(added, input)).rejects.toThrow(TripsPrivacyError);
      await expect(store.removeReservation(added)).rejects.toThrow(TripsPrivacyError);
    }
    expect(write).not.toHaveBeenCalled();
  });
  it("tells a refused change from one that may have been saved", async () => {
    const { store, storage } = await fixture();
    const added = await store.addReservation(input);
    storage.write = async () => {
      throw refused(412);
    };
    await expect(store.updateReservation(added, input)).rejects.toMatchObject({ status: 412 });
    storage.write = async () => {
      throw new Error("connection reset");
    };
    await expect(store.updateReservation(added, input)).rejects.toThrow(UnconfirmedWriteError);
    storage.delete = async () => {
      throw refused(503);
    };
    await expect(store.removeReservation(added)).rejects.toThrow(UnconfirmedWriteError);
    storage.delete = async () => {
      throw refused(403);
    };
    await expect(store.removeReservation(added)).rejects.toMatchObject({ status: 403 });
  });
  it("removes a booking, and counts one that is already gone as removed", async () => {
    const { store } = await fixture();
    const added = await store.addReservation(input);
    await store.removeReservation(added);
    expect((await store.load()).reservations).toEqual([]);
    await store.removeReservation(added);
  });
  it("needs a version it can hold the server to", async () => {
    const { store, storage, original } = await fixture();
    const added = await store.addReservation(input);
    storage.read = async (url, options) =>
      Object.assign(await original.read(url, options), { etag: 'W/"weak"' });
    await expect(store.updateReservation(added, input)).rejects.toThrow("version");
  });
});
describe("reading again", () => {
  async function opened() {
    const made = await fixture();
    const booking = await made.store.addReservation(input);
    const saved = await made.store.saveTrip({ ...trip, reservations: [booking.id] });
    return { ...made, booking, saved, last: await made.store.load() };
  }
  // A failed refresh used to read as an empty pod.
  it("keeps what was read before when the pod can't be read, and says so", async () => {
    const { store, storage, original, last } = await opened();
    expect(last).not.toHaveProperty("incomplete");
    const { notice: _notice, ...records } = last;
    const failing = async () => {
      throw refused(503);
    };
    storage.read = failing;
    expect(await store.load(last)).toMatchObject({ ...records, incomplete: true });
    storage.list = failing;
    expect(await store.load(last)).toMatchObject({ ...records, incomplete: true });
    // The lists alone failing hides nothing that was known.
    storage.read = original.read;
    expect(await store.load(last)).toMatchObject({ ...records, incomplete: true });
    expect(await store.load()).toMatchObject({ trips: [], reservations: [], incomplete: true });
    storage.list = original.list;
    expect(await store.load(last)).toEqual(last);
  });
  it("lets go of what was deleted, without calling it unread", async () => {
    const { store, saved, booking, last } = await opened();
    await store.deleteTrip(saved);
    await store.removeReservation(booking);
    expect(await store.load(last)).toEqual({
      trips: [],
      reservations: [],
      notice: { skipped: 0, capped: false },
    });
  });
  it("keeps a record it may not read, which is not something still unknown", async () => {
    const { store, storage, last } = await opened();
    storage.read = async () => {
      throw refused(403);
    };
    const again = await store.load(last);
    expect(again.trips).toEqual(last.trips);
    expect(again).not.toHaveProperty("incomplete");
    expect(again.outdated).toBe(true);
    expect(last).not.toHaveProperty("outdated");
  });
  it("compares bookings by their details alone", async () => {
    const { booking } = await opened();
    const copy = { ...booking, id: "elsewhere", etag: null, modified: "2027", trust: "verified" };
    expect(sameDetails(booking, copy as typeof booking)).toBe(true);
    expect(sameDetails(booking, { ...booking, title: "Other" })).toBe(false);
  });
});
describe("bookings in use", () => {
  it("reads the trips again, so it sees what another tab put there", async () => {
    const { store } = await fixture();
    const [one, two] = [await store.addReservation(input), await store.addReservation(input)];
    const first = await store.saveTrip({ ...trip, reservations: [one.id] });
    expect(await store.bookingLinks()).toEqual({
      trips: new Map([[one.id, [first.id.split("#")[0]]]]),
      complete: true,
    });
    expect(await store.bookingsInUse()).toEqual({ ids: new Set([one.id]), complete: true });
    await store.saveTrip({ ...trip, id: "pending:two", reservations: [two.id] });
    expect((await store.bookingsInUse()).ids).toEqual(new Set([one.id, two.id]));
  });
  it("says when a trip or the list could not be read, but not for one just deleted", async () => {
    const { store, storage, original } = await fixture();
    const booking = await store.addReservation(input);
    await store.saveTrip({ ...trip, reservations: [booking.id] });
    const nothing = new Set();
    storage.read = async () => {
      throw refused(503);
    };
    expect(await store.bookingsInUse()).toEqual({ ids: nothing, complete: false });
    storage.read = async (url) => {
      throw new StorageError("not-found", { status: 404, method: "GET", url });
    };
    expect(await store.bookingsInUse()).toEqual({ ids: nothing, complete: true });
    storage.read = original.read;
    storage.list = async () => {
      throw refused(503);
    };
    expect(await store.bookingsInUse()).toEqual({ ids: nothing, complete: false });
  });
  it("ignores a document in the folder that isn't a trip", async () => {
    const { store, original } = await fixture();
    await original.create(`${root}trips/`, "<#a> <#b> <#c> .", {
      name: "stray",
      contentType: "text/turtle",
    });
    expect(await store.bookingsInUse()).toEqual({ ids: new Set(), complete: true });
  });
});
describe("deleting a trip", () => {
  it("deletes the trip's document at the version shown and leaves its bookings", async () => {
    const { store } = await fixture();
    const booking = await store.addReservation(input);
    const saved = await store.saveTrip({ ...trip, reservations: [booking.id] });
    await store.deleteTrip(saved);
    const left = await store.load();
    expect(left.trips).toEqual([]);
    expect(left.reservations).toHaveLength(1);
    await store.deleteTrip(saved);
  });
  it("refuses an older version, a trip without one, and one outside the Trips folder", async () => {
    const { store } = await fixture();
    const saved = await store.saveTrip(trip);
    await store.saveTrip({ ...saved, name: "Edited elsewhere" });
    await expect(store.deleteTrip(saved)).rejects.toMatchObject({ code: "precondition-failed" });
    await expect(store.deleteTrip({ ...saved, etag: null })).rejects.toThrow("version");
    await expect(store.deleteTrip({ ...saved, id: `${root}notes/a#it` })).rejects.toThrow();
    expect((await store.load()).trips).toHaveLength(1);
  });
  it("leaves a trip that is shared, and says when the outcome is unknown", async () => {
    const { store, storage, protect } = await fixture();
    const saved = await store.saveTrip(trip);
    protect.mockRejectedValueOnce(new TripsPrivacyError("shared", "shared"));
    await expect(store.deleteTrip(saved)).rejects.toThrow(TripsPrivacyError);
    storage.delete = async () => {
      throw new Error("timeout");
    };
    await expect(store.deleteTrip(saved)).rejects.toThrow(UnconfirmedWriteError);
  });
});

it("restricts existing trip writes and deletes to the trip's own document", async () => {
  const { store, storage } = await fixture();
  const item = await store.addReservation(input);
  const wrong = { ...trip, id: item.id, etag: item.etag };
  const remove = vi.spyOn(storage, "delete");
  const write = vi.spyOn(storage, "write");
  await expect(store.saveTrip(wrong)).rejects.toThrow();
  await expect(store.deleteTrip(wrong)).rejects.toThrow();
  expect(remove).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  const base = `${root}trips/reservations/`;
  for (const name of [
    "a.acl",
    "a.acr",
    "a.meta",
    "a?extra",
    "a%2fb",
    "%2eacl",
    "x%5Cz",
    "a%252fb",
  ]) {
    expect(store.owns({ id: `${base}${name}#it` })).toBe(false);
    expect(store.ownsTicket(`${root}trips/tickets/${name}`)).toBe(false);
  }
});
