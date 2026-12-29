// AUTHORED-BY Claude Opus 5.6
import type { Reservation } from "@jeswr/solid-trips";
import { expect, it, vi } from "vitest";
import { currencies, decimals, likelyCurrency, money, tripCost } from "../src/apps/trips/lib/cost";
import { directionsTo, meetingPoint } from "../src/apps/trips/lib/directions";

const item = (more: Partial<Reservation>): Reservation => ({
  id: "a",
  kind: "EventReservation",
  ...more,
});

it("writes an amount with its own currency, and no empty decimals", () => {
  expect(money(48.5, "EUR", "en-GB")).toBe("€48.50");
  expect(money(48, "GBP", "en-GB")).toBe("£48");
  expect([decimals("EUR"), decimals("JPY")]).toEqual([2, 0]);
});
it("adds up each currency by itself, without cancelled bookings", () => {
  const bookings = [
    item({ price: 9, currency: "USD" }),
    item({ price: 0.1, currency: "EUR" }),
    item({ price: 0.2, currency: "EUR" }),
    item({ price: 5, currency: "CHF" }),
    item({ price: 99, currency: "EUR", status: "http://schema.org/ReservationCancelled" }),
    item({ price: 7 }),
    item({}),
  ];
  expect(tripCost(bookings)).toEqual({
    totals: [
      { currency: "EUR", price: 0.3 },
      { currency: "CHF", price: 5 },
      { currency: "USD", price: 9 },
    ],
    priced: 4,
    counted: 6,
  });
});
it("starts a new booking in the trip's currency, or else in the person's own", () => {
  expect(likelyCurrency([item({ price: 9, currency: "USD" })], "en-GB")).toBe("USD");
  expect(likelyCurrency([], "en-GB")).toBe("GBP");
  expect(likelyCurrency([], "zh-Hans-CN")).toBe("CNY");
  expect(likelyCurrency([], "fr-BE")).toBe("EUR");
  expect(likelyCurrency([], "eo")).toBe("EUR");
  expect(likelyCurrency([])).toMatch(/^[A-Z]{3}$/);
  vi.stubGlobal("navigator", undefined);
  expect(likelyCurrency([])).toBe("EUR");
  vi.unstubAllGlobals();
});
it("offers the likely currencies first, each by name, and every other one once", () => {
  const { likely, others } = currencies("XTS", "en-GB");
  expect(likely[0]?.code).toBe("XTS");
  expect(likely).toContainEqual({ code: "EUR", label: "EUR (Euro)" });
  expect(others).toContainEqual({ code: "ISK", label: "ISK (Icelandic Króna)" });
  const codes = [...likely, ...others].map(({ code }) => code);
  expect(new Set(codes).size).toBe(codes.length);
  expect(currencies("QQQ", "en-GB").likely[0]).toEqual({ code: "QQQ", label: "QQQ" });
});
it("asks the way to the venue, or to where a journey begins, with nothing else", () => {
  expect(meetingPoint(item({ location: "Hall", address: "1 Rua" }))).toBe("Hall, 1 Rua");
  const train = item({
    kind: "TrainReservation",
    from: "Gent",
    fromAddress: "Plein 1",
    to: "Porto",
  });
  expect(meetingPoint(train)).toBe("Gent, Plein 1");
  expect(meetingPoint(item({ kind: "FlightReservation", fromCode: "LHR" }))).toBe("LHR");
  expect(meetingPoint(item({}))).toBeUndefined();
  expect(directionsTo("Hall & Co, 1 Rua").map(({ href }) => href)).toEqual([
    "https://www.openstreetmap.org/directions?to=Hall%20%26%20Co%2C%201%20Rua",
    "https://www.google.com/maps/dir/?api=1&destination=Hall%20%26%20Co%2C%201%20Rua",
    "https://maps.apple.com/?daddr=Hall%20%26%20Co%2C%201%20Rua",
  ]);
});
