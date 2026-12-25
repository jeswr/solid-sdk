// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// What someone whom a trip's owner lets edit it can change, from their own account.
import { NOBODY, type ReservationInput, readSharedTrip, type Trip } from "@jeswr/solid-trips";
import { expect, it, vi } from "vitest";
import { addItems, tickItem } from "../src/apps/trips/lib/packing";
import { createSharedTripState } from "../src/apps/trips/state/shared-trip-state";
import { documentOf, stay, tripsPod } from "./trips-pod";

const train: ReservationInput = { kind: "TrainReservation", title: "IC 1", start: "2027-01-08" };
async function shared() {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const url = documentOf(id);
  const failure = vi.fn<(message: string) => void>();
  const state = createSharedTripState(
    kit.session.fetch,
    url,
    await readSharedTrip(kit.session.fetch, url),
    failure,
  );
  const settled = () => vi.waitFor(() => expect(state.getSnapshot().saving).toBe(0));
  const stored = async () => (await kit.store.load()).trips.find((trip) => trip.id === id) as Trip;
  return { kit, id, url, state, failure, settled, stored };
}

it("changes fields, the packing list and bookings of their own, all at once on screen", async () => {
  const { id, state, failure, settled, stored } = await shared();
  const listener = vi.fn();
  const stop = state.subscribe(listener);
  const [trip] = state.getSnapshot().trips as [Trip];
  state.edit(id, { name: trip.name });
  expect(state.getSnapshot().saving).toBe(0);
  state.edit(id, { name: "Lisboa", startDate: trip.startDate, notes: "Bring a hat" });
  state.editWords(id, (now) => addItems(now, [{ text: "Passport", done: false }]));
  state.addBooking(id, train);
  expect(state.getSnapshot()).toMatchObject({ saving: 3, trips: [{ name: "Lisboa" }] });
  const added = state.getSnapshot().reservations.find(({ title }) => title === "IC 1");
  expect(added).toMatchObject({ trust: "unverified" });
  await settled();
  expect(listener).toHaveBeenCalled();
  stop();
  const now = await stored();
  expect(now).toMatchObject({
    name: "Lisboa",
    notes: "Bring a hat",
    checklist: "- [ ] Passport",
    inline: [{ title: "IC 1", trust: "unverified" }],
  });
  expect(now.reservations).toHaveLength(2);
  expect(failure).not.toHaveBeenCalled();
});
it("edits and removes only bookings kept in the trip, and can put one back", async () => {
  const { id, state, settled, stored } = await shared();
  const [owners] = state.getSnapshot().reservations;
  if (!owners) throw new Error("Expected a booking from the owner");
  expect(state.editable(owners)).toBe(false);
  state.removeBooking(owners.id)();
  expect(state.getSnapshot().saving).toBe(0);
  state.addBooking(id, train);
  await settled();
  const item = state.getSnapshot().reservations.find((entry) => state.editable(entry));
  const own = item?.id as string;
  const opened = state.version(own);
  expect(state.refusal(own, opened)).toBeUndefined();
  state.editBooking(own, { ...train, title: "IC 2" });
  await settled();
  expect(state.refusal(own, opened)).toBe("changed");
  expect((await stored()).inline).toEqual([expect.objectContaining({ title: "IC 2" })]);
  const undo = state.removeBooking(own);
  await settled();
  expect((await stored()).inline).toBeUndefined();
  expect(state.refusal(own, opened)).toBe("deleted");
  const refused = vi.fn();
  state.editBooking(own, train, opened, refused);
  await settled();
  expect(refused).toHaveBeenCalledWith(expect.stringContaining("removed this booking"));
  undo();
  await settled();
  expect((await stored()).inline).toEqual([expect.objectContaining({ id: own, title: "IC 2" })]);
});
it("keeps what the owner saved meanwhile, and shows it once read again", async () => {
  const { kit, id, state, settled, stored } = await shared();
  kit.state.edit(id, { destination: "Portugal" });
  kit.state.editWords(id, (now) => addItems(now, [{ text: "Charger", done: false }]));
  await kit.settle();
  await state.refresh();
  expect(state.getSnapshot().trips[0]?.destination).toBe("Portugal");
  kit.state.edit(id, { destination: "Lisbon" });
  await kit.settle();
  expect(state.refusal(id, 0)).toBeUndefined();
  state.edit(id, { name: "Lisboa" });
  state.editWords(id, (now) =>
    tickItem(now, { field: "checklist", text: "Charger", nth: 0 }, true),
  );
  state.editWords(id, (now) => now);
  await settled();
  expect(await stored()).toMatchObject({
    name: "Lisboa",
    destination: "Lisbon",
    checklist: "- [x] Charger",
  });
});
it("the owner's own saves keep what an editor added, and the owner can take it over or off", async () => {
  const { kit, id, state, settled, stored } = await shared();
  state.addBooking(id, train);
  await settled();
  await kit.state.refresh();
  kit.state.edit(id, { name: "Lisboa" });
  await kit.settle();
  expect((await stored()).inline).toHaveLength(1);
  const own = kit.booking("IC 1", id)?.id as string;
  const york = await kit.make("York", []);
  kit.state.move(own, id, york);
  await kit.settle();
  expect((await stored()).inline).toHaveLength(1);
  const undo = kit.state.removeBooking(own, id);
  await kit.settle();
  expect((await stored()).inline).toBeUndefined();
  undo();
  await kit.settle();
  expect((await stored()).inline).toEqual([expect.objectContaining({ title: "IC 1" })]);
  const back = kit.state.removeTrip(id);
  await kit.settle();
  back();
  await kit.settle();
  expect((await kit.store.load()).trips.find(({ name }) => name === "Lisboa")?.inline).toHaveLength(
    1,
  );
  kit.state.copyBooking(own, id);
  await kit.settle();
  const copy = kit.booking("IC 1", id);
  expect(copy && kit.store.owns(copy)).toBe(true);
  expect(copy?.trust).toBe("unverified");
  expect(kit.store.readers(copy?.id as string)).toEqual(NOBODY);
  expect(kit.failure).not.toHaveBeenCalled();
});
it.each([
  [403, "can't change this trip any more"],
  [404, "isn't there any more"],
  [412, "Someone else is changing"],
  [500, "Check your connection"],
])("says why a change was refused with %i, and takes it back", async (status, message) => {
  const { kit, id, state, failure, settled } = await shared();
  kit.wire.refuse = (method) => (method === "PUT" ? new Response(null, { status }) : undefined);
  state.edit(id, { name: "Lisboa" });
  await settled();
  expect(failure).toHaveBeenCalledWith(expect.stringContaining(message));
  expect(state.getSnapshot().trips[0]?.name).toBe("Lisbon");
});
it("says when dates no longer fit, or notes were too long to be shown whole", async () => {
  const { kit, id, state, failure, settled, stored } = await shared();
  kit.state.edit(id, { startDate: "2027-01-10", notes: "n".repeat(12_000) });
  await kit.settle();
  state.edit(id, { endDate: "2027-01-09" });
  await settled();
  expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("dates"));
  state.edit(id, { notes: "Short" });
  await settled();
  expect(failure).toHaveBeenLastCalledWith(expect.stringContaining("too long"));
  expect((await stored()).notes).toHaveLength(12_000);
});
it("can no longer be changed here once the reader has lost access", async () => {
  const { kit, state, failure, id } = await shared();
  kit.wire.refuse = () => new Response(null, { status: 500 });
  await state.refresh();
  expect(state.getSnapshot().found.editable).toBe(true);
  kit.wire.refuse = () => new Response(null, { status: 403 });
  state.edit(id, { name: "Lisboa" });
  state.dispose();
  await vi.waitFor(() => expect(state.getSnapshot().found.editable).toBe(false));
  await vi.waitFor(() => expect(state.getSnapshot().saving).toBe(0));
  expect(failure).not.toHaveBeenCalled();
});

it("shows a packing item once throughout saving, also when the last read fails", async () => {
  const { kit, id, state, settled, stored } = await shared();
  const shown: string[] = [];
  state.subscribe(() => shown.push(state.getSnapshot().trips[0]?.checklist ?? ""));
  const pack = (text: string) =>
    state.editWords(id, (now) => addItems(now, [{ text, done: false }]));
  pack("Ear plugs");
  await settled();
  expect(shown.every((list) => list === "- [ ] Ear plugs")).toBe(true);
  let wrote = false;
  kit.wire.refuse = (method) => {
    if (method === "PUT") wrote = true;
    if (method === "GET" && wrote) return new Response(null, { status: 503 });
    return undefined;
  };
  pack("Tickets");
  await settled();
  kit.wire.refuse = () => undefined;
  expect(state.getSnapshot().trips[0]?.checklist).toBe((await stored()).checklist);
  expect((await stored()).checklist).toBe("- [ ] Ear plugs\n- [ ] Tickets");
});

it("keeps fields changed while the form was open and refuses competing edits of one field", async () => {
  const { kit, id, state, settled, stored } = await shared();
  const opened = state.version(id);
  const before = state.getSnapshot().trips[0] as Trip;
  kit.state.edit(id, { destination: "Portugal" });
  await kit.settle();
  await state.refresh();
  state.edit(id, { name: "Lisboa", destination: before.destination }, opened);
  await settled();
  expect(await stored()).toMatchObject({ name: "Lisboa", destination: "Portugal" });
  const next = state.version(id);
  await kit.state.refresh();
  kit.state.edit(id, { name: "Weekend in Lisboa" });
  await kit.settle();
  const refused = vi.fn();
  expect((await stored()).name).toBe("Weekend in Lisboa");
  state.edit(id, { name: "Lisbon by train" }, next, refused);
  await settled();
  expect(refused).toHaveBeenCalledWith(expect.stringContaining("Someone else"));
  expect((await stored()).name).toBe("Weekend in Lisboa");
});

it("leaves an inline booking changed by a second editor as they wrote it", async () => {
  const { kit, id, url, state, failure, settled, stored } = await shared();
  state.addBooking(id, train);
  await settled();
  const booking = (await stored()).inline?.[0] as { id: string };
  const other = createSharedTripState(
    kit.session.fetch,
    url,
    await readSharedTrip(kit.session.fetch, url),
    failure,
  );
  other.editBooking(booking.id, { ...train, title: "IC 3" });
  await vi.waitFor(() => expect(other.getSnapshot().saving).toBe(0));
  state.editBooking(booking.id, { ...train, title: "IC 2" });
  await settled();
  expect(failure).toHaveBeenCalledWith(expect.stringContaining("Someone else"));
  expect((await stored()).inline?.[0]?.title).toBe("IC 3");
});

it("keeps packing lines typed into notes and later changes a note around a ticked line", async () => {
  const { kit, id, state, settled, stored } = await shared();
  state.edit(id, { notes: "By the door\n- [ ] Passports" });
  await settled();
  expect((await stored()).notes).toBe("By the door\n- [ ] Passports");
  const opened = state.version(id);
  await kit.state.refresh();
  kit.state.editWords(id, (now) =>
    tickItem(now, { field: "notes", text: "Passports", nth: 0 }, true),
  );
  await kit.settle();
  state.edit(id, { notes: "On the shelf\n- [ ] Passports" }, opened);
  await settled();
  expect((await stored()).notes).toBe("On the shelf\n- [x] Passports");
});

it("leaves the latest booking in place when someone changed it before removal or undo", async () => {
  const { kit, id, url, state, failure, settled, stored } = await shared();
  state.addBooking(id, train);
  await settled();
  const booking = (await stored()).inline?.[0] as { id: string };
  const other = createSharedTripState(
    kit.session.fetch,
    url,
    await readSharedTrip(kit.session.fetch, url),
    failure,
  );
  other.editBooking(booking.id, { ...train, title: "IC 4" });
  await vi.waitFor(() => expect(other.getSnapshot().saving).toBe(0));
  const undo = state.removeBooking(booking.id);
  await settled();
  expect((await stored()).inline?.[0]?.title).toBe("IC 4");
  undo();
  await settled();
  expect((await stored()).inline?.[0]?.title).toBe("IC 4");
  expect(failure).toHaveBeenCalledWith(expect.stringContaining("Someone else"));
});

it("keeps a later edit from going through on an earlier write refusal", async () => {
  const { kit, id, state, settled, failure } = await shared();
  expect(state.version("no booking")).toBeGreaterThan(0);
  kit.calls.length = 0;
  kit.wire.refuse = (method) =>
    method === "PUT" ? new Response(null, { status: 403 }) : undefined;
  state.edit(id, { name: "First change" });
  state.addBooking(id, train);
  await settled();
  expect(failure).toHaveBeenCalledTimes(2);
  expect(kit.calls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);
  expect(state.getSnapshot().found.editable).toBe(false);
});

it("leaves the packing list intact when two editors change lines around a note", async () => {
  const { kit, id, state, settled, stored, failure } = await shared();
  state.edit(id, { notes: "Bring\n- [ ] Passports" });
  await settled();
  await kit.state.refresh();
  kit.state.editWords(id, (now) =>
    tickItem(now, { field: "notes", text: "Passports", nth: 0 }, true),
  );
  await kit.settle();
  state.edit(id, { notes: "Bring\n- [ ] Passports\n- [ ] Books" });
  await settled();
  expect(failure).toHaveBeenCalledWith(expect.stringContaining("Someone else"));
  expect((await stored()).notes).toBe("Bring\n- [x] Passports");
});

it("accepts another person's removal of the same inline booking", async () => {
  const { kit, id, state, url, settled, stored, failure } = await shared();
  state.addBooking(id, train);
  await settled();
  const item = (await stored()).inline?.[0] as { id: string };
  const another = createSharedTripState(
    kit.session.fetch,
    url,
    await readSharedTrip(kit.session.fetch, url),
    failure,
  );
  another.removeBooking(item.id);
  await vi.waitFor(() => expect(another.getSnapshot().saving).toBe(0));
  state.removeBooking(item.id);
  await settled();
  expect(failure).not.toHaveBeenCalled();
  expect((await stored()).inline).toBeUndefined();
});

it("returns an oversized edit to its form and keeps the trip readable", async () => {
  const { state, id, stored, settled, failure } = await shared();
  const refused = vi.fn();
  state.edit(id, { notes: "旅".repeat(180_000) }, undefined, refused);
  await settled();
  expect(refused).toHaveBeenCalledWith(expect.stringContaining("too large"));
  expect(failure).not.toHaveBeenCalled();
  expect((await stored()).name).toBe("Lisbon");
});
