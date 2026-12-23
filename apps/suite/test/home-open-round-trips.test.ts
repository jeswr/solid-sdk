// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { loadPermissions } from "../src/apps/home/lib/permissions";
import { domainStore, type HomeSession } from "../src/apps/home/state/use-domain-items";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/constants";
import { openSession, repeatedReads } from "./open-session";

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
