// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// What becomes of who can open a trip and its bookings when the trip changes.
import { type Reservation, TripsPrivacyError } from "@jeswr/solid-trips";
import { describe, expect, it, vi } from "vitest";
import { sharingOf, TripSharingAdapter } from "../src/apps/trips/lib/sharing";
import { ANNA, BEN, dinner, documentOf, MAIL, stay, tripsPod } from "./trips-pod";

type Kit = Awaited<ReturnType<typeof tripsPod>>;
/** A trip that Anna can open, with its bookings, as the page shows it. */
async function shared(bookings = [stay], webId = ANNA) {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", bookings);
  for (const item of [...kit.trip(id).reservations, id]) await kit.allow(item, webId);
  await kit.state.lookAgain(id);
  const at = (title: string, on = id) => kit.booking(title, on) as Reservation;
  const sharing = (on = id) =>
    sharingOf(
      kit.trip(on),
      kit.state.getSnapshot().trips,
      kit.state.getSnapshot().reservations,
      kit.store,
    );
  return { ...kit, id, at, sharing };
}
const titles = (items: Reservation[]) => items.map(({ title }) => title);
const failPut = (kit: Kit, id: string) => {
  const rules = `${documentOf(id)}.acl`;
  kit.wire.refuse = (method, url) =>
    method === "PUT" && url === rules ? new Response(null, { status: 500 }) : undefined;
};

describe("a booking added to a shared trip", () => {
  it("is private until the owner shares it, which one press does", async () => {
    const kit = await shared();
    kit.state.addBooking(kit.id, dinner);
    await kit.settle();
    expect(kit.failure).not.toHaveBeenCalled();
    expect(await kit.who(kit.at("Marisol").id)).toEqual([]);
    expect(titles(kit.sharing().missing)).toEqual(["Marisol"]);
    kit.state.shareBookings(
      kit.id,
      kit.sharing().missing.map(({ id }) => id),
    );
    await kit.settle();
    expect(await kit.who(kit.at("Marisol").id)).toEqual([ANNA]);
    expect(kit.sharing().missing).toEqual([]);
    expect(kit.failure).not.toHaveBeenCalled();
  });
  it("is not shared with someone the owner hasn't been shown", async () => {
    const kit = await shared();
    kit.state.addBooking(kit.id, dinner);
    await kit.settle();
    await kit.allow(kit.id, BEN);
    const share = () => kit.state.shareBookings(kit.id, [kit.at("Marisol").id]);
    share();
    await kit.settle();
    expect(kit.failure).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Nothing was shared, because someone can open this trip/),
    );
    expect(await kit.who(kit.at("Marisol").id)).toEqual([]);
    // The page shows Ben now, so the same press means him too.
    expect(kit.sharing().readers?.people).toEqual([ANNA, BEN]);
    share();
    await kit.settle();
    expect(await kit.who(kit.at("Marisol").id)).toEqual([ANNA, BEN]);
  });
  it("says so when sharing it fails, or when the pod didn't do it", async () => {
    const kit = await shared();
    kit.state.addBooking(kit.id, dinner);
    await kit.settle();
    failPut(kit, kit.at("Marisol").id);
    kit.state.shareBookings(kit.id, [kit.at("Marisol").id]);
    await kit.settle();
    expect(kit.failure).toHaveBeenLastCalledWith(expect.stringContaining("Couldn't share every"));
    expect(titles(kit.sharing().missing)).toEqual(["Marisol"]);
    kit.wire.refuse = undefined;
    vi.spyOn(kit.store, "readers").mockImplementation((id) =>
      id === kit.id ? { people: [ANNA], editors: [], link: false } : undefined,
    );
    kit.state.shareBookings(kit.id, [kit.at("Marisol").id]);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledTimes(2);
  });
  it("shares nothing while it isn't known who can open the trip, or once the trip has gone", async () => {
    const kit = await shared();
    kit.state.addBooking(kit.id, dinner);
    await kit.settle();
    await kit.allow(kit.id, BEN, "editor");
    const acl = `${documentOf(kit.id)}.acl`;
    kit.wire.refuse = (method, url) =>
      method === "GET" && url === acl ? new Response(null, { status: 403 }) : undefined;
    kit.calls.length = 0;
    await kit.state.lookAgain(kit.id);
    expect(kit.sharing().readers).toBeUndefined();
    kit.state.shareBookings(kit.id, [kit.at("Marisol").id]);
    await kit.settle();
    expect(kit.failure).toHaveBeenLastCalledWith(expect.stringContaining("Couldn't share every"));
    expect(kit.calls).toContain(`GET ${acl}`);
    expect(kit.calls.filter((call) => call.startsWith("PUT"))).toEqual([]);
    kit.wire.refuse = undefined;
    expect(kit.sharing().readers).toBeUndefined();
    expect(await kit.who(kit.at("Marisol").id)).toEqual([]);
    await kit.state.lookAgain(kit.id);
    expect(kit.sharing().readers).toEqual({ people: [ANNA, BEN], editors: [BEN], link: false });
    kit.state.shareBookings("gone", []);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledTimes(2);
    await kit.state.lookAgain("gone");
  });
  it("leaves alone what isn't on the trip or can be opened already", async () => {
    const kit = await shared();
    const york = await kit.make("York", [dinner]);
    kit.calls.length = 0;
    kit.state.shareBookings(kit.id, [kit.at("Casa Azul").id, kit.at("Marisol", york).id]);
    await kit.settle();
    expect(kit.calls.filter((call) => call.startsWith("PUT"))).toEqual([]);
    expect(await kit.who(kit.at("Marisol", york).id)).toEqual([]);
  });
});

describe("a booking that leaves a shared trip", () => {
  it("is closed to those who could open it there when another trip still has it", async () => {
    const kit = await shared();
    const { id: item } = kit.at("Casa Azul");
    const york = await kit.make("York", []);
    kit.state.edit(york, { reservations: [item] });
    await kit.settle();
    await kit.allow(item, BEN);
    const undo = kit.state.removeBooking(item, kit.id);
    await kit.settle();
    expect(await kit.who(item)).toEqual([BEN]);
    undo();
    await kit.settle();
    expect(kit.failure).not.toHaveBeenCalled();
    expect(await kit.who(item)).toEqual([ANNA, BEN]);
  });
  it("stays open to someone who can open the trip it is moved to", async () => {
    const kit = await shared([stay, dinner]);
    const york = await kit.make("York", []);
    const plain = await kit.make("Bath", []);
    await kit.allow(york, ANNA);
    await kit.state.lookAgain(york);
    const [one, two] = [kit.at("Casa Azul").id, kit.at("Marisol").id];
    kit.state.move(one, kit.id, york);
    kit.state.move(two, kit.id, plain);
    await kit.settle();
    expect(await kit.who(one)).toEqual([ANNA]);
    expect(await kit.who(two)).toEqual([]);
    expect(kit.failure).not.toHaveBeenCalled();
  });
  it("is left alone when others can't open it, and is said to be open when closing it fails", async () => {
    const kit = await shared([stay, dinner]);
    const plain = await kit.make("Bath", []);
    const [one, two] = [kit.at("Casa Azul").id, kit.at("Marisol").id];
    await kit.allow(one, ANNA, null);
    await kit.state.lookAgain(kit.id);
    kit.calls.length = 0;
    kit.state.move(one, kit.id, plain);
    await kit.settle();
    expect(kit.calls).not.toContain(`PUT ${documentOf(one)}.acl`);
    failPut(kit, two);
    kit.state.move(two, kit.id, plain);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
      "A booking can still be opened by people this trip was shared with. Look at the sharing of trips/reservations in Drive.",
    );
    // The page of the trip it is on now offers to close it.
    expect(titles(kit.sharing(plain).astray)).toEqual(["Marisol"]);
    kit.wire.refuse = undefined;
    kit.state.closeBookings(plain, [two]);
    await kit.settle();
    expect(await kit.who(two)).toEqual([]);
    expect(kit.sharing(plain).astray).toEqual([]);
    kit.state.closeBookings(plain, [two]);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledOnce();
  });
  it("is closed to someone who was let in since the page last looked", async () => {
    const kit = await shared();
    const plain = await kit.make("Bath", []);
    const { id: item } = kit.at("Casa Azul");
    await kit.allow(item, ANNA, null);
    await kit.state.lookAgain(kit.id);
    await kit.allow(item, ANNA);
    kit.state.move(item, kit.id, plain);
    await kit.settle();
    expect(await kit.who(item)).toEqual([]);
    expect(kit.failure).not.toHaveBeenCalled();
  });
  it("is said to be open when the pod leaves access in place or doesn't tell", async () => {
    for (const [role, verb] of [
      ["viewer", "can"],
      ["editor", "may"],
    ] as const) {
      const kit = await shared();
      const plain = await kit.make("Bath", []);
      const { id: item } = kit.at("Casa Azul");
      // Anyone with the link can open it still, whoever is taken off.
      if (role === "viewer") await kit.open(item);
      else await kit.allow(item, BEN, role);
      kit.state.move(item, kit.id, plain);
      await kit.settle();
      expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
        `A booking ${verb} still be opened by people this trip was shared with. Look at the sharing of trips/reservations in Drive.`,
      );
    }
  });
  it("is said to be open to others when it isn't known who could open the trip", async () => {
    const kit = await shared([stay, dinner]);
    const plain = await kit.make("Bath", []);
    const [one, two] = [kit.at("Casa Azul").id, kit.at("Marisol").id];
    await kit.allow(two, ANNA, null);
    const readers = kit.store.readers;
    vi.spyOn(kit.store, "readers").mockImplementation((id) =>
      id === kit.id ? undefined : readers(id),
    );
    kit.state.move(two, kit.id, plain);
    await kit.settle();
    expect(kit.failure).not.toHaveBeenCalled();
    kit.state.move(one, kit.id, plain);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^A booking may still be opened/),
    );
    expect(await kit.who(one)).toEqual([ANNA]);
    await kit.allow(one, BEN, "editor");
    kit.state.move(one, plain, kit.id);
    await kit.settle();
    kit.state.move(one, kit.id, plain);
    await kit.settle();
    expect(kit.failure).toHaveBeenLastCalledWith(
      expect.stringMatching(/^A booking may still be opened/),
    );
  });
  it("tells someone who has left Trips that it is still open", async () => {
    for (const bookings of [[stay], [stay, dinner]]) {
      const kit = await shared(bookings);
      vi.spyOn(kit.store, "bookingsInUse").mockResolvedValue({ ids: new Set(), complete: false });
      kit.wire.refuse = (method, url) =>
        method === "PUT" && url.includes("/reservations/") && url.endsWith(".acl")
          ? new Response(null, { status: 500 })
          : undefined;
      kit.state.removeTrip(kit.id);
      kit.state.dispose();
      await vi.waitFor(() => expect(kit.lost).toHaveLength(1));
      expect(kit.lost[0]).toMatchObject({
        what: bookings.length === 1 ? "sharing of a booking" : "sharing of 2 bookings",
        detail: expect.stringContaining("can still open"),
      });
    }
  });
  it("is closed to nobody when it can't be read who can open it", async () => {
    const kit = await shared();
    const { id: item } = kit.at("Casa Azul");
    await kit.allow(item, BEN, "editor");
    await kit.state.lookAgain(kit.id);
    expect(titles(kit.sharing().unknown)).toEqual(["Casa Azul"]);
    kit.state.closeBookings(kit.id, [item]);
    await kit.settle();
    expect(kit.failure).toHaveBeenLastCalledWith(expect.stringContaining("Couldn't close every"));
    expect(await kit.who(item)).toEqual([ANNA, BEN]);
  });
});

it("leaves a booking open to someone who may edit the other trip that has it", async () => {
  const kit = await shared([stay, dinner]);
  const [one, two] = [kit.at("Casa Azul").id, kit.at("Marisol").id];
  const york = await kit.make("York", []);
  kit.state.edit(york, { reservations: [one, two, MAIL] });
  kit.state.edit(kit.id, { reservations: [one, two, MAIL] });
  await kit.settle();
  await kit.allow(york, BEN, "editor");
  await kit.state.lookAgain(york);
  kit.state.removeBooking(one, kit.id);
  kit.state.link(kit.id, [{ id: MAIL, kind: "FlightReservation" }]);
  kit.state.removeBooking(MAIL, kit.id);
  await kit.settle();
  expect(await kit.who(one)).toEqual([]);
  // Anna can open this one on the Lisbon trip, and there only.
  await kit.allow(two, BEN);
  await kit.state.lookAgain(kit.id);
  kit.state.closeBookings(kit.id, [two]);
  await kit.settle();
  expect(await kit.who(two)).toEqual([ANNA, BEN]);
  expect(kit.failure).not.toHaveBeenCalled();
});

describe("Undo of a deletion", () => {
  it("puts a shared trip and its bookings back at their addresses, open to the same people", async () => {
    const kit = await shared([stay, dinner]);
    await kit.open(kit.id);
    await kit.state.lookAgain(kit.id);
    const ids = [kit.id, ...kit.trip(kit.id).reservations];
    const undo = kit.state.removeTrip(kit.id);
    await kit.settle();
    expect(kit.state.getSnapshot().trips.some(({ id }) => id === kit.id)).toBe(false);
    undo();
    await kit.settle();
    expect(kit.failure).not.toHaveBeenCalled();
    expect([kit.trip(kit.id).id, ...kit.trip(kit.id).reservations]).toEqual(ids);
    expect(await kit.who(kit.id)).toEqual([ANNA, "link"]);
    for (const item of ids.slice(1)) expect(await kit.who(item)).toEqual([ANNA]);
    // And it can still be edited.
    kit.state.edit(kit.id, { name: "Lisboa" });
    await kit.settle();
    expect(kit.failure).not.toHaveBeenCalled();
  });
  it("gives a booking back to no one the trip has been closed to since", async () => {
    const kit = await shared();
    const { id: item } = kit.at("Casa Azul");
    const undo = kit.state.removeBooking(item, kit.id);
    await kit.settle();
    await kit.allow(kit.id, ANNA, null);
    undo();
    await kit.settle();
    expect(kit.at("Casa Azul").id).toBe(item);
    expect(await kit.who(item)).toEqual([]);
    expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("Look at the trip to share it again."),
    );
  });
  it("says so when the access couldn't be put back, here and after leaving Trips", async () => {
    const kit = await shared();
    const undo = kit.state.removeTrip(kit.id);
    await kit.settle();
    const rules = `${documentOf(kit.id)}.acl`;
    const refuse = () => {
      let made = 0;
      kit.wire.refuse = (method, url) =>
        // The first write makes the document private; the next would share it.
        method === "PUT" && url === rules && ++made > 1
          ? new Response(null, { status: 500 })
          : undefined;
    };
    refuse();
    undo();
    await kit.settle();
    expect(await kit.who(kit.id)).toEqual([]);
    expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("Choose Share to look at who has access."),
    );
    kit.wire.refuse = undefined;

    const away = await shared();
    const later = away.state.removeTrip(away.id);
    await away.settle();
    vi.spyOn(away.store, "look").mockImplementation(async () => {});
    vi.spyOn(away.store, "readers").mockReturnValue(undefined);
    later();
    away.state.dispose();
    await vi.waitFor(() => expect(away.lost).toHaveLength(1));
    expect(away.lost[0]).toMatchObject({ act: "put back", detail: expect.any(String) });
  });
});

describe("a booking from mail", () => {
  it("is never shared, but a copy of it can take its place on the trip", async () => {
    const kit = await tripsPod();
    const york = await kit.make("York", [{ ...stay, reservationNumber: "ABC123" }]);
    const mail: Reservation = {
      id: MAIL,
      kind: "FlightReservation",
      trust: "verified",
      source: "https://pod.example/mail/message.eml",
      provider: "Example Air",
      reservationNumber: "ABC123",
    };
    const id = await kit.make("Lisbon", []);
    // The mailbox has a second message about the same flight.
    kit.state.link(id, [mail, { ...mail, id: MAIL.replace("flight", "again") }]);
    await kit.settle();
    await kit.allow(id, ANNA);
    await kit.state.lookAgain(id);
    const now = () =>
      kit.state
        .getSnapshot()
        .reservations.filter((item) => kit.trip(id).reservations.includes(item.id));
    kit.calls.length = 0;
    kit.state.shareBookings(id, [MAIL]);
    kit.state.closeBookings(id, [MAIL]);
    await kit.settle();
    expect(kit.calls.join()).not.toContain("mail/trips");
    kit.state.copyBooking(MAIL, id);
    expect(now()).toHaveLength(1);
    await kit.settle();
    expect(kit.trip(york).reservations).toHaveLength(1);
    const [copy] = now();
    expect(copy).toMatchObject({ reservationNumber: "ABC123", trust: "verified" });
    expect(copy?.source).toBeUndefined();
    expect(kit.store.owns(copy as Reservation)).toBe(true);
    expect(await kit.who(copy?.id as string)).toEqual([]);
    // One of the person's own needs no copy.
    kit.state.copyBooking(copy?.id as string, id);
    kit.state.copyBooking("gone", id);
    await kit.settle();
    expect(now()).toHaveLength(1);
  });
  it("keeps the mark of one that isn't verified, and isn't copied twice", async () => {
    const kit = await tripsPod();
    const mail: Reservation = { id: MAIL, kind: "FlightReservation", trust: "unverified" };
    const id = await kit.make("Lisbon", []);
    kit.state.link(id, [mail]);
    await kit.settle();
    kit.state.copyBooking(MAIL, id);
    kit.state.copyBooking(MAIL, id);
    await kit.settle();
    expect(kit.trip(id).reservations).toHaveLength(1);
    const made = kit.state
      .getSnapshot()
      .reservations.find((item) => kit.trip(id).reservations.includes(item.id));
    expect(made?.trust).toBe("unverified");
    kit.state.removeTrip(id);
    kit.state.copyBooking(MAIL, id);
    await kit.settle();
    expect(kit.failure).toHaveBeenCalledOnce();
  });
});

it("leaves no copy behind when the trip was changed somewhere else first", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", []);
  kit.state.link(id, [{ id: MAIL, kind: "FlightReservation" }]);
  await kit.settle();
  kit.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(id) ? new Response(null, { status: 412 }) : undefined;
  kit.calls.length = 0;
  kit.state.copyBooking(MAIL, id);
  await kit.settle();
  expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("edited somewhere else"),
  );
  expect(kit.trip(id).reservations).toEqual([MAIL]);
  const made = kit.calls.find((call) => /^PUT .*reservations\/[^/]+(?<!\.acl)$/.test(call));
  expect(made).toBeDefined();
  expect(kit.calls).toContain(made?.replace("PUT", "DELETE"));
});

it("refuses to save while someone the owner hasn't been shown can open the trip, then shows them", async () => {
  const kit = await shared();
  await kit.allow(kit.id, BEN);
  kit.state.edit(kit.id, { name: "Lisboa" });
  await kit.settle();
  expect(kit.failure).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("someone can open this who couldn't before"),
  );
  expect(kit.trip(kit.id).name).toBe("Lisbon");
  expect(kit.sharing().readers?.people).toEqual([ANNA, BEN]);
  kit.state.edit(kit.id, { name: "Lisboa" });
  await kit.settle();
  expect(kit.trip(kit.id).name).toBe("Lisboa");
});

it("tells someone who has left Trips that a new reader is why a change wasn't saved", async () => {
  const kit = await shared();
  await kit.allow(kit.id, BEN);
  kit.state.edit(kit.id, { name: "Lisboa" });
  kit.state.dispose();
  await vi.waitFor(() => expect(kit.lost).toHaveLength(1));
  expect(kit.lost[0]?.detail).toContain("Someone can open it who couldn't before.");
});

it("tells the form that a change was refused instead of the page", async () => {
  const kit = await shared();
  vi.spyOn(kit.store, "saveTrip").mockRejectedValue(new TripsPrivacyError("trips/", "shared"));
  vi.spyOn(kit.store, "updateReservation").mockRejectedValue(new Error("offline"));
  const refused = vi.fn();
  kit.state.edit(kit.id, { name: "Lisboa" }, undefined, refused);
  kit.state.add({ ...kit.trip(kit.id), id: "pending:new" }, refused);
  kit.state.addBooking(kit.id, dinner, refused);
  kit.state.editBooking(kit.at("Casa Azul").id, stay, undefined, refused);
  await kit.settle();
  expect(refused).toHaveBeenCalledTimes(4);
  expect(kit.failure).not.toHaveBeenCalled();
});

it("says the latest version is shown when only some other record couldn't be read", async () => {
  const kit = await shared();
  const york = await kit.make("York", []);
  const conflict = () => new Response(null, { status: 412 });
  kit.wire.refuse = (method, url) =>
    method === "PUT" && url === documentOf(kit.id)
      ? conflict()
      : method === "GET" && url === documentOf(york)
        ? new Response(null, { status: 500 })
        : undefined;
  kit.state.edit(kit.id, { name: "Lisboa" });
  await kit.settle();
  expect(kit.failure).toHaveBeenLastCalledWith(
    expect.stringContaining("The latest version is shown now."),
  );
  kit.wire.refuse = (method, url) =>
    url !== documentOf(kit.id)
      ? undefined
      : method === "PUT"
        ? conflict()
        : method === "GET"
          ? new Response(null, { status: 500 })
          : undefined;
  kit.state.edit(kit.id, { name: "Lisboa" });
  await kit.settle();
  expect(kit.failure).toHaveBeenLastCalledWith(
    expect.stringContaining("The latest version couldn't be loaded."),
  );
});

it("changes nobody's access without a way to", async () => {
  const kit = await shared();
  const { createTripsState } = await import("../src/apps/trips/state/trips-state");
  const plain = createTripsState(kit.store, kit.state.getSnapshot(), kit.failure);
  kit.calls.length = 0;
  plain.shareBookings(kit.id, kit.trip(kit.id).reservations);
  plain.closeBookings(kit.id, kit.trip(kit.id).reservations);
  await plain.lookAgain(kit.id);
  expect(kit.calls).toEqual([]);
});

describe("editor access and deletion", () => {
  it.each([
    true,
    false,
  ])("keeps the owner's other booking even if an editor linked it (still editing %s)", async (editing) => {
    const kit = await tripsPod();
    const id = await kit.make("Lisbon", [stay]);
    const other = await kit.store.addReservation(dinner);
    await kit.allow(id, ANNA, "editor");
    await kit.state.lookAgain(id);
    const trip = kit.trip(id);
    // As if saved by the editor, without the owner attaching the independent booking.
    await kit.store.saveTrip({ ...trip, reservations: [...trip.reservations, other.id] });
    if (!editing) await kit.allow(id, ANNA, null);
    await kit.state.refresh();
    expect(kit.booking("Marisol", id)).toBeDefined();
    kit.calls.length = 0;
    const undo = kit.state.removeTrip(id);
    await kit.settle();
    expect(kit.calls).not.toContain(`DELETE ${documentOf(other.id)}`);
    expect((await kit.store.load()).reservations.find((item) => item.id === other.id)?.title).toBe(
      "Marisol",
    );
    undo();
    await kit.settle();
    expect(kit.booking("Marisol", id)?.id).toEqual(other.id);
    expect(await kit.who(other.id)).toEqual([]);
  });
  it("restores named editors on the trip, viewers on the booking and read-only link access", async () => {
    const kit = await shared();
    const item = kit.at("Casa Azul");
    await kit.allow(kit.id, ANNA, "editor");
    await kit.allow(kit.id, BEN);
    await kit.open(kit.id);
    await kit.state.lookAgain(kit.id);
    const undo = kit.state.removeTrip(kit.id);
    await kit.settle();
    undo();
    await kit.settle();
    await kit.state.lookAgain(kit.id);
    expect(kit.store.readers(kit.id)).toEqual({ people: [ANNA, BEN], editors: [ANNA], link: true });
    expect(kit.store.readers(item.id)).toEqual({ people: [ANNA], editors: [], link: false });
    expect(kit.failure).not.toHaveBeenCalled();
  });
});

it.each([
  "trip",
  "booking",
])("undo of %s removal does not restore a booking right revoked on another device", async (what) => {
  const kit = await shared();
  const item = kit.at("Casa Azul");
  const other = await kit.make("York", []);
  kit.state.link(other, [item]);
  await kit.settle();
  expect(kit.store.readers(item.id)?.people).toContain(ANNA);
  await kit.allow(item.id, ANNA, null);
  const undo =
    what === "trip" ? kit.state.removeTrip(kit.id) : kit.state.removeBooking(item.id, kit.id);
  await kit.settle();
  expect(await kit.who(item.id)).toEqual([]);
  undo();
  await kit.settle();
  expect(kit.at("Casa Azul").id).toBe(item.id);
  expect(await kit.who(kit.id)).toEqual([ANNA]);
  expect(await kit.who(item.id)).toEqual([]);
});
it("undo never restores an editor who was removed while a trip stayed open", async () => {
  const kit = await shared();
  await kit.allow(kit.id, BEN, "editor");
  await kit.state.lookAgain(kit.id);
  expect(kit.store.readers(kit.id)?.editors).toContain(BEN);
  await kit.allow(kit.id, BEN, null);
  const undo = kit.state.removeTrip(kit.id);
  await kit.settle();
  undo();
  await kit.settle();
  expect(await kit.who(kit.id)).toEqual([ANNA]);
});

it("undo restores a booking's read-only link without adding named readers from the trip", async () => {
  const kit = await shared();
  const item = kit.at("Casa Azul");
  await kit.allow(item.id, ANNA, null);
  await kit.open(item.id);
  await kit.open(kit.id);
  await kit.state.lookAgain(kit.id);
  expect(await kit.who(item.id)).toEqual(["link"]);
  const undo = kit.state.removeTrip(kit.id);
  await kit.settle();
  undo();
  await kit.settle();
  expect(await kit.who(kit.id)).toEqual([ANNA, "link"]);
  expect(await kit.who(item.id)).toEqual(["link"]);
});

it("undo does not grant trip readers access to private changes on a surviving booking", async () => {
  const kit = await shared();
  const item = kit.at("Casa Azul");
  const other = await kit.make("York", []);
  kit.state.link(other, [item]);
  await kit.settle();
  const undo = kit.state.removeTrip(kit.id);
  await kit.settle();
  expect(await kit.who(item.id)).toEqual([]);
  kit.state.editBooking(item.id, { ...stay, notes: "New private note" });
  await kit.settle();
  undo();
  await kit.settle();
  expect(kit.at("Casa Azul").notes).toBe("New private note");
  expect(await kit.who(item.id)).toEqual([]);
  expect(kit.failure).toHaveBeenCalledWith(
    expect.stringContaining("Look at the trip to share it again"),
  );
});

it("leaves a replacement at the trip address private and unchanged on undo", async () => {
  const kit = await shared();
  const original = kit.trip(kit.id);
  const undo = kit.state.removeTrip(kit.id);
  await kit.settle();
  const other = await kit.store.saveTrip({
    ...original,
    etag: undefined,
    name: "New private plan",
    reservations: [],
  });
  expect(other.id).toBe(kit.id);
  await kit.state.refresh();
  undo();
  await kit.settle();
  expect(kit.trip(kit.id).name).toBe("New private plan");
  expect(kit.trip(kit.id).reservations).toEqual([]);
  expect(await kit.who(kit.id)).toEqual([]);
  expect(kit.failure).toHaveBeenCalled();
});

it.each([
  "unknown readers",
  "revoked reader",
  "removed link",
])("does not keep a booking shared on the strength of an old copy of another trip (%s)", async (change) => {
  const kit = await shared();
  const item = kit.at("Casa Azul");
  const other = await kit.make("York", []);
  kit.state.link(other, [item]);
  await kit.settle();
  await kit.allow(other, ANNA, "editor");
  await kit.state.lookAgain(other);
  expect(kit.store.readers(other)?.editors).toEqual([ANNA]);
  if (change === "unknown readers") {
    kit.wire.refuse = (method, url) =>
      method === "GET" && url === documentOf(other) + ".acl"
        ? new Response(null, { status: 403 })
        : undefined;
  } else if (change === "revoked reader") await kit.allow(other, ANNA, null);
  else await kit.store.saveTrip({ ...kit.trip(other), reservations: [] });
  kit.state.removeBooking(item.id, kit.id);
  await kit.settle();
  expect(await kit.who(item.id)).toEqual([]);
  expect(kit.failure).not.toHaveBeenCalled();
});

it("keeps a booking open when a reader's second trip gained it on another device", async () => {
  const kit = await shared();
  const item = kit.at("Casa Azul");
  const other = await kit.make("York", []);
  await kit.allow(other, ANNA, "editor");
  await kit.state.lookAgain(other);
  await kit.store.saveTrip({ ...kit.trip(other), reservations: [item.id] });
  kit.state.removeBooking(item.id, kit.id);
  await kit.settle();
  expect(await kit.who(item.id)).toEqual([ANNA]);
  expect(kit.failure).not.toHaveBeenCalled();
});

it.each([
  "move",
  "refresh",
  "dialog already open",
  "delete",
])("stops treating an earlier booking as the owner's addition once it leaves the trip (%s)", async (by) => {
  const kit = await tripsPod();
  const trip = await kit.make("Lyon", [stay]);
  const item = kit.booking("Casa Azul", trip) as Reservation;
  await kit.allow(trip, ANNA, "editor");
  await kit.state.lookAgain(trip);
  expect(kit.state.added(item.id, trip)).toBe(true);
  const share = async () => {
    const dialog = new TripSharingAdapter(
      kit.session,
      kit.trip(trip),
      [item],
      kit.store,
      kit.files,
      kit.state.added,
    );
    await dialog.load(documentOf(trip), new AbortController().signal);
    return dialog;
  };
  const open = by === "dialog already open" ? await share() : undefined;
  if (by === "move") {
    const other = await kit.make("Another trip", []);
    kit.state.move(item.id, trip, other);
    await kit.settle();
    // The second trip goes away on another device. Its booking still exists.
    await kit.store.deleteTrip(kit.trip(other));
  } else {
    await kit.store.saveTrip({ ...kit.trip(trip), reservations: [] });
    await kit.state.refresh();
  }
  await kit.store.saveTrip({ ...kit.trip(trip), reservations: [item.id] });
  await kit.state.refresh();
  if (by !== "delete") {
    const dialog = open ?? (await share());
    await dialog.setPerson(documentOf(trip), BEN, "viewer");
    await kit.state.lookAgain(trip);
    expect(await kit.who(item.id)).toEqual([]);
  }
  kit.calls.length = 0;
  kit.state.removeTrip(trip);
  await kit.settle();
  expect(kit.calls).not.toContain(`DELETE ${documentOf(item.id)}`);
  expect((await kit.store.load()).reservations).toContainEqual(
    expect.objectContaining({ id: item.id }),
  );
  expect(kit.failure).not.toHaveBeenCalled();
});
