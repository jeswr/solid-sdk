// AUTHORED-BY Claude Opus 5.6
/**
 * What the booking form asks for each sort of booking, and how its fields become a booking. Dates
 * and times are typed as they are printed on the confirmation; the zone they are in is worked out
 * from the airport, the address or the destination, and can be changed.
 */
import {
  airport,
  airports,
  isAllDay,
  parseReservationTime,
  type ReservationInput,
  type ReservationKind,
  type TicketFile,
  type Trip,
  zonedTime,
  zoneOfPlace,
} from "@jeswr/solid-trips";
import { localZone } from "@/apps/calendar/state/time-zone";
import { readNumber, whichNumber } from "@/lib/amounts";
import { decimals, likelyCurrency, money } from "./cost";

export const kindLabels: Record<ReservationKind, string> = {
  FlightReservation: "Flight",
  TrainReservation: "Train",
  BusReservation: "Bus",
  LodgingReservation: "Place to stay",
  FoodEstablishmentReservation: "Restaurant",
  EventReservation: "Activity",
  RentalCarReservation: "Car hire",
};
export type TextField =
  | "title"
  | "number"
  | "provider"
  | "underName"
  | "reservationNumber"
  | "from"
  | "to"
  | "location"
  | "address";
interface Layout {
  main: [TextField, string][];
  start: string;
  end?: string;
  more: [TextField, string][];
}
const journey = (what: string, company: string): Layout => ({
  main: [
    ["from", "From"],
    ["to", "To"],
  ],
  start: "Departs",
  end: "Arrives",
  more: [
    ["number", `${what} number`],
    ["provider", company],
    ["underName", "Booked under"],
    ["title", "Name for this booking"],
  ],
});
const under: [TextField, string] = ["underName", "Booked under"];
export const layouts: Record<ReservationKind, Layout> = {
  FlightReservation: {
    ...journey("Flight", "Airline"),
    main: [
      ["number", "Flight number"],
      ["from", "From"],
      ["to", "To"],
    ],
    more: [["provider", "Airline"], under, ["title", "Name for this booking"]],
  },
  TrainReservation: journey("Train", "Train company"),
  BusReservation: journey("Bus", "Bus company"),
  LodgingReservation: {
    main: [
      ["title", "Name of the place"],
      ["address", "Address"],
    ],
    start: "Check in",
    end: "Check out",
    more: [["provider", "Booked with"], under],
  },
  FoodEstablishmentReservation: {
    main: [
      ["title", "Restaurant"],
      ["address", "Address"],
    ],
    start: "Reservation at",
    more: [["provider", "Booked with"], under],
  },
  EventReservation: {
    main: [
      ["title", "Activity"],
      ["location", "Venue"],
      ["address", "Address"],
    ],
    start: "Starts",
    end: "Ends",
    more: [["provider", "Booked with"], under],
  },
  RentalCarReservation: {
    main: [
      ["provider", "Hire company"],
      ["from", "Pick up from"],
      ["to", "Return to"],
    ],
    start: "Pick up",
    end: "Return",
    more: [["title", "Car"], under],
  },
};
const TRAVELS: ReadonlySet<ReservationKind> = new Set([
  "FlightReservation",
  "TrainReservation",
  "BusReservation",
  "RentalCarReservation",
]);
/** What someone may want on a trip before they know when. */
export const canWait = (kind: ReservationKind) => !TRAVELS.has(kind);
/** Each end has its own clock on a journey; a table or a room has one. */
export const twoClocks = (kind: ReservationKind) => TRAVELS.has(kind);

/** A zone picked by hand; `""` leaves times without one, {@link KEPT} keeps the stored offset. */
export type ZoneChoice = string | undefined;
export interface BookingDraft {
  kind: ReservationKind;
  text: Partial<Record<TextField, string>>;
  /** Something for the trip that has no date yet. */
  undated: boolean;
  startDay: string;
  startTime: string;
  endDay: string;
  endTime: string;
  startZone: ZoneChoice;
  endZone: ZoneChoice;
  /** As it was typed. */
  price: string;
  currency: string;
  notes: string;
  tickets: readonly TicketFile[];
}
type Dates = Pick<Trip, "startDate" | "endDate" | "destination">;
export const KEPT = "kept";

/** "London Heathrow (LHR)": what the form shows for an end of a journey. */
export function endpoint(name: string | undefined, code: string | undefined): string {
  if (!code) return name ?? "";
  return `${name ?? airport(code)?.name ?? ""} (${code})`.trim();
}
/**
 * The place someone typed: a suggestion with its code in brackets or, for a flight, a code or an
 * airport's city by itself.
 */
export function readEndpoint(value: string, flight: boolean): { name?: string; code?: string } {
  const text = value.trim();
  if (!text) return {};
  const bracketed = /^(.*?)\s*\(([A-Za-z]{3})\)$/.exec(text);
  if (bracketed) {
    const code = (bracketed[2] as string).toUpperCase();
    const name = bracketed[1] || airport(code)?.name;
    return { code, ...(name && { name }) };
  }
  if (!flight) return { name: text };
  const same = airports().filter(({ name, city }) =>
    [name, city].some((known) => known.toLowerCase() === text.toLowerCase()),
  );
  // "Lisbon" can only mean one airport; "London" cannot. "Goa" is the city, "GOA" is Genoa.
  const isCode = /^[A-Za-z]{3}$/.test(text) && (text === text.toUpperCase() || !same.length);
  if (!isCode)
    return same.length === 1 && same[0] ? { name: text, code: same[0].code } : { name: text };
  const known = airport(text);
  if (known) return { name: known.name, code: known.code };
  return text === text.toUpperCase() ? { code: text } : { name: text };
}
/** The zone the times at one end are in, unless the person says otherwise. */
export function likelyZone(draft: BookingDraft, end: "start" | "end", trip: Dates): string {
  const { kind, text } = draft;
  const there = zoneOfPlace(trip.destination);
  if (!twoClocks(kind))
    return zoneOfPlace(text.address) ?? zoneOfPlace(text.location) ?? there ?? localZone();
  const own = (value: string | undefined) => {
    const { name, code } = readEndpoint(value ?? "", kind === "FlightReservation");
    return airport(code)?.zone ?? zoneOfPlace(name);
  };
  if (kind === "RentalCarReservation")
    return (
      (end === "end" ? own(text.to) : undefined) ??
      own(text.from) ??
      own(text.to) ??
      there ??
      localZone()
    );
  const known = own(end === "start" ? text.from : text.to);
  if (known) return known;
  // Without a place, a trip starts out from home and comes back to it.
  const leaving = draft.startDay <= trip.startDate;
  const returning = draft.startDay >= trip.endDate && !leaving;
  const home = end === "start" ? leaving : returning;
  return home ? localZone() : (there ?? localZone());
}
const chosenZone = (draft: BookingDraft, end: "start" | "end", trip: Dates) =>
  (end === "end" && twoClocks(draft.kind) ? draft.endZone : draft.startZone) ??
  likelyZone(draft, end, trip);
const wall = (day: string, time: string) => `${day}T${time}:00`;
const inZone = (local: string, zone: string) => (zone ? zonedTime(local, zone) : local);
const utc = (value: string) => value.replace(/Z$/, "+00:00");

/** A new booking: today's best guesses for its times, everything else empty. */
export function newDraft(
  kind: ReservationKind,
  trip: Dates,
  day = trip.startDate,
  currency = likelyCurrency([]),
): BookingDraft {
  const stay = kind === "LodgingReservation";
  const hire = kind === "RentalCarReservation";
  const later = trip.endDate > day ? trip.endDate : day;
  return {
    kind,
    text: {},
    undated: false,
    startDay: day,
    startTime: stay ? "15:00" : "",
    endDay: stay || hire ? later : day,
    endTime: stay ? "11:00" : "",
    startZone: undefined,
    endZone: undefined,
    price: "",
    currency,
    notes: "",
    tickets: [],
  };
}
/**
 * The form for a booking that exists, or that was read from a confirmation. `checking` is for one
 * the person is about to confirm: a time that names no zone then gets the likely one.
 */
export function draftOf(
  item: ReservationInput,
  trip: Dates,
  checking = false,
  currency?: string,
): BookingDraft {
  const text: BookingDraft["text"] = {};
  for (const field of [
    "title",
    "number",
    "provider",
    "underName",
    "reservationNumber",
    "location",
    "address",
  ] as const)
    if (item[field]) text[field] = item[field];
  if (item.from || item.fromCode) text.from = endpoint(item.from, item.fromCode);
  if (item.to || item.toCode) text.to = endpoint(item.to, item.toCode);
  const blank = newDraft(item.kind, trip, undefined, item.currency ?? currency);
  const split = (value: string | undefined, day: string, time: string): [string, string] =>
    value ? [value.slice(0, 10), isAllDay(value) ? "" : value.slice(11, 16)] : [day, time];
  const [startDay, startTime] = split(item.start, blank.startDay, blank.startTime);
  const lasts = item.kind === "LodgingReservation" || item.kind === "RentalCarReservation";
  const [endDay, endTime] = split(item.end, lasts && !item.start ? blank.endDay : startDay, "");
  const draft: BookingDraft = {
    ...blank,
    text,
    undated: !item.start && !item.end && !checking,
    price: item.price === undefined ? "" : String(item.price),
    notes: item.notes ?? "",
    tickets: item.tickets ?? [],
    startDay,
    startTime,
    endDay,
    endTime,
  };
  /** The likely zone when it gives the stored offset, and otherwise exactly what is stored. */
  const zone = (value: string | undefined, end: "start" | "end"): ZoneChoice => {
    if (!value || isAllDay(value)) return undefined;
    if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return checking ? undefined : "";
    const likely = likelyZone(draft, end, trip);
    return zonedTime(value, likely).slice(-6) === utc(value).slice(-6) ? undefined : KEPT;
  };
  draft.startZone = zone(item.start, "start");
  draft.endZone = zone(item.end, "end");
  // One choice covers both ends of a stay, so it must not lose an unusual offset at either.
  if (!twoClocks(item.kind)) draft.startZone ??= draft.endZone;
  return draft;
}
export type DraftResult =
  | { booking: ReservationInput }
  | { error: string; field: "start" | "end" | "price" };
/** The price that was typed. An empty one is none. */
function priceOf(
  { price, currency }: BookingDraft,
  original?: ReservationInput,
): { price?: number } | { error: string } {
  if (!price.trim()) return {};
  // What was not touched needs no second reading, however another app wrote it.
  if (original?.price !== undefined && price === String(original.price))
    if (currency === original.currency) return { price: original.price };
  const digits = decimals(currency);
  const read = readNumber(price, { currency, digits });
  if (read.kind === "unclear") return { error: whichNumber(read) };
  const value = read.kind === "number" ? Number(read.value) : Number.NaN;
  // Nothing is rounded without a word.
  if (!(value >= 0 && value <= 1e9 && value === Number(value.toFixed(digits))))
    return { error: `Enter the cost as an amount, such as ${money(48.5, currency)}.` };
  return { price: value };
}
/**
 * The booking a filled-in form describes. `original` is the one being edited: whatever the form
 * does not show about it stays, and a time that was not touched keeps its exact spelling.
 */
export function bookingOf(
  draft: BookingDraft,
  trip: Dates,
  original?: ReservationInput,
): DraftResult {
  const { kind } = draft;
  const layout = layouts[kind];
  const value = (field: TextField) => draft.text[field]?.trim() || undefined;
  if (!draft.undated && !draft.startDay)
    return { error: `Choose the date for “${layout.start}”.`, field: "start" };
  const read = (end: "start" | "end") => {
    const [day, time] =
      end === "start" ? [draft.startDay, draft.startTime] : [draft.endDay, draft.endTime];
    // A year typed with five digits has no time zone to work out; it is refused below.
    if (!time || day.length > 10) return day;
    const zone = chosenZone(draft, end, trip);
    const before = original?.[end];
    const local = wall(day, time);
    if (zone !== KEPT) return inZone(local, zone);
    // Same day and time: the seconds and the offset stay as they were.
    if (before?.slice(0, 16) === local.slice(0, 16)) return before;
    return local + (/(?:Z|[+-]\d{2}:\d{2})$/.exec(before ?? "")?.[0] ?? "");
  };
  const start = draft.undated ? undefined : read("start");
  const lasts = kind === "LodgingReservation";
  // An end date alone says something about a stay or a hire. For a journey it is only a default.
  const hasEnd =
    !draft.undated &&
    !!layout.end &&
    !!draft.endDay &&
    (!!draft.endTime ||
      lasts ||
      (!draft.startTime && draft.endDay !== draft.startDay) ||
      (kind === "RentalCarReservation" && draft.endDay !== draft.startDay));
  const end = hasEnd ? read("end") : undefined;
  if ((start && !parseReservationTime(start)) || (end && !parseReservationTime(end)))
    return {
      error: "Check the dates and times.",
      field: start && !parseReservationTime(start) ? "start" : "end",
    };
  if (start && end && backwards(start, end, twoClocks(kind)))
    return { error: `“${layout.end}” must be after “${layout.start}”.`, field: "end" };
  const cost = priceOf(draft, original);
  if ("error" in cost) return { ...cost, field: "price" };
  const from = readEndpoint(draft.text.from ?? "", kind === "FlightReservation");
  const to = readEndpoint(draft.text.to ?? "", kind === "FlightReservation");
  const booking: ReservationInput = {
    ...original,
    kind,
    title: value("title"),
    number: value("number"),
    provider: value("provider"),
    underName: value("underName"),
    reservationNumber: value("reservationNumber"),
    location: value("location"),
    address: value("address"),
    from: from.name,
    fromCode: from.code,
    to: to.name,
    toCode: to.code,
    start,
    end,
    // The status address that schema.org gives a booking that stands.
    status: original?.status ?? (start ? "http://schema.org/ReservationConfirmed" : undefined),
    price: cost.price,
    currency: cost.price === undefined ? undefined : draft.currency,
    notes: draft.notes.trim() || undefined,
    tickets: draft.tickets.length ? [...draft.tickets] : undefined,
  };
  return { booking };
}
const zoned = /(?:Z|[+-]\d{2}:\d{2})$/;
function backwards(start: string, end: string, journeys: boolean): boolean {
  if (isAllDay(start) || isAllDay(end)) return end.slice(0, 10) < start.slice(0, 10);
  if (zoned.test(start) && zoned.test(end)) return Date.parse(end) < Date.parse(start);
  // One end has no zone: a journey across the date line may arrive "before" it left.
  const days = (value: string) => Date.parse(`${value.slice(0, 19)}Z`);
  return days(end) < days(start) - (journeys ? 86_400_000 : 0);
}
/** "Lisbon", for a hint such as "Lisbon time". */
export const zoneCity = (zone: string) => (zone.split("/").at(-1) as string).replaceAll("_", " ");
