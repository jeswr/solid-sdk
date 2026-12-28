// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEMO_READING_MS, demoSources } from "../src/apps/agent/lib/demo-sources";
import { fillDemoSamples } from "../src/apps/ask/lib/demo-samples";
import { readPodItems } from "../src/apps/ask/lib/pod-items";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("../src/apps/ask/lib/pod-items", () => ({ readPodItems: vi.fn() }));
const ROOT = "https://alice.demo.pod/";
vi.mock("../src/apps/ask/lib/demo-samples", () => ({ fillDemoSamples: vi.fn(async () => {}) }));
const read = vi.mocked(readPodItems);
const fill = vi.mocked(fillDemoSamples);
const listeners = new Set<(url: string) => void>();
const session = () =>
  ({
    storageUrl: ROOT,
    subscribe: (listener: (url: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }) as unknown as PodSession;
const change = (url: string) => {
  for (const listener of [...listeners]) listener(url);
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  read.mockReset().mockImplementation(async () => ({
    items: [],
    limited: false,
    inboxUnidentified: false,
  }));
  fill.mockClear();
  listeners.clear();
});
afterEach(() => vi.useRealTimers());

it("reads the pod once until something other than the agent's own records changes", async () => {
  const s = session();
  await Promise.all([demoSources.items(s), demoSources.items(s)]);
  change(`${ROOT}agent/conversations/one/1.ttl`);
  await demoSources.items(s);
  expect(read).toHaveBeenCalledTimes(1);
  change(`${ROOT}calendar/one.ttl`);
  expect(listeners.size).toBe(0);
  await demoSources.items(s);
  expect(read).toHaveBeenCalledTimes(2);
  // An old reading is replaced, and its late notice doesn't drop the new one.
  vi.setSystemTime(Date.now() + DEMO_READING_MS);
  await demoSources.items(s);
  expect(read).toHaveBeenCalledTimes(3);
  const [stale] = listeners;
  stale?.(`${ROOT}calendar/two.ttl`);
  await demoSources.items(s);
  expect(read).toHaveBeenCalledTimes(3);
});

it("fills Health first, and doesn't take its files for a change to the pod", async () => {
  fill.mockImplementationOnce(async () => change(`${ROOT}health/observations/one.ttl`));
  const s = session();
  await demoSources.items(s);
  await demoSources.items(s);
  expect(fill).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  change(`${ROOT}health/observations/two.ttl`);
  await demoSources.items(s);
  expect(read).toHaveBeenCalledTimes(2);
});

it("does not keep a reading that failed", async () => {
  const s = session();
  read.mockRejectedValueOnce(new Error("offline"));
  await expect(demoSources.items(s)).rejects.toThrow("offline");
  await expect(demoSources.items(s)).resolves.toEqual([]);
});

it("answers from what was read, on today's date", async () => {
  const answer = await demoSources.answer("When is tea?", [
    {
      url: `${ROOT}calendar/tea.ttl#it`,
      kind: "event",
      app: "calendar",
      title: "Tea with Dana",
      start: new Date(Date.now() + 86_400_000).toISOString(),
    },
  ]);
  expect(answer.sources).toHaveLength(1);
});
