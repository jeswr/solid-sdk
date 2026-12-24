// AUTHORED-BY Claude Opus 5.6
/** The clock and language chosen in Settings reach the dates each app writes, after it has loaded. */
import { afterEach, expect, it } from "vitest";
import { moment } from "../src/apps/events/lib/format";
import { timeOfDay } from "../src/apps/journal/lib/entries";
import { time } from "../src/apps/places/lib/format";
import { longDay } from "../src/apps/recipes/lib/recipes";
import { formatTime, inputLocale } from "../src/apps/tasks/lib/format/locale";
import { shortDay } from "../src/apps/trips/lib/when";
import { longDate } from "../src/apps/wallet/lib/dates";
import { setDateLocale } from "../src/lib/dates";

afterEach(() => setDateLocale(undefined));

const at = new Date(2026, 11, 24, 17, 5);

it.each([
  ["Tasks", () => formatTime(at)],
  ["Places", () => time(at)],
  ["Journal", () => timeOfDay(at)],
  ["Events", () => moment(at, at)],
])("%s uses the 12 or 24-hour clock from Settings", (_app, write) => {
  setDateLocale("en-GB-u-hc-h23");
  expect(write()).toContain("17:05");
  setDateLocale("en-US-u-hc-h12");
  expect(write()).toMatch(/\b0?5:05\sPM/);
});

it.each([
  ["Trips", () => shortDay("2026-12-24"), /déc/],
  ["Recipes", () => longDay("2026-12-24"), /décembre/],
  ["Wallet", () => longDate(at), /décembre/],
])("%s uses the language from Settings", (_app, write, french) => {
  expect(write()).not.toMatch(french);
  setDateLocale("fr-FR");
  expect(write()).toMatch(french);
});

it("reads a typed 3/11 the American way whichever clock is chosen", () => {
  setDateLocale("en-US-u-hc-h23");
  expect(inputLocale()).toBe("en-US");
  setDateLocale("en-GB-u-hc-h12");
  expect(inputLocale()).toBe("en-GB");
});
