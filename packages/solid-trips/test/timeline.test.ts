// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  bookingKey,
  bookingMinutes,
  bookingName,
  deduplicate,
  groupIntoTrips,
  type Reservation,
  standsFor,
  tripDays,
} from "../src/index.js";

const root = "https://pod.example/";
const item = (id: string, extra: Partial<Reservation>): Reservation => ({
  id: root + id,
  kind: "FlightReservation",
  ...extra,
});
const trip = (items: Reservation[], startDate = "2027-01-08", endDate = "2027-01-11") => ({
  startDate,
  endDate,
  reservations: items.map((entry) => entry.id),
});
const stay = item("stay", {
  kind: "LodgingReservation",
  title: "Casa",
  start: "2027-01-08T15:00:00+00:00",
  end: "2027-01-11T11:00:00+00:00",
});
const summary = (result: ReturnType<typeof tripDays>) =>
  result.days.map((day) => [
    day.date,
    day.moments.map((moment) => `${moment.phase} ${moment.item.id.slice(root.length)}`),
    day.staying.length,
    day.outside,
  ]);

describe("the days of a trip", () => {
  it("lists every day in order, with check-in, the nights between and check-out", () => {
    const out = item("out", { start: "2027-01-08T09:30:00+00:00" });
    const back = item("back", { start: "2027-01-11T17:20:00+00:00" });
    const items = [back, stay, out];
    expect(summary(tripDays(trip(items), items))).toEqual([
      ["2027-01-08", ["start out", "start stay"], 0, false],
      ["2027-01-09", [], 1, false],
      ["2027-01-10", [], 1, false],
      ["2027-01-11", ["end stay", "start back"], 0, false],
    ]);
  });
  it("adds days outside the trip's dates without the empty days on the way to them", () => {
    const early = item("early", { start: "2027-01-02T09:00:00Z" });
    const late = item("late", { start: "2027-01-20" });
    const days = tripDays(trip([early, late], "2027-01-08", "2027-01-08"), [early, late]);
    expect(summary(days)).toEqual([
      ["2027-01-02", ["start early"], 0, true],
      ["2027-01-08", [], 0, false],
      ["2027-01-20", ["start late"], 0, true],
    ]);
  });
  it("lists only the busy days of a very long trip, and sets undated bookings apart", () => {
    const out = item("out", { start: "2027-01-08T09:30:00" });
    const open = item("open", {});
    const result = tripDays(trip([out, open], "2027-01-08", "2027-12-08"), [out, open]);
    expect(result.days).toHaveLength(1);
    expect(result.undated).toEqual([open]);
  });
  it("leaves one hotel before entering the next, and ignores an end before its start", () => {
    const second = { ...stay, id: `${root}a-second`, start: "2027-01-11", end: "2027-01-10" };
    const first = { ...stay, end: "2027-01-11" };
    const days = tripDays(trip([first, second]), [first, second]).days;
    expect(days.at(-1)?.moments.map((moment) => [moment.phase, moment.item.id])).toEqual([
      ["end", first.id],
      ["start", second.id],
    ]);
    expect(days.flatMap((day) => day.moments)).toHaveLength(3);
  });
  it("shows one copy of a booking that two documents confirm", () => {
    const mine = item("mine", {
      provider: "Air",
      reservationNumber: "A1",
      origin: "manual",
      start: "2027-01-08T09:00:00Z",
    });
    const mail = { ...mine, id: `${root}mail`, origin: undefined, trust: "unverified" as const };
    expect(tripDays(trip([mail]), [mail, mine]).days[0]?.moments).toEqual([
      { item: mine, phase: "start" },
    ]);
  });
});
describe("naming and measuring bookings", () => {
  it.each([
    [{ kind: "FlightReservation", title: "My flight", toCode: "LIS" }, "My flight"],
    [{ kind: "FlightReservation", toCode: "LHR", to: "Heathrow" }, "Flight to London"],
    [{ kind: "FlightReservation", toCode: "QQQ" }, "Flight to QQQ"],
    [{ kind: "TrainReservation", from: "Ghent" }, "Train from Ghent"],
    [{ kind: "BusReservation", number: "42" }, "Bus 42"],
    [{ kind: "BusReservation" }, "Bus"],
    [{ kind: "LodgingReservation" }, "Somewhere to stay"],
    [{ kind: "FoodEstablishmentReservation" }, "Table reservation"],
    [{ kind: "EventReservation", provider: "Box office" }, "Box office"],
    [{ kind: "EventReservation" }, "Activity"],
    [{ kind: "RentalCarReservation" }, "Hire car"],
    [{ kind: "RentalCarReservation", provider: "Example Cars" }, "Hire car from Example Cars"],
  ] as const)("calls %o %s", (booking, name) => {
    expect(bookingName(booking)).toBe(name);
  });
  it.each([
    ["FlightReservation", "2027-01-08T09:30:00+00:00", "2027-01-08T13:15:00+01:00", 165],
    ["FlightReservation", "2027-01-08T09:30:00", "2027-01-08T13:15:00", undefined],
    ["FlightReservation", "2027-01-08T09:30:00Z", "2027-01-08T13:15:00", undefined],
    ["EventReservation", "2027-01-08T19:00:00", "2027-01-08T21:30:00", 150],
    ["EventReservation", "2027-01-08", "2027-01-09", undefined],
    ["EventReservation", "2027-01-08T19:00:00", undefined, undefined],
    ["EventReservation", "2027-01-08T19:00:00", "2027-01-08T18:00:00", undefined],
  ] as const)("measures %s from %s to %s", (kind, start, end, minutes) => {
    expect(bookingMinutes({ kind, start, end })).toBe(minutes);
  });
  it("suggests a trip by its city, not its airport code", () => {
    const flight = item("out", { start: "2027-01-08T09:30:00Z", fromCode: "LHR", toCode: "LIS" });
    expect(groupIntoTrips([flight], [])[0]).toMatchObject({
      name: "Trip to Lisbon",
      destination: "Lisbon",
    });
    const hotel = { ...stay, address: "12 Example Square, Lisbon, Portugal" };
    expect(groupIntoTrips([hotel], [])[0]?.name).toBe("Trip to Lisbon");
    expect(groupIntoTrips([{ ...stay, address: "The old mill" }], [])[0]?.name).toBe(
      "Trip to The old mill",
    );
  });
});

it("keeps the way out and the way back apart when they share one reference", () => {
  const out = {
    id: "out",
    kind: "FlightReservation" as const,
    provider: "Example Air",
    reservationNumber: "ABC123",
    fromCode: "LHR",
    toCode: "LIS",
  };
  const back = { ...out, id: "back", fromCode: "LIS", toCode: "LHR" };
  const again = { ...out, id: "again", fromCode: "lhr" };
  expect(deduplicate([out, back, again]).map(({ id }) => id)).toHaveLength(2);
  expect(bookingKey(out)).toBe(bookingKey(again));
  expect(bookingKey(out)).not.toBe(bookingKey(back));
  // An unverified change of route never appears beside the trusted booking it claims to be.
  expect(deduplicate([{ ...out, trust: "verified" }, back]).map(({ id }) => id)).toEqual(["out"]);
  expect(standsFor({ ...out, trust: "verified" }, back)).toBe(true);
  expect(standsFor(out, back)).toBe(false);
});

it("orders simultaneous activities by their identity regardless of how the pod listed them", () => {
  const entries = ["z", "a"].map((name) =>
    item(name, { kind: "EventReservation", title: name, start: "2027-01-08T10:00:00" }),
  );
  expect(summary(tripDays(trip(entries), entries))[0]?.[1]).toEqual(["start a", "start z"]);
});
