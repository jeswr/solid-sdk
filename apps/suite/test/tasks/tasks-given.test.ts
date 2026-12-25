// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { rebaseKeepText, takenAsWritten } from "../../src/apps/tasks/lib/compose/draft";
import { givenTask } from "../../src/apps/tasks/lib/compose/given";
import { parseQuickAdd } from "../../src/apps/tasks/lib/compose/quick-add";

const ctx = {
  now: new Date("2026-12-25T09:00:00Z"),
  tz: "Europe/London",
  projects: [],
  labels: [],
};
const given = (search: string) => givenTask(new URLSearchParams(search));

describe("words an address brings for a new task", () => {
  it("takes a title and a description as plain text", () => {
    expect(given("create=task")).toBeUndefined();
    expect(given("title=%20&description=%0A")).toBeUndefined();
    expect(given("title=Boiler%0Aquote%00%20%20due&description=a%0D%0Ab%00")).toEqual({
      title: "Boiler quote due",
      description: "a\nb",
    });
    expect(given("description=Only")).toEqual({ title: "", description: "Only" });
  });
  it("cuts what is too long, never through a character", () => {
    const long = given(`title=${"a".repeat(499)}😀b&description=${"d".repeat(20_000)}`);
    expect(long?.title).toBe("a".repeat(499));
    expect(long?.description).toHaveLength(10_000);
  });
  it("reads no date, label or priority from the title, only from what is typed into it", () => {
    const title = "Meet tomorrow or friday #work p1 !!2";
    const literal = takenAsWritten(title, ctx);
    const parsed = parseQuickAdd(title, { ...ctx, keepText: literal });
    expect(parsed).toMatchObject({ title, priority: 4, labels: [], chips: [] });
    expect(parsed.due).toBeUndefined();
    const named = `Ann: ${title}`;
    const edited = `${named} @home`;
    const kept = rebaseKeepText(named, edited, rebaseKeepText(title, named, literal, ctx), ctx);
    const again = parseQuickAdd(edited, { ...ctx, keepText: kept });
    expect(again.due).toBeUndefined();
    expect(again.priority).toBe(4);
    expect(again.chips.map(({ kind }) => kind)).toEqual(["label"]);
  });
  it("takes a title as it is when its dates can't be read", () => {
    expect(takenAsWritten("Call this week next Sunday", ctx)).toEqual(new Set());
  });
  it("leaves the date that Today gives a new task", () => {
    const due = { date: new Date("2026-12-25T00:00:00Z"), allDay: "2026-12-25" };
    const today = { ...ctx, defaults: { due } };
    const keepText = takenAsWritten("Boiler quote", today);
    expect(parseQuickAdd("Boiler quote", { ...today, keepText }).due).toEqual(due);
  });
});
