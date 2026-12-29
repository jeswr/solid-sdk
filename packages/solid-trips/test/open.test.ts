// AUTHORED-BY Claude Opus 5.6
// Opening reads the user's trips beside the checks on their folders, never instead of them.
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import { createTripsStore, type Trip, TripsPrivacyError } from "../src/index.js";

const root = "https://pod.example/";
const base = `${root}trips/`;
const manual = `${base}reservations/`;
const trip: Trip = {
  id: "pending:one",
  name: "Example",
  startDate: "2026-12-01",
  endDate: "2026-12-02",
  reservations: [],
};
const booking = { kind: "TrainReservation" as const, title: "Train" };

async function pod({ empty = false } = {}) {
  const storage = createMemoryStorage({ protocol: "solid", root });
  const open = (protect = vi.fn(async (_url: string) => {})) => {
    const register = vi.fn(async () => undefined);
    const store = createTripsStore({
      storage,
      protect,
      index: { register, findAll: vi.fn(async () => new Map()) },
    });
    return { store, protect, register };
  };
  if (!empty) {
    const { store } = open();
    await store.initialise();
    const { id } = await store.addReservation(booking);
    await store.saveTrip({ ...trip, reservations: [id] });
  }
  return { storage, open };
}

it("returns the trips read beside the folder checks, only after the checks finish", async () => {
  const { storage, open } = await pod();
  const read = vi.spyOn(storage, "read");
  let pass!: () => void;
  const gate = new Promise<void>((resolve) => {
    pass = resolve;
  });
  const { store } = open(vi.fn(async (url: string) => (url === base ? gate : undefined)));
  let settled = false;
  const opening = store.initialise({ load: true }).finally(() => {
    settled = true;
  });
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(settled).toBe(false);
  pass();
  const snapshot = await opening;
  expect(snapshot?.trips).toHaveLength(1);
  expect(snapshot?.reservations).toHaveLength(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it("rejects when a folder check fails, even though the trips could be read", async () => {
  const { open } = await pod();
  const failure = new StorageError("network", { url: base, method: "HEAD" });
  const { store, register } = open(
    vi.fn(async (url: string) => {
      if (url === base) throw failure;
    }),
  );
  await expect(store.initialise({ load: true })).rejects.toBe(failure);
  expect(register).not.toHaveBeenCalled();
});

it("rejects a failed look-up of either folder", async () => {
  for (const failing of [base, manual]) {
    const { storage, open } = await pod();
    const head = storage.head.bind(storage);
    vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
      if (url === failing) throw new StorageError("forbidden", { url, method: "HEAD" });
      return head(url, options);
    });
    await expect(open().store.initialise({ load: true })).rejects.toMatchObject({
      code: "forbidden",
    });
  }
});

it("reports shared folders found while the trips were read, and skips registration", async () => {
  const { open } = await pod();
  const { store, register } = open(
    vi.fn(async () => {
      throw new TripsPrivacyError("shared", "shared");
    }),
  );
  const snapshot = await store.initialise({ load: true, deferRegistration: true });
  expect(snapshot?.reservations).toMatchObject([{ trust: "unverified" }]);
  expect([...store.sharedFolders].sort()).toEqual([base, manual]);
  expect(await store.registered).toMatchObject({ status: "skipped" });
  expect(register).not.toHaveBeenCalled();
});

it("creates and seals both folders on an empty pod before reading them", async () => {
  const { open } = await pod({ empty: true });
  const { store, protect } = open();
  expect(await store.initialise({ load: true })).toEqual({
    trips: [],
    reservations: [],
    notice: { skipped: 0, capped: false },
  });
  expect(protect.mock.calls.slice(0, 2)).toEqual([
    [base, true, true],
    [manual, true, true],
  ]);
});

it("can open before the Type Index is updated", async () => {
  const { open } = await pod();
  const { store, register } = open();
  let fail!: (error: Error) => void;
  register.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  expect(await store.registered).toEqual({ status: "pending" });
  expect(await store.initialise({ deferRegistration: true })).toBeUndefined();
  expect(store.registration).toEqual({ status: "pending" });
  await vi.waitFor(() => expect(register).toHaveBeenCalled());
  fail(new Error("index denied"));
  expect(await store.registered).toMatchObject({ status: "failed" });
});

it("keeps trips and bookings in listing order while reading several at once", async () => {
  const { storage, open } = await pod({ empty: true });
  const { store } = open();
  await store.initialise();
  for (let index = 0; index < 12; index++) {
    const { id } = await store.addReservation({ ...booking, title: `Train ${index}` });
    await store.saveTrip({ ...trip, name: `Trip ${index}`, reservations: [id] });
  }
  const listed = async (url: string) => {
    const urls: string[] = [];
    for await (const entry of storage.listAll(url))
      if (entry.kind === "resource") urls.push(entry.url);
    return urls;
  };
  const original = storage.read.bind(storage);
  let active = 0;
  let most = 0;
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, active % 3));
    active--;
    return original(url, options);
  });
  const { trips, reservations } = await store.load();
  const documents = (items: { id: string }[]) => items.map(({ id }) => id.split("#")[0]);
  expect(documents(trips)).toEqual(await listed(base));
  expect(documents(reservations)).toEqual(await listed(manual));
  expect(most).toBe(8);
});
