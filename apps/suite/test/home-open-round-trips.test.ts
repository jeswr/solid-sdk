// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { loadPermissions } from "../src/apps/home/lib/permissions";
import { domainStore, type HomeSession } from "../src/apps/home/state/use-domain-items";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { openSession, repeatedReads } from "./open-session";

const usage = vi.hoisted(() => ({ hold: undefined as Promise<void> | undefined }));
vi.mock("../src/apps/home/state/storage-usage", async (original) => {
  const { storageUsage } = await original<typeof import("../src/apps/home/state/storage-usage")>();
  return {
    storageUsage: async (...args: Parameters<typeof storageUsage>) => {
      await usage.hold;
      return storageUsage(...args);
    },
  };
});

// Node has a navigator that never says it is online.
vi.stubGlobal("navigator", { onLine: true });

it("shows the cards in few round trips, then the storage total, reading nothing twice", async () => {
  const { visit } = await openSession();
  const { session, counted } = visit();
  const store = domainStore(session as HomeSession);
  const complete = store.refresh();
  await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"), { interval: 1 });
  const cards = store.getSnapshot();
  expect(cards.items.length).toBeGreaterThan(20);
  expect(cards.failures).toEqual([]);
  expect(cards.measuring).toBe(true);
  expect(cards.used).toBeUndefined();
  const trips = counted.trips.length;
  await complete;
  expect(trips).toBeLessThanOrEqual(8);
  expect(store.getSnapshot()).toMatchObject({ measuring: false, items: cards.items });
  expect(store.getSnapshot().used).toBeGreaterThan(0);
  expect(repeatedReads(counted.trips)).toEqual([]);
});

it("refreshes the cards without waiting for a storage count that is still running", async () => {
  const { visit } = await openSession();
  const { session } = visit();
  let release = () => {};
  usage.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = domainStore(session as HomeSession);
  const first = store.refresh();
  await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"), { interval: 1 });
  const url = `${DEMO_ROOT}drive/late.txt`;
  await session.fetch(url, { method: "PUT", body: "late" });
  usage.hold = undefined;
  await store.refresh();
  const { used, updated } = store.getSnapshot();
  expect(updated).toBe(1);
  expect(used).toBeGreaterThan(0);
  // The older count finishes last, and doesn't replace the newer total.
  release();
  await first;
  expect(store.getSnapshot().used).toBe(used);
});

const walk = (fetch: typeof globalThis.fetch, maxRequests?: number) =>
  loadPermissions({
    fetch,
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    records: "skip",
    maxDepth: 8,
    ...(maxRequests === undefined ? {} : { maxRequests }),
  });

it("checks who has access a few items at a time, and one at a time near the request limit", async () => {
  const { visit } = await openSession();
  const { session, counted } = visit();
  const whole = await walk(session.fetch);
  expect(whole.truncated).toBe(false);
  expect(counted.trips.length).toBeLessThan(counted.requests / 5);
  const limited = visit();
  const part = await walk(limited.session.fetch, 20);
  expect(part.truncated).toBe(true);
  expect(limited.counted.requests).toBeLessThanOrEqual(20);
  expect(limited.counted.trips.every((trip) => trip.length === 1)).toBe(true);
});
