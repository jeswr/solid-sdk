// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { parseQuickAdd as compose } from "@/apps/tasks/lib/compose/quick-add";
import { parseQuickAdd } from "@/apps/tasks/lib/quickadd";
import { boundDates, phraseWindow } from "@/apps/tasks/lib/quickadd/bound";

const now = new Date("2026-12-24T10:00:00Z");
const ctx = { now, tz: "Europe/London", projects: [], labels: [] };
const plain = { now, tz: "Europe/London" };

describe("text that used to stall the date parser", () => {
  // Fourteen of the first took 12 seconds, and each one more took four times as long.
  it.each([
    "a couple days ",
    "a  couple  of  days  ",
    "2 days ",
    "one day and ",
    "1h",
    "!1 ",
    "! 3 days ",
    "!",
    "1234567890",
    "Monday ",
    "! 9am on Monday ",
  ])("reads repeated %j quickly", (words) => {
    compose("Pay rent friday 5pm p2", ctx);
    const started = performance.now();
    for (const length of [100, 400, 1000])
      compose(words.repeat(Math.ceil(length / words.length)), ctx);
    // Generous for a busy machine: unbounded, one of these took seconds to forever.
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("still finds a date after a repeated run", () => {
    const text = `${"a couple days ".repeat(12)}Friday 5pm`;
    expect(parseQuickAdd(text, plain).due).toMatchObject({ dateTime: "2026-12-25T17:00:00.000Z" });
  });

  it("still finds a date after a very long word", () => {
    expect(parseQuickAdd(`${"1".repeat(400)} tomorrow`, plain).due).toEqual({
      kind: "date",
      date: "2026-12-25",
    });
  });
});

describe("dates people write", () => {
  it.each([
    "in a couple of weeks",
    "in 1 year 2 months 3 weeks 4 days 5 hours 6 minutes 7 seconds",
    "in 2 days, 3 hours and 5 minutes",
    "in a few days",
  ])("leaves %s to the date parser", (text) => {
    expect(boundDates(`Water the plants ${text}`)).toBe(`Water the plants ${text}`);
    expect(parseQuickAdd(`Water the plants ${text}`, plain).due).toBeDefined();
  });

  it("keeps offsets when it hides a run", () => {
    const text = `before ${"2 days ".repeat(12)}after`;
    const bounded = boundDates(text);
    expect(bounded).toHaveLength(text.length);
    expect(bounded.startsWith("before \u0000")).toBe(true);
    expect(bounded.endsWith("\u0000 after")).toBe(true);
  });

  it("reads a reminder that long text follows", () => {
    const result = compose(
      `Call Sam tomorrow 5pm !1 hour before ${"and then more ".repeat(40)}`,
      ctx,
    );
    expect(result.reminders).toEqual([{ offset: "-PT1H" }]);
    const later = compose(
      `Call Sam tomorrow 5pm !9am tomorrow ${"and then more ".repeat(40)}`,
      ctx,
    );
    expect(later.reminders).toHaveLength(1);
  });

  it("cuts a phrase window between words", () => {
    expect(phraseWindow("short")).toBe("short");
    expect(phraseWindow("word ".repeat(100).replace(/ /g, "s "))).toMatch(/words $/);
  });
});
