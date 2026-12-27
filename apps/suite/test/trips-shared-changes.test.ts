// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { newInlineId, type Reservation, type Trip } from "@jeswr/solid-trips";
import { expect, it, vi } from "vitest";
import { changeText } from "../src/apps/trips/lib/data/offline-changes";
import { sharedChanges } from "../src/apps/trips/lib/data/shared-changes";
import { addItems } from "../src/apps/trips/lib/packing";
import { createSharedTripState } from "../src/apps/trips/state/shared-trip-state";
import { ANNA, documentOf, stay, tripsPod } from "./trips-pod";

async function fixture() {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", [stay]);
  const url = documentOf(id);
  const flags = { active: true, offline: false, keep: true };
  const saved = new Map<string, string>();
  const device = () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, text: string) => void saved.set(key, text),
    removeItem: (key: string) => void saved.delete(key),
  });
  const open = () => sharedChanges(device, ANNA, "https://anna.example/", url, () => flags);
  const edits = open();
  const fetch = kit.session.fetch;
  const initial = await edits.open(fetch);
  const trip = initial.trip;
  const failed = vi.fn();
  const state = createSharedTripState(fetch, url, initial, failed, edits);
  const stored = async () => (await kit.store.load()).trips[0] as Trip;
  const settled = () => vi.waitFor(() => expect(state.getSnapshot().saving).toBe(0));
  const describe = () => {
    const pending = edits.changes.read();
    if (!pending) throw new Error("Expected waiting edits");
    return pending.waiting.map(changeText).join("\n");
  };
  return {
    kit,
    trip,
    fetch,
    failed,
    state,
    edits,
    open,
    id,
    url,
    saved,
    flags,
    stored,
    settled,
    describe,
  };
}
const train = { kind: "TrainReservation", title: "Morning train", start: "2027-01-08" } as const;

it("saves every packing line and inline booking once, preserving the owner's other bookings", async () => {
  const { kit, flags, id, state, open, fetch, edits, stored, describe } = await fixture();
  flags.offline = true;
  state.editWords(id, (now) =>
    addItems(now, [
      { text: "Bags", done: true },
      { text: "Maps", done: false },
    ]),
  );
  state.addBooking(id, train);
  expect(describe()).toContain("Packed: Bags");
  expect(describe()).toContain("Pack: Maps");
  expect(describe()).toContain("Morning train");
  expect((await open().open(fetch)).bookings).toEqual([]);
  expect(state.getSnapshot().found.bookings.at(-1)?.title).toBe("Morning train");
  kit.state.editWords(id, (now) => addItems(now, [{ text: "Chargers", done: false }]));
  await kit.settle();
  flags.offline = false;
  await Promise.all([state.refresh(), open().open(fetch)]);
  expect(edits.changes.read()).toBeUndefined();
  const saved = await stored();
  expect(saved.checklist).toBe("- [ ] Chargers\n- [x] Bags\n- [ ] Maps");
  expect(saved.reservations).toHaveLength(2);
  expect(saved.inline).toHaveLength(1);
  flags.offline = true;
  const item = saved.inline?.[0] as Reservation;
  state.editBooking(item.id, { ...train, title: "Evening train" });
  expect(describe()).toContain("Evening train");
  expect(describe()).not.toContain("Morning train");
  expect((await open().open(fetch)).bookings).toHaveLength(1);
  flags.offline = false;
  await state.refresh();
  expect((await stored()).inline?.[0]?.title).toBe("Evening train");
  flags.offline = true;
  state.removeBooking(item.id);
  state.editWords(id, (now) => ({ ...now, checklist: "- [ ] Chargers\n- [ ] Maps" }));
  expect(describe()).toContain("Remove: Bags");
  flags.offline = false;
  await state.refresh();
  expect((await stored()).inline).toBeUndefined();
  expect((await stored()).reservations).toHaveLength(1);
});

it("shows the competing version until the editor makes a choice", async () => {
  const { kit, flags, id, state, edits, stored, describe } = await fixture();
  flags.offline = true;
  state.edit(id, { destination: "Europe", name: "By boat" });
  expect(describe()).toContain("By boat");
  kit.state.edit(id, { name: "By plane" });
  await kit.settle();
  expect(edits.overlay(await stored()).name).toBe("By plane");
  flags.offline = false;
  await state.refresh();
  expect(edits.changes.read()?.paused).toBe("conflict");
  expect(state.getSnapshot().found.trip.name).toBe("By plane");
  await state.refresh();
  expect((await stored()).name).toBe("By plane");
  await state.refresh(true);
  expect((await stored()).name).toBe("By boat");
  flags.offline = true;
  state.edit(id, { destination: undefined });
  expect(describe()).toContain("(cleared)");
  state.discard();
  expect(edits.changes.read()).toBeUndefined();
  expect(state.getSnapshot().found.trip.destination).toBe("Europe");
});

it("waits without restoring a missing booking or accepting a change to another document", async () => {
  const { id, state, trip, edits, url, kit } = await fixture();
  const booking = { ...train, id: newInlineId(id) };
  const before = { ...trip, inline: [booking], reservations: [booking.id] };
  const external = { ...train, id: "https://other.example/trips/reservations/booking.ttl#it" };
  const change = (item: Reservation) => ({ ...trip, inline: [item], reservations: [item.id] });
  const editsToCheck: [Trip, Trip][] = [
    [before, change({ ...booking, title: "After lunch" })],
    [trip, change(external)],
    [change(external), change({ ...external, title: "Afternoon" })],
    [trip, { ...trip, id: "https://other.example/trips/p.ttl#it" }],
    [trip, { ...trip, id: url + "#other" }],
  ];
  kit.calls.length = 0;
  for (const [start, after] of editsToCheck) {
    expect(edits.add(start, after)).toBe(true);
    await state.refresh();
    expect(edits.changes.read()?.paused).toBe("missing");
    state.discard();
  }
  expect(kit.calls.some((line) => line.startsWith("PUT"))).toBe(false);
});

it("uses a saved copy only for an active editor during a network failure", async () => {
  const { edits, fetch, flags, trip, kit, state, saved } = await fixture();
  const down = vi.fn(async () => {
    throw new TypeError("Network unreachable");
  });
  expect((await edits.open(down)).trip).toEqual(trip);
  expect(edits.offline()).toBe(true);
  flags.active = false;
  expect(edits.add(trip, { ...trip, name: "No" })).toBe(false);
  await expect(edits.open(down)).rejects.toThrow("Network unreachable");
  flags.active = true;
  flags.keep = false;
  await expect(edits.open(down)).rejects.toThrow("Network unreachable");
  expect(edits.add(trip, { ...trip, name: "No" })).toBe(false);
  edits.forget();
  await edits.open(fetch);
  expect(saved.size).toBe(0);
  flags.keep = true;
  flags.offline = true;
  await expect(edits.open(fetch)).rejects.toThrow("Offline");
  flags.offline = false;
  kit.wire.refuse = () => new Response(null, { status: 403 });
  await state.refresh();
  expect(state.getSnapshot().unavailable).toBeDefined();
  expect(edits.offline()).toBe(false);
});

it("keeps the draft if a request fails before the browser knows the pod is offline", async () => {
  const { kit, state, id, flags, edits, settled, stored, failed } = await fixture();
  kit.wire.refuse = () => {
    throw new TypeError("No network");
  };
  state.edit(id, { name: "Lisboa" });
  state.addBooking(id, train);
  await settled();
  expect(state.getSnapshot().found.trip.name).toBe("Lisboa");
  expect(edits.changes.read()).toBeDefined();
  await state.refresh();
  expect(edits.offline()).toBe(true);
  kit.wire.refuse = undefined;
  await state.refresh();
  expect(await stored()).toMatchObject({ name: "Lisboa", inline: [{ title: "Morning train" }] });
  expect(failed).not.toHaveBeenCalled();
  flags.keep = false;
  flags.offline = true;
  const refused = vi.fn();
  state.edit(id, { name: "Do not lose" }, undefined, refused);
  expect(refused).toHaveBeenCalledWith(expect.stringContaining("couldn't keep"));
  state.editWords(id, (now) => addItems(now, [{ text: "Keys", done: false }]));
  expect(failed).toHaveBeenCalledWith(expect.stringContaining("couldn't keep"));
  state.editBooking("missing", train);
  expect(failed).toHaveBeenCalledWith(expect.stringContaining("removed"));
});

it("does not queue invalid dates even when keeping offline copies", async () => {
  const { state, id, failed, edits, settled } = await fixture();
  state.edit(id, { endDate: "2027-01-01" });
  await settled();
  expect(failed).toHaveBeenCalledWith(expect.stringContaining("dates"));
  expect(edits.changes.read()).toBeUndefined();
});

it.each([
  "connected",
  "queued",
])("keeps the accepted %s change if the next read fails", async (kind) => {
  const { kit, state, id, flags, edits, open, fetch, settled } = await fixture();
  let written = false;
  kit.wire.refuse = (method, url) => {
    if (method === "PUT") written = true;
    else if (written && url === documentOf(id)) throw new TypeError("Disconnected after the write");
    return undefined;
  };
  flags.offline = kind === "queued";
  state.edit(id, { name: "Already there" });
  if (flags.offline) {
    flags.offline = false;
    await state.refresh();
  }
  await settled();
  expect(written).toBe(true);
  expect(edits.changes.read()).toBeUndefined();
  expect(state.getSnapshot().found.trip.name).toBe("Already there");
  flags.offline = true;
  expect((await open().open(fetch)).trip.name).toBe("Already there");
});

it("drops the editable copy when the writer is refused even if a read still advertises editing", async () => {
  const { kit, state, id, flags, open, fetch, settled } = await fixture();
  kit.wire.refuse = (method) =>
    method === "PUT" ? new Response(null, { status: 403 }) : undefined;
  const refused = vi.fn();
  state.edit(id, { name: "Keep this" }, undefined, refused);
  await settled();
  expect(refused).toHaveBeenCalledWith(expect.stringContaining("can't change"));
  expect(state.getSnapshot().found.editable).toBe(false);
  flags.offline = true;
  await expect(open().open(fetch)).rejects.toThrow("Offline");
});

it("keeps an oversized offline addition available to copy without repeating the request", async () => {
  const { flags, state, edits, id, stored, describe } = await fixture();
  flags.offline = true;
  state.addBooking(id, { ...train, notes: "旅".repeat(180_000) });
  flags.offline = false;
  await state.refresh();
  expect(edits.changes.read()?.paused).toBe("size");
  expect(describe()).toContain("Morning train");
  await state.refresh();
  expect((await stored()).inline).toBeUndefined();
  expect(edits.changes.read()?.paused).toBe("size");
});

it.each([
  "accepted",
  "lost",
])("sends a shared editor's reversal after the first rename is %s", async (reply) => {
  const { trip, edits, open, stored, fetch } = await fixture();
  const renamed = { ...trip, name: "Porto" };
  const other = open();
  expect(edits.add(trip, renamed)).toBe(true);
  let reversed = false;
  const second = await edits.open(async (input, init) => {
    if (init?.method !== "PUT" || reversed) return fetch(input, init);
    reversed = true;
    expect(other.add(renamed, trip)).toBe(true);
    const response = await fetch(input, init);
    if (reply === "lost") throw new TypeError("Lost the rename reply");
    return response;
  });
  expect(reversed).toBe(true);
  expect(edits.overlay(second.trip).name).toBe(trip.name);
  await open().open(fetch);
  expect((await stored()).name).toBe(trip.name);
  expect(edits.changes.read()).toBeUndefined();
});

it("does not send the shared edit if the device cannot record which values went out", async () => {
  const { trip, edits, open, stored, fetch, saved, kit } = await fixture();
  const renamed = { ...trip, name: "Offline plan" };
  edits.add(trip, renamed);
  vi.spyOn(saved, "set").mockImplementationOnce(() => {
    throw new Error("Device full");
  });
  kit.calls.length = 0;
  await open().open(fetch);
  expect(kit.calls.some((line) => line.startsWith("PUT"))).toBe(false);
  expect(edits.overlay(await stored()).name).toBe(renamed.name);
  await open().open(fetch);
  expect((await stored()).name).toBe(renamed.name);
  expect(edits.changes.read()).toBeUndefined();
});

it("keeps the editor's draft after a refused replay even when the next read looks editable", async () => {
  const { trip, edits, open, stored, fetch, kit, flags } = await fixture();
  edits.add(trip, { ...trip, name: "Waiting for access" });
  kit.wire.refuse = (method) =>
    method === "PUT" ? new Response(null, { status: 403 }) : undefined;
  expect((await edits.open(fetch)).editable).toBe(false);
  expect(edits.changes.read()).toMatchObject({
    paused: "access",
    waiting: [{ kind: "field", to: "Waiting for access" }],
  });
  expect((await stored()).name).toBe(trip.name);
  flags.offline = true;
  await expect(open().open(fetch)).rejects.toThrow("Offline");
});

it("does not present an editable saved copy for a non-network read failure", async () => {
  const { edits } = await fixture();
  await expect(
    edits.open(async () => {
      throw new Error("Unexpected read failure");
    }),
  ).rejects.toThrow("Unexpected read failure");
  expect(edits.offline()).toBe(false);
});
