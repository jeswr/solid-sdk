// AUTHORED-BY Claude Opus 5.6
/**
 * What to call a booking kept in Trips, and the codes on its ticket. Loaded with the first search,
 * because Trips' own rules need its list of airports.
 */
import { airport, bookingName, parseReservations } from "@jeswr/solid-trips";
import type { DatasetCore } from "@rdfjs/types";

export interface BookingWords {
  title: string;
  /** Each is one word, and still what people type to find a booking. */
  words: string[];
}
export function readBooking(url: string, dataset: DatasetCore): BookingWords | undefined {
  const [item] = parseReservations(dataset, url);
  if (!item) return undefined;
  const { reservationNumber, number, fromCode, toCode } = item;
  const words = [
    reservationNumber,
    number,
    ...[fromCode, toCode].flatMap((code) => [code, airport(code)?.city]),
  ].filter((word) => word !== undefined);
  return { title: bookingName(item), words: [...new Set(words)] };
}
