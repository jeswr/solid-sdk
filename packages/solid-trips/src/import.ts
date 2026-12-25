// AUTHORED-BY Claude Opus 5.6
/**
 * Bookings out of a confirmation someone already has: schema.org email markup, calendar events, or
 * plain text. Pure functions over inert data. They never fetch, never render and never decide
 * trust; `importEmail` and the review step in the app do that.
 */
import { isPrice, parseReservationTime } from "./model.js";
import { airport, atZone, isTimeZone, zonedTime, zoneOfPlace } from "./places.js";
import { type ReservationInput, type ReservationKind, reservationKinds } from "./types.js";

export type MarkupValue = string | number | boolean | MarkupNode;
/** What the mail connector's extractor returns for one schema.org item. */
export interface MarkupNode {
  readonly type?: string | undefined;
  readonly properties: { readonly [name: string]: readonly MarkupValue[] | undefined };
}
/** The most bookings read from one file. */
export const MAX_IMPORTED = 100;
const MAX_FIELD = 500;
const MAX_TEXT = 100_000;
/** Of each calendar event's description, since one file can hold many. */
const MAX_DESCRIPTION = 10_000;
/**
 * Up to a few capitalised words in a row. The text comes from strangers, so a word is only tried
 * from its first letter and has a longest length: a long run of capitals would otherwise be read
 * again from every letter in it, which takes minutes.
 */
const words = (marks: string, before: string, after: string, most: number) =>
  `(?:${before}\\p{Lu}[\\p{L}${marks}-]{0,40}${after}){1,${most}}`;
const PLACE = `\\p{Lu}[\\p{L}'’.-]{0,40}(?:${words("'’.", " ", "", 3)})?`;
const ROUTE_WORDS = new RegExp(`\\b[Ff]rom:? (${PLACE})\\s+[Tt]o:? (${PLACE})`, "u");
const ROUTE_ARROW = new RegExp(`(?<!\\p{L})(${PLACE}) ?(?:→|->) ?(${PLACE})`, "u");
const HOTEL = new RegExp(
  `(?<!\\p{L})(?:(?:Hotel|Hostel|Casa|Villa)${words("'’&", " ", "", 4)}|${words("'’&", "", " ", 4)}(?:Hotel|Hostel|Inn|Apartments|Resort|Lodge|Guest ?[Hh]ouse|B&B))`,
  "u",
);

const clean = (value: string | undefined): string | undefined =>
  value?.replace(/\s+/g, " ").trim().slice(0, MAX_FIELD) || undefined;
function text(node: MarkupNode | undefined, ...names: string[]): string | undefined {
  for (const name of names)
    for (const value of node?.properties[name] ?? [])
      if (typeof value === "string" || typeof value === "number") {
        const found = clean(String(value));
        if (found) return found;
      }
  return undefined;
}
function child(node: MarkupNode | undefined, ...names: string[]): MarkupNode | undefined {
  for (const name of names)
    for (const value of node?.properties[name] ?? []) if (typeof value === "object") return value;
  return undefined;
}
/** A name given directly, or on a node of its own. */
const named = (node: MarkupNode | undefined, ...names: string[]) =>
  text(node, ...names) ?? text(child(node, ...names), "name");
function address(node: MarkupNode | undefined): string | undefined {
  const direct = text(node, "address");
  if (direct) return direct;
  const postal = child(node, "address");
  if (!postal) return undefined;
  const parts = ["streetAddress", "addressLocality", "addressRegion", "postalCode"].map((name) =>
    text(postal, name),
  );
  parts.push(named(postal, "addressCountry"));
  return clean([...new Set(parts.filter(Boolean))].join(", "));
}
/**
 * Senders write "2027-01-08 09:30", "…T09:30+0100" and worse. Returns the ISO spelling a booking
 * keeps, or nothing. A time without an offset gets one only when `zone` is certain.
 */
function time(value: string | undefined, zone: string | undefined): string | undefined {
  const match =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?)? ?(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      value ?? "",
    );
  if (!match) return undefined;
  const [, date = "", clock, seconds = "00", offset] = match;
  if (!clock) return parseReservationTime(date);
  const zoned =
    offset && (offset.length === 5 ? `${offset.slice(0, 3)}:${offset.slice(3)}` : offset);
  const iso = parseReservationTime(`${date}T${clock}:${seconds}${zoned?.toUpperCase() ?? ""}`);
  if (!iso || !zone) return iso;
  if (!offset) return zonedTime(iso, zone);
  // An instant in UTC is not the time on the airport's clock; anything else already is.
  return iso.endsWith("Z") ? atZone(iso, zone) : iso;
}
const kinds: ReadonlySet<string> = new Set(reservationKinds);

/** Bookings among the items an email marks up; orders and parcels are not bookings. */
export function bookingsFromMarkup(items: readonly MarkupNode[]): ReservationInput[] {
  const found: ReservationInput[] = [];
  for (const item of items) {
    if (found.length >= MAX_IMPORTED) break;
    if (!kinds.has(item.type ?? "")) continue;
    const kind = item.type as ReservationKind;
    const about = child(item, "reservationFor");
    const booking: ReservationInput = {
      kind,
      reservationNumber: text(item, "reservationNumber", "reservationId"),
      underName: named(item, "underName"),
      status: text(item, "reservationStatus"),
      provider:
        named(about, "airline", "provider", "rentalCompany") ??
        named(item, "provider", "bookingAgent", "broker"),
    };
    const ends = (from: MarkupNode | undefined, to: MarkupNode | undefined) => {
      const start = airport(text(from, "iataCode"));
      const end = airport(text(to, "iataCode"));
      booking.from = text(from, "name");
      booking.to = text(to, "name");
      booking.fromCode = text(from, "iataCode")?.toUpperCase();
      booking.toCode = text(to, "iataCode")?.toUpperCase();
      booking.fromAddress = address(from);
      booking.toAddress = address(to);
      return [start?.zone ?? zoneOfPlace(booking.from), end?.zone ?? zoneOfPlace(booking.to)];
    };
    if (kind === "FlightReservation") {
      const [from, to] = ends(child(about, "departureAirport"), child(about, "arrivalAirport"));
      const number = text(about, "flightNumber");
      const carrier = text(child(about, "airline"), "iataCode");
      booking.number = number && carrier && /^\d+$/.test(number) ? carrier + number : number;
      booking.start = time(text(about, "departureTime"), from);
      booking.end = time(text(about, "arrivalTime"), to);
    } else if (kind === "TrainReservation" || kind === "BusReservation") {
      const train = kind === "TrainReservation";
      const [from, to] = ends(
        child(about, train ? "departureStation" : "departureBusStop"),
        child(about, train ? "arrivalStation" : "arrivalBusStop"),
      );
      booking.from ??= text(about, train ? "departureStation" : "departureBusStop");
      booking.to ??= text(about, train ? "arrivalStation" : "arrivalBusStop");
      booking.number = text(
        about,
        ...(train ? ["trainNumber", "trainName"] : ["busNumber", "busName"]),
      );
      booking.start = time(text(about, "departureTime"), from);
      booking.end = time(text(about, "arrivalTime"), to);
    } else if (kind === "RentalCarReservation") {
      const [from, to] = ends(child(item, "pickupLocation"), child(item, "dropoffLocation"));
      booking.title = text(about, "name", "model");
      booking.start = time(text(item, "pickupTime"), from);
      booking.end = time(text(item, "dropoffTime"), to);
    } else {
      booking.title = text(about, "name");
      const venue = kind === "EventReservation" ? child(about, "location") : about;
      booking.address = address(venue);
      if (kind === "EventReservation")
        booking.location = text(about, "location") ?? text(venue, "name");
      const zone = zoneOfPlace(booking.address) ?? zoneOfPlace(booking.location);
      const [start, end] =
        kind === "LodgingReservation"
          ? [text(item, "checkinTime"), text(item, "checkoutTime")]
          : kind === "EventReservation"
            ? [text(about, "startDate"), text(about, "endDate")]
            : [text(item, "startTime"), text(item, "endTime")];
      booking.start = time(start, zone);
      booking.end = time(end, zone);
    }
    const price = text(item, "totalPrice", "price");
    const currency = text(item, "priceCurrency");
    // Only a plain amount: "1.234" is a thousand to some senders, and "from 12" is no price.
    if (price && /^\d{1,9}(?:\.\d{1,2})?$/.test(price) && isPrice(Number(price), currency)) {
      booking.price = Number(price);
      booking.currency = currency;
    }
    // Nothing to go on: no time, no reference and no name would only be an empty card.
    if (booking.start || booking.reservationNumber || booking.title || booking.number)
      found.push(sensible(booking));
  }
  return found;
}
/** An end before its start is a sender's mistake: keep the start and let the person add the end. */
function sensible(booking: ReservationInput): ReservationInput {
  const { start, end } = booking;
  const zoned = /(?:Z|[+-]\d{2}:\d{2})$/;
  if (start && end) {
    const both = start.length > 10 && end.length > 10 && zoned.test(start) && zoned.test(end);
    const backwards = both
      ? Date.parse(end) < Date.parse(start)
      : end.replace(zoned, "") < start.replace(zoned, "").slice(0, end.length);
    if (backwards) booking.end = undefined;
  }
  return Object.fromEntries(
    Object.entries(booking).filter(([, value]) => value !== undefined),
  ) as unknown as ReservationInput;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
interface Found {
  at: number;
  value: string;
}
function day(year: number, month: number, date: number): string | undefined {
  return parseReservationTime(
    `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`,
  );
}
/** Dates in the order they appear. One without a year is its next occurrence after `today`. */
function dates(source: string, today: string): Found[] {
  const found: Found[] = [];
  const starts = new Set<number>();
  const add = (at: number, value: string | undefined) => {
    if (!value) return;
    found.push({ at, value });
    starts.add(at);
  };
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const year = (value: string | undefined, monthOf: number, date: number) => {
    if (value) return value.length === 2 ? 2000 + Number(value) : Number(value);
    const now = Number(today.slice(0, 4));
    return (day(now, monthOf, date) ?? "") < today ? now + 1 : now;
  };
  for (const m of source.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})(?!\d)/g))
    add(m.index, day(Number(m[1]), Number(m[2]), Number(m[3])));
  for (const m of source.matchAll(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)?[ -]${MONTH}\\b[.,]?(?:[ -]['’]?(20\\d{2})\\b)?`,
      "gi",
    ),
  )) {
    const at = month(m[2] as string);
    add(m.index, day(year(m[3], at, Number(m[1])), at, Number(m[1])));
  }
  for (const m of source.matchAll(
    new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)(?:,? (20\\d{2})\\b)?`, "gi"),
  )) {
    // "8 January 2027" also contains "January 20"; the longer reading above has it already.
    if (Array.from({ length: 11 }, (_, back) => m.index - 1 - back).some((at) => starts.has(at)))
      continue;
    const at = month(m[1] as string);
    add(m.index, day(year(m[3], at, Number(m[2])), at, Number(m[2])));
  }
  // Day first, as in most of the world, unless that is impossible.
  for (const m of source.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|\d{2})\b/g)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const full = year(m[3], 1, 1);
    add(m.index, b > 12 ? day(full, a, b) : day(full, b, a));
  }
  return found.sort((a, b) => a.at - b.at);
}
function times(source: string): Found[] {
  const found: Found[] = [];
  for (const m of source.matchAll(
    /(?<![\d:.+-])(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})? ?(am|pm|a\.m\.|p\.m\.)?(?![\d:]|\.\d|[/%])/gi,
  )) {
    const half = m[3]?.[0]?.toLowerCase();
    // "3pm" is a time; "3" and "3.50" are not.
    if (!half && (!m[2] || !m[0].includes(":"))) continue;
    let hour = Number(m[1]);
    if (half && (hour > 12 || hour === 0)) continue;
    if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
    const minute = Number(m[2] ?? 0);
    if (hour > 23 || minute > 59) continue;
    found.push({
      at: m.index,
      value: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    });
  }
  return found;
}
const SIGNS: [ReservationKind, RegExp][] = [
  ["FlightReservation", /\b(?:flights?|airlines?|airways|boarding|airport|cabin bag)\b/gi],
  ["TrainReservation", /\b(?:trains?|rail|railway|station|platform|coach [A-Z0-9]\b)/gi],
  ["BusReservation", /\b(?:bus|buses|coach (?:station|travel|ticket)|bus stop)\b/gi],
  [
    "LodgingReservation",
    /\b(?:hotels?|hostel|apartment|guest ?house|check[- ]?out|nights?|rooms?|your stay)\b/gi,
  ],
  [
    "FoodEstablishmentReservation",
    /\b(?:restaurant|table (?:for|at|is|reservation|booking|booked)|dinner|lunch|brunch|bistro|party of)\b/gi,
  ],
  [
    "RentalCarReservation",
    /\b(?:car (?:hire|rental)|hire car|rental car|pick[- ]?up|drop[- ]?off)\b/gi,
  ],
  [
    "EventReservation",
    /\b(?:concert|tickets?|doors open|venue|performance|exhibition|festival)\b/gi,
  ],
];
const FROM: Record<ReservationKind, RegExp> = {
  FlightReservation: /\b(?:depart(?:s|ure|ing)?|leaves?|outbound|take[- ]?off)\b/i,
  TrainReservation: /\b(?:depart(?:s|ure|ing)?|leaves?)\b/i,
  BusReservation: /\b(?:depart(?:s|ure|ing)?|leaves?)\b/i,
  LodgingReservation: /\b(?:check[- ]?in|arriv(?:e|al|ing))\b/i,
  FoodEstablishmentReservation: /\b(?:date|when|time|reservation (?:at|for|on)|table)\b/i,
  EventReservation: /\b(?:date|when|starts?|doors open)\b/i,
  RentalCarReservation: /\b(?:pick[- ]?up|collect(?:ion)?)\b/i,
};
const TO: Record<ReservationKind, RegExp | undefined> = {
  FlightReservation: /\b(?:arriv(?:es?|al|ing)|lands?|landing)\b/i,
  TrainReservation: /\barriv(?:es?|al|ing)\b/i,
  BusReservation: /\barriv(?:es?|al|ing)\b/i,
  LodgingReservation: /\b(?:check[- ]?out|depart(?:ure|ing)?)\b/i,
  FoodEstablishmentReservation: undefined,
  EventReservation: undefined,
  RentalCarReservation: /\b(?:drop[- ]?off|return(?:ed)?)\b/i,
};
/** Letters before a number that are not an airline. */
const NOT_AIRLINES = new Set(
  "AM PM NO ID ON AT TO IN BY OR OF IS IT AS WE MY GB US EU UK HR".split(" "),
);

/** The booking reference: a code after a word that announces one. */
function reference(source: string): string | undefined {
  for (const m of source.matchAll(
    /\b(?:booking|confirmation|reservation|reference|record locator|pnr|ref)\b[ ]?(?:(?:reference|number|code|no\.?|ref\.?|id)\b\.?)?(?: is)?[ :#\n]{1,4}([A-Z\d][A-Z\d-]{3,19})\b/gi,
  )) {
    const code = m[1] as string;
    // The pattern ignores case, so an ordinary word has to be told apart from a code.
    if (code !== code.toUpperCase() || (!/\d/.test(code) && !/^[A-Z]{5,8}$/.test(code))) continue;
    if (!/^\d{4}-\d{2}/.test(code)) return code;
  }
  return undefined;
}
export interface ReadTextOptions {
  /** The person's own calendar day, for dates written without a year. */
  today: string;
}
/**
 * The obvious facts in a confirmation with no markup, to prefill a form that a person then checks.
 * It says nothing when it finds nothing worth prefilling.
 */
export function bookingFromText(
  raw: string,
  { today }: ReadTextOptions,
): ReservationInput | undefined {
  return readWords(plain(raw), today);
}
const plain = (raw: string) => raw.slice(0, MAX_TEXT).replace(/[^\S\n]+/g, " ");
/** A line that opens the way back, as in "Return: Sunday 10 January". */
const WAY_BACK = /^ ?(?:your )?(?:return|inbound|homeward)\b/gim;
const JOURNEYS: ReadonlySet<string> = new Set([
  "FlightReservation",
  "TrainReservation",
  "BusReservation",
]);
/**
 * As `bookingFromText`, with the way back as a booking of its own when the words give it a line and
 * a date. Anything less certain stays one booking.
 */
export function bookingsFromText(raw: string, { today }: ReadTextOptions): ReservationInput[] {
  const source = plain(raw);
  const whole = readWords(source, today);
  if (!whole) return [];
  if (!JOURNEYS.has(whole.kind)) return [whole];
  // "Return flights to Lisbon" may be the subject, so more than one line is tried.
  for (const { index } of [...source.matchAll(WAY_BACK)].slice(0, 5)) {
    const out = readWords(source.slice(0, index), today, whole.kind);
    const back = readWords(source.slice(index), today, whole.kind);
    if (!out?.start || !back?.start || back.start < out.start) continue;
    if (!out.from || !out.to) continue;
    if (!back.from && !back.to) {
      back.from = out.to;
      back.to = out.from;
      if (out.fromCode && out.toCode) {
        back.fromCode = out.toCode;
        back.toCode = out.fromCode;
      }
    }
    // The same journey told twice is one booking.
    if (back.from === out.from || back.to === out.to) continue;
    const shared = whole.reservationNumber;
    return [out, back].map((leg) =>
      shared && !leg.reservationNumber ? { ...leg, reservationNumber: shared } : leg,
    );
  }
  return [whole];
}
function readWords(
  source: string,
  today: string,
  known?: ReservationKind,
): ReservationInput | undefined {
  const reservationNumber = reference(source);
  const flight =
    /\bflight(?: ?(?:number|no\.?|#))?[: ]+([A-Z][A-Z\d]|\d[A-Z]) ?(\d{1,4})\b/i.exec(source) ??
    [...source.matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z]) ?(\d{2,4})\b/g)].find(
      // "Booking reference: TB9912" looks like a flight number too.
      (m) => !NOT_AIRLINES.has(m[1] as string) && !reservationNumber?.startsWith(`${m[1]}${m[2]}`),
    );
  const scores = SIGNS.map(([kind, signs]) => ({ kind, score: source.match(signs)?.length ?? 0 }));
  const best = scores.reduce((top, next) => (next.score > top.score ? next : top));
  const kind: ReservationKind =
    known ?? (best.score ? best.kind : flight ? "FlightReservation" : "EventReservation");
  const booking: ReservationInput = { kind };
  if (reservationNumber) booking.reservationNumber = reservationNumber;
  if (kind === "FlightReservation") {
    if (flight) booking.number = `${flight[1]}${flight[2]}`.toUpperCase();
    // Codes in brackets are surest, then two joined by an arrow or a dash, then any known ones.
    for (const pattern of [
      /\(([A-Z]{3})\)/g,
      /\b([A-Z]{3})(?= ?(?:→|->|–|—|-|to|>) ?[A-Z]{3}\b)|(?<=\b[A-Z]{3} ?(?:→|->|–|—|-|to|>) ?)([A-Z]{3})\b/g,
      /\b([A-Z]{3})\b/g,
    ]) {
      const codes = [...source.matchAll(pattern)]
        .map((m) => m[1] ?? m[2])
        .filter((code) => airport(code));
      const [from, to] = [...new Set(codes)];
      if (!from || !to) continue;
      booking.fromCode = from;
      booking.toCode = to;
      booking.from = airport(from)?.name;
      booking.to = airport(to)?.name;
      break;
    }
  }
  if (JOURNEYS.has(kind) && !booking.fromCode) {
    const route = ROUTE_WORDS.exec(source) ?? ROUTE_ARROW.exec(source);
    if (route) {
      booking.from = route[1];
      booking.to = route[2];
    }
  }
  if (kind === "LodgingReservation") {
    booking.title = clean(HOTEL.exec(source)?.[0]);
  }
  const allDates = dates(source, today);
  const allTimes = times(source);
  /** The date and time that belong to a label: just after it, or else the last date before it. */
  const near = (
    label: RegExp | undefined,
  ): { date: Found | undefined; time: Found | undefined } => {
    const at = label ? source.search(label) : -1;
    if (at < 0) return { date: undefined, time: undefined };
    const after = (list: Found[], reach: number) =>
      list.find((item) => item.at >= at && item.at - at < reach);
    return {
      date: after(allDates, 100) ?? allDates.filter((item) => item.at < at).at(-1),
      time: after(allTimes, 140),
    };
  };
  const start = near(FROM[kind]);
  const end = near(TO[kind]);
  start.date ??= allDates[0];
  start.time ??= allTimes.find((item) => item.at !== end.time?.at);
  if (start.time && end.time?.at === start.time.at)
    end.time = allTimes.find((item) => item.at > (start.time as Found).at);
  const join = (found: { date: Found | undefined; time: Found | undefined }) =>
    found.date && (found.time ? `${found.date.value}T${found.time.value}:00` : found.date.value);
  booking.start = join(start);
  if (TO[kind] && end.time && !end.date) end.date = start.date;
  if (TO[kind] && (end.time || kind === "LodgingReservation")) booking.end = join(end);
  if (booking.end === booking.start) booking.end = undefined;
  return booking.start || booking.reservationNumber || booking.fromCode
    ? sensible(booking)
    : undefined;
}

/** One calendar event, in the shape the Calendar app's iCalendar reader gives. */
export interface CalendarLikeEvent {
  name: string;
  start: string;
  end?: string | undefined;
  tzid?: string | undefined;
  endTzid?: string | undefined;
  location?: string | undefined;
  description?: string | undefined;
}
const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/**
 * A calendar event as a booking. The event's own times are facts and are kept; what sort of booking
 * it is, its reference and its airports are read from its words.
 */
export function bookingFromEvent(
  event: CalendarLikeEvent,
  options: ReadTextOptions & { zone: string },
): ReservationInput {
  // Its own date stands last, so that there is always enough to say what sort of booking it is.
  const words = [
    clean(event.name),
    clean(event.location),
    event.description?.slice(0, MAX_DESCRIPTION),
    event.start.slice(0, 10),
  ]
    .filter(Boolean)
    .join("\n");
  const read = bookingFromText(words, options);
  // Times found in the description describe the same event less well than its own.
  const { start: _start, end: _end, ...facts } = read ?? { kind: "EventReservation" as const };
  const title = clean(event.name);
  const booking: ReservationInput = { ...facts, title };
  const place = clean(event.location);
  const from = airport(booking.fromCode)?.zone ?? zoneOfPlace(booking.from) ?? zoneOfPlace(place);
  const to = airport(booking.toCode)?.zone ?? zoneOfPlace(booking.to) ?? from;
  if (place) {
    if (
      booking.kind === "FlightReservation" ||
      booking.kind === "TrainReservation" ||
      booking.kind === "BusReservation"
    )
      booking.from ??= place;
    else if (booking.kind === "RentalCarReservation") booking.from = place;
    else booking.address = place;
  }
  const clock = (value: string | undefined, tzid: string | undefined, zone: string | undefined) => {
    if (!value || value.length === 10) return value;
    if (value.endsWith("Z")) return atZone(value, zone ?? options.zone);
    if (isTimeZone(tzid)) return zonedTime(value, tzid);
    return zone ? zonedTime(value, zone) : value;
  };
  booking.start = clock(event.start, event.tzid, from);
  booking.end = clock(event.end, event.endTzid, to);
  // An all-day event ends on the day after its last. For a stay that day is the check-out.
  if (event.end?.length === 10 && booking.kind !== "LodgingReservation")
    booking.end = shift(event.end, -1);
  if (booking.end === booking.start) booking.end = undefined;
  return sensible(booking);
}
