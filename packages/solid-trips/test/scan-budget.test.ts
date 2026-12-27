// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Fable 5.2
// Int3 delta-4 N2/N3: the trust check leaves no abort listener behind, scan() verifies a few
// documents at a time without issuing more checks than a serial pass, and a document read in
// time but not verified in time is shown unverified instead of being dropped.
import { getEventListeners } from "node:events";
import type { StorageClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTripsStore, isTrusted, serializeReservation } from "../src/index.js";

/** Called each time a document has been read and parsed. */
const parsed = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/fetch-rdf", async (original) => {
  const actual = await original<typeof import("@jeswr/fetch-rdf")>();
  const parseRdf = async (...args: Parameters<typeof actual.parseRdf>) => {
    const dataset = await actual.parseRdf(...args);
    parsed();
    return dataset;
  };
  return { ...actual, parseRdf };
});

const root = "https://pod.example/";
const TRAIN = "http://schema.org/TrainReservation";
const manual = `${root}trips/reservations/`;
afterEach(() => vi.restoreAllMocks());

/** Replace the store's internal timeout signals with ones the test can inspect and abort. */
function signals() {
  const made: AbortController[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const controller = new AbortController();
    made.push(controller);
    return controller.signal;
  });
  return made;
}
async function fixture(
  protect: (url: string, folder: boolean, created: boolean) => Promise<void> = async () => {},
  overrides: (memory: StorageClient) => Partial<StorageClient> = () => ({}),
) {
  const memory = createMemoryStorage({ protocol: "lws", root });
  const storage = { ...memory, ...overrides(memory) };
  const sources: string[] = [];
  const calls: string[] = [];
  const store = createTripsStore({
    storage,
    index: {
      register: vi.fn(async () => undefined),
      findAll: vi.fn(async () => new Map([[TRAIN, sources]])),
    },
    protect: async (url, folder, created) => {
      calls.push(url);
      await protect(url, folder, created);
    },
  });
  await store.initialise();
  calls.length = 0;
  async function plant(folder: string, count: number) {
    await memory.create(root, null, { name: folder.slice(root.length, -1), kind: "container" });
    sources.push(folder);
    const urls: string[] = [];
    for (let n = 0; n < count; n++) {
      const name = `doc-${String(n).padStart(2, "0")}.ttl`;
      await memory.create(
        folder,
        await serializeReservation(`${folder}${name}`, {
          kind: "TrainReservation",
          title: name,
          trust: "verified",
        }),
        { name, contentType: "text/turtle" },
      );
      urls.push(`${folder}${name}`);
    }
    return urls;
  }
  return { store, plant, calls };
}
const never = () => new Promise<never>(() => {});

describe("abort listeners", () => {
  it("leaves none on the load signal, however many documents were checked", async () => {
    const made = signals();
    const { store } = await fixture();
    for (let n = 0; n < 12; n++)
      await store.addReservation({ kind: "TrainReservation", title: `Train ${n}` });
    const loaded = await store.load();
    expect(loaded.reservations).toHaveLength(12);
    expect(made).toHaveLength(1);
    expect(getEventListeners(made[0]?.signal as AbortSignal, "abort")).toEqual([]);
  });
  it("leaves none on the scan signal, including after a failed check", async () => {
    const made = signals();
    const { store, plant } = await fixture(async (url) => {
      if (url.endsWith("doc-03.ttl")) throw new Error("not private");
    });
    await plant(`${root}mail/`, 12);
    const { reservations } = await store.scan([]);
    expect(reservations).toHaveLength(12);
    expect(reservations.filter(isTrusted)).toHaveLength(11);
    expect(made).toHaveLength(1);
    expect(getEventListeners(made[0]?.signal as AbortSignal, "abort")).toEqual([]);
  });
  it("leaves none after the signal aborts mid-check", async () => {
    const made = signals();
    const { store } = await fixture(async (url) => {
      if (url !== manual || !made.length) return;
      made[0]?.abort(new DOMException("timed out", "TimeoutError"));
      await never();
    });
    await store.load();
    expect(getEventListeners(made[0]?.signal as AbortSignal, "abort")).toEqual([]);
  });
});

describe("reservations/ is verified once per load", () => {
  it("checks an empty folder, and a folder with documents exactly once", async () => {
    const { store, calls } = await fixture();
    await store.load();
    expect(calls).toEqual([manual]);
    const booking = await store.addReservation({ kind: "TrainReservation", title: "Train" });
    await store.addReservation({ kind: "TrainReservation", title: "Train 2" });
    calls.length = 0;
    await store.load();
    expect(calls.filter((url) => url === manual)).toEqual([manual]);
    expect(calls).toHaveLength(3);
    expect(calls).toContain(booking.id.split("#")[0]);
  });
  it("keeps the last sharing state and the snapshot when the check times out", async () => {
    const made = signals();
    let hang = false;
    const { store } = await fixture(async (url) => {
      if (!hang || url !== manual) return;
      // The folder is checked beside the listings; the budget runs out once they are done.
      await new Promise((resolve) => setTimeout(resolve, 20));
      made.at(-1)?.abort(new DOMException("timed out", "TimeoutError"));
      await never();
    });
    hang = true;
    const loaded = await store.load();
    expect(loaded).toEqual({ trips: [], reservations: [], notice: { skipped: 0, capped: false } });
    expect(store.sharedFolders).toEqual([]);
  });
});

describe("scan concurrency", () => {
  it("reads at most four documents at once, in source order, with one check per container and document", async () => {
    let active = 0;
    let peak = 0;
    const { store, plant, calls } = await fixture(undefined, (memory) => ({
      async read(url, options) {
        peak = Math.max(peak, ++active);
        try {
          await new Promise((resolve) => setTimeout(resolve, 2));
          return await memory.read(url, options);
        } finally {
          active--;
        }
      },
    }));
    const mail = await plant(`${root}mail/`, 9);
    const rail = await plant(`${root}rail/`, 5);
    const { reservations, notice } = await store.scan([]);
    expect(peak).toBe(4);
    expect(reservations.map((item) => item.id)).toEqual(
      [...mail, ...rail].map((url) => `${url}#it`),
    );
    expect(reservations.every((item) => item.trust === "verified")).toBe(true);
    expect(notice).toEqual({ skipped: 0, capped: false });
    // Two containers and fourteen documents: each verified exactly once.
    expect([...calls].sort()).toEqual([`${root}mail/`, `${root}rail/`, ...mail, ...rail].sort());
  });
  it("uses no more workers than documents", async () => {
    let active = 0;
    let peak = 0;
    const { store, plant } = await fixture(undefined, (memory) => ({
      async read(url, options) {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active--;
        return memory.read(url, options);
      },
    }));
    await plant(`${root}mail/`, 2);
    expect((await store.scan([])).reservations).toHaveLength(2);
    expect(peak).toBe(2);
  });
});

describe("scan timeout", () => {
  it("shows a document that was read but not verified in time as unverified, and skips unread ones", async () => {
    const made = signals();
    const { store, plant } = await fixture(async (url) => {
      if (url !== `${root}mail/`) return;
      // The container check is still running when the budget ends.
      setTimeout(() => made[0]?.abort(new DOMException("timed out", "TimeoutError")), 5);
      await never();
    });
    const urls = await plant(`${root}mail/`, 6);
    const { reservations, notice } = await store.scan([]);
    // Four were read before the timeout; the two not yet started are skipped.
    expect(reservations.map((item) => item.id)).toEqual(urls.slice(0, 4).map((url) => `${url}#it`));
    for (const item of reservations) {
      expect(item).toMatchObject({ trust: "unverified" });
      expect(item.origin).toBeUndefined();
      expect(isTrusted(item)).toBe(false);
    }
    expect(notice).toEqual({ skipped: 2, capped: true });
    expect(getEventListeners(made[0]?.signal as AbortSignal, "abort")).toEqual([]);
  });
});

it("applies one combined limit to separate sources with their own pages", async () => {
  const { store, plant } = await fixture();
  await plant(`${root}mail/`, 102);
  await plant(`${root}other/`, 100);
  const scanned = await store.scan([]);
  expect(scanned.notice).toEqual({ skipped: 2, capped: true });
  expect(scanned.reservations).toHaveLength(200);
});
it("marks the scan incomplete when its index lookup runs out of time", async () => {
  const made = signals();
  const { store } = await fixture();
  const reading = store.scan([]);
  made[0]?.abort();
  expect((await reading).notice).toEqual({ skipped: 1, capped: true });
});
it("still returns the trip if checking its readers times out", async () => {
  const made = signals();
  let checking = () => {};
  const checked = new Promise<void>((resolve) => {
    checking = resolve;
  });
  const { store } = await fixture(async (url, folder, created) => {
    if (!folder && !created && url.startsWith(`${root}trips/`)) {
      checking();
      await never();
    }
  });
  const trip = await store.saveTrip({
    id: "pending:t",
    name: "Home",
    startDate: "2026-10-02",
    endDate: "2026-10-04",
    reservations: [],
  });
  // Only once the trip itself has been read: a timeout before that would rightly leave it out.
  const read = new Promise<void>((resolve) => {
    parsed.mockImplementation(resolve);
  });
  void Promise.all([checked, read]).then(() => setTimeout(() => made.at(-1)?.abort(), 0));
  const loaded = await store.load();
  expect(loaded.trips[0]?.name).toEqual(trip.name);
});
