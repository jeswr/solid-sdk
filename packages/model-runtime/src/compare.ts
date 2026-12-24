// AUTHORED-BY Claude Opus 5.6
/**
 * Order between two RAW literals, for the rules between fields of a record (`sh:lessThan`,
 * `sh:lessThanOrEquals`, and a number that is one of some numbers). Values are compared as XSD
 * orders them, never through a JS `Date` or a rounded number. Two values with no order between
 * them (a date and a dateTime, a time with a zone and a close one without, NaN, a malformed
 * lexical) give `undefined`, and every rule that needs an order then fails, as SHACL says.
 */
import type { Term } from "@rdfjs/types";
import {
  expandDatatype,
  isXsdDate,
  isXsdDateTime,
  isXsdDateTimeStamp,
  readLiteral,
  XSD,
} from "./datatypes.js";

export type OrderKind = "number" | "date" | "dateTime";

/** Each kind of whole number, with its least and greatest value where it has one. */
const WHOLE_NUMBERS: Record<string, readonly [least?: string, most?: string]> = {
  integer: [],
  long: ["-9223372036854775808", "9223372036854775807"],
  int: ["-2147483648", "2147483647"],
  short: ["-32768", "32767"],
  byte: ["-128", "127"],
  nonNegativeInteger: ["0"],
  positiveInteger: ["1"],
  nonPositiveInteger: [undefined, "0"],
  negativeInteger: [undefined, "-1"],
  unsignedLong: ["0", "18446744073709551615"],
  unsignedInt: ["0", "4294967295"],
  unsignedShort: ["0", "65535"],
  unsignedByte: ["0", "255"],
};
const wholeNumber = (datatype: string) => {
  const name = datatype.startsWith(XSD) ? datatype.slice(XSD.length) : "";
  return Object.hasOwn(WHOLE_NUMBERS, name) ? WHOLE_NUMBERS[name] : undefined;
};

/** What a datatype's values are ordered as, or undefined for text and everything else. */
export function orderKind(datatype: string | undefined): OrderKind | undefined {
  if (datatype === undefined) return undefined;
  const iri = expandDatatype(datatype);
  if (iri === `${XSD}decimal` || floating(iri) || wholeNumber(iri)) return "number";
  if (iri === `${XSD}date`) return "date";
  if (iri === `${XSD}dateTime` || iri === `${XSD}dateTimeStamp`) return "dateTime";
  return undefined;
}

type Sign = -1 | 0 | 1;
const sign = (difference: number): Sign => (difference < 0 ? -1 : difference > 0 ? 1 : 0);

const floating = (datatype: string) => datatype === `${XSD}double` || datatype === `${XSD}float`;

const DECIMAL = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/;

/**
 * A decimal as sign, whole digits without leading zeros and decimal digits without trailing ones.
 * It has no limit on its length: a long spelling of 5 is still 5, so a rule about 5 sees it.
 */
interface Decimal {
  negative: boolean;
  whole: string;
  fraction: string;
}

/** By hand, as `/0+$/` takes quadratic time over a long run of zeros that ends in another digit. */
function withoutTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === "0") end--;
  return digits.slice(0, end);
}

function decimal(lexical: string): Decimal | undefined {
  const m = DECIMAL.exec(lexical);
  if (m === null) return undefined;
  const whole = (m[2] ?? "").replace(/^0+/, "");
  const fraction = withoutTrailingZeros(m[3] ?? m[4] ?? "");
  // Zero has no sign.
  return { negative: m[1] === "-" && (whole !== "" || fraction !== ""), whole, fraction };
}

/** For a comparison with a floating number. `Number` takes milliseconds for thousands of digits. */
function nearestFloat({ negative, whole, fraction }: Decimal): number {
  const size =
    whole.length > 309
      ? Number.POSITIVE_INFINITY
      : Number(`${whole || "0"}.${fraction.slice(0, 1100) || "0"}`);
  return negative ? -size : size;
}

function compareDecimals(a: Decimal, b: Decimal): Sign {
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  // Digits are ASCII, so the order of the text is the order of the digits.
  const size =
    sign(a.whole.length - b.whole.length) ||
    textOrder(a.whole, b.whole) ||
    textOrder(a.fraction, b.fraction);
  return a.negative ? (sign(-size) as Sign) : size;
}

const textOrder = (a: string, b: string): Sign => (a < b ? -1 : a > b ? 1 : 0);

interface Instant {
  /** Whole seconds from 1 January 1970, as if in UTC when there is no zone. */
  seconds: number;
  /** The digits after the decimal point, without trailing zeros. */
  fraction: string;
  zoned: boolean;
}

const MOMENT =
  /^(-?\d{4,6})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?$/;

function instant(lexical: string): Instant | undefined {
  // A year of more than six digits has no order here: the seconds would lose precision.
  const m = MOMENT.exec(lexical);
  if (m === null) return undefined;
  const [, year, month, day, hour = "0", minute = "0", second = "0", fraction = "", zone] = m;
  // Days from the civil calendar (proleptic Gregorian, year 0 exists, as in XSD 1.1).
  const mo = Number(month);
  const y = Number(year) - (mo <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + Number(day) - 1;
  const days =
    era * 146097 +
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear -
    719468;
  const offset =
    zone === undefined || zone === "Z"
      ? 0
      : (zone[0] === "-" ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
  return {
    seconds: days * 86400 + Number(hour) * 3600 + (Number(minute) - offset) * 60 + Number(second),
    fraction: withoutTrailingZeros(fraction),
    zoned: zone !== undefined,
  };
}

const WIDEST_ZONE = 14 * 3600;

function compareInstants(a: Instant, b: Instant): Sign | undefined {
  const order = (x: Instant, y: Instant): Sign =>
    sign(x.seconds - y.seconds) || textOrder(x.fraction, y.fraction);
  if (a.zoned === b.zoned) return order(a, b);
  // One has no zone, so it could be any moment 14 hours either way: there is an order only if
  // both ends agree on it.
  const loose = a.zoned ? b : a;
  const ends = [-WIDEST_ZONE, WIDEST_ZONE].map((shift) => {
    const moved = { ...loose, seconds: loose.seconds + shift };
    return a.zoned ? order(a, moved) : order(moved, b);
  });
  return ends[0] === ends[1] && ends[0] !== 0 ? ends[0] : undefined;
}

/** A literal read once, so that comparing it with many others does not read it again. */
export type OrderedValue =
  | { kind: "number"; float: number; exact?: Decimal }
  | { kind: "date" | "dateTime"; instant: Instant };

/** What a literal is ordered by, or undefined for a malformed one or one with no order. */
export function orderedValue(term: Term): OrderedValue | undefined {
  if (term.termType !== "Literal") return undefined;
  const { value } = term;
  const datatype = term.datatype.value;
  const kind = orderKind(datatype);
  if (kind === undefined) return undefined;
  if (kind === "number") {
    // The lexical and value space first: `"-1"^^xsd:positiveInteger` is not a number.
    if (!wellFormedLiteral(term)) return undefined;
    if (floating(datatype)) {
      const float =
        value === "INF" || value === "+INF"
          ? Number.POSITIVE_INFINITY
          : value === "-INF"
            ? Number.NEGATIVE_INFINITY
            : Number(value);
      return Number.isNaN(float) ? undefined : { kind, float };
    }
    const exact = decimal(value);
    return exact && { kind, float: nearestFloat(exact), exact };
  }
  const at = wellFormedLiteral(term) ? instant(value) : undefined;
  return at && { kind, instant: at };
}

export function compareOrderedValues(
  a: OrderedValue | undefined,
  b: OrderedValue | undefined,
): Sign | undefined {
  if (a === undefined || b === undefined) return undefined;
  if (a.kind === "number")
    return b.kind !== "number"
      ? undefined
      : a.exact && b.exact
        ? compareDecimals(a.exact, b.exact)
        : a.float === b.float
          ? 0
          : a.float < b.float
            ? -1
            : 1;
  return b.kind === a.kind ? compareInstants(a.instant, b.instant) : undefined;
}

/** -1, 0 or 1 as `a` is before, the same as or after `b`; undefined if they have no order. */
export function compareTerms(a: Term, b: Term): Sign | undefined {
  return compareOrderedValues(orderedValue(a), orderedValue(b));
}

/**
 * Whether a literal's lexical form is one its (validated) datatype has. A field's reader says no to
 * more: a number too long for a JS one, or a date with a zone. A rule that counts values of a
 * datatype has to see those too.
 */
export function wellFormedLiteral(term: Term): boolean {
  if (term.termType !== "Literal") return false;
  const { value } = term;
  const datatype = term.datatype.value;
  if (datatype === `${XSD}decimal`) return DECIMAL.test(value);
  if (datatype === `${XSD}date`) return isXsdDate(value);
  if (datatype === `${XSD}dateTime`) return isXsdDateTime(value);
  if (datatype === `${XSD}dateTimeStamp`) return isXsdDateTimeStamp(value);
  const bounds = wholeNumber(datatype);
  if (bounds) {
    const number = /^[+-]?\d+$/.test(value) ? decimal(value) : undefined;
    const [least, most] = bounds.map((bound) => (bound === undefined ? undefined : decimal(bound)));
    return (
      number !== undefined &&
      !(least && compareDecimals(number, least) < 0) &&
      !(most && compareDecimals(number, most) > 0)
    );
  }
  try {
    return readLiteral(term) !== undefined;
  } catch {
    return false;
  }
}
