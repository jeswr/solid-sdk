// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { assert, expect, it, vi } from "vitest";
import { offerUndo } from "../src/apps/trips/components/offer-undo";
import {
  changeText,
  keptChanges,
  offlineStore,
  over,
  queued,
  replay,
  send,
} from "../src/apps/trips/lib/data/offline-changes";
import { createTripsState } from "../src/apps/trips/state/trips-state";
import { stay, tripsPod } from "./trips-pod";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", () => ({ toast: Object.assign(toast, { success: toast }) }));

async function away(whole = true) {
  const t = await tripsPod();
  const id = await t.make("Faro", [stay]);
  const room = t.booking("Casa Azul", id);
  assert.isDefined(room);
  const data = new Map<string, string>();
  const device = () => ({
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, text: string) => void data.set(key, text),
    removeItem: (key: string) => void data.delete(key),
  });
  const first = keptChanges(device, "k");
  const second = keptChanges(device, "k");
  const shown = t.state.getSnapshot();
  const offline = createTripsState(
    offlineStore(t.session.storageUrl, shown, (before, after) => second.add(before, after)),
    shown,
    vi.fn(),
  );
  const undo = whole ? offline.removeTrip(id) : offline.removeBooking(room.id, id);
  await offline.finished();
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  const verb = whole ? "deleteTrip" : "saveTrip";
  if (verb === "deleteTrip") {
    const remove = t.store.deleteTrip;
    vi.spyOn(t.store, "deleteTrip").mockImplementationOnce(async (trip) => {
      started.resolve();
      await reply.promise;
      return remove(trip);
    });
  } else {
    const save = t.store.saveTrip;
    vi.spyOn(t.store, "saveTrip").mockImplementationOnce(async (trip, options) => {
      started.resolve();
      await reply.promise;
      return save(trip, options);
    });
  }
  const verified = async () => {
    const latest = await t.store.load();
    expect(latest.trips).toMatchObject([{ id, name: "Faro", reservations: [room.id] }]);
    expect(latest.reservations).toMatchObject([{ id: room.id, reservationNumber: "HOTEL7" }]);
    expect(first.read()).toBeUndefined();
  };
  return { ...t, id, room, first, second, offline, undo, started, reply, device, verified };
}

it.each([
  "trip",
  "booking",
])("keeps a second tab's Undo until a delayed %s delete has settled", async (what) => {
  const t = await away(what === "trip");
  const sending = replay(t.first, t.state, new AbortController().signal);
  await t.started.promise;
  const record = t.first.read()?.waiting;
  t.undo();
  await t.offline.finished();
  const afterUndo = queued(t.second.read());
  const held = t.second.read();
  const cached = over(held, t.state.getSnapshot());
  expect(cached.trips[0]?.reservations).toEqual([t.room.id]);
  expect(held?.waiting).toHaveLength(2);
  expect(held?.waiting[0]).toEqual(record?.[0]);
  expect(held?.waiting.map(changeText)[1]).toContain(`Restore ${what}`);
  if (what === "trip") {
    const empty = over(held, { trips: [], reservations: [] });
    expect(empty.trips[0]?.reservations).toEqual([t.room.id]);
    expect(empty.reservations).toMatchObject([{ reservationNumber: "HOTEL7" }]);
  }
  t.reply.resolve();
  await sending;
  await t.settle();
  expect.soft(record).toMatchObject([{ sending: expect.any(String) }]);
  expect
    .soft(afterUndo.map((change) => change.label))
    .toEqual([expect.stringContaining("Restore")]);
  await t.verified();
});

it("does not promise that Undo reached the pod when a local restore is still waiting", async () => {
  const t = await away();
  const sending = replay(t.first, t.state, new AbortController().signal);
  await t.started.promise;
  toast.mockClear();
  offerUndo("Deleted 'Faro'", "Faro", t.undo);
  toast.mock.calls[0]?.[1].action.onClick();
  await t.offline.finished();
  const messages = toast.mock.calls.map(([text]) => text).join(" ");
  t.reply.resolve();
  await sending;
  expect(messages).not.toContain("is back");
  expect(messages).toContain("on this device");
});

it.each([
  "trip",
  "booking",
])("recovers the Undo after the tab sending a %s delete closed before the reply", async (what) => {
  const t = await away(what === "trip");
  const closed = new AbortController();
  const sending = replay(t.first, t.state, closed.signal);
  await t.started.promise;
  t.undo();
  await t.offline.finished();
  closed.abort();
  t.reply.resolve();
  await sending;
  await t.settle();
  expect(queued(t.first.read())).toHaveLength(1);
  const reopened = createTripsState(t.store, await t.store.load(), vi.fn());
  await replay(t.second, reopened, new AbortController().signal);
  await t.verified();
});

it("does not start the destructive write if the device cannot record it", async () => {
  const t = await away();
  const full = keptChanges(
    () => ({
      ...t.device(),
      setItem: () => {
        throw new Error("full");
      },
    }),
    "k",
  );
  t.reply.resolve();
  const result = await replay(full, t.state, new AbortController().signal);
  expect(t.store.deleteTrip).not.toHaveBeenCalled();
  expect(result.failed).toMatchObject([{ kind: "delete trip" }]);
  t.undo();
  await t.offline.finished();
  await t.verified();
});

it("leaves the restore waiting after a refusal and retries just the missing files", async () => {
  const t = await away();
  const signal = new AbortController().signal;
  const sending = replay(t.first, t.state, signal);
  await t.started.promise;
  t.undo();
  await t.offline.finished();
  vi.spyOn(t.store, "addReservation").mockRejectedValueOnce(new Error("Refused"));
  t.reply.resolve();
  expect((await sending).failed).toHaveLength(1);
  expect(t.second.read()?.waiting).toMatchObject([{ restore: true }]);
  const current = await t.store.load();
  expect(current.trips[0]?.reservations).toEqual([]);
  const reopened = createTripsState(t.store, current, vi.fn());
  expect((await replay(t.second, reopened, signal)).failed).toHaveLength(0);
  await t.verified();
  expect(t.store.deleteTrip).toHaveBeenCalledOnce();
});

it("does not send an old Delete anyway choice after cancellation", async () => {
  const t = await away();
  const [op] = t.first.read()?.waiting ?? [];
  assert.isDefined(op);
  t.undo();
  await t.offline.finished();
  t.reply.resolve();
  expect(await send([op], t.state, new AbortController().signal, true, t.first)).toBe(false);
  expect(t.store.deleteTrip).not.toHaveBeenCalled();
  await t.verified();
});

it("keeps a pending booking restore available to copy when the whole trip is missing", async () => {
  const t = await away(false);
  const closed = new AbortController();
  const sending = replay(t.first, t.state, closed.signal);
  await t.started.promise;
  t.undo();
  await t.offline.finished();
  closed.abort();
  t.reply.resolve();
  await sending;
  await t.settle();
  await t.state.removeTrip(t.id).saved;
  const result = await replay(t.second, t.state, new AbortController().signal, {
    readers: t.store.readers,
    retainMissing: true,
  });
  expect(result.gone.map(changeText)[0]).toContain("HOTEL7");
  expect(t.first.read()?.waiting).toMatchObject([{ restore: true }]);
});

it("does not recreate the trip if a deletion was refused after Undo", async () => {
  const t = await away();
  const sending = replay(t.first, t.state, new AbortController().signal);
  await t.started.promise;
  t.undo();
  await t.offline.finished();
  t.wire.refuse = (method) =>
    method === "DELETE" ? new Response(null, { status: 403 }) : undefined;
  const save = vi.spyOn(t.store, "saveTrip");
  t.reply.resolve();
  await sending;
  expect(save).not.toHaveBeenCalled();
  await t.verified();
});

it("keeps the pending Undo if a stale tab queues the same trip removal during the request", async () => {
  const t = await away();
  const shown = t.state.getSnapshot();
  const [sent] = t.first.read()?.waiting ?? [];
  assert.isDefined(sent);
  const sending = replay(t.first, t.state, new AbortController().signal);
  await t.started.promise;
  t.second.add(shown, { trips: [], reservations: shown.reservations });
  t.undo();
  await t.offline.finished();
  // A reply from an earlier attempt cannot acknowledge a concurrent Undo.
  expect(t.first.settle(sent)).toBe(false);
  const held = t.first.read();
  t.reply.resolve();
  await sending;
  expect(held?.waiting).toEqual([
    { ...sent, sending: expect.any(String) },
    { ...sent, restore: true },
  ]);
  await t.verified();
});

it.each([
  2, 3,
])("retains Undo if storage fills up during a removal's reply (write %i)", async (failAt) => {
  const t = await away();
  let writes = 0;
  const filling = keptChanges(
    () => ({
      ...t.device(),
      setItem(key, value) {
        if (++writes === failAt) throw new Error("Storage full");
        t.device().setItem(key, value);
      },
    }),
    "k",
  );
  const sending = replay(filling, t.state, new AbortController().signal);
  await t.started.promise;
  await t.undo();
  t.reply.resolve();
  expect((await sending).failed).toHaveLength(1);
  expect(t.second.read()?.waiting.at(-1)).toMatchObject({ kind: "delete trip", restore: true });
  const next = createTripsState(t.store, await t.store.load(), vi.fn());
  await replay(t.second, next, new AbortController().signal);
  await t.verified();
  expect(t.store.deleteTrip).toHaveBeenCalledOnce();
});

it("refuses to replay a deletion without a queue to keep its result", async () => {
  const t = await away();
  const [op] = t.first.read()?.waiting ?? [];
  assert.isDefined(op);
  t.reply.resolve();
  expect(await send([op], t.state, new AbortController().signal, true)).toBe(false);
  expect(t.store.deleteTrip).not.toHaveBeenCalled();
  expect(t.first.read()?.waiting).toEqual([op]);
});
