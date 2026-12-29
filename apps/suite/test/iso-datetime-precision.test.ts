// AUTHORED-BY Claude Opus 5.5
// zod 4.6 requires seconds in a zoned ISO datetime (RFC 3339); zod 4.4 did not. Every
// stored suite timestamp below is written by `Date#toISOString`, which always carries
// seconds, so these schemas take the stricter grammar: a minute-precision value drops the
// entry it belongs to, exactly like any other malformed stored value.
import { describe, expect, it } from "vitest";
import { drivePreferencesSchema as modelPrefs } from "../src/apps/drive/lib/model/prefs.js";
import { drivePreferencesSchema as statePrefs } from "../src/apps/drive/state/prefs.js";
import { parseOutbox } from "../src/shell/lib/outbox.js";
import { parseRecentItems } from "../src/shell/lib/recent-items.js";

const SECONDS = ["2026-11-01T12:00:00.000Z", "2026-11-01T12:00:00Z", "2026-11-01T13:00:00+01:00"];
const MINUTES = ["2026-11-01T12:00Z", "2026-11-01T13:00+01:00", "2026-11-01T12:00"];

describe("Drive opened-shared timestamps", () => {
  const entry = (at: string) => ({
    url: "https://pod.example/shared/",
    openedAt: at,
    modified: at,
  });
  it.each(SECONDS)("accepts %s", (at) => {
    expect(modelPrefs.safeParse({ openedShared: [entry(at)] }).success).toBe(true);
    expect(statePrefs.safeParse({ openedShared: [entry(at)] }).success).toBe(true);
  });
  it.each(MINUTES)("refuses %s", (at) => {
    expect(modelPrefs.safeParse({ openedShared: [entry(at)] }).success).toBe(false);
    expect(statePrefs.safeParse({ openedShared: [entry(at)] }).success).toBe(false);
  });
});

describe("Recent items", () => {
  const raw = (viewedAt: string) => JSON.stringify([{ title: "Drive", href: "/drive", viewedAt }]);
  it.each(SECONDS)("keeps an item viewed at %s", (at) => {
    expect(parseRecentItems(raw(at))).toHaveLength(1);
  });
  it.each(MINUTES)("drops an item viewed at %s", (at) => {
    expect(parseRecentItems(raw(at))).toEqual([]);
  });
});

describe("Outbox", () => {
  const raw = (queuedAt: string) =>
    JSON.stringify({
      pending: [{ id: "a", label: "Rename", where: "Drive", queuedAt, state: "pending" }],
      conflicts: [],
    });
  it.each(SECONDS)("keeps an item queued at %s", (at) => {
    expect(parseOutbox(raw(at)).pending).toHaveLength(1);
  });
  it.each(MINUTES)("drops an item queued at %s", (at) => {
    expect(parseOutbox(raw(at)).pending).toEqual([]);
  });
});
