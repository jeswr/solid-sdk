// AUTHORED-BY Claude Opus 5.6
// Undo after a failure, and edits after a refresh, against the real store on a pod in memory.
import {
  createTripsStore,
  type Reservation,
  serializeReservation,
  type Trip,
} from "@jeswr/solid-trips";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { bookingInput, createTripsState } from "../src/apps/trips/state/trips-state";

const root = "https://pod.example/";
const lost = new Error("connection reset");
const unavailable = (method: string, url: string) =>
  new StorageError("network", { status: 503, method, url });
/** Requests to the pod so far, and those not answered yet. */
let [asked, waiting] = [0, 0];
function watched(pod: StorageClient): StorageClient {
  return Object.fromEntries(
    Object.entries(pod).map(([name, member]) => [
      name,
      typeof member !== "function"
        ? member
        : (...args: unknown[]) => {
            const answer = (member as (...args: unknown[]) => unknown)(...args);
            if (!(answer instanceof Promise)) return answer;
            asked++;
            waiting++;
            return answer.finally(() => {
              waiting--;
            });
          },
    ]),
  ) as unknown as StorageClient;
}
/** Until the pod has had no request for a while: a fixed wait was too short on a busy machine. */
async function settle() {
  for (let quiet = 0, seen = asked; quiet < 40; quiet++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (waiting || asked !== seen) quiet = 0;
    seen = asked;
  }
}
const flight = { kind: "FlightReservation", number: "EX 9", provider: "Example Air" } as const;
const stay = { kind: "LodgingReservation", title: "Casa Azul" } as const;

/** Stops the store at its next `method`; what is returned lets it go on. */
function hold(storage: StorageClient, pod: StorageClient, method: "write" | "list" | "delete") {
  let go = () => {};
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  const original = pod[method] as (...args: unknown[]) => Promise<unknown>;
  const held = vi.fn(async (...args: unknown[]) => {
    await gate;
    return original(...args);
  });
  Object.assign(storage, { [method]: held });
  return { go, held };
}

/** A trip with two bookings, opened by one page; `other` is the same pod on another device. */
async function setup(protocol: "solid" | "lws" = "solid", kept?: Partial<Trip>) {
  const pod = watched(createMemoryStorage({ protocol, root }));
  const storage: StorageClient = { ...pod };
  const open = (client: StorageClient) =>
    createTripsStore({
      storage: client,
      protect: async () => {},
      index: { register: async () => undefined, findAll: async () => new Map() },
    });
  const store = open(storage);
  await store.initialise();
  const other = open(pod);
  await other.initialise();
  const bookings = [await other.addReservation(flight), await other.addReservation(stay)];
  await other.saveTrip({
    id: "pending:one",
    name: "Lisbon",
    startDate: "2027-01-08",
    endDate: "2027-01-11",
    reservations: bookings.map(({ id }) => id),
    ...kept,
  });
  const failure = vi.fn();
  const state = createTripsState(store, await store.load(), failure);
  const trip = () => state.getSnapshot().trips[0] as Trip;
  const booking = (title: string) =>
    state.getSnapshot().reservations.find((item) => item.title === title) as Reservation;
  /** What another device would find: every trip with its bookings, and every booking there is. */
  const stored = async () => {
    const { trips, reservations } = await other.load();
    return {
      trips: trips.map(({ name, reservations: links }) => ({
        name,
        bookings: links
          .map((id) => reservations.find((item) => item.id === id))
          .map((item) => item?.title ?? item?.number)
          .sort(),
      })),
      bookings: reservations.map((item) => item.title ?? item.number).sort(),
    };
  };
  return { pod, storage, store, other, state, failure, trip, booking, stored };
}
const whole = {
  trips: [{ name: "Lisbon", bookings: ["Casa Azul", "EX 9"] }],
  bookings: ["Casa Azul", "EX 9"],
};

describe.each(["solid", "lws"] as const)("undo on a %s pod", (protocol) => {
  // The page used to say "Your itinerary has been restored" and never offered Undo again.
  it("can be tried again after it fails, and says plainly that it failed", async () => {
    const { pod, storage, state, failure, trip, booking, stored } = await setup(protocol);
    const undo = state.removeBooking(booking("Casa Azul").id, trip().id);
    await settle();
    expect((await stored()).bookings).toEqual(["EX 9"]);
    storage.create = async () => {
      throw lost;
    };
    const [back, again] = [vi.fn(), vi.fn()];
    undo(back, again);
    await settle();
    expect(again).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledExactlyOnceWith(
      "Couldn't put everything back. Check your connection, then try again.",
    );
    storage.create = pod.create;
    undo(back, again);
    await settle();
    expect(back).toHaveBeenCalledOnce();
    expect(again).toHaveBeenCalledOnce();
    expect(await stored()).toEqual(whole);
    // Once more changes nothing.
    undo();
    await settle();
    expect(await stored()).toEqual(whole);
  });
  it("takes up a trip and bookings that an earlier try saved before its answer was lost", async () => {
    // Every write of a restore in turn: the trip, each booking, and the trip with its bookings.
    for (const failing of [1, 2, 3, 4]) {
      const { pod, storage, state, trip, stored } = await setup(protocol);
      const undo = state.removeTrip(trip().id);
      await settle();
      expect(await stored()).toEqual({ trips: [], bookings: [] });
      let writes = 0;
      storage.write = async (...args) => {
        const result = await pod.write(...args);
        if (++writes === failing) throw lost;
        return result;
      };
      const [back, again] = [vi.fn(), vi.fn()];
      undo(back, again);
      await settle();
      expect(again, `write ${failing}`).toHaveBeenCalledOnce();
      undo(back, again);
      await settle();
      expect(back, `write ${failing}`).toHaveBeenCalledOnce();
      expect(await stored(), `write ${failing}`).toEqual(whole);
      expect(trip().reservations).toHaveLength(2);
    }
  });
});

// The deletion used to run to its end first: until Undo had written the booking again it was only on
// the page, and closing the page lost it although it was on screen.
describe("undo while the deletion is still on its way", () => {
  // The trip without its booking is being saved, or the other trips are being checked for it.
  it.each(["write", "list"] as const)("keeps the booking's document (%s)", async (method) => {
    const { pod, storage, state, failure, trip, booking, stored } = await setup();
    const { id } = booking("Casa Azul");
    const deleted = vi.fn(pod.delete);
    storage.delete = deleted;
    const { go, held } = hold(storage, pod, method);
    const undo = state.removeBooking(id, trip().id);
    await settle();
    expect(held).toHaveBeenCalled();
    const back = vi.fn();
    undo(back);
    expect(trip().reservations).toContain(id);
    go();
    await settle();
    expect(back).toHaveBeenCalledOnce();
    expect(deleted).not.toHaveBeenCalled();
    expect(trip().reservations).toContain(id);
    expect(await stored()).toEqual(whole);
    expect(failure).not.toHaveBeenCalled();
  });
  it("changes nothing in the pod when the deletion had not begun", async () => {
    const { pod, storage, state, trip, booking, stored } = await setup();
    const { go, held } = hold(storage, pod, "write");
    const { id } = trip();
    state.edit(id, { notes: "Pack a coat" });
    state.removeBooking(booking("Casa Azul").id, id)();
    state.removeTrip(id)();
    go();
    await settle();
    expect(held).toHaveBeenCalledOnce();
    expect(trip()).toMatchObject({ id, notes: "Pack a coat" });
    expect(await stored()).toEqual(whole);
  });
  it("keeps the bookings of a trip that it has not deleted yet", async () => {
    const { pod, storage, state, failure, trip, booking, stored } = await setup();
    const { id } = trip();
    const kept = booking("Casa Azul").id;
    const { go, held } = hold(storage, pod, "delete");
    const undo = state.removeTrip(id);
    await settle();
    expect(held).toHaveBeenCalledOnce();
    undo();
    go();
    await settle();
    // The trip's own document had gone, and it has a new one. Its bookings never left.
    expect(held).toHaveBeenCalledOnce();
    expect(trip().id).not.toBe(id);
    expect(trip().reservations).toContain(kept);
    expect(await stored()).toEqual(whole);
    expect(failure).not.toHaveBeenCalled();
  });
  it("stops between two bookings, and puts back only the one that had gone", async () => {
    const { pod, storage, state, trip, stored } = await setup();
    let undo = () => {};
    const deleted = vi.fn(async (...args: Parameters<StorageClient["delete"]>) => {
      const result = await pod.delete(...args);
      if (args[0].includes("/reservations/")) undo();
      return result;
    });
    storage.delete = deleted;
    undo = state.removeTrip(trip().id);
    await settle();
    // The trip and one booking.
    expect(deleted).toHaveBeenCalledTimes(2);
    expect(await stored()).toEqual(whole);
  });
  it("stops between two documents that confirm the same booking", async () => {
    const { pod, storage, store, other, trip, stored } = await setup();
    const same = { ...flight, reservationNumber: "F1" };
    const copies = [await other.addReservation(same), await other.addReservation(same)];
    const theirs = (await other.load()).trips[0] as Trip;
    await other.saveTrip({ ...theirs, reservations: copies.map(({ id }) => id) });
    const page = createTripsState(store, await store.load(), vi.fn());
    let undo = () => {};
    const deleted = vi.fn(async (...args: Parameters<StorageClient["delete"]>) => {
      const result = await pod.delete(...args);
      undo();
      return result;
    });
    storage.delete = deleted;
    undo = page.removeBooking(copies[0]?.id as string, trip().id);
    await settle();
    expect(deleted).toHaveBeenCalledOnce();
    expect((await stored()).trips[0]?.bookings).toEqual(["EX 9", "EX 9"]);
  });
});

describe("undo", () => {
  it("still shows a booking from mail after a second try", async () => {
    const { pod, storage, state, trip, booking, stored } = await setup();
    const { url } = await pod.create(
      root,
      await serializeReservation(`${root}mail`, { kind: "EventReservation", title: "Concert" }),
      { name: "mail", contentType: "text/turtle" },
    );
    const mail = { id: `${url}#it`, kind: "EventReservation", title: "Concert" } as const;
    state.link(trip().id, [mail]);
    await settle();
    // Undo comes while the trip is being deleted, and its first try to save it again fails.
    storage.create = async () => {
      throw lost;
    };
    const undo = state.removeTrip(trip().id);
    undo();
    await settle();
    storage.create = pod.create;
    undo();
    await settle();
    expect(trip().reservations).toHaveLength(3);
    expect(booking("Concert")).toBeDefined();
    expect((await stored()).trips[0]?.bookings).toEqual(["Casa Azul", "Concert", "EX 9"]);
  });
  // The booking was written, found that its trip had changed, and was deleted again.
  it("puts a booking back on a trip that was changed somewhere else meanwhile", async () => {
    const { other, state, failure, trip, booking, stored } = await setup();
    const undo = state.removeBooking(booking("Casa Azul").id, trip().id);
    await settle();
    await other.saveTrip({ ...((await other.load()).trips[0] as Trip), notes: "Pack a coat" });
    const back = vi.fn();
    undo(back);
    await settle();
    expect(back).toHaveBeenCalledOnce();
    expect(failure).not.toHaveBeenCalled();
    expect(trip().notes).toBe("Pack a coat");
    expect(await stored()).toEqual(whole);
  });
  it("does not show a booking from mail that was deleted since the first try", async () => {
    const { pod, storage, state, trip, booking } = await setup();
    const { url, etag } = await pod.create(
      root,
      await serializeReservation(`${root}mail`, { kind: "EventReservation", title: "Concert" }),
      { name: "mail", contentType: "text/turtle" },
    );
    const mail = { id: `${url}#it`, kind: "EventReservation", title: "Concert" } as const;
    state.link(trip().id, [mail]);
    const undo = state.removeBooking(mail.id, trip().id);
    await settle();
    storage.write = async (...args) => {
      await pod.write(...args);
      throw lost;
    };
    undo();
    await settle();
    storage.write = pod.write;
    await pod.delete(url, { ifMatch: etag as string });
    undo();
    await settle();
    expect(booking("Concert")).toBeUndefined();
  });
  // The page still had the trip's old address. The deletion went ahead, and its Undo did nothing.
  it.each([
    "trip",
    "booking",
  ])("works for a %s deleted while the trip was being put back", async (what) => {
    const { pod, storage, state, trip, booking, stored } = await setup();
    const first = state.removeTrip(trip().id);
    await settle();
    let go = () => {};
    const gate = new Promise<void>((resolve) => {
      go = resolve;
    });
    storage.create = async (...args) => {
      // The trip has its new address by now, and its bookings are on their way.
      if (args[0].endsWith("/reservations/")) await gate;
      return pod.create(...args);
    };
    first();
    await settle();
    const second =
      what === "trip"
        ? state.removeTrip(trip().id)
        : state.removeBooking(booking("Casa Azul").id, trip().id);
    expect(state.getSnapshot().trips.map((item) => item.reservations.length)).toEqual(
      what === "trip" ? [] : [1],
    );
    go();
    await settle();
    expect((await stored()).bookings).toEqual(what === "trip" ? [] : ["EX 9"]);
    const back = vi.fn();
    second(back);
    await settle();
    expect(back).toHaveBeenCalledOnce();
    expect(await stored()).toEqual(whole);
  });
  it("says where a booking is that it kept but can't put back without its trip", async () => {
    const { pod, storage, state, failure, trip, booking, stored } = await setup();
    const { id } = trip();
    // Undo is pressed while the booking is off its trip and not deleted yet.
    const { go, held } = hold(storage, pod, "list");
    const one = state.removeBooking(booking("Casa Azul").id, id);
    const all = state.removeTrip(id);
    await vi.waitFor(() => expect(held).toHaveBeenCalled());
    one();
    go();
    // Putting it back takes more turns on a busy machine than `settle` waits for.
    await vi.waitFor(async () =>
      expect(await stored()).toEqual({ trips: [], bookings: ["Casa Azul"] }),
    );
    await settle();
    expect(await stored()).toEqual({ trips: [], bookings: ["Casa Azul"] });
    expect(failure).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("in Drive"));
    all();
    one();
    await vi.waitFor(async () => expect(await stored()).toEqual(whole));
  });
  it("adds nothing while it can't tell what an earlier try put back", async () => {
    const { pod, storage, state, trip, booking, stored } = await setup();
    const undo = state.removeBooking(booking("Casa Azul").id, trip().id);
    await settle();
    storage.write = async (...args) => {
      await pod.write(...args);
      throw lost;
    };
    undo();
    await settle();
    storage.write = pod.write;
    storage.list = async (url) => {
      throw unavailable("GET", url);
    };
    const again = vi.fn();
    undo(undefined, again);
    await settle();
    expect(again).toHaveBeenCalledOnce();
    expect((await stored()).bookings).toEqual(["Casa Azul", "EX 9"]);
    storage.list = pod.list;
    undo();
    await settle();
    expect(await stored()).toEqual(whole);
  });
  it("puts back what a deletion took although its answer was lost", async () => {
    const { pod, storage, state, trip, booking, stored } = await setup();
    storage.delete = async (...args) => {
      await pod.delete(...args);
      throw lost;
    };
    const one = state.removeBooking(booking("Casa Azul").id, trip().id);
    await settle();
    expect((await stored()).bookings).toEqual(["EX 9"]);
    one();
    await settle();
    expect(await stored()).toEqual(whole);
    // The trip goes, and both bookings with it, but each answer after the first is lost.
    let deletions = 0;
    storage.delete = async (...args) => {
      const result = await pod.delete(...args);
      if (deletions++) throw lost;
      return result;
    };
    const all = state.removeTrip(trip().id);
    await settle();
    expect(await stored()).toEqual({ trips: [], bookings: [] });
    all();
    await settle();
    expect(await stored()).toEqual(whole);
  });
  it("does not take a trip or booking that was there all along for its own", async () => {
    const { pod, storage, store, other, trip, stored } = await setup("solid", {
      reservations: [],
    });
    const { id } = trip();
    const twin = await other.saveTrip({ ...trip(), id: "pending:two", etag: undefined });
    const page = createTripsState(store, await store.load(), vi.fn());
    const undo = page.removeTrip(id);
    await settle();
    storage.create = async () => {
      throw lost;
    };
    undo();
    await settle();
    storage.create = pod.create;
    undo();
    await settle();
    expect((await stored()).trips).toHaveLength(2);
    expect(page.getSnapshot().trips).toHaveLength(2);
    expect(page.resolveId(id)).not.toBe(twin.id);
  });
  it("restores a trip that another app wrote without a creation date only once", async () => {
    const { pod, storage, store, trip, stored } = await setup();
    const { created: _created, ...undated } = trip();
    const page = createTripsState(
      store,
      { trips: [undated], reservations: (await store.load()).reservations },
      vi.fn(),
    );
    const undo = page.removeTrip(undated.id);
    await settle();
    storage.write = async (...args) => {
      await pod.write(...args);
      throw lost;
    };
    undo();
    await settle();
    storage.write = pod.write;
    undo();
    await settle();
    expect(await stored()).toEqual(whole);
  });
  it("sends a booking back only once its trip is there again", async () => {
    const { state, failure, trip, booking, stored } = await setup();
    const id = trip().id;
    const one = state.removeBooking(booking("Casa Azul").id, id);
    const all = state.removeTrip(id);
    await settle();
    const again = vi.fn();
    one(undefined, again);
    await settle();
    expect(again).toHaveBeenCalledOnce();
    expect(failure).toHaveBeenCalledWith(expect.stringContaining("Put the trip back first"));
    all();
    one();
    await settle();
    expect(await stored()).toEqual(whole);
  });
  it("links a booking from mail again, though a reload no longer lists it", async () => {
    const { pod, storage, state, trip, stored } = await setup();
    const { url } = await pod.create(
      root,
      await serializeReservation(`${root}mail`, { kind: "EventReservation", title: "Concert" }),
      { name: "mail", contentType: "text/turtle" },
    );
    const mail = { id: `${url}#it`, kind: "EventReservation", title: "Concert" } as const;
    state.link(trip().id, [mail]);
    const undo = state.removeBooking(mail.id, trip().id);
    await settle();
    storage.write = async () => {
      throw lost;
    };
    undo();
    await settle();
    expect(state.getSnapshot().reservations).toHaveLength(2);
    storage.write = pod.write;
    undo();
    await settle();
    expect(trip().reservations).toContain(mail.id);
    expect((await stored()).trips[0]?.bookings).toEqual(["Casa Azul", "Concert", "EX 9"]);
  });
  it("leaves out a booking that was deleted on another device first", async () => {
    const { other, state, trip, booking, stored } = await setup();
    await other.saveTrip({ ...((await other.load()).trips[0] as Trip), notes: "Pack a coat" });
    await other.removeReservation(booking("Casa Azul"));
    // This change is refused, so the page reads the pod again before it deletes the trip.
    state.edit(trip().id, { archived: true });
    const undo = state.removeTrip(trip().id);
    await settle();
    undo();
    await settle();
    expect(await stored()).toMatchObject({ trips: [{ name: "Lisbon" }], bookings: ["EX 9"] });
  });
  it("leaves out a booking that never reached the pod", async () => {
    const { pod, storage, state, trip, stored } = await setup();
    storage.create = async () => {
      throw lost;
    };
    state.addBooking(trip().id, { kind: "EventReservation", title: "Concert" });
    const undo = state.removeTrip(trip().id);
    await settle();
    storage.create = pod.create;
    undo();
    await settle();
    expect(await stored()).toEqual(whole);
  });
});

describe("a change made on another device", () => {
  it("is not overwritten by a form that was open when the page read it", async () => {
    const { other, state, failure, trip, booking, stored } = await setup();
    const { id } = trip();
    const hotel = booking("Casa Azul");
    const [openedTrip, openedStay] = [state.version(id), state.version(hotel.id)];
    expect(state.refusal(id, openedTrip)).toBeUndefined();
    const theirs = (await other.load()).trips[0] as Trip;
    await other.saveTrip({ ...theirs, name: "Porto" });
    await other.updateReservation(hotel, { ...bookingInput(hotel), title: "Casa Verde" });
    // Any refused change makes the page read the pod again.
    state.edit(id, { archived: true });
    // These were sent before that, and must be refused once it has.
    state.edit(id, { name: "Madeira", notes: "Mine" }, openedTrip);
    state.editBooking(hotel.id, { ...bookingInput(hotel), title: "Mine" }, openedStay);
    await settle();
    expect(failure).toHaveBeenCalledTimes(3);
    expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("The latest version is"));
    expect(state.refusal(id, openedTrip)).toBe("changed");
    expect(state.refusal(hotel.id, openedStay)).toBe("changed");
    expect(await stored()).toMatchObject({
      trips: [{ name: "Porto", bookings: ["Casa Verde", "EX 9"] }],
    });
    // Opened again, on the version that is there now, it saves.
    state.edit(id, { name: "Madeira" }, state.version(id));
    state.editBooking(hotel.id, { ...stay, title: "Mine" }, state.version(hotel.id));
    await settle();
    expect(await stored()).toMatchObject({
      trips: [{ name: "Madeira", bookings: ["EX 9", "Mine"] }],
    });
  });
  it("is told apart from this page's own change whose answer was lost", async () => {
    const { pod, storage, state, trip, stored } = await setup();
    const { id } = trip();
    storage.write = async (...args) => {
      await pod.write(...args);
      throw lost;
    };
    state.edit(id, { name: "Porto" });
    const opened = state.version(id);
    await settle();
    storage.write = pod.write;
    expect(trip().name).toBe("Porto");
    expect(state.refusal(id, opened)).toBeUndefined();
    state.edit(id, { notes: "Pack a coat" }, opened);
    await settle();
    expect((await stored()).trips[0]?.name).toBe("Porto");
    expect(trip().notes).toBe("Pack a coat");
  });
  it("says when a trip is gone", async () => {
    const { other, state, trip } = await setup();
    const { id } = trip();
    const opened = state.version(id);
    await other.deleteTrip((await other.load()).trips[0] as Trip);
    state.edit(id, { name: "Porto" });
    await settle();
    expect(state.getSnapshot().trips).toEqual([]);
    expect(state.refusal(id, opened)).toBe("deleted");
  });
});

// Offline after a refused change, the page used to lose every trip, and the open form with them.
it("keeps what is on screen when the pod can't be read again", async () => {
  const { other, storage, state, failure, trip } = await setup();
  await other.saveTrip({ ...((await other.load()).trips[0] as Trip), name: "Porto" });
  storage.list = async (url) => {
    throw unavailable("GET", url);
  };
  storage.read = async (url) => {
    throw unavailable("GET", url);
  };
  state.edit(trip().id, { notes: "Pack a coat" });
  await settle();
  expect(state.getSnapshot().trips).toMatchObject([{ name: "Lisbon" }]);
  expect(trip().notes).toBeUndefined();
  expect(state.getSnapshot().reservations).toHaveLength(2);
  expect(failure).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("The latest version couldn't be loaded"),
  );
});

// The old trip stayed on screen under "The latest version is shown now".
it("doesn't call a trip the latest when it may no longer be read", async () => {
  const { other, storage, state, failure, trip } = await setup();
  await other.saveTrip({ ...((await other.load()).trips[0] as Trip), name: "Porto" });
  storage.read = async (url) => {
    throw new StorageError("forbidden", { status: 403, method: "GET", url });
  };
  state.edit(trip().id, { notes: "Pack a coat" });
  await settle();
  expect(trip().name).toBe("Lisbon");
  expect(failure).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("The latest version couldn't be loaded"),
  );
});
it("says that an undo waits for trips that can't be read, and finishes it later", async () => {
  const { pod, storage, state, failure, trip, stored } = await setup();
  const undo = state.removeTrip(trip().id);
  await settle();
  storage.write = async (...args) => {
    await pod.write(...args);
    throw lost;
  };
  undo();
  await settle();
  storage.write = pod.write;
  storage.list = async (url) => {
    throw unavailable("GET", url);
  };
  undo();
  await settle();
  expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("can't be read just now"));
  storage.list = pod.list;
  undo();
  await settle();
  expect(await stored()).toEqual(whole);
});
