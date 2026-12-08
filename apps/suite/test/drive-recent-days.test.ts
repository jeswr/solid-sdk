// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it } from "vitest";
import { ActivityError, groupRecentByDay } from "../src/apps/drive/lib/activity";

// Wednesday 2 December 2026, 10:00 UTC.
const NOW = new Date("2026-12-02T10:00:00Z");
const at = (iso: string, name = iso) => ({ name, modified: new Date(iso) });

describe("Recent day groups (04-drive §2.3)", () => {
  it("heads rows Today, Yesterday, Earlier this week and Earlier", () => {
    const items = [
      at("2026-12-02T09:59:00Z", "today"),
      at("2026-12-02T00:00:00Z", "midnight"),
      at("2026-12-01T23:59:59Z", "yesterday"),
      at("2026-11-30T08:00:00Z", "monday"),
      at("2026-11-29T23:00:00Z", "sunday"),
      at("2020-01-01T00:00:00Z", "old"),
    ];
    expect(
      groupRecentByDay(items, NOW, "UTC").map(({ label, items }) => [
        label,
        items.map((item) => item.name),
      ]),
    ).toEqual([
      ["Today", ["today", "midnight"]],
      ["Yesterday", ["yesterday"]],
      ["Earlier this week", ["monday"]],
      ["Earlier", ["sunday", "old"]],
    ]);
  });

  it("uses the viewer's calendar day, not UTC", () => {
    // 23:30 UTC on 1 December is already 2 December in Auckland and still 1 December in UTC.
    const item = at("2026-12-01T23:30:00Z");
    const late = new Date("2026-12-02T01:00:00Z");
    expect(groupRecentByDay([item], late, "Pacific/Auckland")[0]?.label).toBe("Today");
    expect(groupRecentByDay([item], late, "UTC")[0]?.label).toBe("Yesterday");
  });

  it("starts the week on Monday and leaves empty sections out", () => {
    // On a Monday nothing is "Earlier this week": Sunday is yesterday, Saturday is earlier.
    const monday = new Date("2026-11-30T12:00:00Z");
    expect(
      groupRecentByDay([at("2026-11-29T12:00:00Z"), at("2026-11-28T12:00:00Z")], monday, "UTC").map(
        ({ label }) => label,
      ),
    ).toEqual(["Yesterday", "Earlier"]);
    // On a Sunday the week reaches back to the Monday before.
    const sunday = new Date("2026-12-06T12:00:00Z");
    expect(
      groupRecentByDay([at("2026-11-30T00:00:00Z"), at("2026-11-29T23:59:00Z")], sunday, "UTC").map(
        ({ label }) => label,
      ),
    ).toEqual(["Earlier this week", "Earlier"]);
    expect(groupRecentByDay([], NOW, "UTC")).toEqual([]);
  });

  it("keeps the given order inside a section and files unusable times under Earlier", () => {
    const items: { name: string; modified?: Date }[] = [
      { name: "none" },
      { name: "invalid", modified: new Date(Number.NaN) },
      { name: "before-1970", modified: new Date(-1) },
      { name: "far-future", modified: new Date(8.64e15) },
      at("2026-12-03T10:00:00Z", "clock-ahead"),
      at("2026-12-02T01:00:00Z", "today"),
    ];
    expect(
      groupRecentByDay(items, NOW, "UTC").map(({ label, items }) => [
        label,
        items.map((item) => item.name),
      ]),
    ).toEqual([
      ["Today", ["clock-ahead", "today"]],
      ["Earlier", ["none", "invalid", "before-1970", "far-future"]],
    ]);
  });

  it("rejects an unusable clock or time zone", () => {
    expect(() => groupRecentByDay([], new Date(Number.NaN), "UTC")).toThrow(ActivityError);
    expect(() => groupRecentByDay([], NOW, "Not/AZone")).toThrow(ActivityError);
  });
});
