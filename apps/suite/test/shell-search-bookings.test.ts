// AUTHORED-BY Claude Opus 5.6
// A booking is found by the reference on its ticket, and a flight has no name in its document.
import { parseRdf } from "@jeswr/fetch-rdf";
import type { ReservationInput } from "@jeswr/solid-trips";
import { expect, it } from "vitest";
import { describeDocument } from "../src/shell/search/pod-index";
import { tripsPod } from "./trips-pod";

/** The title and the words search has for bookings as Trips writes them. */
async function searched(...bookings: ReservationInput[]) {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", bookings);
  return Promise.all(
    kit.trip(id).reservations.map(async (iri) => {
      const url = iri.split("#")[0] as string;
      const text = await (await kit.session.fetch(url)).text();
      const dataset = await parseRdf(text, "text/turtle", { baseIRI: url });
      const item = describeDocument(url, dataset).get(iri);
      return [item?.title, item?.body];
    }),
  );
}

it("finds a journey by its number, its reference and where it goes", async () => {
  const kind = "FlightReservation";
  expect(
    await searched(
      {
        kind,
        number: "EX117",
        from: "London",
        to: "New York",
        toCode: "JFK",
        reservationNumber: "QW3RTY",
      },
      { kind, toCode: "LIS" },
      { kind: "TrainReservation", from: "Gent", number: "IC 5" },
      { kind: "BusReservation", number: "42" },
      { kind },
    ),
  ).toEqual([
    ["Flight to New York", expect.stringMatching(/^(?=.*QW3RTY)(?=.*EX117)(?=.*JFK)(?=.*London)/)],
    ["Flight to LIS", "LIS"],
    ["Train from Gent", expect.stringContaining("IC 5")],
    ["Bus 42", "42"],
    ["Flight", ""],
  ]);
});
it("calls any other booking by its name, or else by who it is with", async () => {
  expect(
    await searched(
      { kind: "LodgingReservation", title: "Hudson", reservationNumber: "HH881" },
      { kind: "LodgingReservation", provider: "Example Stays" },
      { kind: "RentalCarReservation", reservationNumber: "CAR1" },
    ),
  ).toEqual([
    ["Hudson", "HH881"],
    ["Example Stays", ""],
    ["Hire car", "CAR1"],
  ]);
});
