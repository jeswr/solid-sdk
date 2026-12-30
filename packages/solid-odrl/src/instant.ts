// AUTHORED-BY Claude Opus 5.6
//
// Exact ordering of xsd:dateTime and xsd:date values. `Date` holds whole milliseconds, so a
// boundary such as 09:00:00.000000500Z would otherwise be read as 09:00:00.000Z and end a rule
// early (sst-ans.344).

/** Years as `Date.prototype.toISOString` writes them; seconds are optional. */
const INSTANT =
  /^((?:\d{4}|[+-]\d{6})-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)?$/;

interface Instant {
  /** Whole milliseconds since the epoch, rounded towards the past. */
  readonly milliseconds: number;
  /** The fraction digits after the milliseconds, exactly as written. */
  readonly remainder: string;
}

/**
 * A date means midnight in its stated zone. Both dates and times need a zone.
 */
function readInstant(value: unknown): Instant | undefined {
  const match = instantParts(value);
  if (!match || match === "missing-zone") return undefined;
  const [, date = "", time, seconds = "00", fraction = "", zone] = match;
  // `Date.parse` rolls 30 February over to March; only a real day survives the round trip.
  const midnight = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(midnight) || !new Date(midnight).toISOString().startsWith(date))
    return undefined;
  // 24:00:00 is the next midnight, and nothing after it is a time.
  if (time?.startsWith("24") && /[1-9]/.test(time.slice(2) + seconds + fraction)) return undefined;
  const milliseconds = Date.parse(
    `${date}T${time ?? "00:00"}:${seconds}.${fraction.slice(0, 3).padEnd(3, "0")}${zone}`,
  );
  return Number.isNaN(milliseconds) ? undefined : { milliseconds, remainder: fraction.slice(3) };
}

function instantParts(value: unknown) {
  if (typeof value !== "string") return undefined;
  const match = INSTANT.exec(value);
  if (!match) return undefined;
  return match[5] ? match : "missing-zone";
}

/** A date or dateTime spelling that leaves its zone open. */
export function missingZone(value: unknown): boolean {
  return instantParts(value) === "missing-zone";
}

/** The whole millisecond containing a policy instant, or NaN for an unreadable value. */
export function policyInstantMilliseconds(value: unknown): number {
  return readInstant(value)?.milliseconds ?? NaN;
}

/**
 * Compare two instants exactly: -1, 0 or 1, or `undefined` when either value is not an instant.
 * A caller must treat `undefined` as undecided, never as an order.
 */
export function compareInstants(a: unknown, b: unknown): number | undefined {
  const x = readInstant(a);
  const y = readInstant(b);
  if (!x || !y) return undefined;
  if (x.milliseconds !== y.milliseconds) return x.milliseconds < y.milliseconds ? -1 : 1;
  const digits = Math.max(x.remainder.length, y.remainder.length);
  const [p, q] = [x.remainder.padEnd(digits, "0"), y.remainder.padEnd(digits, "0")];
  return p === q ? 0 : p < q ? -1 : 1;
}
