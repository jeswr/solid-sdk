// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Sharing a trip and its bookings on a pod whose access rules decide who can open what.
import { NOBODY, type Reservation, type Trip } from "@jeswr/solid-trips";
import { expect, it, vi } from "vitest";
import {
  sharedWithTrip,
  sharingOf,
  TripSharingAdapter,
  tripAccess,
} from "../src/apps/trips/lib/sharing";
import { ShareError, type SharingAdapter } from "../src/shell/share/types";
import { ANNA, BEN, dinner, documentOf, stay, tripsPod } from "./trips-pod";

const signal = () => new AbortController().signal;
type Kit = Awaited<ReturnType<typeof tripsPod>>;
/** The Share dialog of a trip, loaded as the dialog loads it. */
async function dialog(kit: Kit, id: string, files?: SharingAdapter) {
  const { own } = sharingOf(
    kit.trip(id),
    kit.state.getSnapshot().trips,
    kit.state.getSnapshot().reservations,
    kit.store,
  );
  const adapter = new TripSharingAdapter(
    kit.session,
    kit.trip(id),
    own,
    kit.store,
    ...(files ? [files] : []),
  );
  const url = documentOf(id);
  await adapter.load(url, signal());
  return { adapter, url };
}

it("shares a trip with a person together with its bookings, and never lets the link edit", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay, dinner]);
  const { adapter, url } = await dialog(kit, id);
  expect(adapter.dependents).toHaveLength(2);
  await adapter.setPerson(url, ANNA, "viewer");
  expect(await kit.who(id)).toEqual([ANNA]);
  for (const item of kit.trip(id).reservations) expect(await kit.who(item)).toEqual([ANNA]);
  await expect(adapter.setPerson(url, BEN, "manager")).rejects.toBeInstanceOf(ShareError);
  await expect(adapter.setGeneral(url, { mode: "link", role: "editor" })).rejects.toBeInstanceOf(
    ShareError,
  );
  expect(await kit.who(id)).toEqual([ANNA]);
  await adapter.setGeneral(url, { mode: "link", role: "viewer" });
  expect(await kit.who(id)).toEqual([ANNA, "link"]);
  await adapter.setPerson(url, ANNA, null);
  await adapter.setGeneral(url, { mode: "restricted" });
  for (const item of [id, ...kit.trip(id).reservations]) expect(await kit.who(item)).toEqual([]);
});

it("only covers files where Trips keeps trips and their bookings", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const outside = { id: `${kit.session.storageUrl}mail/one.ttl#it` } as Reservation;
  const deeper = { id: `${kit.session.storageUrl}trips/reservations/a/one.ttl#it` } as Reservation;
  const adapter = new TripSharingAdapter(kit.session, { id }, [outside, deeper], kit.store);
  expect(adapter.dependents).toEqual([]);
  const wrong = new TripSharingAdapter(kit.session, outside, [], kit.store);
  await expect(wrong.load(documentOf(outside.id), signal())).rejects.toBeInstanceOf(ShareError);
});

it("the owner can still edit a shared trip and its bookings, which stay trusted", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "viewer");
  await kit.state.lookAgain(id);
  kit.state.edit(id, { notes: "Pack light" });
  const booked = kit.booking("Casa Azul", id) as Reservation;
  kit.state.editBooking(booked.id, { ...stay, reservationNumber: "HOTEL8" });
  await kit.settle();
  expect(kit.failure).not.toHaveBeenCalled();
  const read = await kit.store.load();
  expect(read.trips.find((trip) => trip.id === id)?.notes).toBe("Pack light");
  expect(read.reservations.find((item) => item.id === booked.id)).toMatchObject({
    reservationNumber: "HOTEL8",
    origin: "manual",
  });
  expect(await kit.who(id)).toEqual([ANNA]);
  expect(await kit.who(booked.id)).toEqual([ANNA]);
});

it("removing someone also closes bookings that were taken off the trip, unless another trip they can open has them", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const york = await kit.make("York", [dinner, { ...stay, title: "Garden House" }]);
  const left = kit.booking("Marisol", york) as Reservation;
  const other = kit.booking("Garden House", york) as Reservation;
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "viewer");
  // Both were on the Lisbon trip once; Ben and the link got theirs somewhere else.
  await kit.allow(left.id, ANNA);
  await kit.allow(other.id, BEN);
  await adapter.setPerson(url, ANNA, null);
  expect(await kit.who(left.id)).toEqual([]);
  expect(await kit.who(other.id)).toEqual([BEN]);

  await adapter.setPerson(url, ANNA, "viewer");
  await kit.allow(york, ANNA);
  await kit.allow(left.id, ANNA);
  await adapter.setPerson(url, ANNA, null);
  expect(await kit.who(id)).toEqual([]);
  expect(await kit.who(left.id)).toEqual([ANNA]);

  await adapter.setGeneral(url, { mode: "link", role: "viewer" });
  await kit.open(left.id);
  await kit.open(other.id);
  await adapter.setGeneral(url, { mode: "restricted" });
  expect(await kit.who(left.id)).toEqual([ANNA]);
  expect(await kit.who(other.id)).toEqual([BEN]);
  expect((await adapter.load(url, signal())).updateWarning).toBeUndefined();

  // A trip whose access can't be read is no reason to leave a booking open.
  await adapter.setPerson(url, ANNA, "viewer");
  kit.wire.refuse = (_method, at) =>
    at.startsWith(documentOf(york)) ? new Response(null, { status: 500 }) : undefined;
  vi.spyOn(kit.store, "sharedElsewhere").mockResolvedValueOnce([
    { url: documentOf(left.id), trips: [documentOf(york)] },
  ]);
  await adapter.setPerson(url, ANNA, null);
  expect(await kit.who(left.id)).toEqual([]);
});

it("says when it couldn't confirm that a booking off the trip was closed, until it can", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const york = await kit.make("York", [dinner]);
  const left = kit.booking("Marisol", york) as Reservation;
  const { adapter, url } = await dialog(kit, id);
  const cycle = async (refuse: Kit["wire"]["refuse"]) => {
    await adapter.setPerson(url, ANNA, "viewer");
    await kit.allow(left.id, ANNA);
    kit.wire.refuse = refuse;
    await adapter.setPerson(url, ANNA, null);
    kit.wire.refuse = undefined;
    return (await adapter.load(url, signal())).updateWarning;
  };
  const rules = `${documentOf(left.id)}.acl`;
  expect(
    await cycle((method, at) =>
      method === "PUT" && at === rules ? new Response(null, { status: 500 }) : undefined,
    ),
  ).toContain("bookings that have left this trip");
  expect(await cycle(undefined)).toBeUndefined();
  vi.spyOn(kit.store, "sharedElsewhere").mockRejectedValueOnce(new Error("offline"));
  expect(await cycle(undefined)).toContain("Look at trips/reservations in Drive");
});

it("counts a booking that is still open after a removal as unconfirmed, beside the dialog's own warning", async () => {
  const state = (people: string[], updateWarning?: string) => ({
    people: people.map((webId) => ({ webId, role: "viewer" as const })),
    general: { mode: "restricted" as const },
    canManage: true,
    readOnly: false,
    ...(updateWarning && { updateWarning }),
  });
  const root = "https://pod.example/";
  const url = `${root}trips/a.ttl`;
  let shared = true;
  const files = {
    load: async (at: string) => state(at !== url || shared ? [ANNA] : [], "Check this."),
    setPerson: async (at: string) => {
      if (at === url) shared = false;
    },
  } as unknown as SharingAdapter;
  const adapter = new TripSharingAdapter(
    { storageUrl: root } as never,
    { id: `${url}#it` },
    [],
    {
      prepareBookingShare: async () => {},
      sharedElsewhere: async () => [{ url: `${root}trips/reservations/b.ttl`, trips: [] }],
    },
    files,
  );
  await adapter.load(url, signal());
  await adapter.setPerson(url, ANNA, null);
  expect((await adapter.load(url, signal())).updateWarning).toMatch(
    /^Check this\. Couldn't confirm that access to bookings/,
  );
});

it("gives a file to people and to the link, and takes back only what was named", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", []);
  const access = tripAccess(kit.session);
  const url = documentOf(id);
  await access.give(url, { people: [ANNA, BEN], editors: [], link: true });
  await access.give(url, { people: [ANNA], editors: [], link: true });
  expect(await kit.who(id)).toEqual([ANNA, BEN, "link"]);
  await access.take(url, { people: [ANNA], editors: [], link: false });
  expect(await kit.who(id)).toEqual([BEN, "link"]);
  await access.take(url, { people: [], editors: [], link: true });
  await access.take(url, { people: [], editors: [], link: true });
  expect(await kit.who(id)).toEqual([BEN]);
  await access.give(url, NOBODY);
  expect(await kit.who(id)).toEqual([BEN]);
});

it("tells which bookings the trip's readers can't open, and which others can", () => {
  const pod = "https://pod.example/trips/reservations/";
  const item = (name: string): Reservation => ({
    id: `${name.startsWith("mail") ? "https://pod.example/mail/" : pod}${name}#it`,
    kind: "EventReservation",
    title: name,
  });
  const all = ["shared", "private", "open", "both", "lost", "mail"].map(item);
  const trip = (name: string, on: string[]): Trip => ({
    id: `https://pod.example/trips/${name}#it`,
    name,
    startDate: "2027-01-08",
    endDate: "2027-01-11",
    reservations: on.map((title) => item(title).id),
  });
  const a = trip("a", ["shared", "private", "open", "both", "lost", "mail"]);
  const b = trip("b", ["both"]);
  const anna = { people: [ANNA], editors: [], link: false };
  const readers = new Map([
    [a.id, anna],
    [b.id, { people: [BEN], editors: [], link: false }],
    [item("shared").id, anna],
    [item("private").id, NOBODY],
    [item("open").id, { people: [ANNA], editors: [], link: true }],
    [item("both").id, { people: [ANNA, BEN], editors: [], link: false }],
  ]);
  const store = {
    owns: ({ id }: Pick<Reservation, "id">) => id.startsWith(pod),
    readers: (id: string) => readers.get(id),
  };
  const names = (items: Reservation[]) => items.map(({ title }) => title);
  const found = sharingOf(a, [a, b], all, store);
  expect(found.readers).toEqual(anna);
  expect(names(found.own)).toEqual(["shared", "private", "open", "both", "lost"]);
  expect(names(found.missing)).toEqual(["private"]);
  expect(names(found.astray)).toEqual(["open"]);
  expect(names(found.unknown)).toEqual(["lost"]);
  expect(names(found.elsewhere)).toEqual(["mail"]);
  // Someone who can't be shown to open the other trip has no reason to open what is on it.
  readers.delete(b.id);
  expect(names(sharingOf(a, [a, b], all, store).astray)).toEqual(["open", "both"]);
  readers.delete(a.id);
  expect(sharingOf(a, [a, b], all, store)).toMatchObject({
    readers: undefined,
    missing: [],
    astray: [],
  });
});

it("lets a person edit a trip while its bookings can only be viewed, and none is shared for being named by it", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay, dinner]);
  const [first, second] = [
    kit.booking("Casa Azul", id) as Reservation,
    kit.booking("Marisol", id) as Reservation,
  ];
  const { snapshot } = { snapshot: kit.state.getSnapshot() };
  const now = () => sharingOf(kit.trip(id), snapshot.trips, snapshot.reservations, kit.store);
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "editor");
  // Nobody could open either, so both wait for the owner.
  expect(await kit.who(id)).toEqual([ANNA]);
  expect(await kit.who(first.id)).toEqual([]);
  await kit.state.lookAgain(id);
  expect(kit.store.readers(id)).toEqual({ people: [ANNA], editors: [ANNA], link: false });
  expect(now().missing).toHaveLength(2);
  expect(sharedWithTrip(now(), kit.store)).toEqual([]);
  expect(sharedWithTrip(now(), kit.store, (at) => at === second.id)).toEqual([
    expect.objectContaining({ id: second.id }),
  ]);
  kit.state.shareBookings(id, [first.id]);
  await kit.settle();
  expect(kit.failure).not.toHaveBeenCalled();
  expect(kit.store.readers(first.id)).toEqual({ people: [ANNA], editors: [], link: false });
  expect(now().missing.map((item) => item.id)).toEqual([second.id]);
  // Ben gets the one that Anna can open, and to view only.
  await adapter.setPerson(url, BEN, "editor");
  await adapter.shareDependents(signal());
  expect(await kit.who(first.id)).toEqual([ANNA, BEN]);
  expect(await kit.who(second.id)).toEqual([]);
  await kit.state.lookAgain(id);
  expect(kit.store.readers(first.id)?.editors).toEqual([]);
  expect(sharedWithTrip(now(), kit.store).map((item) => item.id)).toEqual([first.id]);
  // Taking access away covers every booking.
  await kit.allow(second.id, BEN);
  await adapter.setPerson(url, BEN, null);
  for (const item of [id, first.id]) expect(await kit.who(item)).toEqual([ANNA]);
  expect(await kit.who(second.id)).toEqual([]);
});
it("shares a booking that the owner added on this page with a trip that has editors", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const own = kit.booking("Casa Azul", id) as Reservation;
  expect(kit.state.added(own.id)).toBe(true);
  expect(kit.state.added("other")).toBe(false);
  const adapter = new TripSharingAdapter(
    kit.session,
    { id },
    [own],
    kit.store,
    undefined,
    kit.state.added,
  );
  await adapter.load(documentOf(id), signal());
  await adapter.setPerson(documentOf(id), ANNA, "editor");
  expect(await kit.who(own.id)).toEqual([ANNA]);
});
it("counts a booking that anyone can open as open to a reader of the trip", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const own = kit.booking("Casa Azul", id) as Reservation;
  await kit.allow(id, ANNA, "editor");
  await kit.open(own.id);
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, BEN, "viewer");
  expect(await kit.who(own.id)).toEqual([ANNA, BEN, "link"]);
});

it("shares a booking with its details while its tickets and their names stay private", async () => {
  const kit = await tripsPod();
  const ticket = await kit.store.addTicket(new File(["%PDF-1.7"], "Private seat.pdf"));
  const id = await kit.make("Lisbon", [{ ...stay, tickets: [ticket] }]);
  const item = kit.booking("Casa Azul", id) as Reservation;
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "viewer");
  await kit.state.lookAgain(id);
  const check = async () => {
    expect(await kit.who(item.id)).toEqual([ANNA]);
    const raw = await (await kit.pod.fetch(documentOf(item.id))).text();
    expect(raw).not.toContain(ticket.name);
    expect(raw).not.toContain(ticket.url);
    expect(raw).not.toContain("reservedTicket");
    expect(await kit.who(ticket.url)).toEqual([]);
    expect((await kit.store.load()).reservations.find(({ id }) => id === item.id)?.tickets).toEqual(
      [ticket],
    );
  };
  await check();
  kit.state.editBooking(item.id, { ...stay, tickets: [ticket], notes: "Near the station" });
  await kit.settle();
  expect(kit.failure).not.toHaveBeenCalled();
  await check();
});

it("checks the last booking before sharing the first and still allows access removal", async () => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay, dinner]);
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "viewer");
  await kit.state.lookAgain(id);
  const meal = kit.booking("Marisol", id) as Reservation;
  await kit.store.updateReservation(meal, { ...dinner, title: "A different booking" });
  await expect(adapter.setPerson(url, BEN, "viewer")).rejects.toThrow();
  for (const doc of [id, ...kit.trip(id).reservations]) expect(await kit.who(doc)).toEqual([ANNA]);
  await adapter.setPerson(url, ANNA, null);
  for (const doc of [id, ...kit.trip(id).reservations]) expect(await kit.who(doc)).toEqual([]);
});

it("counts a booking as added by the owner only on the trip it was added to", async () => {
  const kit = await tripsPod();
  const first = await kit.make("Lisbon", [stay]);
  const second = await kit.make("Porto", []);
  const item = kit.booking("Casa Azul", first) as Reservation;
  await kit.allow(second, ANNA, "editor");
  await kit.state.lookAgain(second);
  const adapter = new TripSharingAdapter(
    kit.session,
    { id: second },
    [item],
    kit.store,
    undefined,
    kit.state.added,
  );
  await adapter.load(documentOf(second), signal());
  await adapter.setPerson(documentOf(second), BEN, "viewer");
  expect(await kit.who(item.id)).toEqual([]);
});
it("upgrades only a trip's viewer on undo and never grants write access to a booking", async () => {
  const kit = await tripsPod();
  const first = await kit.make("Lisbon", [stay]);
  const item = kit.booking("Casa Azul", first) as Reservation;
  const access = tripAccess(kit.session);
  await kit.allow(first, ANNA);
  for (const id of [first, item.id])
    await access.give(documentOf(id), { people: [ANNA], editors: [ANNA], link: false });
  await kit.state.lookAgain(first);
  expect(kit.store.readers(first)?.editors).toEqual([ANNA]);
  expect(kit.store.readers(item.id)).toEqual({ people: [ANNA], editors: [], link: false });
});

it.each([
  true,
  false,
])("only treats a link as shared with an existing reader when the trip had link access (%s)", async (link) => {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const item = kit.trip(id).reservations[0] as string;
  await kit.open(item);
  if (link) await kit.open(id);
  const { adapter, url } = await dialog(kit, id);
  await adapter.setPerson(url, ANNA, "editor");
  expect(await kit.who(item)).toEqual(link ? [ANNA, "link"] : ["link"]);
});
