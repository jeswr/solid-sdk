// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import type { CalendarEvent, StoredItem } from "../src/apps/calendar/lib/model";
import { undoChange } from "../src/apps/calendar/state/undo-change";

const url = "https://pod.example/calendar/work/series.ttl";
const createdUrl = "https://pod.example/calendar/work/one.ttl";
const data: CalendarEvent = { name: "Stand-up", start: new Date("2026-11-02T09:30:00Z") };
const source: StoredItem<CalendarEvent> = { url, etag: '"1"', data };
const moved = { ...data, start: new Date("2026-11-03T09:30:00Z") };

function setup(etags: Record<string, string | null | undefined> = {}) {
  const calls: unknown[][] = [];
  return {
    calls,
    mutations: {
      resolve: async () => '"2"',
      update: async (...args: unknown[]) => void calls.push(["update", ...args]),
      delete: async (...args: unknown[]) => void calls.push(["delete", ...args]),
    },
    load: vi.fn(async (at: string) => {
      const etag = etags[at];
      return etag === undefined ? null : { url: at, etag, data };
    }),
  };
}

describe("undoing a change", () => {
  it("puts a changed event back over the version the change wrote", async () => {
    const { calls, ...given } = setup();
    const undo = undoChange({ ...given, source, plan: { original: moved }, createdUrl: undefined });
    await undo?.();
    expect(calls).toEqual([["update", url, data, '"2"']]);
    expect(given.load).not.toHaveBeenCalled();
  });
  it("makes a series whole before the event that left it goes", async () => {
    const { calls, ...given } = setup({ [url]: '"8"', [createdUrl]: '"9"' });
    const plan = { original: data, created: moved };
    const preview = (write: unknown) => {
      calls.push(["preview", write]);
      return () => void calls.push(["release"]);
    };
    const mutations = { ...given.mutations, preview };
    await undoChange({ ...given, mutations, source, plan, createdUrl })?.();
    // The event that left is out of sight from the start, so it never stands beside the series.
    expect(calls.shift()).toEqual(["preview", { kind: "delete", url: createdUrl, etag: '"9"' }]);
    expect(calls.pop()).toEqual(["release"]);
    expect(calls).toEqual([
      ["update", url, data, '"8"', true],
      ["delete", createdUrl, '"9"', true],
    ]);
  });
  it.each([
    { [url]: '"8"' },
    { [url]: null, [createdUrl]: '"9"' },
    { [createdUrl]: '"9"' },
    { [url]: '"8"', [createdUrl]: null },
  ])("changes nothing when a version can't be named (%#)", async (etags) => {
    const { calls, ...given } = setup(etags);
    const undo = undoChange({ ...given, source, plan: { original: data }, createdUrl });
    await expect(undo?.()).rejects.toThrow("can't be put back");
    expect(calls).toEqual([]);
  });
  it("works where nothing can be shown ahead", async () => {
    const { calls, ...given } = setup({ [url]: '"8"', [createdUrl]: '"9"' });
    await undoChange({ ...given, source, plan: { original: data }, createdUrl })?.();
    expect(calls.map(([kind]) => kind)).toEqual(["update", "delete"]);
  });
  it("reports a failed look at what was written only when it is asked to undo", async () => {
    const { calls, ...given } = setup();
    const load = () => Promise.reject(new TypeError("Failed to fetch"));
    const undo = undoChange({ ...given, load, source, plan: { original: data }, createdUrl });
    await expect(undo?.()).rejects.toThrow("Failed to fetch");
    expect(calls).toEqual([]);
  });
  it("offers none where the event itself was replaced", () => {
    const { calls: _, ...given } = setup();
    expect(
      undoChange({ ...given, source, plan: { original: null, created: moved }, createdUrl }),
    ).toBeUndefined();
  });
});
