// AUTHORED-BY Claude Opus 5.6
// Changes to trips that fail once the person has left Trips.
import {
  type Reservation,
  sameDetails,
  type Trip,
  type TripSnapshot,
  TripsPrivacyError,
  type TripsStore,
  UnconfirmedWriteError,
} from "@jeswr/solid-trips";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import type { Written as Words } from "../src/apps/trips/lib/packing";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import type { Unsaved } from "../src/shell/lib/unsaved";

const lisbon: Trip = {
  id: "https://pod.example/trips/a#it",
  name: "Lisbon",
  startDate: "2026-12-01",
  endDate: "2026-12-05",
  etag: '"a1"',
  reservations: ["https://pod.example/trips/reservations/1#it"],
};
const york: Trip = {
  ...lisbon,
  id: "https://pod.example/trips/b#it",
  name: "York",
  etag: '"b1"',
  reservations: [],
};
const hotel: Reservation = {
  id: lisbon.reservations[0] as string,
  kind: "LodgingReservation",
  title: "Example Hotel",
  origin: "manual",
  etag: '"r1"',
};
const refused = (url: string) => new StorageError("precondition-failed", { method: "PUT", url });
type Mode = "online" | "offline" | "answer lost" | "private?";

/** A pod with conditional writes, whose connection can fail before or after a write lands. */
function pod() {
  const trips = new Map([lisbon, york].map((trip) => [trip.id, trip]));
  const bookings = new Map([[hotel.id, hotel]]);
  let version = 0;
  const at = { mode: "offline" as Mode, incomplete: false };
  const send = async <T>(write: () => T): Promise<T> => {
    await Promise.resolve();
    if (at.mode === "offline") throw new UnconfirmedWriteError(new Error("offline"));
    if (at.mode === "private?") throw new TripsPrivacyError("shared", "shared");
    const result = write();
    if (at.mode === "answer lost") throw new UnconfirmedWriteError(new Error("lost"));
    return result;
  };
  const read = async <T>(value: () => T) => {
    if (at.mode === "offline" || at.mode === "answer lost") throw new Error("offline");
    return value();
  };
  const store = {
    owns: ({ id }: Reservation) => id.startsWith("https://pod.example/trips/reservations/"),
    load: vi.fn(() =>
      read(
        (): TripSnapshot => ({
          trips: [...trips.values()],
          reservations: [...bookings.values()],
          ...(at.incomplete && { incomplete: true }),
        }),
      ),
    ),
    bookingsInUse: () =>
      read(() => ({
        ids: new Set([...trips.values()].flatMap(({ reservations }) => reservations)),
        complete: true,
      })),
    saveTrip: vi.fn((trip: Trip) =>
      send(() => {
        const now = trips.get(trip.id);
        if (trip.etag && now?.etag !== trip.etag) throw refused(trip.id);
        const id = trip.etag ? trip.id : `https://pod.example/trips/new${++version}#it`;
        const saved = { ...trip, id, etag: `"t${++version}"` };
        trips.set(id, saved);
        return saved;
      }),
    ),
    deleteTrip: vi.fn((trip: Trip) =>
      send(() => {
        if (trips.get(trip.id)?.etag !== trip.etag) throw refused(trip.id);
        trips.delete(trip.id);
      }),
    ),
    addReservation: vi.fn((input: Omit<Reservation, "id">) =>
      send(() => {
        const id = `https://pod.example/trips/reservations/new${++version}#it`;
        const saved = { ...input, id, origin: "manual" as const, etag: `"r${++version}"` };
        bookings.set(id, saved);
        return saved;
      }),
    ),
    updateReservation: vi.fn((item: Reservation, input: Omit<Reservation, "id">) =>
      send(() => {
        if (!sameDetails(bookings.get(item.id) as Reservation, item)) throw refused(item.id);
        const saved = { ...input, id: item.id, origin: "manual" as const };
        bookings.set(item.id, saved);
        return saved;
      }),
    ),
    removeReservation: vi.fn((item: Reservation) => send(() => void bookings.delete(item.id))),
    deleteReservation: vi.fn((item: Reservation) => send(() => void bookings.delete(item.id))),
  };
  /** Another device changes a trip. */
  const elsewhere = (id: string, change: Partial<Trip>) =>
    trips.set(id, { ...(trips.get(id) as Trip), ...change, etag: `"x${++version}"` });
  return { store, trips, bookings, at, elsewhere };
}
function setup() {
  const my = pod();
  const onFailure = vi.fn();
  const lost: Unsaved[] = [];
  const state = createTripsState(
    my.store as unknown as TripsStore,
    { trips: [...my.trips.values()], reservations: [...my.bookings.values()] },
    onFailure,
    undefined,
    (unsaved) => lost.push(unsaved),
  );
  const leave = async (count = 1) => {
    state.dispose();
    await vi.waitFor(() => expect(lost).toHaveLength(count));
  };
  return { ...my, state, onFailure, lost, leave };
}
const again = (unsaved: Unsaved | undefined) => {
  if (!unsaved?.retry) throw new Error("There is no way to try again");
  return unsaved.retry();
};

it("tells of an edit that failed after leaving, and saves it on another try", async () => {
  const { state, leave, lost, onFailure, at, trips } = setup();
  state.edit(lisbon.id, { notes: "Pack light" });
  await leave();
  expect(lost).toEqual([
    { app: "Trips", what: "trip Lisbon", detail: undefined, retry: expect.any(Function) },
  ]);
  expect(onFailure).not.toHaveBeenCalled();
  // Still offline: the same again, from the same message.
  expect(await again(lost[0])).toMatchObject({ what: "trip Lisbon" });
  expect(lost).toHaveLength(1);
  at.mode = "online";
  expect(await again(lost[0])).toBeUndefined();
  expect(trips.get(lisbon.id)).toMatchObject({ name: "Lisbon", notes: "Pack light" });
});

it("keeps telling the person in Trips while it is open", async () => {
  const { state, lost, onFailure } = setup();
  state.edit(lisbon.id, { notes: "Pack light" });
  await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
  expect(lost).toEqual([]);
});

it("never replaces what was changed somewhere else, at first or on another try", async () => {
  const first = setup();
  first.at.mode = "online";
  first.elsewhere(lisbon.id, { name: "Porto" });
  first.state.edit(lisbon.id, { name: "Lisboa" });
  await first.leave();
  expect(first.lost).toEqual([{ app: "Trips", what: "trip Lisbon", changed: true }]);
  const { state, leave, lost, at, elsewhere, trips } = setup();
  state.edit(lisbon.id, { name: "Lisboa" });
  await leave();
  at.mode = "online";
  elsewhere(lisbon.id, { name: "Porto" });
  expect(await again(lost[0])).toEqual({ app: "Trips", what: "trip Lisbon", changed: true });
  expect(trips.get(lisbon.id)?.name).toBe("Porto");
  trips.delete(lisbon.id);
  expect(await again(lost[0])).toMatchObject({ changed: true });
});

it("doesn't bring back a value that the person has replaced since", async () => {
  const { state, leave, lost, at, trips, store } = setup();
  store.saveTrip.mockImplementationOnce(async () => {
    throw new UnconfirmedWriteError(new Error("lost"));
  });
  at.mode = "online";
  state.edit(lisbon.id, { name: "First", notes: "Kept" });
  state.edit(lisbon.id, { name: "Second" });
  await leave();
  await vi.waitFor(() => expect(trips.get(lisbon.id)?.name).toBe("Second"));
  expect(await again(lost[0])).toBeUndefined();
  expect(trips.get(lisbon.id)).toMatchObject({ name: "Second", notes: "Kept" });
  const saves = store.saveTrip.mock.calls.length;
  const { retry } = lost[0] as Unsaved;
  state.edit(lisbon.id, { name: "Third", notes: "Newer" });
  expect(await retry?.()).toBeUndefined();
  expect(store.saveTrip).toHaveBeenCalledTimes(saves + 1);
  expect(trips.get(lisbon.id)).toMatchObject({ name: "Third", notes: "Newer" });
});

it("adds a new trip with its bookings once, also when only the answer was lost", async () => {
  for (const mode of ["offline", "answer lost"] as const) {
    const { state, leave, lost, at, trips, bookings } = setup();
    at.mode = mode;
    state.add({ ...york, id: "pending:rome", name: "Rome", etag: undefined });
    state.addBooking("pending:rome", { kind: "EventReservation", title: "Example Concert" });
    await leave(2);
    // Both are about the trip that isn't there yet, so they share a message and an order.
    expect(lost.map(({ what }) => what)).toEqual(["trip Rome", "trip Rome"]);
    // The booking alone has nowhere to go, and nothing says that it changed elsewhere.
    at.mode = "online";
    if (mode === "offline")
      expect(await again(lost[1])).toMatchObject({ retry: expect.any(Function) });
    expect(await again(lost[0])).toBeUndefined();
    expect(await again(lost[1])).toBeUndefined();
    const rome = [...trips.values()].filter(({ name }) => name === "Rome");
    expect(rome).toHaveLength(1);
    const concert = [...bookings.values()].find(({ title }) => title === "Example Concert");
    expect(rome[0]?.reservations).toEqual([concert?.id]);
    expect(await again(lost[1])).toBeUndefined();
    expect([...bookings.values()].filter(({ title }) => title === "Example Concert")).toHaveLength(
      1,
    );
  }
});

it("adds bookings and accepted suggestions on another try, naming them", async () => {
  const { state, leave, lost, at, trips, bookings } = setup();
  const mail: Reservation = { id: "https://pod.example/mail/1#it", kind: "FlightReservation" };
  bookings.set(mail.id, mail);
  state.addBooking(york.id, { kind: "EventReservation", provider: "Example Theatre" });
  state.addBookings(york.id, [{ kind: "EventReservation" }, { kind: "BusReservation" }]);
  state.link(york.id, [mail]);
  state.accept({ ...york, id: "suggested", name: "Oslo", etag: undefined }, [mail]);
  await leave(4);
  expect(lost.map(({ what }) => what)).toEqual([
    "booking Example Theatre",
    "2 bookings for trip York",
    "booking",
    "trip Oslo",
  ]);
  at.mode = "online";
  at.incomplete = true;
  // Adding now could make a second copy of what the pod couldn't show.
  expect(await again(lost[3])).toMatchObject({ what: "trip Oslo", retry: expect.any(Function) });
  at.incomplete = false;
  for (const unsaved of lost) expect(await again(unsaved)).toBeUndefined();
  expect(trips.get(york.id)?.reservations).toHaveLength(4);
  expect(trips.get(york.id)?.reservations).toContain(mail.id);
  expect([...trips.values()].map(({ name }) => name)).toEqual(["Lisbon", "York", "Oslo"]);
});

it("changes a booking on another try, unless it has changed since", async () => {
  const { state, leave, lost, at, bookings } = setup();
  const input = { kind: "LodgingReservation", title: "Example Hotel" } as const;
  state.editBooking(hotel.id, { ...input, location: "Old street" });
  state.editBooking(hotel.id, { ...input, location: "New street" });
  await leave(2);
  expect(lost[0]).toMatchObject({ what: "booking Example Hotel" });
  at.mode = "online";
  expect(await again(lost[1])).toBeUndefined();
  // The older of the two was replaced by the newer.
  expect(await again(lost[0])).toBeUndefined();
  expect(bookings.get(hotel.id)?.location).toBe("New street");
  bookings.set(hotel.id, { ...hotel, location: "Their street" });
  expect(await again(lost[1])).toMatchObject({ changed: true });
  bookings.delete(hotel.id);
  expect(await again(lost[1])).toMatchObject({ changed: true });
});

it("deletes on another try, and only what the person saw", async () => {
  const { state, leave, lost, at, trips, bookings, elsewhere } = setup();
  state.removeBooking(hotel.id, lisbon.id);
  state.removeTrip(york.id);
  state.removeBooking("missing", york.id);
  await leave(3);
  expect(lost.map(({ act, what }) => `${act} ${what}`)).toEqual([
    "delete booking Example Hotel",
    "delete trip York",
    "delete booking",
  ]);
  at.mode = "online";
  expect(await again(lost[0])).toBeUndefined();
  expect(trips.get(lisbon.id)?.reservations).toEqual([]);
  expect(bookings.size).toBe(0);
  elsewhere(york.id, { name: "York and Leeds" });
  expect(await again(lost[1])).toMatchObject({ changed: true });
  expect(trips.has(york.id)).toBe(true);
  const other = setup();
  other.state.removeTrip(york.id);
  await other.leave();
  other.at.mode = "online";
  expect(await again(other.lost[0])).toBeUndefined();
  expect(other.trips.has(york.id)).toBe(false);
  // Gone already is what was asked for.
  expect(await again(other.lost[0])).toBeUndefined();
});

it("moves a booking on another try, whatever the first one left", async () => {
  const { state, leave, lost, at, trips, elsewhere } = setup();
  state.move(hotel.id, lisbon.id, york.id);
  await leave();
  expect(lost[0]).toMatchObject({ act: "move", what: "booking Example Hotel" });
  at.mode = "online";
  expect(await again(lost[0])).toBeUndefined();
  expect(trips.get(york.id)?.reservations).toEqual([hotel.id]);
  expect(trips.get(lisbon.id)?.reservations).toEqual([]);
  expect(await again(lost[0])).toBeUndefined();
  // Someone has taken it off both since.
  elsewhere(york.id, { reservations: [] });
  expect(await again(lost[0])).toMatchObject({ changed: true });
  const other = setup();
  other.state.move("missing", lisbon.id, york.id);
  await other.leave();
  expect(other.lost[0]).toMatchObject({ what: "booking" });
  other.at.mode = "online";
  other.trips.delete(york.id);
  other.elsewhere(lisbon.id, { reservations: ["missing"] });
  expect(await again(other.lost[0])).toMatchObject({ changed: true });
  other.trips.delete(lisbon.id);
  expect(await again(other.lost[0])).toMatchObject({ changed: true });
});

it("puts back what an undo couldn't, and says what stands in its way", async () => {
  const { state, leave, lost, at, trips } = setup();
  at.mode = "online";
  const undoTrip = state.removeTrip(york.id);
  const undoBooking = state.removeBooking(hotel.id, lisbon.id);
  await vi.waitFor(() => expect(trips.size).toBe(1));
  at.mode = "offline";
  undoTrip();
  undoBooking();
  await leave(2);
  expect(lost.map(({ act, what }) => `${act} ${what}`)).toEqual([
    "put back trip York",
    "put back booking Example Hotel",
  ]);
  at.mode = "online";
  expect(await again(lost[0])).toBeUndefined();
  expect([...trips.values()].map(({ name }) => name)).toEqual(["Lisbon", "York"]);
  trips.delete(lisbon.id);
  expect(await again(lost[1])).toMatchObject({
    detail: "Its trip has been deleted. Put the trip back first.",
  });
});

it("says when sharing is what stopped it", async () => {
  const { state, leave, lost, at } = setup();
  at.mode = "private?";
  state.edit(lisbon.id, { name: "Lisboa" });
  await leave();
  expect(lost[0]).toMatchObject({
    detail: expect.stringContaining("Look at its sharing in Drive, then try again."),
    retry: expect.any(Function),
  });
});

it("never deletes a booking that has changed since it was seen", async () => {
  for (const remove of ["removeBooking", "removeTrip"] as const) {
    const { state, leave, lost, at, trips, bookings } = setup();
    if (remove === "removeBooking") state.removeBooking(hotel.id, lisbon.id);
    else state.removeTrip(lisbon.id);
    await leave();
    at.mode = "online";
    bookings.set(hotel.id, { ...hotel, location: "Their street" });
    expect(await again(lost[0])).toMatchObject({ act: "delete", changed: true });
    expect(trips.get(lisbon.id)?.reservations).toEqual([hotel.id]);
    expect(bookings.get(hotel.id)?.location).toBe("Their street");
  }
});

it("never deletes a booking that was added to a deleted trip since", async () => {
  const { state, leave, lost, at, trips, bookings, elsewhere } = setup();
  state.removeTrip(lisbon.id);
  await leave();
  at.mode = "online";
  const flight = { ...hotel, id: "https://pod.example/trips/reservations/2#it", title: "Flight" };
  bookings.set(flight.id, flight);
  elsewhere(lisbon.id, { reservations: [hotel.id, flight.id] });
  expect(await again(lost[0])).toMatchObject({ act: "delete", changed: true });
  expect(trips.has(lisbon.id)).toBe(true);
  expect(bookings.size).toBe(2);
});

const offline = new UnconfirmedWriteError(new Error("offline"));
describe("part of the notes", () => {
  const add = (line: string) => (now: Words) => ({
    ...now,
    notes: [now.notes, line].filter(Boolean).join("\n"),
  });
  const twice = (id: string, state: ReturnType<typeof setup>["state"]) => {
    state.editWords(id, add("one"));
    state.editWords(id, add("two"));
  };
  it("is changed on what another device wrote meanwhile, however many changes wait", async () => {
    const { state, trips, at, elsewhere, onFailure } = setup();
    at.mode = "online";
    elsewhere(lisbon.id, { notes: "theirs" });
    twice(lisbon.id, state);
    expect(state.getSnapshot().trips[0]?.notes).toBe("one\ntwo");
    await vi.waitFor(() => expect(state.getSnapshot().saving).toBe(0));
    expect(trips.get(lisbon.id)?.notes).toBe("theirs\none\ntwo");
    expect(state.getSnapshot().trips[0]?.notes).toBe("theirs\none\ntwo");
    expect(onFailure).not.toHaveBeenCalled();
  });
  it("isn't sent when there is nothing to change, and is refused when the trip has gone", async () => {
    const { state, store, at, onFailure } = setup();
    at.mode = "online";
    state.editWords(lisbon.id, (now) => now);
    await vi.waitFor(() => expect(state.getSnapshot().saving).toBe(0));
    expect(store.saveTrip).not.toHaveBeenCalled();
    state.editWords("gone", add("one"));
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledOnce());
  });
  it("is tried again after leaving Trips, once each and in order", async () => {
    const { state, store, trips, at, elsewhere, lost, leave } = setup();
    at.mode = "online";
    vi.mocked(store.saveTrip).mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    twice(lisbon.id, state);
    await leave(2);
    elsewhere(lisbon.id, { notes: "theirs" });
    for (const unsaved of lost) expect(await again(unsaved)).toBeUndefined();
    expect(trips.get(lisbon.id)?.notes).toBe("theirs\none\ntwo");
    // The first of them can't tell what the later one was made of.
    expect(await again(lost[0])).toMatchObject({ changed: true });
    expect(trips.get(lisbon.id)?.notes).toBe("theirs\none\ntwo");
  });
  it("isn't added twice when only the answer was lost", async () => {
    const { state, store, trips, at, elsewhere, lost, leave } = setup();
    at.mode = "online";
    vi.mocked(store.saveTrip).mockImplementationOnce(async (trip: Trip) => {
      elsewhere(lisbon.id, { notes: trip.notes });
      throw new UnconfirmedWriteError(offline);
    });
    state.editWords(lisbon.id, add("one"));
    await leave();
    expect(await again(lost[0])).toBeUndefined();
    expect(trips.get(lisbon.id)?.notes).toBe("one");
  });
  // The notes had changed by then, which hid that the list had arrived.
  it("isn't added to the list twice when the notes were saved since", async () => {
    const { state, store, trips, at, elsewhere, lost, leave } = setup();
    at.mode = "online";
    vi.mocked(store.saveTrip).mockImplementationOnce(async (trip: Trip) => {
      elsewhere(lisbon.id, { checklist: trip.checklist });
      throw new UnconfirmedWriteError(offline);
    });
    state.editWords(lisbon.id, ({ notes, checklist }) => ({
      notes,
      checklist: [checklist, "- [ ] Hat"].filter(Boolean).join("\n"),
    }));
    await leave();
    elsewhere(lisbon.id, { notes: "theirs" });
    expect(await again(lost[0])).toBeUndefined();
    expect(trips.get(lisbon.id)).toMatchObject({ notes: "theirs", checklist: "- [ ] Hat" });
  });
  it("leaves the packing list to be changed after a form saved the notes", async () => {
    const { state, store, trips, at, lost, leave } = setup();
    at.mode = "online";
    vi.mocked(store.saveTrip).mockRejectedValueOnce(offline);
    state.editWords(lisbon.id, (now) => ({ ...now, checklist: "- [ ] Hat" }));
    state.edit(lisbon.id, { notes: "form" });
    await leave();
    await vi.waitFor(() => expect(trips.get(lisbon.id)?.notes).toBe("form"));
    expect(await again(lost[0])).toBeUndefined();
    expect(trips.get(lisbon.id)).toMatchObject({ notes: "form", checklist: "- [ ] Hat" });
  });
  it("and the notes of a form never replace each other when one is tried again", async () => {
    const form = setup();
    form.at.mode = "online";
    vi.mocked(form.store.saveTrip).mockRejectedValueOnce(offline);
    form.state.edit(lisbon.id, { notes: "form" });
    form.state.editWords(lisbon.id, add("one"));
    await form.leave();
    await vi.waitFor(() => expect(form.trips.get(lisbon.id)?.notes).toBe("one"));
    expect(await again(form.lost[0])).toMatchObject({ changed: true });
    expect(form.trips.get(lisbon.id)?.notes).toBe("one");

    const line = setup();
    line.at.mode = "online";
    vi.mocked(line.store.saveTrip).mockRejectedValueOnce(offline);
    line.state.editWords(lisbon.id, add("one"));
    line.state.edit(lisbon.id, { notes: "one, from the form" });
    await line.leave();
    await vi.waitFor(() => expect(line.trips.get(lisbon.id)?.notes).toBe("one, from the form"));
    expect(await again(line.lost[0])).toBeUndefined();
    expect(line.trips.get(lisbon.id)?.notes).toBe("one, from the form");
  });
});
