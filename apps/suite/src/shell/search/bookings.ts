// AUTHORED-BY Claude Opus 5.6
/** What search knows about a booking that its document doesn't spell out as a name or as words. */
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore, Term } from "@rdfjs/types";

const property = (predicate: Term) =>
  predicate.value.replace(/^https?:\/\/schema\.org\//u, NS.SCHEMA).slice(NS.SCHEMA.length);
/** Codes that people type to find a booking, although each is only one word. */
const REFERENCES = new Set([
  "reservationNumber",
  "flightNumber",
  "trainNumber",
  "busNumber",
  "iataCode",
]);
export const isReference = (predicate: Term) =>
  /^https?:\/\/schema\.org\//u.test(predicate.value) && REFERENCES.has(property(predicate));

const JOURNEYS: Record<string, string> = {
  FlightReservation: "Flight",
  TrainReservation: "Train",
  BusReservation: "Bus",
};
const KINDS: Record<string, string> = {
  LodgingReservation: "Somewhere to stay",
  FoodEstablishmentReservation: "Table reservation",
  RentalCarReservation: "Hire car",
  EventReservation: "Activity",
};
/** What Trips calls a booking that has no name of its own: "Flight to Lisbon". */
export function bookingTitle(
  iri: string,
  types: readonly string[],
  dataset: DatasetCore,
): string | undefined {
  const kind = types
    .map((type) => /^https?:\/\/schema\.org\/(\w+Reservation)$/u.exec(type)?.[1])
    .find((type) => type && (JOURNEYS[type] || KINDS[type]));
  if (!kind) return undefined;
  const of = (subject: string | undefined, ...names: string[]) => {
    for (const name of names)
      for (const quad of dataset)
        if (
          quad.subject.value === subject &&
          property(quad.predicate) === name &&
          quad.object.value.trim()
        )
          return quad.object.value.trim();
    return undefined;
  };
  const journey = JOURNEYS[kind];
  if (!journey) return of(of(iri, "provider"), "name") ?? KINDS[kind];
  const what = of(iri, "reservationFor");
  const stop = (end: "arrival" | "departure") =>
    of(of(what, `${end}Airport`, `${end}Station`, `${end}BusStop`), "name", "iataCode");
  const [to, from] = [stop("arrival"), stop("departure")];
  if (to || from) return `${journey} ${to ? `to ${to}` : `from ${from}`}`;
  const number = of(what, "flightNumber", "trainNumber", "busNumber");
  return number ? `${journey} ${number}` : journey;
}
