// AUTHORED-BY Claude Opus 5.6
// A booking is found by the reference on its ticket, and a flight has no name in its document.
import { parseRdf } from "@jeswr/fetch-rdf";
import { bookingName, type ReservationInput } from "@jeswr/solid-trips";
import { expect, it } from "vitest";
import { readBooking } from "../src/shell/search/bookings";
import { PodIndex } from "../src/shell/search/pod-index";
import { tripsPod } from "./trips-pod";

/** Where Trips' bookings are found by what someone types, by title. */
async function searching(bookings: ReservationInput[], folder = "trips/reservations/") {
  const kit = await tripsPod();
  const id = await kit.make("Lisbon", bookings);
  const root = new URL("/", id).href;
  const index = new PodIndex(root);
  index.readBooking = readBooking;
  for (const iri of kit.trip(id).reservations) {
    const written = iri.split("#")[0] as string;
    const url = written.replace("trips/reservations/", folder);
    const text = await (await kit.session.fetch(written)).text();
    const dataset = await parseRdf(text.replaceAll(written, url), "text/turtle", { baseIRI: url });
    await index.describe(
      { url, kind: "resource", contentType: "text/turtle", size: 1, modified: null, types: [] },
      dataset,
    );
  }
  return (words: string) => index.search(words).map(({ title }) => title);
}
const flight: ReservationInput = {
  kind: "FlightReservation",
  number: "EX117",
  fromCode: "LHR",
  toCode: "LIS",
  reservationNumber: "QW3RTY",
};

it("finds a booking by the codes on its ticket and where it goes, and calls it what Trips does", async () => {
  const bookings: ReservationInput[] = [
    flight,
    { kind: "TrainReservation", from: "Gent", number: "IC5" },
    { kind: "RentalCarReservation", provider: "Example Cars", reservationNumber: "CAR1" },
    { kind: "LodgingReservation", title: "Hudson", reservationNumber: "HH881" },
  ];
  const find = await searching(bookings);
  expect(bookingName(flight)).toBe("Flight to Lisbon");
  for (const words of ["QW3RTY", "qw3rty", "EX117", "LIS", "Lisbon", "London"])
    expect(find(words)).toEqual(["Flight to Lisbon"]);
  expect(find("IC5")).toEqual(["Train from Gent"]);
  expect(find("CAR1")).toEqual(["Hire car from Example Cars"]);
  expect(find("HH881")).toEqual(["Hudson"]);
});
it("lists no unnamed booking that a message brought, whose words the sender chose", async () => {
  expect((await searching([flight], "mail/trips/"))("QW3RTY")).toEqual([]);
});
it("reads nothing from a document in that folder that holds no booking", async () => {
  const dataset = await parseRdf("<#it> <#b> <#c> .", "text/turtle", {
    baseIRI: "https://x.example/a",
  });
  expect(readBooking("https://x.example/a", dataset)).toBeUndefined();
});
