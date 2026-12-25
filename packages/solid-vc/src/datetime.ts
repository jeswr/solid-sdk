// AUTHORED-BY Claude Opus 5.6
//
// The one reading of an `xsd:dateTime`, shared by issue, verify, the structural reader and
// the WebID key resolver, so a value one of them accepts means the same instant to all.

/** Year, month, day, time, optional fraction, optional `Z` / offset within ±14:00. */
const XSD_DATETIME =
  /^(\d{4,})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)?$/;

/**
 * The instant (epoch milliseconds) an `xsd:dateTime` names, or `undefined` for anything
 * that is not one, including a day its month does not have.
 */
export function dateTimeInstant(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = XSD_DATETIME.exec(value);
  if (match === null) return undefined;
  const [, year, month, day] = match;
  const date = `${year}-${month}-${day}`;
  // `Date.parse` rolls 30 February over to March; a calendar date must survive the round trip.
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date) {
    return undefined;
  }
  const instant = Date.parse(value);
  return Number.isNaN(instant) ? undefined : instant;
}
