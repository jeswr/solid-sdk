// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import type { DatasetCore } from "@jeswr/fetch-rdf";
import { LiteralAs, NamedNodeAs, OptionalAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { entities } from "./generated/model.js";
import {
  MAX_TICKETS,
  type Reservation,
  type ReservationInput,
  reservationKinds,
  type TicketFile,
  type Trip,
} from "./types.js";
/** A trip must still fit the reader's limits after a change, including its inline bookings. */
export const documentLimits = { maxBytes: 512 * 1024, maxQuads: 10_000 };
export class TripSizeError extends RangeError {}
export function checkDocumentSize(body: string, statements: number): string {
  if (statements > documentLimits.maxQuads)
    throw new TripSizeError("Trips documents cannot exceed 10,000 statements");
  if (new TextEncoder().encode(body).byteLength > documentLimits.maxBytes)
    throw new TripSizeError("Trips documents cannot exceed 512 KiB");
  return body;
}

export const SCHEMA = "http://schema.org/";
export { entities } from "./generated/model.js";
export function parseTrip(id: string, dataset: DatasetCore): Trip | undefined {
  const data = entities.Trip.parse(id, dataset);
  const inline = data ? inlineBookings(id, dataset, data.reservations ?? []) : [];
  return data
    ? {
        ...data,
        id,
        startDate: data.startDate.toISOString().slice(0, 10),
        endDate: data.endDate.toISOString().slice(0, 10),
        created: data.created?.toISOString(),
        modified: data.modified?.toISOString(),
        reservations: [...(data.reservations ?? [])],
        ...(inline.length && { inline }),
      }
    : undefined;
}
/** Whether `id` is a part of the trip's own document other than the trip itself. */
export const isInline = (trip: string, id: string): boolean =>
  id !== trip && id.split("#")[0] === trip.split("#")[0];
/**
 * The bookings that a trip names inside its own document. Anyone who may edit the trip can have
 * written them, so they are read as untrusted: never verified and never the owner's own.
 */
function inlineBookings(trip: string, dataset: DatasetCore, named: Iterable<string>) {
  const wanted = new Set([...named].filter((id) => isInline(trip, id)));
  const found = new Map<string, Reservation>();
  if (wanted.size)
    for (const item of parseReservations(dataset, trip, { untrusted: true }))
      if (wanted.has(item.id) && !found.has(item.id)) {
        const { tickets: _tickets, ...booking } = item;
        found.set(item.id, booking);
      }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
}
/** A new address inside a trip's document for a booking. */
export const newInlineId = (trip: string): string =>
  `${trip.split("#")[0]}#booking-${globalThis.crypto.randomUUID()}`;
/** xsd:dateTime needs seconds, which another app may have left out. */
const withSeconds = (time: string | undefined) =>
  time?.replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?=Z|[+-]|$)/, "$1:00");
export function serializeTrip(trip: Trip): Promise<string> {
  return entities.Trip.storeToTurtle(prepareTrip(trip).graph);
}
/** The exact projection checked before the graph can be persisted. */
export function prepareTrip(trip: Trip) {
  // Dates in order are asked only of what is written. As a rule of the model it would also hide
  // stored trips that break it.
  if (
    !trip.name.trim() ||
    !/^\d{4}-\d{2}-\d{2}$/.test(trip.startDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(trip.endDate) ||
    trip.startDate > trip.endDate
  )
    throw new TypeError("A trip needs a name and ordered dates");
  const data = {
    ...trip,
    startDate: new Date(`${trip.startDate}T00:00:00Z`),
    endDate: new Date(`${trip.endDate}T00:00:00Z`),
    created: trip.created ? new Date(trip.created) : undefined,
    modified: trip.modified ? new Date(trip.modified) : undefined,
  };
  const graph = new Store(entities.Trip.build(trip.id, data));
  // A save replaces the whole document, so the bookings inside it are written with it.
  for (const item of trip.inline ?? [])
    if (trip.reservations.includes(item.id)) {
      if (!isInline(trip.id, item.id)) throw new TypeError("A booking is kept in another document");
      const { id, etag: _etag, origin: _origin, tickets: _tickets, ...input } = item;
      graph.addQuads([
        ...prepareNode(id, `${id}-`, {
          ...input,
          start: withSeconds(input.start),
          end: withSeconds(input.end),
          trust: "unverified",
        }).graph,
      ]);
    }
  const parsed = parseTrip(trip.id, graph);
  if (!parsed || parsed.startDate !== trip.startDate || parsed.endDate !== trip.endDate)
    throw new TypeError("Invalid trip dates");
  return { graph, trip: parsed };
}
/** A price that can be shown and added up. Another app may write one without a currency. */
export const isPrice = (price: unknown, currency: unknown): boolean =>
  typeof price === "number" &&
  price >= 0 &&
  price <= 1e9 &&
  typeof currency === "string" &&
  /^[A-Z]{3}$/.test(currency);
const target = {
  FlightReservation: "Flight",
  TrainReservation: "TrainTrip",
  BusReservation: "BusTrip",
  LodgingReservation: "LodgingBusiness",
  FoodEstablishmentReservation: "FoodEstablishment",
  EventReservation: "Event",
  RentalCarReservation: "Car",
} as const;
function timePath(kind: ReservationInput["kind"], field: "start" | "end") {
  if (kind === "LodgingReservation")
    return { child: false, predicate: field === "start" ? "checkinTime" : "checkoutTime" };
  if (kind === "FoodEstablishmentReservation")
    return { child: false, predicate: field === "start" ? "startTime" : "endTime" };
  if (kind === "RentalCarReservation")
    return { child: false, predicate: field === "start" ? "pickupTime" : "dropoffTime" };
  if (kind === "EventReservation")
    return { child: true, predicate: field === "start" ? "startDate" : "endDate" };
  return { child: true, predicate: field === "start" ? "departureTime" : "arrivalTime" };
}
const XSD = "http://www.w3.org/2001/XMLSchema#";
/**
 * A date without a clock time is an all-day booking (for example an Event startDate).
 * An xsd:date may carry a timezone ("2026-12-01Z", "2026-12-01+01:00"); it is still all-day.
 */
export const isAllDay = (value: string | undefined): boolean =>
  !!value && /^\d{4}-\d{2}-\d{2}(?:Z|[+-]\d{2}:\d{2})?$/.test(value);
/**
 * ISO calendar and clock validation, without inferring a zone for local times.
 * A calendar date without a clock time, with or without a timezone, is accepted as
 * all-day and kept as given.
 */
export function parseReservationTime(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
      value,
    );
  if (!match) return undefined;
  const [, date, hours = "00", minutes = "00", seconds, zone] = match;
  const day = new Date(`${date}T00:00:00Z`);
  if (
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== date ||
    Number(hours) > 23 ||
    Number(minutes) > 59 ||
    Number(seconds ?? 0) > 59
  )
    return undefined;
  if (zone && zone !== "Z") {
    const h = Number(zone.slice(1, 3)),
      m = Number(zone.slice(4));
    if (h > 14 || m > 59 || (h === 14 && m !== 0)) return undefined;
  }
  return value;
}
/** datetime-local form values plus an optional explicit offset; never use the browser zone. */
export function bookingTime(local: string, offset = ""): string | undefined {
  if (!local) {
    if (offset) throw new TypeError("Choose a local time before adding an offset");
    return undefined;
  }
  const value = `${local.length === 16 ? `${local}:00` : local}${offset}`;
  if (!parseReservationTime(value))
    throw new TypeError("Use a valid local date and time and an offset such as +01:00 or Z");
  return value;
}
// Generator gap: a field cannot project both a literal and an IRI. Keep this
// compatibility bridge in the facade; generated entities still recognise roots.
function providerName(subject: TermWrapper, predicate = "provider"): string | undefined {
  return OptionalFrom.subjectPredicate(subject, SCHEMA + predicate, (term) => {
    if (
      term.termType === "Literal" &&
      term.datatype.value === "http://www.w3.org/2001/XMLSchema#string"
    )
      return term.value;
    if (term.termType === "NamedNode")
      return new entities.Organization.Wrapper(term.value, subject.dataset, DataFactory).name;
    return undefined;
  });
}
const MAX_TICKET_NAME = 200;
/** The tickets a booking names, in the order they were written. */
function ticketsOf(nodes: readonly string[], dataset: DatasetCore): TicketFile[] | undefined {
  const tickets = [...nodes].sort().flatMap((node) => {
    const { name, file } = entities.Ticket.parse(node, dataset) ?? {};
    return file ? [{ name: name?.trim().slice(0, MAX_TICKET_NAME) || "Ticket", url: file }] : [];
  });
  return tickets.length ? tickets.slice(0, MAX_TICKETS) : undefined;
}
export interface ParseReservationsOptions {
  /**
   * The document is in the user's own owner-only manual bookings container. Only the
   * store sets this, from the document location, never from RDF content.
   */
  manual?: boolean;
  /**
   * The document sits in a folder or has an access policy that is not verified owner-only, so
   * anyone with Write or Append there could have written it. Whatever trust or origin it
   * states is ignored: the record is unverified and not the user's own.
   */
  untrusted?: boolean;
}
export function parseReservations(
  dataset: DatasetCore,
  documentUrl?: string,
  options: ParseReservationsOptions = {},
): Reservation[] {
  const result: Reservation[] = [];
  const subjects = new Set(
    [...dataset]
      .filter(
        (quad) =>
          quad.subject.termType === "NamedNode" &&
          (!documentUrl || quad.subject.value.split("#")[0] === documentUrl.split("#")[0]),
      )
      .map((quad) => quad.subject.value),
  );
  for (const id of subjects)
    for (const kind of reservationKinds) {
      const root = entities[kind].parse(id, dataset);
      if (!root) continue;
      const booking = root.booking
        ? new entities[target[kind]].Wrapper(root.booking, dataset, DataFactory)
        : undefined;
      const reservation = new entities[kind].Wrapper(id, dataset, DataFactory);
      const provider =
        providerName(reservation) ??
        (booking && (providerName(booking, "airline") ?? providerName(booking)));
      const underName = root.underName
        ? new entities.Person.Wrapper(root.underName, dataset, DataFactory).name
        : undefined;
      const tickets = ticketsOf(root.tickets ?? [], dataset);
      const item: Reservation = {
        id,
        kind,
        reservationNumber: root.reservationNumber,
        status:
          root.status ??
          OptionalFrom.subjectPredicate(reservation, `${SCHEMA}reservationStatus`, (term) =>
            term.termType === "NamedNode" ? NamedNodeAs.string(term) : undefined,
          ),
        title: root.title,
        provider,
        underName,
        source: root.source,
        notes: root.notes,
        ...(isPrice(root.price, root.currency) && { price: root.price, currency: root.currency }),
        ...(tickets && { tickets }),
        modified:
          root.modified?.toISOString() ??
          (() => {
            const lexical = OptionalFrom.subjectPredicate(
              reservation,
              `${SCHEMA}dateModified`,
              (term) => (term.termType === "Literal" ? LiteralAs.string(term) : undefined),
            );
            const valid = parseReservationTime(lexical);
            if (!valid || (valid.length > 10 && isAllDay(valid))) return undefined;
            // parseReservationTime has already checked the calendar, clock and UTC offset.
            return new Date(valid).toISOString();
          })(),
        // Connector records without a trust flag fail closed to unverified. A manual
        // record claims no email trust unless one was stated explicitly.
        trust: options.untrusted
          ? "unverified"
          : options.manual
            ? root.trust
            : root.trust === "verified"
              ? "verified"
              : "unverified",
      };
      if (options.manual && !options.untrusted) item.origin = "manual";
      for (const field of ["title", "number", "address"] as const)
        if (booking && field in booking)
          item[field] ??= (booking as unknown as Record<string, string>)[field];
      for (const field of ["from", "to", "location"] as const) {
        const owner = field in root ? root : booking;
        const link =
          owner && field in owner ? (owner as unknown as Record<string, string>)[field] : undefined;
        if (!link) continue;
        const place = new entities.Place.Wrapper(link, dataset, DataFactory);
        item[field] = place.name;
        if (field !== "location") {
          item[field === "from" ? "fromCode" : "toCode"] = new entities.Airport.Wrapper(
            link,
            dataset,
            DataFactory,
          ).iataCode;
          item[field === "from" ? "fromAddress" : "toAddress"] = place.address;
        } else item.address = place.address;
      }
      for (const field of ["start", "end"] as const) {
        const path = timePath(kind, field);
        const owner = path.child ? booking : new entities[kind].Wrapper(id, dataset, DataFactory);
        if (owner)
          item[field] = parseReservationTime(
            OptionalFrom.subjectPredicate(owner, SCHEMA + path.predicate, (term) =>
              term.termType === "Literal" &&
              [`${XSD}string`, `${XSD}dateTime`, `${XSD}date`].includes(term.datatype.value)
                ? LiteralAs.string(term)
                : undefined,
            ),
          );
      }
      result.push(item);
    }
  return result;
}
export function buildReservation(url: string, input: ReservationInput) {
  return prepareReservation(url, input).graph;
}
export function prepareReservation(url: string, input: ReservationInput) {
  return prepareNode(`${url}#it`, `${url}#`, input);
}
/** The booking `id`, whose parts have addresses that begin with `parts`. */
function prepareNode(id: string, parts: string, input: ReservationInput) {
  if (!reservationKinds.includes(input.kind)) throw new TypeError("Unknown reservation type");
  if (
    (input.price !== undefined || input.currency !== undefined) &&
    !isPrice(input.price, input.currency)
  )
    throw new TypeError("A price needs an amount and a three-letter currency");
  const tickets = input.tickets ?? [];
  if (
    tickets.length > MAX_TICKETS ||
    tickets.some(({ name }) => name !== name.trim() || !name || name.length > MAX_TICKET_NAME)
  )
    throw new TypeError(`A booking has at most ${MAX_TICKETS} tickets, each with a name`);
  const ticketNode = (at: number) => `${parts}ticket-${String(at + 1).padStart(2, "0")}`;
  const booking = `${parts}booking`,
    provider = `${parts}provider`,
    underName = `${parts}person`;
  const from = `${parts}from`,
    to = `${parts}to`,
    location = `${parts}location`;
  const data = {
    ...input,
    start: input.start,
    end: input.end,
    modified: input.modified ? new Date(input.modified) : undefined,
    booking,
    tickets: tickets.map((_, at) => ticketNode(at)),
    provider: input.provider ? provider : undefined,
    underName: input.underName ? underName : undefined,
    from: input.from || input.fromCode || input.fromAddress ? from : undefined,
    to: input.to || input.toCode || input.toAddress ? to : undefined,
    location: input.location || input.address ? location : undefined,
  };
  const graph = new Store(entities[input.kind].build(id, data));
  const add = (store: Store) => {
    graph.addQuads([...store]);
  };
  add(entities[target[input.kind]].build(booking, data));
  for (const [at, ticket] of tickets.entries())
    add(entities.Ticket.build(ticketNode(at), { name: ticket.name, file: ticket.url }));
  if (input.provider) add(entities.Organization.build(provider, { name: input.provider }));
  if (input.underName) add(entities.Person.build(underName, { name: input.underName }));
  for (const [node, name, code, address] of [
    [from, input.from, input.fromCode, input.fromAddress],
    [to, input.to, input.toCode, input.toAddress],
    [location, input.location, undefined, input.address],
  ] as const) {
    if (name || code || address) {
      add(entities.Place.build(node, { name, address }));
      if (code) add(entities.Airport.build(node, { iataCode: code }));
    }
  }
  // Generator gap: dateTime maps to Date, losing the original lexical UTC offset.
  // The facade validates ISO times; typed accessors keep manual bookings as xsd:dateTime
  // with that offset intact. The lead tracks a generator lexical-dateTime projection.
  for (const field of ["start", "end"] as const) {
    const value = input[field];
    if (!value) continue;
    // xsd:dateTime needs seconds even when a connector string used ISO minute precision;
    // an all-day date is written as xsd:date.
    const allDay = isAllDay(value);
    if ((!allDay && !/T\d{2}:\d{2}:\d{2}/.test(value)) || !parseReservationTime(value))
      throw new TypeError("Use a valid ISO date and time including seconds");
    const path = timePath(input.kind, field);
    OptionalAs.object(
      new TermWrapper(path.child ? booking : id, graph, DataFactory),
      SCHEMA + path.predicate,
      value,
      (text, factory) =>
        factory.literal(text, factory.namedNode(`${XSD}${allDay ? "date" : "dateTime"}`)),
    );
  }
  const parsed = parseReservations(graph, id, { manual: true })[0];
  if (
    !parsed ||
    (input.start && parsed.start !== input.start) ||
    (input.end && parsed.end !== input.end)
  )
    throw new TypeError("Use a valid ISO date and time, with an offset when known");
  return { graph, reservation: parsed };
}
export function serializeReservation(url: string, input: ReservationInput): Promise<string> {
  return entities[input.kind].storeToTurtle(buildReservation(url, input));
}
