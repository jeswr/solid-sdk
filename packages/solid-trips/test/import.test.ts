// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  bookingFromEvent,
  bookingFromText,
  bookingsFromMarkup,
  bookingsFromText,
  type MarkupNode,
  prepareReservationInput,
} from "./import-helpers.js";

const node = (type: string, properties: Record<string, unknown>): MarkupNode => ({
  type,
  properties: Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [key, [value]]),
  ) as MarkupNode["properties"],
});
const named = (type: string, name: string, extra: Record<string, unknown> = {}) =>
  node(type, { name, ...extra });
const today = "2026-12-23";
const read = (text: string) => bookingFromText(text, { today });

describe("bookings from schema.org markup", () => {
  it("reads a flight, putting each time on its airport's clock", () => {
    const [flight] = bookingsFromMarkup([
      node("FlightReservation", {
        reservationNumber: "ABC123",
        underName: named("Person", "Robin  Example"),
        reservationStatus: "https://schema.org/ReservationConfirmed",
        reservationFor: node("Flight", {
          flightNumber: "204",
          airline: named("Airline", "Example Air", { iataCode: "EX" }),
          departureAirport: named("Airport", "Heathrow", { iataCode: "lhr" }),
          arrivalAirport: named("Airport", "Madrid", { iataCode: "MAD" }),
          departureTime: "2027-07-08T08:30:00Z",
          arrivalTime: "2027-07-08 13:15",
        }),
      }),
    ]);
    expect(flight).toEqual({
      kind: "FlightReservation",
      reservationNumber: "ABC123",
      underName: "Robin Example",
      status: "https://schema.org/ReservationConfirmed",
      provider: "Example Air",
      number: "EX204",
      from: "Heathrow",
      to: "Madrid",
      fromCode: "LHR",
      toCode: "MAD",
      start: "2027-07-08T09:30:00+01:00",
      end: "2027-07-08T13:15:00+02:00",
    });
    expect(prepareReservationInput(flight)).toBe(true);
  });
  it("takes a price only as a plain amount with its currency", () => {
    const priced = (properties: Record<string, unknown>) =>
      bookingsFromMarkup([node("EventReservation", { reservationNumber: "A", ...properties })])[0];
    expect(priced({ totalPrice: "48.50", priceCurrency: "GBP" })).toMatchObject({
      price: 48.5,
      currency: "GBP",
    });
    expect(priced({ price: 12, priceCurrency: "EUR" })).toMatchObject({ price: 12 });
    for (const properties of [
      { totalPrice: "48.50" },
      { priceCurrency: "GBP" },
      { totalPrice: "£48.50", priceCurrency: "GBP" },
      { totalPrice: "1.234", priceCurrency: "EUR" },
      { totalPrice: "12", priceCurrency: "euro" },
    ])
      expect(priced(properties)).toEqual({ kind: "EventReservation", reservationNumber: "A" });
  });
  it("reads trains, buses, stays, tables, events and hire cars", () => {
    const found = bookingsFromMarkup([
      node("TrainReservation", {
        reservationNumber: "T1",
        provider: "Example Rail",
        reservationFor: node("TrainTrip", {
          trainNumber: 81,
          departureStation: named("TrainStation", "London St Pancras"),
          arrivalStation: "Example Coast",
          departureTime: "2027-01-08T10:00",
          arrivalTime: "2027-01-08T14:05+0100",
        }),
      }),
      node("BusReservation", {
        reservationNumber: "B1",
        reservationFor: node("BusTrip", { busName: "X42", departureBusStop: "Example Square" }),
      }),
      node("LodgingReservation", {
        checkinTime: "2027-01-08T15:00",
        checkoutTime: "2027-01-11T11:00",
        bookingAgent: named("Organization", "Example Stays"),
        reservationFor: named("Hotel", "Casa", {
          address: node("PostalAddress", {
            streetAddress: "12 Example Square",
            addressLocality: "Lisbon",
            addressCountry: named("Country", "Portugal"),
          }),
        }),
      }),
      node("FoodEstablishmentReservation", {
        startTime: "2027-01-09T19:30:00",
        reservationFor: named("Restaurant", "Example Table", { address: "1 Example Road" }),
      }),
      node("EventReservation", {
        reservationFor: named("Event", "Concert", {
          startDate: "2027-01-10",
          location: named("Place", "Example Hall", { address: "Porto" }),
        }),
      }),
      node("RentalCarReservation", {
        pickupTime: "2027-01-08T12:00:00",
        dropoffTime: "2027-01-07T12:00:00",
        pickupLocation: named("Place", "Faro Airport"),
        reservationFor: named("RentalCar", "Compact", {
          rentalCompany: named("AutoRental", "Example Cars"),
        }),
      }),
    ]);
    expect(found).toMatchObject([
      {
        provider: "Example Rail",
        number: "81",
        from: "London St Pancras",
        to: "Example Coast",
        start: "2027-01-08T10:00:00+00:00",
        end: "2027-01-08T14:05:00+01:00",
      },
      { kind: "BusReservation", number: "X42", from: "Example Square" },
      {
        title: "Casa",
        provider: "Example Stays",
        address: "12 Example Square, Lisbon, Portugal",
        start: "2027-01-08T15:00:00+00:00",
        end: "2027-01-11T11:00:00+00:00",
      },
      { title: "Example Table", address: "1 Example Road", start: "2027-01-09T19:30:00" },
      { title: "Concert", location: "Example Hall", address: "Porto", start: "2027-01-10" },
      {
        title: "Compact",
        provider: "Example Cars",
        from: "Faro Airport",
        start: "2027-01-08T12:00:00+00:00",
      },
    ]);
    // A return before the pick-up is dropped, not stored.
    expect(found[5]).not.toHaveProperty("end");
    for (const booking of found) expect(prepareReservationInput(booking)).toBe(true);
  });
  it("ignores orders, unknown types, empty reservations and impossible times", () => {
    expect(
      bookingsFromMarkup([
        node("Order", { reservationNumber: "1" }),
        node("FlightReservation", {}),
        { properties: {} },
      ]),
    ).toEqual([]);
    expect(
      bookingsFromMarkup([
        node("LodgingReservation", {
          reservationNumber: "H1",
          checkinTime: "2027-02-30T15:00",
          checkoutTime: "tomorrow",
        }),
      ]),
    ).toEqual([{ kind: "LodgingReservation", reservationNumber: "H1" }]);
  });
  it("bounds how many bookings and how much text one email can bring", () => {
    const many = Array.from({ length: 150 }, () =>
      node("LodgingReservation", { reservationNumber: "x".repeat(5000) }),
    );
    const found = bookingsFromMarkup(many);
    expect(found).toHaveLength(100);
    expect(found[0]?.reservationNumber).toHaveLength(500);
  });
});

describe("a booking from plain text", () => {
  it("reads a flight confirmation", () => {
    expect(
      read(
        `Your flight is booked!
Booking reference: EX4Q8R
Flight EX204  London Heathrow (LHR) to Lisbon (LIS)
Friday 8 January 2027
Departs 09:30   Arrives 12:15`,
      ),
    ).toEqual({
      kind: "FlightReservation",
      reservationNumber: "EX4Q8R",
      number: "EX204",
      fromCode: "LHR",
      toCode: "LIS",
      from: "London Heathrow",
      to: "Lisbon",
      start: "2027-01-08T09:30:00",
      end: "2027-01-08T12:15:00",
    });
  });
  it("reads a stay, with its nights and its reference", () => {
    expect(
      read(
        `Thank you for booking with Hotel Example Garden.
Confirmation number 48213377
Check-in: Fri, Jan 8, 2027 from 3pm
Check-out: Mon, Jan 11, 2027 by 11:00 AM
3 nights, 1 room`,
      ),
    ).toEqual({
      kind: "LodgingReservation",
      reservationNumber: "48213377",
      title: "Hotel Example Garden",
      start: "2027-01-08T15:00:00",
      end: "2027-01-11T11:00:00",
    });
  });
  it("reads a train between two named stations", () => {
    expect(
      read(
        "Your train ticket. Travel from London St Pancras to Ghent Sint-Pieters on 04/12/2026, departs 10:00, arrives 14:05. Booking ref RAIL88",
      ),
    ).toMatchObject({
      kind: "TrainReservation",
      from: "London St Pancras",
      to: "Ghent Sint-Pieters",
      reservationNumber: "RAIL88",
      start: "2026-12-04T10:00:00",
      end: "2026-12-04T14:05:00",
    });
  });
  it.each([
    ["Table for 2 at the restaurant on 30 December at 7.30pm", "2026-12-30T19:30:00"],
    ["Table for 2 at the restaurant on 2nd of January, 19:30", "2027-01-02T19:30:00"],
    ["Dinner table for 2, January 2, 12 pm", "2027-01-02T12:00:00"],
    ["Restaurant table for 2: 2027-01-02", "2027-01-02"],
    ["Restaurant table for 2: 13/01/27 20:00", "2027-01-13T20:00:00"],
    ["Restaurant table for 2: 01/13/2027 20:00", "2027-01-13T20:00:00"],
  ])("reads the date and time in %s", (text, start) => {
    expect(read(text)).toMatchObject({ kind: "FoodEstablishmentReservation", start });
  });
  it("does not take prices, versions, words or dates for times and codes", () => {
    const found = read(
      "Restaurant booking confirmation details. Table for 2, total £12.50, 10% off. Reference: 2027-01-08. On 8 January 2027.",
    );
    expect(found).toEqual({ kind: "FoodEstablishmentReservation", start: "2027-01-08" });
  });
  it("says nothing about text with no booking in it", () => {
    expect(read("Hello! Are we still on for lunch?")).toBeUndefined();
    expect(read("")).toBeUndefined();
  });
  it("stays quick on a long, hostile message", () => {
    const before = performance.now();
    read("From A".repeat(40_000));
    read(`${"Aa ".repeat(40_000)}Hotel`);
    read("booking ".repeat(20_000));
    read("1".repeat(100_000));
    expect(performance.now() - before).toBeLessThan(3000);
  });
});

describe("a return journey from plain text", () => {
  const both = (text: string) => bookingsFromText(text, { today });
  it("reads both flights, with the reference they share", () => {
    expect(
      both(`Return flights to Lisbon
Booking reference: EX4Q8R
Outbound: Friday 8 January 2027
Flight EX204 London Heathrow (LHR) to Lisbon (LIS)
Departs 09:30 Arrives 12:15
Return: Sunday 10 January 2027
Flight EX205 Lisbon (LIS) to London Heathrow (LHR)
Departs 13:00 Arrives 15:45`),
    ).toMatchObject([
      {
        kind: "FlightReservation",
        reservationNumber: "EX4Q8R",
        number: "EX204",
        fromCode: "LHR",
        toCode: "LIS",
        start: "2027-01-08T09:30:00",
        end: "2027-01-08T12:15:00",
      },
      {
        kind: "FlightReservation",
        reservationNumber: "EX4Q8R",
        number: "EX205",
        fromCode: "LIS",
        toCode: "LHR",
        start: "2027-01-10T13:00:00",
        end: "2027-01-10T15:45:00",
      },
    ]);
  });
  it("turns the route round when the way back names no places", () => {
    expect(
      both(`Your train ticket, booking ref RAIL88
From York to Leeds on 8 January 2027, departs 10:00
Return 9 January 2027, departs 17:10`),
    ).toMatchObject([
      { kind: "TrainReservation", from: "York", to: "Leeds", start: "2027-01-08T10:00:00" },
      {
        kind: "TrainReservation",
        from: "Leeds",
        to: "York",
        start: "2027-01-09T17:10:00",
        reservationNumber: "RAIL88",
      },
    ]);
    expect(
      both(`Flight EX204 LHR to LIS, 8 January 2027 09:30
Inbound EX205, 10 January 2027 13:00`)[1],
    ).toMatchObject({ number: "EX205", fromCode: "LIS", toCode: "LHR" });
  });
  it.each([
    ["no way back", "Flight EX204 LHR to LIS, 8 January 2027 09:30"],
    ["no date for it", "Flight EX204 LHR to LIS, 8 January 2027 09:30\nReturns are not allowed"],
    ["an earlier date", "Flight EX204 LHR to LIS, 8 January 2027\nReturn 2 January 2027"],
    ["no route", "Flight EX204, 8 January 2027 09:30\nReturn 10 January 2027 13:00"],
    [
      "the same journey again",
      "Flight EX204 LHR to LIS, 8 January 2027\nReturn this slip: LHR to LIS, 8 January 2027",
    ],
    [
      "a stay",
      "Hotel Example, 3 nights, check-in 8 January 2027\nReturn the key by 9 January 2027",
    ],
  ])("stays one booking with %s", (_, text) => {
    expect(both(text)).toEqual([read(text)]);
  });
  it("says nothing without a booking, and stays quick on a hostile message", () => {
    expect(both("Return to sender")).toEqual([]);
    const before = performance.now();
    both(`flight 8 January 2027\n${"return\n".repeat(20_000)}`);
    expect(performance.now() - before).toBeLessThan(3000);
  });
});
describe("a booking from a calendar event", () => {
  const zone = "Europe/London";
  it("keeps the event's own times, on the clock of each end", () => {
    expect(
      bookingFromEvent(
        {
          name: "Flight BA117 to New York",
          start: "2027-01-08T08:25:00Z",
          end: "2027-01-08T16:20:00Z",
          location: "London Heathrow",
          description: "Booking reference: QW3RTY\nLHR - JFK\nDeparts 01:00",
        },
        { today, zone },
      ),
    ).toEqual({
      kind: "FlightReservation",
      title: "Flight BA117 to New York",
      number: "BA117",
      reservationNumber: "QW3RTY",
      fromCode: "LHR",
      toCode: "JFK",
      from: "London Heathrow",
      to: "New York JFK",
      start: "2027-01-08T08:25:00+00:00",
      end: "2027-01-08T11:20:00-05:00",
    });
  });
  it("reads all-day stays and events, named zones and floating times", () => {
    const event = (value: Parameters<typeof bookingFromEvent>[0]) =>
      bookingFromEvent(value, { today, zone });
    expect(
      event({ name: "Hotel Example", start: "2027-01-08", end: "2027-01-11", location: "Lisbon" }),
    ).toMatchObject({
      kind: "LodgingReservation",
      address: "Lisbon",
      start: "2027-01-08",
      end: "2027-01-11",
    });
    expect(event({ name: "Gallery", start: "2027-01-09", end: "2027-01-10" })).toEqual({
      kind: "EventReservation",
      title: "Gallery",
      start: "2027-01-09",
    });
    expect(
      event({
        name: "Gallery",
        start: "2027-07-09T10:00:00",
        tzid: "Europe/Lisbon",
        end: "2027-07-09T12:00:00",
        endTzid: "Custom zone",
      }),
    ).toMatchObject({ start: "2027-07-09T10:00:00+01:00", end: "2027-07-09T12:00:00" });
    expect(event({ name: "Gallery", start: "2027-07-09T10:00:00Z" })).toMatchObject({
      start: "2027-07-09T11:00:00+01:00",
    });
    expect(
      event({ name: "Car hire", start: "2027-07-09T10:00:00", location: "Faro" }),
    ).toMatchObject({
      kind: "RentalCarReservation",
      from: "Faro",
      start: "2027-07-09T10:00:00+01:00",
    });
    expect(
      event({ name: "Train to Porto", start: "2027-07-09T10:00:00", location: "Lisbon" }),
    ).toMatchObject({ kind: "TrainReservation", from: "Lisbon" });
  });
});

describe("words from strangers", () => {
  const long = (text: string) => text.repeat(Math.ceil(100_000 / text.length));
  // Each of these took between 3 and 10 seconds, growing with the square of the length, when a
  // name was tried from every letter in it. They now take a few milliseconds, so this bound has
  // plenty of room on a slow machine.
  it.each([
    ["one long word on a flight", `flight ${long("A")}`],
    ["hyphens on a flight", `flight ${long("LHR-")}`],
    ["accents on a train", `train ${long("AÀ")}`],
    ["hyphens at a hotel", `hotel ${long("A-")}`],
    ["apostrophes at a hotel", `hotel ${long("A'")}`],
    ["accents at a hotel", `hotel ${long("AÀ")}`],
  ])("reads %s without going over it again and again", (_, text) => {
    const before = performance.now();
    read(text);
    expect(performance.now() - before).toBeLessThan(1500);
  });
  it("still reads names with accents, dots, hyphens and several words", () => {
    expect(
      read("Train ticket from St. Pancras Int'l to Gent-Sint-Pieters on 8 January 2027"),
    ).toMatchObject({ from: "St. Pancras Int'l", to: "Gent-Sint-Pieters" });
    expect(read("Your train: Évora → Lisboa Oriente, 8 January 2027")).toMatchObject({
      from: "Évora",
      to: "Lisboa Oriente",
    });
    expect(read("Your stay at B&B-Style Rua Hotel. Check in 8 January 2027")?.title).toBe(
      "B&B-Style Rua Hotel",
    );
    expect(read("Hotel Lisboa. Check in 8 January 2027")?.title).toBe("Hotel Lisboa");
  });
  it("reads the start of a calendar event's long description", () => {
    const booking = bookingFromEvent(
      {
        name: "Dinner",
        start: "2027-01-08",
        description: `Booking reference: AB1234 ${"x ".repeat(10_000)} Hotel check-in, hotel, hotel`,
      },
      { today, zone: "Europe/London" },
    );
    expect(booking).toMatchObject({
      kind: "FoodEstablishmentReservation",
      reservationNumber: "AB1234",
    });
  });
});

describe("a booking reference that looks like a flight number", () => {
  it("does not make a flight of a table", () => {
    const table = read(
      "Your table at Example Table is booked for Tuesday 6 March 2035 at 7.30pm.\nBooking reference: TB9912",
    );
    expect(table).toEqual({
      kind: "FoodEstablishmentReservation",
      reservationNumber: "TB9912",
      start: "2035-03-06T19:30:00",
    });
  });
  it("does not make a flight of anything else, and leaves a real flight number alone", () => {
    expect(read("See you on 6 March 2035. Reference: TB9912")).toMatchObject({
      kind: "EventReservation",
      reservationNumber: "TB9912",
    });
    expect(read("EX204 on 6 March 2035. Reference: TB9912")).toMatchObject({
      kind: "FlightReservation",
      number: "EX204",
      reservationNumber: "TB9912",
    });
  });
});

it("keeps explicit offsets and station names even when a title is empty", () => {
  const found = bookingsFromMarkup([
    node("FlightReservation", {
      reservationFor: node("Flight", {
        departureAirport: named("Airport", "Lisbon", { iataCode: "LIS" }),
        departureTime: "2027-01-02T06:40+0300",
        name: "    ",
      }),
    }),
    node("TrainReservation", {
      reservationFor: node("TrainTrip", {
        departureStation: "King's Cross",
        arrivalStation: "York",
        trainName: "  ",
        trainNumber: "73",
      }),
    }),
    node("BusReservation", {
      reservationNumber: "BT5",
      reservationFor: node("BusTrip", {
        departureBusStop: "Centre",
        arrivalBusStop: "Beach",
        busNumber: "  ",
      }),
    }),
  ]);
  expect(found).toMatchObject([
    { start: "2027-01-02T06:40:00+03:00" },
    { from: "King's Cross" },
    { from: "Centre" },
  ]);
});
it("leaves out impossible dates, clocks and non-references, and assigns the two times in order", () => {
  expect(read("Booking: WORD 2027-02-31 31 February at 27:01 and 14pm")).toBeUndefined();
  expect(read("Train 8 January 10 departs and arrives 09:00 10:00")).toMatchObject({
    start: "2027-01-08T09:00:00",
    end: "2027-01-08T10:00:00",
  });
  expect(read("Bus arrival 17:30 " + "word ".repeat(25) + "depart 2027-03-01 15:30")).toMatchObject(
    { start: "2027-03-01T15:30:00", end: "2027-03-01T17:30:00" },
  );
  expect(
    bookingFromEvent({ name: "Lunch", start: "" }, { today, zone: "Europe/London" }).kind,
  ).toBe("EventReservation");
});
