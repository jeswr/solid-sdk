// AUTHORED-BY Claude Opus 5.6
/**
 * What the code on a boarding pass says in plain characters (IATA's bar coded boarding pass, whose
 * first 60 characters are the same for every airline): who flies, where from and to, when and in
 * which seat. Reading it saves typing it.
 */
import { parseCode } from "./card-code";
import { storedDay } from "./dates";

export interface CardDetails {
  name?: string | undefined;
  identifier?: string | undefined;
  issuer?: string | undefined;
  holder?: string | undefined;
  /** `YYYY-MM-DD`. */
  date?: string | undefined;
  notes?: string | undefined;
}
const DAY = 86_400_000;
/** A pass may be kept for a while after the flight, and flights are sold a year ahead. */
const KEPT_DAYS = 60;

/** "WILDER/ALICE MRS" as "Alice Wilder". */
function personName(printed: string): string {
  const [family = "", given = ""] = printed.trim().split("/");
  const first = given.replace(/ (?:MR|MRS|MS|MISS|MSTR|MX|DR)$/, "");
  return `${first} ${family}`
    .trim()
    .toLowerCase()
    .replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase());
}
/** The pass has the day of the year and no year: the first such day that isn't long over. */
function flightDay(dayOfYear: number, now: Date): string | undefined {
  const earliest = now.getTime() - KEPT_DAYS * DAY;
  for (const year of [-1, 0, 1].map((step) => now.getUTCFullYear() + step)) {
    const day = new Date(Date.UTC(year, 0, dayOfYear));
    if (day.getUTCFullYear() === year && day.getTime() >= earliest) return storedDay(day);
  }
  return undefined;
}
/** The details in a boarding pass's code; undefined for any other code. */
export function boardingPassDetails(token: string, now: Date): CardDetails | undefined {
  const content = parseCode(token)?.content ?? "";
  const [, name, reference, from, to, airline, flight, day, seat] =
    /^M\d(.{20})[E ](.{7})([A-Z]{3})([A-Z]{3})([A-Z0-9]{2}[A-Z0-9 ])(\d{4}[A-Z ])(\d{3})[A-Z ](.{4})/.exec(
      content,
    ) ?? [];
  if (!name || !reference || !airline || !flight || !seat) return undefined;
  const row = seat.trim().replace(/^0+/, "");
  return {
    name: `Flight ${from} to ${to}`,
    identifier: reference.trim() || undefined,
    holder: personName(name) || undefined,
    date: flightDay(Number(day), now),
    notes: [
      `Flight: ${airline.trim()} ${flight.trim().replace(/^0+(?=\d)/, "")}`,
      row && /\d/.test(row) && `Seat: ${row}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
