// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { formatAge } from "../src/apps/sheets/lib/age";

it("says how long ago for a week, then gives the date", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const ago = (seconds: number) => formatAge(new Date(now - seconds * 1000), now);
  expect(ago(20)).toBe("Just now");
  expect(ago(5 * 60)).toBe("5 minutes ago");
  expect(ago(3 * 3600)).toBe("3 hours ago");
  expect(ago(86_400)).toBe("yesterday");
  expect(ago(7 * 86_400)).toBe("7 days ago");
  expect(ago(8 * 86_400)).toMatch(/2026/);
  expect(ago(8 * 86_400)).not.toMatch(/ago|:/);
});
