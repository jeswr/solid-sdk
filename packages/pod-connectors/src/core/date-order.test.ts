// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { dateIn, dateOrderWarning, fileOrder, readsTwoWays, shownOrder } from "./date-order.js";

const date = (first: number, second: number) => ({ first, second, year: 2026 });

describe("the order of a file's dates", () => {
  it("is what any one date shows, and nothing when they disagree or are silent", () => {
    expect(fileOrder([date(3, 4), date(3, 13)])).toBe("month-first");
    expect(fileOrder([date(3, 4), date(13, 3), date(14, 3)])).toBe("day-first");
    expect(fileOrder([date(3, 13), date(13, 3)])).toBeUndefined();
    expect(fileOrder([date(3, 4)])).toBeUndefined();
    expect(shownOrder(date(13, 13))).toBeUndefined();
  });
  it("matters only for a date that is two different days", () => {
    expect(readsTwoWays(date(3, 4))).toBe(true);
    expect(readsTwoWays(date(4, 4))).toBe(false);
    expect(readsTwoWays(date(13, 4))).toBe(false);
    expect(readsTwoWays(date(4, 13))).toBe(false);
    expect(dateIn(date(31, 2), "day-first")).toBeUndefined();
  });
  it("is explained with one of the person's own dates", () => {
    expect(dateOrderWarning("3/4/2026", date(3, 4), "month-first")).toBe(
      "The dates in this file can be read two ways. We read 3/4/2026 as 4 March 2026. If that is wrong, add a file that covers a longer time.",
    );
  });
});
