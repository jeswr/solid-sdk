// AUTHORED-BY Claude Opus 5.6
// Editing and removing bookings, and deleting trips, through the ordered journal.
import {
  BookingChangedError,
  type Reservation,
  type ReservationInput,
  type Trip,
  TripsPrivacyError,
  type TripsStore,
  UnconfirmedWriteError,
} from "@jeswr/solid-trips";
import { describe, expect, it, vi } from "vitest";
import { bookingInput, createTripsState } from "../src/apps/trips/state/trips-state";

const pod = "https://pod.example/trips/";
const manual: Reservation = {
  id: `${pod}reservations/manual.ttl#it`,
  etag: '"m"',
  origin: "manual",
  kind: "EventReservation",
  title: "Concert",
  provider: "Example Hall",
  reservationNumber: "C1",
};
const mail: Reservation = {
  id: "https://pod.example/mail/trips/one.ttl#it",
  kind: "FlightReservation",
  trust: "verified",
  provider: "Example Air",
  reservationNumber: "F1",
};
const duplicate: Reservation = { ...mail, id: `${pod}reservations/copy.ttl#it`, etag: '"d"' };
const other: Reservation = {
  ...manual,
  id: `${pod}reservations/other.ttl#it`,
  title: "Dinner",
  reservationNumber: "D1",
};
const a: Trip = {
  id: `${pod}a.ttl#it`,
  name: "Lisbon",
  startDate: "2026-12-01",
  endDate: "2026-12-05",
  etag: '"1"',
  reservations: [manual.id, mail.id, duplicate.id, other.id],
};
const b: Trip = { ...a, id: `${pod}b.ttl#it`, name: "York", reservations: [other.id] };
const offline = new Error("offline");
const unsure = new UnconfirmedWriteError(new Error("connection reset"));
async function settle() {
  for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}
function setup(overrides: Partial<Record<keyof TripsStore, unknown>> = {}) {
  let made = 0;
  const store = {
    saveTrip: vi.fn(async (trip: Trip) => ({
      ...trip,
      id: trip.id.startsWith("pending:") ? `${pod}new.ttl#it` : trip.id,
      etag: `${trip.etag}+`,
    })),
    addReservation: vi.fn(async (input: ReservationInput) => ({
      ...input,
      id: `${pod}reservations/new${++made}.ttl#it`,
      etag: '"new"',
      origin: "manual",
    })),
    updateReservation: vi.fn(async (current: Reservation, input: ReservationInput) => ({
      ...input,
      id: current.id,
      etag: '"changed"',
      origin: "manual",
    })),
    removeReservation: vi.fn(async () => {}),
    deleteReservation: vi.fn(async () => {}),
    deleteTrip: vi.fn(async () => {}),
    owns: (item: Reservation) => item.id.startsWith(`${pod}reservations/`),
    load: vi.fn(async () => ({ trips: [b], reservations: [other] })),
    ...overrides,
  } as unknown as TripsStore;
  const failure = vi.fn();
  const state = createTripsState(
    store,
    { trips: [a, b], reservations: [manual, mail, duplicate, other] },
    failure,
  );
  const linked = (id: string) =>
    state.getSnapshot().trips.find((trip) => trip.id === state.resolveId(id))?.reservations;
  const booking = (id: string) =>
    state.getSnapshot().reservations.find((item) => item.id === state.resolveId(id));
  return { state, store, failure, linked, booking };
}

describe("editing a booking", () => {
  it("shows the change at once and keeps what the store returns", async () => {
    const { state, store, booking, failure } = setup();
    const input = { ...bookingInput(manual), title: "Opera" };
    expect(input).not.toHaveProperty("id");
    expect(input).not.toHaveProperty("etag");
    state.editBooking(manual.id, input);
    expect(booking(manual.id)).toMatchObject({ title: "Opera", origin: "manual" });
    await settle();
    expect(store.updateReservation).toHaveBeenCalledWith(manual, input);
    expect(booking(manual.id)).toMatchObject({ title: "Opera", etag: '"changed"' });
    expect(failure).not.toHaveBeenCalled();
  });
  it("does not lend an unverified import the trust of a typed booking while it saves", async () => {
    const { state, booking } = setup();
    state.editBooking(manual.id, { ...bookingInput(manual), trust: "unverified" });
    expect(booking(manual.id)?.origin).toBeUndefined();
    await settle();
  });
  it("edits a booking that is still being added, once it has its own address", async () => {
    const { state, store, booking } = setup();
    state.addBooking(a.id, { kind: "EventReservation", title: "Match" });
    const pending = state.getSnapshot().reservations.at(-1)?.id as string;
    state.editBooking(pending, { kind: "EventReservation", title: "Final" });
    expect(booking(pending)?.title).toBe("Final");
    await settle();
    expect(store.updateReservation).toHaveBeenCalledWith(
      expect.objectContaining({ id: `${pod}reservations/new1.ttl#it` }),
      expect.objectContaining({ title: "Final" }),
    );
    expect(booking(pending)?.title).toBe("Final");
  });
  it("shows the latest version when someone else changed it first", async () => {
    const { state, store, failure } = setup({
      updateReservation: vi.fn(async () => {
        throw new BookingChangedError();
      }),
    });
    state.editBooking(manual.id, { ...bookingInput(manual), title: "Opera" });
    await settle();
    expect(store.load).toHaveBeenCalledOnce();
    expect(failure).toHaveBeenCalledWith(expect.stringContaining("edited somewhere else"));
    expect(state.getSnapshot().trips).toEqual([b]);
  });
  it("says when sharing stopped it, and when the booking is gone", async () => {
    const { state, booking, failure } = setup({
      updateReservation: vi.fn(async () => {
        throw new TripsPrivacyError("trips/", "shared");
      }),
    });
    state.editBooking(manual.id, { ...bookingInput(manual), title: "Opera" });
    await settle();
    expect(failure).toHaveBeenCalledWith(expect.stringContaining("Trips folder is shared"));
    expect(booking(manual.id)?.title).toBe("Concert");
    state.editBooking("missing", { kind: "EventReservation" });
    await settle();
    expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("has been restored"));
  });
});

describe("removing a booking", () => {
  it("deletes one the person added, and undo adds it again", async () => {
    const { state, store, linked, booking } = setup();
    const undo = state.removeBooking(manual.id, a.id);
    expect(linked(a.id)).not.toContain(manual.id);
    await settle();
    expect(store.removeReservation).toHaveBeenCalledExactlyOnceWith(manual);
    expect(booking(manual.id)).toBeUndefined();
    undo();
    expect(linked(a.id)).toContain(manual.id);
    await settle();
    expect(store.addReservation).toHaveBeenCalledWith(bookingInput(manual));
    const restored = `${pod}reservations/new1.ttl#it`;
    expect(state.resolveId(manual.id)).toBe(restored);
    expect(linked(a.id)).toContain(restored);
    expect(booking(restored)?.title).toBe("Concert");
    // The restored copy can be removed in turn.
    state.removeBooking(manual.id, a.id);
    await settle();
    expect(linked(a.id)).not.toContain(restored);
  });
  it("takes one from mail off the trip with its copy, and never touches the mail document", async () => {
    const { state, store, linked, booking } = setup();
    const undo = state.removeBooking(mail.id, a.id);
    await settle();
    expect(linked(a.id)).toEqual([manual.id, other.id]);
    expect(store.removeReservation).toHaveBeenCalledExactlyOnceWith(duplicate);
    expect(booking(mail.id)).toEqual(mail);
    undo();
    await settle();
    expect(linked(a.id)).toContain(mail.id);
    expect(store.addReservation).toHaveBeenCalledExactlyOnceWith(bookingInput(duplicate));
  });
  it("keeps a booking that another trip uses", async () => {
    const { state, store, linked } = setup();
    state.removeBooking(other.id, a.id);
    await settle();
    expect(store.removeReservation).not.toHaveBeenCalled();
    expect(linked(a.id)).not.toContain(other.id);
    expect(linked(b.id)).toEqual([other.id]);
  });
  it("puts the booking back on the trip when its document could not be deleted", async () => {
    const { state, store, linked, failure } = setup({
      removeReservation: vi.fn(async () => {
        throw offline;
      }),
    });
    const undo = state.removeBooking(manual.id, a.id);
    await settle();
    expect(store.saveTrip).toHaveBeenLastCalledWith({ ...a, etag: '"1"+' });
    expect(linked(a.id)).toEqual(a.reservations);
    expect(failure).toHaveBeenCalledWith(expect.stringContaining("has been restored"));
    // Nothing was removed, so undo has nothing to add.
    undo();
    await settle();
    expect(store.addReservation).not.toHaveBeenCalled();
    expect(linked(a.id)).toEqual(a.reservations);
  });
  it("reloads whenever it cannot tell what was deleted", async () => {
    const removals = [
      { removeReservation: vi.fn().mockRejectedValue(unsure) },
      {
        removeReservation: vi.fn().mockRejectedValue(offline),
        saveTrip: vi
          .fn()
          .mockResolvedValueOnce({ ...a, etag: '"2"' })
          .mockRejectedValueOnce(offline),
      },
    ];
    for (const overrides of removals) {
      const { state, store, failure } = setup(overrides);
      state.removeBooking(manual.id, a.id);
      await settle();
      expect(store.load).toHaveBeenCalledOnce();
      expect(failure).toHaveBeenCalledWith(expect.stringContaining("couldn't confirm"));
    }
    // The second of two copies failed after the first was deleted.
    const twin = { ...manual, id: `${pod}reservations/twin.ttl#it` };
    const { state, store } = setup({
      removeReservation: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(offline),
    });
    state.link(a.id, [twin]);
    await settle();
    state.removeBooking(manual.id, a.id);
    await settle();
    expect(store.load).toHaveBeenCalledOnce();
  });
  it("does nothing on a trip or for a booking that is not there", async () => {
    const { state, store, failure } = setup();
    state.removeBooking(manual.id, "missing");
    state.removeBooking("missing", a.id);
    await settle();
    expect(failure).toHaveBeenCalledOnce();
    expect(store.removeReservation).not.toHaveBeenCalled();
  });
});

describe("adding what mail already holds", () => {
  it("links the document without copying it", async () => {
    const { state, store, linked } = setup();
    state.link(b.id, [mail]);
    expect(linked(b.id)).toEqual([other.id, mail.id]);
    await settle();
    expect(linked(b.id)).toEqual([other.id, mail.id]);
    expect(store.addReservation).not.toHaveBeenCalled();
    expect(state.getSnapshot().reservations).toHaveLength(4);
  });
});

describe("deleting a trip", () => {
  it("deletes the bookings kept for it alone, and leaves mail's and other trips'", async () => {
    const { state, store, failure } = setup();
    state.removeTrip(a.id);
    expect(state.getSnapshot().trips).toEqual([b]);
    await settle();
    expect(store.deleteTrip).toHaveBeenCalledExactlyOnceWith(a);
    expect(vi.mocked(store.removeReservation).mock.calls).toEqual([[manual], [duplicate]]);
    expect(state.getSnapshot().reservations).toEqual([mail, other]);
    expect(failure).not.toHaveBeenCalled();
  });
  it("says which bookings stayed behind", async () => {
    const one = setup({
      removeReservation: vi.fn().mockRejectedValueOnce(offline).mockResolvedValue(undefined),
    });
    one.state.removeTrip(a.id);
    await settle();
    expect(one.failure).toHaveBeenCalledWith(expect.stringContaining("one of its bookings"));
    expect(one.state.getSnapshot().reservations).toEqual([manual, mail, other]);
    const both = setup({ removeReservation: vi.fn().mockRejectedValue(offline) });
    both.state.removeTrip(a.id);
    await settle();
    expect(both.failure).toHaveBeenCalledWith(expect.stringContaining("2 of its bookings"));
  });
  it("brings the trip back when it could not be deleted", async () => {
    const { state, store, failure } = setup({ deleteTrip: vi.fn().mockRejectedValue(offline) });
    state.removeTrip(a.id);
    await settle();
    expect(state.getSnapshot().trips).toEqual([a, b]);
    expect(store.removeReservation).not.toHaveBeenCalled();
    state.removeTrip("missing");
    await settle();
    expect(failure).toHaveBeenCalledTimes(2);
  });
});
