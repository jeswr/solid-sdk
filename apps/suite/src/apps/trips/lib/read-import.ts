// AUTHORED-BY Claude Opus 5.6
/**
 * Reads a confirmation someone pastes or drops: an email's source, a saved page, a calendar file or
 * plain text. Everything happens in this browser, nothing in it is fetched or shown as HTML, and
 * whatever comes out starts unverified. The readers load only when they are needed.
 */
import {
  bookingFromEvent,
  bookingFromText,
  bookingName,
  bookingsFromMarkup,
  groupIntoTrips,
  importEmail,
  MAX_IMPORTED,
  type Reservation,
  type ReservationInput,
  type Trip,
} from "@jeswr/solid-trips";
import { localZone } from "@/apps/calendar/state/time-zone";

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_MARKUP = 1024 * 1024;
export interface ImportResult {
  /** Bookings the confirmation states in a form made for software. */
  bookings: ReservationInput[];
  /** Read from its words instead: a start on the form, for the person to check. */
  guess?: ReservationInput | undefined;
  /** Calendar events that could not be read. */
  skipped: number;
}
export class ImportError extends Error {}

const nothing: ImportResult = { bookings: [], skipped: 0 };
const unverified = (item: ReservationInput): ReservationInput => ({ ...item, trust: "unverified" });

async function fromMarkup(html: string): Promise<ReservationInput[]> {
  // Marketing mail can be long, but the markup of one this long is not worth the wait.
  if (new TextEncoder().encode(html).length > MAX_MARKUP) return [];
  const { extractEmailMarkup } = await import("@jeswr/pod-connectors/mail/markup");
  return importEmail(html, async (source) =>
    bookingsFromMarkup(extractEmailMarkup(source, { maxItems: MAX_IMPORTED })),
  );
}
async function fromCalendar(text: string, today: string): Promise<ImportResult> {
  const { importICal } = await import("@/apps/calendar/lib/ics");
  const bookings: ReservationInput[] = [];
  let skipped = 0;
  // One at a time, so an event this reader does not support costs only itself.
  for (const [block] of text.matchAll(/^BEGIN:VEVENT\r?$[\s\S]*?^END:VEVENT\r?$/gim)) {
    if (bookings.length >= MAX_IMPORTED) {
      skipped++;
      continue;
    }
    try {
      const { events } = importICal(
        `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:Trips\r\n${block}\r\nEND:VCALENDAR\r\n`,
      );
      for (const event of events)
        bookings.push(unverified(bookingFromEvent(event, { today, zone: localZone() })));
    } catch {
      skipped++;
    }
  }
  return { bookings, skipped };
}
function fromWords(text: string, today: string): ImportResult {
  const guess = bookingFromText(text, { today });
  return { ...nothing, guess: guess && unverified(guess) };
}
async function fromHtml(html: string, today: string): Promise<ImportResult> {
  const bookings = await fromMarkup(html);
  if (bookings.length) return { bookings, skipped: 0 };
  const { htmlToText } = await import("@jeswr/pod-connectors/mail/html-text");
  return fromWords(htmlToText(html), today);
}
async function fromMessage(source: string, today: string): Promise<ImportResult> {
  const { parseMail } = await import("@jeswr/pod-connectors/mail/parse");
  let mail: Awaited<ReturnType<typeof parseMail>>;
  try {
    mail = await parseMail(new TextEncoder().encode(source));
  } catch {
    return fromWords(source, today);
  }
  const marked = mail.html ? await fromMarkup(mail.html) : [];
  if (marked.length) return { bookings: marked, skipped: 0 };
  for (const file of mail.attachments) {
    if (!/^text\/calendar\b/i.test(file.contentType) && !/\.ics$/i.test(file.name)) continue;
    const events = await fromCalendar(new TextDecoder().decode(file.content), today);
    if (events.bookings.length) return events;
  }
  const body = [mail.subject, mail.text].filter(Boolean).join("\n");
  const read = fromWords(body, today);
  return read.guess || !mail.html ? read : fromHtml(mail.html, today);
}
/** Header lines at the very top, among them ones that only a saved or copied message has. */
const isMessage = (text: string) => {
  const head = text
    .trimStart()
    .slice(0, 20_000)
    .split(/\r?\n\r?\n/)[0] as string;
  return (
    /^[\w-]+:/.test(head) && /^(?:mime-version|content-type|received|message-id):/im.test(head)
  );
};
export async function readImport(text: string, today: string): Promise<ImportResult> {
  const source = text.trim();
  if (!source) return nothing;
  if (/^BEGIN:VCALENDAR/i.test(source)) return fromCalendar(source, today);
  if (isMessage(source)) return fromMessage(source, today);
  if (/^[[{]/.test(source)) {
    // The markup by itself, copied out of a message's source.
    const bookings = await fromMarkup(`<script type="application/ld+json">${source}</script>`);
    if (bookings.length) return { bookings, skipped: 0 };
  }
  if (/<\/?[a-z][^>]*>/i.test(source)) return fromHtml(source, today);
  return fromWords(source, today);
}
/** A file's text, once it is clear that it is text and of a size worth reading. */
export async function readImportFile(file: Blob, today: string): Promise<ImportResult> {
  if (file.size > MAX_FILE_BYTES)
    throw new ImportError(
      "This file is larger than 10 MB. Paste the part with your booking instead.",
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  const start = String.fromCharCode(...bytes.subarray(0, 4));
  if (start === "%PDF" || start.startsWith("PK") || bytes.subarray(0, 512).includes(0))
    throw new ImportError(
      "Trips can't read this kind of file. Use the email itself (.eml or .html) or a calendar file (.ics), or copy the text and paste it.",
    );
  return readImport(new TextDecoder().decode(bytes), today);
}
/** Dates and a name for a trip made of these bookings. */
export function newTripFor(
  bookings: readonly ReservationInput[],
  today: string,
): Pick<Trip, "name" | "destination" | "startDate" | "endDate"> {
  const dated: Reservation[] = bookings.map((item, at) => ({ ...item, id: `import:${at}` }));
  const suggested = groupIntoTrips(dated, [], { gapDays: 10_000 });
  const [first] = suggested;
  if (!first) {
    const [only] = bookings;
    return {
      name: only ? bookingName(only) : "New trip",
      startDate: today,
      endDate: today,
      destination: undefined,
    };
  }
  return {
    name: first.name,
    destination: first.destination,
    startDate: first.startDate,
    endDate: suggested.reduce(
      (end, trip) => (trip.endDate > end ? trip.endDate : end),
      first.endDate,
    ),
  };
}
