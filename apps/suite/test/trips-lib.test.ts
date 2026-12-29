// AUTHORED-BY Claude Opus 5.6
import type { Reservation, Trip } from "@jeswr/solid-trips";
import { tripDays } from "@jeswr/solid-trips";
import { describe, expect, it } from "vitest";
import {
  bookingHref,
  findTrip,
  readView,
  tripFor,
  tripHolding,
  tripHref,
  tripsIn,
  viewHref,
} from "../src/apps/trips/lib/address";
import { bookingEntry, tripEntries } from "../src/apps/trips/lib/calendar-entries";
import {
  changesClocks,
  clock,
  countdown,
  daysLater,
  duration,
  instant,
  localDay,
  longDay,
  nights,
  shortDay,
  upcoming,
} from "../src/apps/trips/lib/when";

const trip = (
  name: string,
  startDate: string,
  endDate: string,
  more: Partial<Trip> = {},
): Trip => ({
  id: `https://pod.example/trips/${name}.ttl#it`,
  name,
  startDate,
  endDate,
  reservations: [],
  ...more,
});
const booking = (more: Partial<Reservation>): Reservation => ({
  id: "https://pod.example/trips/reservations/one.ttl#it",
  kind: "FlightReservation",
  ...more,
});

describe("dates and times in words", () => {
  it("writes days the way the reader does", () => {
    expect(shortDay("2027-01-08", "en-GB")).toMatch(/^Fri,? 8 Jan$/);
    expect(shortDay("2027-01-08", "en-US")).toBe("Fri, Jan 8");
    expect(longDay("2027-01-08T23:30:00-05:00", "en-GB")).toMatch(/^Friday,? 8 January$/);
    // Without a locale, the reader's own. This was always British.
    const own = new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
    expect(shortDay("2027-01-08")).toBe(own.format(new Date("2027-01-08T12:00:00Z")));
    expect(localDay(new Date(2027, 0, 8, 23, 59))).toBe("2027-01-08");
  });
  it("counts down to a trip, through it and no further", () => {
    const dates = { startDate: "2027-01-08", endDate: "2027-01-11" };
    expect(countdown(dates, "2026-12-23")).toBe("In 16 days");
    expect(countdown(dates, "2027-01-07")).toBe("Tomorrow");
    expect(countdown(dates, "2027-01-08")).toBe("Day 1 of 4");
    expect(countdown(dates, "2027-01-11")).toBe("Day 4 of 4");
    expect(countdown(dates, "2027-01-12")).toBeUndefined();
    expect(countdown({ startDate: "2027-01-08", endDate: "2027-01-08" }, "2027-01-08")).toBe(
      "Today",
    );
  });
  it("says how long things last and when the clocks differ", () => {
    const flight = booking({
      start: "2027-01-08T22:30:00Z",
      end: "2027-01-09T01:15:00+01:00",
    });
    expect(clock(flight.start, "en-GB")).toBe("22:30");
    // The place's own time, on the reader's clock.
    expect(clock("2027-01-09T01:15:00+09:00", "en-US")).toMatch(/^1:15\sAM$/);
    expect(clock("2027-01-09T13:15", "en-US-u-hc-h23")).toBe("13:15");
    expect(clock("2027-01-08")).toBeUndefined();
    expect(clock(undefined)).toBeUndefined();
    expect(duration(flight)).toBe("1 h 45 min");
    expect(duration({ ...flight, end: "2027-01-08T23:30:00Z" })).toBe("1 h");
    expect(duration({ ...flight, end: "2027-01-08T23:10:00Z" })).toBe("40 min");
    expect(duration({ ...flight, end: undefined })).toBeUndefined();
    expect(daysLater(flight)).toBe(1);
    expect(daysLater({ start: flight.start })).toBe(0);
    expect(changesClocks(flight)).toBe(true);
    expect(changesClocks({ start: flight.start, end: "2027-01-08T23:30:00+00:00" })).toBe(false);
    expect(changesClocks({ start: "2027-01-08T22:30:00", end: flight.end })).toBe(false);
    expect(changesClocks({ start: flight.start })).toBe(false);
    expect(nights({ start: "2027-01-08", end: "2027-01-09" })).toBe("1 night");
    expect(nights({ start: "2027-01-08", end: "2027-01-11" })).toBe("3 nights");
    expect(nights({ start: "2027-01-08" })).toBeUndefined();
  });
  it("reads a date alone as the start of that day here", () => {
    expect(instant("2027-01-08")).toEqual(new Date(2027, 0, 8));
    expect(instant("2027-01-08T10:00:00+01:00")).toEqual(new Date("2027-01-08T09:00:00Z"));
  });
});

describe("what is next", () => {
  const flight = booking({
    id: "flight",
    start: "2027-01-08T09:00:00Z",
    end: "2027-01-08T12:00:00Z",
  });
  const stay = booking({
    id: "stay",
    kind: "LodgingReservation",
    start: "2027-01-08T15:00:00Z",
    end: "2027-01-10T11:00:00Z",
  });
  const event = booking({ id: "event", kind: "EventReservation", start: "2027-01-09" });
  const plan = tripDays(
    trip("weekend", "2027-01-08", "2027-01-10", { reservations: ["flight", "stay", "event"] }),
    [flight, stay, event],
  ).days;
  const at = (time: string) => {
    const found = upcoming(plan, new Date(time));
    return found && [found.moment.item.id, found.moment.phase, found.now];
  };
  it("moves from one booking to the next, and says when the person is on one", () => {
    expect(at("2027-01-08T08:00:00Z")).toEqual(["flight", "start", false]);
    expect(at("2027-01-08T10:00:00Z")).toEqual(["flight", "start", true]);
    expect(at("2027-01-08T13:00:00Z")).toEqual(["stay", "start", false]);
    expect(at("2027-01-08T16:00:00Z")).toEqual(["event", "start", false]);
    // An event without a time stays next until its day is over.
    expect(upcoming(plan, new Date(2027, 0, 9, 20))?.moment.item.id).toBe("event");
    expect(at("2027-01-10T10:00:00Z")).toEqual(["stay", "end", false]);
    expect(at("2027-01-10T12:00:00Z")).toBeUndefined();
  });
});

describe("addresses in Trips", () => {
  const today = "2027-01-05";
  const past = trip("past", "2026-06-01", "2026-06-03");
  const older = trip("older", "2025-06-01", "2025-06-03");
  const now = trip("now", "2027-01-04", "2027-01-05");
  const later = trip("later", "2027-02-01", "2027-02-03");
  const away = trip("away", "2027-02-01", "2027-02-03", { archived: true });
  const all = [older, later, past, away, now];
  it("names a trip by its file and a tab by its name", () => {
    expect(tripHref(now.id)).toBe("/trips?trip=now.ttl");
    expect(viewHref("upcoming")).toBe("/trips");
    expect(viewHref("past")).toBe("/trips?view=past");
    expect(readView("archive")).toBe("archive");
    expect(readView("nonsense")).toBe("upcoming");
    expect(readView(null)).toBe("upcoming");
  });
  it("finds a trip from its address, also while a new one is being saved", () => {
    const same = (id: string) => id;
    expect(findTrip(all, "now.ttl", same)).toBe(now);
    expect(findTrip(all, "gone.ttl", same)).toBeUndefined();
    expect(findTrip(all, "pending:1", (id) => (id === "pending:1" ? later.id : id))).toBe(later);
  });
  it("opens a booking in the trip that holds it", () => {
    const booking = "https://pod.example/trips/reservations/r1.ttl#it";
    const held = trip("held", "2027-01-04", "2027-01-05", { reservations: [booking] });
    expect(bookingHref(booking)).toBe("/trips?booking=r1.ttl");
    expect(tripHolding([past, held], "r1.ttl")).toBe(held);
    expect(tripHolding([past, held], "r2.ttl")).toBeUndefined();
  });
  it("sorts trips into tabs, the nearest first", () => {
    expect(tripsIn("upcoming", all, today)).toEqual([now, later]);
    expect(tripsIn("past", all, today)).toEqual([past, older]);
    expect(tripsIn("archive", all, today)).toEqual([away]);
  });
  it("suggests a trip whose dates a booking falls in", () => {
    expect(tripFor(all, { startDate: "2027-02-02", endDate: "2027-02-02" })).toBe(later);
    expect(tripFor(all, { startDate: "2027-03-02", endDate: "2027-03-02" })).toBeUndefined();
  });
});

describe("calendar entries", () => {
  it("covers the hours of a journey and the days of a stay", () => {
    const flight = bookingEntry(
      booking({
        number: "EX 123",
        reservationNumber: "ABC123",
        from: "London Heathrow",
        to: "Lisbon",
        start: "2027-01-08T09:00:00Z",
        end: "2027-01-08T12:00:00Z",
      }),
    );
    expect(flight).toMatchObject({
      start: new Date("2027-01-08T09:00:00Z"),
      end: new Date("2027-01-08T12:00:00Z"),
      location: "London Heathrow",
      description: "EX 123\nConfirmation ABC123",
    });
    expect(
      bookingEntry(
        booking({
          kind: "LodgingReservation",
          title: "Casa",
          address: "Rua 1, Lisbon",
          start: "2027-01-08T15:00:00Z",
          end: "2027-01-10T11:00:00Z",
        }),
      ),
    ).toMatchObject({
      name: "Casa",
      start: "2027-01-08",
      end: "2027-01-10",
      location: "Rua 1, Lisbon",
      description: undefined,
    });
  });
  it("leaves out an end it cannot place, and a booking without a date", () => {
    const open = booking({ start: "2027-01-08T09:00:00Z", end: "2027-01-09" });
    expect(bookingEntry(open)?.end).toBeUndefined();
    expect(bookingEntry(booking({ start: "2027-01-08" }))?.start).toBe("2027-01-08");
    expect(bookingEntry(booking({}))).toBeUndefined();
    const mine = trip("weekend", "2027-01-08", "2027-01-10", {
      destination: "Lisbon",
      notes: "Bring a coat",
    });
    expect(tripEntries(mine, [open, booking({})])).toMatchObject([
      { name: "weekend", start: "2027-01-08", end: "2027-01-10", description: "Bring a coat" },
      { source: open.id },
    ]);
  });
});
