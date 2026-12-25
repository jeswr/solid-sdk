// AUTHORED-BY Claude Opus 5.6
import type { Reservation } from "@jeswr/solid-trips";
import { expect, it } from "vitest";
import { MOST_STOPS, mapStops } from "../src/apps/trips/lib/map-stops";

const flight: Reservation = {
  id: "f",
  kind: "FlightReservation",
  fromCode: "LHR",
  toCode: "LIS",
  start: "2027-01-01T09:00:00",
};
it("lists each place once, in the order it is reached, and the journeys between", () => {
  const hotel: Reservation = {
    id: "h",
    kind: "LodgingReservation",
    title: "Casa",
    address: "1 Rua, Lisbon",
    start: "2027-01-01T15:00:00",
  };
  const back: Reservation = {
    ...flight,
    id: "b",
    fromCode: "LIS",
    toCode: "LHR",
    start: "2027-01-04T09:00:00",
  };
  const { stops, legs, placeless } = mapStops([back, hotel, flight]);
  expect(stops.map(({ query, name }) => [query, name])).toEqual([
    ["London Heathrow Airport", "London Heathrow"],
    ["Lisbon Airport", "Lisbon"],
    ["1 Rua, Lisbon", "Casa"],
  ]);
  expect(legs.map(({ from, to }) => [from, to])).toEqual([
    ["London Heathrow Airport", "Lisbon Airport"],
    ["Lisbon Airport", "London Heathrow Airport"],
  ]);
  expect(placeless).toEqual([]);
});
it("says which bookings have nowhere to look for", () => {
  const items: Reservation[] = [
    { id: "t", kind: "TrainReservation" },
    { id: "u", kind: "TrainReservation", from: "Ghent", to: "Ghent" },
    { id: "v", kind: "BusReservation", toCode: "ZZZ" },
    { id: "e", kind: "EventReservation", title: "Concert" },
    { id: "c", kind: "RentalCarReservation", from: "Faro" },
  ];
  const { stops, legs, placeless } = mapStops(items);
  expect(stops.map(({ query }) => query)).toEqual(["Ghent", "ZZZ", "Faro"]);
  expect(legs).toEqual([]);
  expect(placeless.map(({ id }) => id)).toEqual(["t", "e"]);
});
it("looks up no more than a fair number of places", () => {
  const many = Array.from(
    { length: 60 },
    (_, at): Reservation => ({
      id: `${at}`,
      kind: "EventReservation",
      address: `${at} Example Street`,
    }),
  );
  expect(mapStops(many).stops).toHaveLength(MOST_STOPS);
});
