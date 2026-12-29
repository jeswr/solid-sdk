// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDue } from "../../src/apps/tasks/lib/format/due";
import { formatLocal } from "../../src/apps/tasks/lib/format/locale";
import { projectCounts } from "../../src/apps/tasks/lib/views/counts";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("dates in a long list", () => {
  const options = { day: "numeric", month: "short", year: "numeric" } as const;
  it("reads as the browser's own formatting does, whatever the date", () => {
    // Either side of the clock changes, a leap day, and a year below 100.
    const early = new Date(2000, 0, 5);
    early.setFullYear(50);
    for (const date of [
      new Date(2026, 2, 29, 1, 30),
      new Date(2026, 9, 25, 1, 30),
      new Date(2028, 1, 29, 23, 59),
      early,
    ])
      for (const locale of ["en-GB", "en-US", "de-DE", "en-GB-u-hc-h12"]) {
        expect(formatLocal(date, locale, options)).toBe(date.toLocaleDateString(locale, options));
        expect(formatLocal(date, locale, { timeStyle: "short" })).toBe(
          date.toLocaleTimeString(locale, { timeStyle: "short" }),
        );
      }
    expect(formatLocal(new Date(Number.NaN), "en-GB", options)).toBe("Invalid Date");
  });
  it("builds a formatter once, not once for every task", () => {
    let built = 0;
    const Native = Intl.DateTimeFormat;
    vi.stubGlobal("Intl", {
      DateTimeFormat: class extends Native {
        constructor(locales?: string, options?: Intl.DateTimeFormatOptions) {
          super(locales, options);
          built += 1;
        }
      },
    });
    const native = vi.spyOn(Date.prototype, "toLocaleDateString");
    const now = new Date(2026, 0, 1);
    for (let day = 0; day < 300; day += 1)
      formatDue({ due: new Date(2026, 0, 1 + day, 9), allDay: undefined }, now, "fr-CA");
    expect(built).toBeGreaterThan(0);
    // The time, the weekday, and the day and month.
    expect(built + native.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe("projectCounts", () => {
  const view = (projectUrl: string, state: TaskView["state"]) =>
    ({ projectUrl, state }) as unknown as TaskView;
  it("counts every project in one pass over the tasks", () => {
    let passes = 0;
    const views = [view("a", "open"), view("a", "closed"), view("b", "open"), view("a", "open")];
    const read = views[Symbol.iterator].bind(views);
    views[Symbol.iterator] = () => {
      passes += 1;
      return read();
    };
    expect(projectCounts(views, "a")).toEqual({ open: 2, closed: 1 });
    expect(projectCounts(views, "b")).toEqual({ open: 1, closed: 0 });
    expect(projectCounts(views, "missing")).toEqual({ open: 0, closed: 0 });
    expect(passes).toBe(1);
  });
});
