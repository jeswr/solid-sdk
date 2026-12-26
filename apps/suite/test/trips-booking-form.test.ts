// AUTHORED-BY Claude Opus 5.6
import type { ReservationInput, ReservationKind } from "@jeswr/solid-trips";
import { describe, expect, it, vi } from "vitest";
import {
  type BookingDraft,
  bookingOf,
  draftOf,
  endpoint,
  KEPT,
  likelyZone,
  newDraft,
  readEndpoint,
  zoneCity,
} from "../src/apps/trips/lib/booking-form";

vi.mock("../src/apps/calendar/state/time-zone", () => ({ localZone: () => "Europe/London" }));

const trip = { startDate: "2027-01-08", endDate: "2027-01-11", destination: "Lisbon, Portugal" };
const ghent = { ...trip, destination: "Ghent" };
const elsewhere = { ...trip, destination: undefined };
const draft = (kind: ReservationKind, more: Partial<BookingDraft> = {}): BookingDraft => ({
  ...newDraft(kind, trip),
  ...more,
});
const saved = (
  value: BookingDraft,
  on: typeof elsewhere | typeof trip = trip,
  was?: ReservationInput,
) => {
  const result = bookingOf(value, on, was);
  if ("error" in result) throw new Error(result.error);
  return result.booking;
};
const problem = (value: BookingDraft) => {
  const result = bookingOf(value, trip);
  return "error" in result ? result.error : undefined;
};

describe("places at the ends of a journey", () => {
  it("shows and reads an airport with its code", () => {
    expect(endpoint("Heathrow", "LHR")).toBe("Heathrow (LHR)");
    expect(endpoint(undefined, "LHR")).toMatch(/Heathrow.* \(LHR\)$/);
    expect(endpoint(undefined, "QQQ")).toBe("(QQQ)");
    expect(endpoint("Leeds", undefined)).toBe("Leeds");
    expect(endpoint(undefined, undefined)).toBe("");
    expect(readEndpoint("Heathrow (lhr)", true)).toEqual({ name: "Heathrow", code: "LHR" });
    expect(readEndpoint("(LHR)", true).name).toMatch(/Heathrow/);
    expect(readEndpoint("(QQQ)", true)).toEqual({ code: "QQQ" });
    expect(readEndpoint("  ", true)).toEqual({});
  });
  it("only guesses a code for a flight, and only when it is clear", () => {
    expect(readEndpoint("Lisbon", true)).toEqual({ name: "Lisbon", code: "LIS" });
    expect(readEndpoint("London", true)).toEqual({ name: "London" });
    expect(readEndpoint("lis", true)).toMatchObject({ code: "LIS" });
    expect(readEndpoint("QQQ", true)).toEqual({ code: "QQQ" });
    expect(readEndpoint("Ayr", true)).toEqual({ name: "Ayr" });
    expect(readEndpoint("Goa", true).code).not.toBe("GOA");
    expect(readEndpoint("York", false)).toEqual({ name: "York" });
  });
});

describe("the likely time zone", () => {
  const zone = (
    value: BookingDraft,
    end: "start" | "end",
    on: typeof elsewhere | typeof trip = trip,
  ) => likelyZone(value, end, on);
  it("follows the airport at each end, else home on the way out and back", () => {
    const flight = draft("FlightReservation", { text: { from: "LIS", to: "New York JFK (JFK)" } });
    expect(zone(flight, "start")).toBe("Europe/Lisbon");
    expect(zone(flight, "end")).toBe("America/New_York");
    const blank = draft("FlightReservation");
    expect([zone(blank, "start", ghent), zone(blank, "end", ghent)]).toEqual([
      "Europe/London",
      "Europe/Brussels",
    ]);
    const back = { ...blank, startDay: "2027-01-11" };
    expect([zone(back, "start", ghent), zone(back, "end", ghent)]).toEqual([
      "Europe/Brussels",
      "Europe/London",
    ]);
    expect(zone(back, "start", elsewhere)).toBe("Europe/London");
  });
  it("follows the address of a stay or a table, else the destination", () => {
    expect(
      zone(draft("LodgingReservation", { text: { address: "1 Rue X, Paris" } }), "start"),
    ).toBe("Europe/Paris");
    expect(zone(draft("EventReservation", { text: { location: "Tokyo" } }), "start")).toBe(
      "Asia/Tokyo",
    );
    expect(zone(draft("EventReservation"), "start")).toBe("Europe/Lisbon");
    expect(zone(draft("EventReservation"), "start", elsewhere)).toBe("Europe/London");
  });
  it("takes a hire car's zone from where it is picked up or returned", () => {
    const hire = (text: BookingDraft["text"]) => draft("RentalCarReservation", { text });
    expect(zone(hire({ from: "Paris", to: "Tokyo" }), "end")).toBe("Asia/Tokyo");
    expect(zone(hire({ from: "Paris" }), "end")).toBe("Europe/Paris");
    expect(zone(hire({ to: "Tokyo" }), "start")).toBe("Asia/Tokyo");
    expect(zone(hire({}), "start")).toBe("Europe/Lisbon");
    expect(zone(hire({}), "start", elsewhere)).toBe("Europe/London");
  });
  it("names a zone by its city", () => {
    expect(zoneCity("America/New_York")).toBe("New York");
    expect(zoneCity("UTC")).toBe("UTC");
  });
});

describe("a filled-in form", () => {
  it("starts with the usual hours of a stay, and nothing for a journey", () => {
    expect(newDraft("LodgingReservation", trip)).toMatchObject({
      startTime: "15:00",
      endDay: "2027-01-11",
      endTime: "11:00",
    });
    expect(newDraft("FlightReservation", trip, "2027-01-09")).toMatchObject({
      startDay: "2027-01-09",
      endDay: "2027-01-09",
      startTime: "",
    });
    expect(newDraft("RentalCarReservation", trip, "2027-02-01").endDay).toBe("2027-02-01");
  });
  it("stores each time with the offset of its own place and date", () => {
    expect(
      saved(
        draft("FlightReservation", {
          text: { from: "LHR", to: "Ghent", number: " EX 1 ", title: " " },
          startTime: "09:30",
          endTime: "11:45",
        }),
      ),
    ).toMatchObject({
      fromCode: "LHR",
      to: "Ghent",
      number: "EX 1",
      title: undefined,
      start: "2027-01-08T09:30:00+00:00",
      end: "2027-01-08T11:45:00+01:00",
      status: "http://schema.org/ReservationConfirmed",
    });
    const summer = draft("FoodEstablishmentReservation", {
      startDay: "2027-07-08",
      startTime: "19:00",
    });
    expect(saved(summer)).toMatchObject({ start: "2027-07-08T19:00:00+01:00", end: undefined });
  });
  it("uses the zone someone picks: one for a stay, one for each end of a journey", () => {
    const stay = draft("LodgingReservation", { startZone: "Asia/Tokyo", endZone: "UTC" });
    expect(saved(stay)).toMatchObject({
      start: "2027-01-08T15:00:00+09:00",
      end: "2027-01-11T11:00:00+09:00",
    });
    const flight = draft("FlightReservation", {
      startTime: "09:00",
      endTime: "18:00",
      startZone: "",
      endZone: "Asia/Tokyo",
    });
    expect(saved(flight)).toMatchObject({
      start: "2027-01-08T09:00:00",
      end: "2027-01-08T18:00:00+09:00",
    });
  });
  it("leaves out an end day that is only a default", () => {
    expect(saved(draft("FlightReservation", { startTime: "09:30" })).end).toBeUndefined();
    expect(saved(draft("FlightReservation")).end).toBeUndefined();
    expect(saved(draft("FlightReservation", { endDay: "2027-01-09" })).end).toBe("2027-01-09");
    expect(saved(draft("RentalCarReservation", { startTime: "09:30" })).end).toBe("2027-01-11");
    expect(
      saved(draft("RentalCarReservation", { startTime: "09:30", endDay: "2027-01-08" })).end,
    ).toBeUndefined();
    expect(saved(draft("EventReservation", { endDay: "" })).end).toBeUndefined();
  });
  it("explains a missing date, a wrong one and an end before the start", () => {
    expect(problem(draft("FlightReservation", { startDay: "" }))).toBe(
      "Choose the date for “Departs”.",
    );
    expect(problem(draft("FlightReservation", { startDay: "20270-01-01" }))).toBe(
      "Check the dates and times.",
    );
    expect(problem(draft("LodgingReservation", { endDay: "20270-01-01" }))).toBe(
      "Check the dates and times.",
    );
    expect(problem(draft("LodgingReservation", { endDay: "2027-01-07" }))).toBe(
      "“Check out” must be after “Check in”.",
    );
    const hours = { startTime: "12:00", endTime: "09:00" };
    expect(problem(draft("EventReservation", hours))).toContain("must be after");
    expect(problem(draft("EventReservation", { ...hours, startZone: "" }))).toContain(
      "must be after",
    );
    expect(problem(draft("LodgingReservation", { endDay: "2027-01-07", endTime: "" }))).toContain(
      "must be after",
    );
    // Without zones, a flight across the date line can land "before" it leaves.
    expect(
      problem(draft("FlightReservation", { ...hours, startZone: "", endZone: "" })),
    ).toBeUndefined();
  });
});

describe("editing a booking", () => {
  // "1.234" was read back as a question, "Is this 1234 or 1.234?", at every other change.
  it("leaves a stored price alone until someone changes it", () => {
    for (const [price, currency] of [
      [1.234, "KWD"],
      [48.505, "EUR"],
    ] as const) {
      const stored: ReservationInput = {
        kind: "EventReservation",
        title: "Opera",
        price,
        currency,
      };
      const form = { ...draftOf(stored, trip), notes: "Row 3" };
      expect(bookingOf(form, trip, stored)).toMatchObject({
        booking: { price, currency, notes: "Row 3" },
      });
      expect(bookingOf({ ...form, currency: "USD" }, trip, stored)).toHaveProperty("error");
    }
  });
  const flight: ReservationInput = {
    kind: "FlightReservation",
    number: "EX 1",
    from: "Heathrow",
    fromCode: "LHR",
    toCode: "LIS",
    start: "2027-01-08T09:30:15Z",
    end: "2027-01-08T12:15:00+00:00",
    status: "http://schema.org/ReservationPending",
    fromAddress: "Longford",
  };
  it("changes nothing that was not touched", () => {
    const form = draftOf(flight, trip);
    expect(form).toMatchObject({
      text: { from: "Heathrow (LHR)", number: "EX 1" },
      startTime: "09:30",
      startZone: undefined,
    });
    expect(saved(form, trip, flight)).toMatchObject({
      status: flight.status,
      fromAddress: "Longford",
      end: flight.end,
    });
  });
  it("keeps an offset that is not the place's own, until the zone is chosen", () => {
    const odd = { ...flight, start: "2027-01-08T09:30:15+05:00" };
    const form = draftOf(odd, trip);
    expect(form.startZone).toBe(KEPT);
    expect(saved(form, trip, odd).start).toBe(odd.start);
    expect(saved({ ...form, startTime: "10:00" }, trip, odd).start).toBe(
      "2027-01-08T10:00:00+05:00",
    );
    expect(saved({ ...form, startTime: "10:00" }, trip).start).toBe("2027-01-08T10:00:00");
    const stay = { kind: "LodgingReservation" as const, start: "2027-01-08", end: odd.start };
    expect(draftOf({ ...stay, end: "2027-01-11T11:00:00+05:00" }, trip)).toMatchObject({
      startTime: "",
      startZone: KEPT,
    });
  });
  it("offers the likely zone for an import that names none, and asks nothing of a saved one", () => {
    const local = { ...flight, start: "2027-01-08T09:30:00", end: undefined };
    expect(draftOf(local, trip).startZone).toBe("");
    expect(draftOf(local, trip, true).startZone).toBeUndefined();
  });
  it("fills in days for a stay without any dates", () => {
    expect(draftOf({ kind: "LodgingReservation", title: "Casa" }, trip)).toMatchObject({
      startDay: "2027-01-08",
      endDay: "2027-01-11",
      endTime: "",
    });
    expect(draftOf({ kind: "LodgingReservation", start: "2027-01-09" }, trip).endDay).toBe(
      "2027-01-09",
    );
  });
});

describe("what a booking costs, notes and plans without a date", () => {
  it("keeps a price with its currency, and notes", () => {
    const value = draft("EventReservation", {
      startTime: "",
      price: "1,234.50",
      currency: "GBP",
      notes: " Bring the tickets ",
    });
    expect(saved(value)).toMatchObject({
      price: 1234.5,
      currency: "GBP",
      notes: "Bring the tickets",
    });
    const none = saved(draft("EventReservation", { price: " ", currency: "GBP" }));
    expect([none.price, none.currency, none.notes]).toEqual([undefined, undefined, undefined]);
    expect(draftOf(saved(value), trip)).toMatchObject({ price: "1234.5", currency: "GBP" });
    expect(draftOf(none, trip, false, "CHF").currency).toBe("CHF");
  });
  it("asks about an amount that can't be read or can be read two ways, and rounds nothing", () => {
    const cost = (price: string, currency = "EUR") => {
      const result = bookingOf(draft("EventReservation", { price, currency }), trip);
      return "error" in result ? [result.field, result.error] : result.booking.price;
    };
    expect(cost("cheap")).toEqual(["price", "Enter the cost as an amount, such as €48.50."]);
    expect(cost("-5")).toEqual(["price", expect.stringContaining("such as")]);
    expect(cost("1,234")).toEqual(["price", expect.stringContaining("Is this 1234 or 1.23")]);
    expect(cost("5.255")).toEqual(["price", expect.any(String)]);
    expect(cost("12.5", "JPY")).toEqual(["price", expect.any(String)]);
    expect(cost("€12,50")).toBe(12.5);
  });
  it("saves something that has no date yet, and gives it one later", () => {
    const idea = saved(
      draft("EventReservation", {
        undated: true,
        text: { title: "Tile museum" },
        endTime: "18:00",
      }),
    );
    expect(idea).toMatchObject({ title: "Tile museum" });
    expect([idea.start, idea.end, idea.status]).toEqual([undefined, undefined, undefined]);
    const again = draftOf(idea, trip);
    expect(again).toMatchObject({ undated: true, startDay: trip.startDate });
    expect(saved({ ...again, undated: false }, trip, idea)).toMatchObject({
      start: trip.startDate,
      status: "http://schema.org/ReservationConfirmed",
    });
    // One that is read from a confirmation is about to get its date.
    expect(draftOf(idea, trip, true).undated).toBe(false);
  });
});
it("keeps the tickets of a booking, and takes off those that were removed", () => {
  const dates = { startDate: "2027-01-08", endDate: "2027-01-11" };
  const tickets = [{ name: "Seat", url: "https://pod.example/trips/tickets/a.pdf" }];
  const original = { kind: "EventReservation" as const, title: "Concert", tickets };
  const draft = draftOf(original, dates);
  expect(bookingOf(draft, dates, original)).toMatchObject({ booking: { tickets } });
  const without = bookingOf({ ...draft, tickets: [] }, dates, original);
  expect("booking" in without && without.booking.tickets).toBeUndefined();
});
