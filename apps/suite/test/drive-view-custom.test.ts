// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it, vi } from "vitest";
import type { DriveItem } from "../src/apps/drive/lib/client/client";
import type { SharingState } from "../src/apps/drive/lib/sharing/types";
import {
  createCachedLoader,
  isPrivate,
  sharedColumnLabel,
} from "../src/apps/drive/lib/view/sharing-summary";
import {
  inModifiedRange,
  modifiedRangeLabel,
  parseDay,
  viewItems,
} from "../src/apps/drive/lib/view/view";

const NOW = new Date(2026, 11, 2, 12);

describe("Custom Modified range (04-drive §2.2)", () => {
  it.each([
    ["2026-11-05", "2026-11-05"],
    ["2026-02-31", undefined],
    ["2026-13-01", undefined],
    ["2026-1-5", undefined],
    ["5 Nov 2026", undefined],
    ["", undefined],
    [null, undefined],
    [undefined, undefined],
  ])("reads the day %j as %j", (value, expected) => {
    expect(parseDay(value)).toBe(expected);
  });

  it.each([
    [new Date(2026, 10, 1, 0, 0, 0), { from: "2026-11-01", to: "2026-11-05" }, true],
    [new Date(2026, 9, 31, 23, 59, 59, 999), { from: "2026-11-01", to: "2026-11-05" }, false],
    [new Date(2026, 10, 5, 23, 59, 59, 999), { from: "2026-11-01", to: "2026-11-05" }, true],
    [new Date(2026, 10, 6, 0, 0, 0), { from: "2026-11-01", to: "2026-11-05" }, false],
    [new Date(2030, 0, 1), { from: "2026-11-01" }, true],
    [new Date(2020, 0, 1), { from: "2026-11-01" }, false],
    [new Date(2020, 0, 1), { to: "2026-11-05" }, true],
    [new Date(2026, 10, 6), { to: "2026-11-05" }, false],
    [new Date(2020, 0, 1), {}, true],
    [new Date(2020, 0, 1), { from: "not-a-day", to: "2026-02-31" }, true],
    [undefined, { from: "2026-11-01" }, false],
  ] as const)("checks %s against %j inclusively", (date, range, expected) => {
    expect(inModifiedRange(date, "custom", NOW, range)).toBe(expected);
  });

  it("leaves both sides open when no bounds are given", () => {
    expect(inModifiedRange(new Date(2020, 0, 1), "custom", NOW)).toBe(true);
  });

  it("means the same days when the range is typed backwards", () => {
    const reversed = { from: "2026-11-05", to: "2026-11-01" };
    expect(inModifiedRange(new Date(2026, 10, 1), "custom", NOW, reversed)).toBe(true);
    expect(inModifiedRange(new Date(2026, 10, 5, 23, 59), "custom", NOW, reversed)).toBe(true);
    expect(inModifiedRange(new Date(2026, 9, 31), "custom", NOW, reversed)).toBe(false);
    expect(inModifiedRange(new Date(2026, 10, 6), "custom", NOW, reversed)).toBe(false);
  });

  it("filters a listing by the custom range", () => {
    const file = (name: string, modified: Date): DriveItem => ({
      url: `https://pod.example/drive/${name}`,
      name,
      kind: "file",
      modified,
    });
    const items = [file("old.txt", new Date(2026, 9, 1)), file("new.txt", new Date(2026, 10, 3))];
    expect(
      viewItems(items, {
        modified: "custom",
        modifiedRange: { from: "2026-11-01", to: "2026-11-30" },
        now: NOW,
      }).map((item) => item.name),
    ).toEqual(["new.txt"]);
    expect(viewItems(items, { modified: "custom", now: NOW })).toHaveLength(2);
  });

  it("names the range on the chip", () => {
    expect(modifiedRangeLabel({ from: "2026-11-01", to: "2026-11-05" }, "en-GB")).toBe(
      "1 Nov 2026 – 5 Nov 2026",
    );
    expect(modifiedRangeLabel({ from: "2026-11-01" }, "en-GB")).toBe("From 1 Nov 2026");
    expect(modifiedRangeLabel({ to: "2026-11-05" }, "en-GB")).toBe("Until 5 Nov 2026");
    expect(modifiedRangeLabel({ from: "2026-02-31" })).toBe("Custom");
    expect(modifiedRangeLabel({ from: "2026-11-01" }, "en-US")).toBe("From Nov 1, 2026");
  });
});

describe("Shared column text (04-drive §5.5)", () => {
  const Me = "https://pod.example/profile#me";
  const person = (webId: string) => ({
    webId,
    role: "viewer" as const,
    inherited: false,
    explicit: true,
    sources: [],
  });
  it.each([
    [{ link: "viewer", people: [person(Me), person("https://bob.example/#me")] }, "Link", false],
    [{ link: "none", people: [person(Me), person("https://bob.example/#me")] }, "1 person", false],
    [
      {
        link: "none",
        people: [person("https://a.example/#me"), person("https://b.example/#me")],
        groups: ["https://pod.example/groups#team"],
      },
      "2 people",
      false,
    ],
    [{ link: "none", people: [person(Me)], groups: ["https://g.example/#1"] }, "1 group", false],
    [
      { link: "none", people: [], groups: ["https://g.example/#1", "https://g.example/#2"] },
      "2 groups",
      false,
    ],
    [{ link: "none", people: [person(Me)], groups: [] }, "—", true],
    [{ link: "none", people: [] }, "—", true],
  ] satisfies [
    Pick<SharingState, "link" | "groups" | "people">,
    string,
    boolean,
  ][])("summarizes %j as %s", (state, label, onlyOwner) => {
    expect(sharedColumnLabel(state, Me)).toBe(label);
    expect(isPrivate(state, Me)).toBe(onlyOwner);
  });
});

describe("Cached, bounded loader", () => {
  const gate = () => {
    const pending = new Map<string, (value: string) => void>();
    const read = vi.fn(
      (key: string) => new Promise<string>((resolve) => pending.set(key, resolve)),
    );
    return { pending, read };
  };

  it("reads at most `concurrency` keys at once and starts the rest as slots free up", async () => {
    const { pending, read } = gate();
    const loader = createCachedLoader(read, { concurrency: 2 });
    const results = ["a", "b", "c", "d"].map((key) => loader.load(key));
    expect(read.mock.calls.map(([key]) => key)).toEqual(["a", "b"]);
    pending.get("a")?.("A");
    await results[0];
    await vi.waitFor(() => expect(read.mock.calls.map(([key]) => key)).toEqual(["a", "b", "c"]));
    pending.get("b")?.("B");
    pending.get("c")?.("C");
    await results[2];
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    pending.get("d")?.("D");
    expect(await Promise.all(results)).toEqual(["A", "B", "C", "D"]);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("shares one read between callers and reuses the answer until it expires", async () => {
    let time = 1_000;
    const read = vi.fn(async (key: string) => `${key}@${time}`);
    const loader = createCachedLoader(read, { ttl: 60_000, now: () => time });
    expect(loader.peek("a")).toBeUndefined();
    expect(await Promise.all([loader.load("a"), loader.load("a")])).toEqual(["a@1000", "a@1000"]);
    expect(read).toHaveBeenCalledTimes(1);
    time += 59_999;
    expect(loader.peek("a")).toEqual({ value: "a@1000" });
    expect(await loader.load("a")).toBe("a@1000");
    expect(read).toHaveBeenCalledTimes(1);
    time += 1;
    expect(loader.peek("a")).toBeUndefined();
    expect(await loader.load("a")).toBe("a@61000");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("treats a new tag as stale, and lets the newer read own the cache", async () => {
    const { pending, read } = gate();
    const loader = createCachedLoader(read);
    const first = loader.load("a", 0);
    const firstResolve = pending.get("a");
    const second = loader.load("a", 1);
    expect(read).toHaveBeenCalledTimes(2);
    pending.get("a")?.("new");
    await second;
    firstResolve?.("old");
    expect(await first).toBe("old");
    expect(loader.peek("a", 1)).toEqual({ value: "new" });
    expect(loader.peek("a", 0)).toBeUndefined();
    // The superseded read finishing did not release the newer read's cache entry.
    expect(await loader.load("a", 1)).toBe("new");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("passes a failure to its callers without caching it, and keeps the queue moving", async () => {
    const read = vi
      .fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("ok");
    const loader = createCachedLoader(read, { concurrency: 1 });
    const failed = loader.load("a");
    const queued = loader.load("b");
    await expect(failed).rejects.toThrow("offline");
    expect(await queued).toBe("ok");
    expect(loader.peek("a")).toBeUndefined();
    expect(await loader.load("a")).toBe("ok");
  });

  it("drops the oldest answers beyond the entry cap", async () => {
    const loader = createCachedLoader(async (key: string) => key, { maxEntries: 2 });
    await loader.load("a");
    await loader.load("b");
    await loader.load("c");
    expect(loader.peek("a")).toBeUndefined();
    expect(loader.peek("b")).toEqual({ value: "b" });
    expect(loader.peek("c")).toEqual({ value: "c" });
  });
});
