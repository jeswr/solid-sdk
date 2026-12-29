// AUTHORED-BY Claude Fable 5.2
import type { Quad, Term } from "@rdfjs/types";

const XSD = "http://www.w3.org/2001/XMLSchema#";
const INTEGERS = new Set([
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
]);

/** Digits without a plus sign, leading zeros or trailing fraction zeros; exact at any size. */
function decimal(value: string): string | undefined {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(value);
  if (!match || !(match[2] || match[3])) return undefined;
  const whole = (match[2] as string).replace(/^0+/, "") || "0";
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const digits = fraction ? `${whole}.${fraction}` : whole;
  return match[1] === "-" && digits !== "0" ? `-${digits}` : digits;
}
function float(value: string): string | undefined {
  if (/^[+-]?INF$|^NaN$/.test(value)) return value.replace("+", "");
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)
    ? String(Number(value))
    : undefined;
}
/**
 * The instant a date or dateTime names, with any fraction kept exactly. A value without a
 * zone is a different value from one with a zone, so it keeps a marker. Calendar-invalid
 * forms (and the rare `24:00:00`) are not interpreted.
 */
function instant(date: string, time: string, fraction = "", zone?: string): string | undefined {
  const local = Date.parse(`${date}T${time}Z`);
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 19) !== `${date}T${time}`)
    return undefined;
  const offset = zone && zone !== "Z" ? Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4)) : 0;
  const sign = zone?.startsWith("-") ? -1 : 1;
  return `${zone ? "" : "local "}${local - sign * offset * 60_000}.${fraction.replace(/0+$/, "")}`;
}
/** The value of an XSD literal in a form equal values share; undefined when not interpreted. */
function canonical(datatype: string, value: string): string | undefined {
  if (!datatype.startsWith(XSD)) return undefined;
  const kind = datatype.slice(XSD.length);
  if (kind === "boolean")
    return /^(?:true|1)$/.test(value) ? "true" : /^(?:false|0)$/.test(value) ? "false" : undefined;
  if (INTEGERS.has(kind)) return /^[+-]?\d+$/.test(value) ? decimal(value) : undefined;
  if (kind === "decimal") return decimal(value);
  if (kind === "double" || kind === "float") return float(value);
  if (kind === "dateTime" || kind === "dateTimeStamp") {
    const match = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)?$/.exec(value);
    return match ? instant(match[1] as string, match[2] as string, match[3], match[4]) : undefined;
  }
  if (kind === "date") {
    const match = /^(\d{4}-\d\d-\d\d)(Z|[+-]\d\d:\d\d)?$/.exec(value);
    return match ? instant(match[1] as string, "00:00:00", "", match[2]) : undefined;
  }
  return undefined;
}
function termKey(term: Term): unknown[] {
  if (term.termType !== "Literal") return [term.termType, term.value];
  const value = canonical(term.datatype.value, term.value);
  // The datatype and language always have to match; only the lexical form may differ.
  return [
    "Literal",
    term.datatype.value,
    term.language,
    value === undefined ? "lexical" : "value",
    value ?? term.value,
  ];
}
const quadKey = (quad: Quad) =>
  JSON.stringify([quad.subject, quad.predicate, quad.object, quad.graph].map(termKey));

/**
 * True when two quad lists hold the same statements, comparing dateTime, date, numeric and
 * boolean literals by value, so a server that rewrites a literal's form (for example
 * `12:00:00.000Z` as `12:00:00Z`) is not mistaken for another writer. Every other term, each
 * literal's datatype and language, and the number of statements must match exactly.
 */
export function sameQuadsByValue(intended: readonly Quad[], stored: readonly Quad[]): boolean {
  if (intended.length !== stored.length) return false;
  const expected = intended.map(quadKey).sort();
  const actual = stored.map(quadKey).sort();
  return expected.every((key, index) => key === actual[index]);
}
