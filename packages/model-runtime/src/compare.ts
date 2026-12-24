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
  compareExactDecimals,
  expandDatatype,
  isExactDecimalLexical,
  isXsdDate,
  isXsdDateTime,
  isXsdDateTimeStamp,
  readLiteral,
  XSD,
} from "./datatypes.js";

export type OrderKind = "number" | "date" | "dateTime";

const NUMBERS = new Set(
  [
    "decimal",
    "integer",
    "int",
    "long",
    "short",
    "byte",
    "nonNegativeInteger",
    "positiveInteger",
    "nonPositiveInteger",
    "negativeInteger",
    "unsignedLong",
    "unsignedInt",
    "unsignedShort",
    "unsignedByte",
    "double",
    "float",
  ].map((name) => XSD + name),
);

/** What a datatype's values are ordered as, or undefined for text and everything else. */
export function orderKind(datatype: string | undefined): OrderKind | undefined {
  if (datatype === undefined) return undefined;
  const iri = expandDatatype(datatype);
  if (NUMBERS.has(iri)) return "number";
  if (iri === `${XSD}date`) return "date";
  if (iri === `${XSD}dateTime` || iri === `${XSD}dateTimeStamp`) return "dateTime";
  return undefined;
}

type Sign = -1 | 0 | 1;
const sign = (difference: number): Sign => (difference < 0 ? -1 : difference > 0 ? 1 : 0);

const floating = (datatype: string) => datatype === `${XSD}double` || datatype === `${XSD}float`;

/** `.5` and `5.` are decimals too; the exact comparison wants digits on both sides. */
function exactLexical(lexical: string): string | undefined {
  const filled = lexical.replace(/^([+-]?)\./, "$10.").replace(/\.$/, "");
  return isExactDecimalLexical(filled) ? filled : undefined;
}

function compareNumbers(a: Literalish, b: Literalish): Sign | undefined {
  if (floating(a.datatype) || floating(b.datatype)) {
    const read = ({ value }: Literalish) =>
      value === "INF" || value === "+INF" ? Infinity : value === "-INF" ? -Infinity : Number(value);
    const [x, y] = [read(a), read(b)];
    if (Number.isNaN(x) || Number.isNaN(y)) return undefined;
    return x === y ? 0 : x < y ? -1 : 1;
  }
  const [x, y] = [exactLexical(a.value), exactLexical(b.value)];
  return x === undefined || y === undefined ? undefined : compareExactDecimals(x, y);
}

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
    fraction: fraction.replace(/0+$/, ""),
    zoned: zone !== undefined,
  };
}

const WIDEST_ZONE = 14 * 3600;

function compareInstants(a: Instant, b: Instant): Sign | undefined {
  const order = (x: Instant, y: Instant): Sign =>
    sign(x.seconds - y.seconds) ||
    (x.fraction === y.fraction ? 0 : x.fraction < y.fraction ? -1 : 1);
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

interface Literalish {
  value: string;
  datatype: string;
}

/** -1, 0 or 1 as `a` is before, the same as or after `b`; undefined if they have no order. */
export function compareTerms(a: Term, b: Term): Sign | undefined {
  if (a.termType !== "Literal" || b.termType !== "Literal") return undefined;
  const [x, y] = [a, b].map(({ value, datatype }) => ({ value, datatype: datatype.value })) as [
    Literalish,
    Literalish,
  ];
  const kind = orderKind(x.datatype);
  if (kind === undefined || kind !== orderKind(y.datatype)) return undefined;
  if (kind === "number") {
    // The lexical and value space first: `"-1"^^xsd:positiveInteger` is not a number.
    if (!wellFormedLiteral(a) || !wellFormedLiteral(b)) return undefined;
    return compareNumbers(x, y);
  }
  const valid = ({ value, datatype }: Literalish) =>
    datatype === `${XSD}date`
      ? isXsdDate(value)
      : datatype === `${XSD}dateTimeStamp`
        ? isXsdDateTimeStamp(value)
        : isXsdDateTime(value);
  if (!valid(x) || !valid(y)) return undefined;
  const [left, right] = [instant(x.value), instant(y.value)];
  return left && right ? compareInstants(left, right) : undefined;
}

/** Whether a literal's lexical form is one its (validated) datatype has. */
export function wellFormedLiteral(term: Term): boolean {
  if (term.termType !== "Literal") return false;
  // A number too long for the number mapper to keep is still a number.
  if (term.datatype.value === `${XSD}decimal`) return exactLexical(term.value) !== undefined;
  if (term.datatype.value === `${XSD}integer`) return /^[+-]?\d+$/.test(term.value);
  try {
    return readLiteral(term) !== undefined;
  } catch {
    return false;
  }
}
