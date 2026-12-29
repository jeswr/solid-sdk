// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { formatTime, inputLocale, readerLocale } from "../../src/apps/tasks/lib/format/locale";

afterEach(() => vi.restoreAllMocks());

it("follows the reader's own format rather than a fixed one", () => {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    locale: "de-DE",
  } as Intl.ResolvedDateTimeFormatOptions);
  expect(readerLocale()).toBe("de-DE");
  expect(formatTime(new Date(2026, 10, 2, 17))).toBe("17:00");
});
it("shows times as the reader writes them", () => {
  const five = new Date(2026, 10, 2, 17);
  expect(formatTime(five, "en-GB")).toBe("17:00");
  expect(formatTime(five, "en-US")).toMatch(/^5:00\sPM$/);
});
it("reads typed dates month first only for American readers", () => {
  expect(inputLocale("en-US")).toBe("en-US");
  expect(inputLocale("en-GB")).toBe("en-GB");
  expect(inputLocale("fr-FR")).toBe("en-GB");
});
