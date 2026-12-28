// AUTHORED-BY Claude Opus 5.6
//
// Datatyped literal claims: the JSON-LD value object `{ "@value": …, "@type": … }`, the one
// spelling that means the same literal in the signed RDF graph and in the JSON-LD projection.
//
// FAIL-CLOSED: a claim that carries `@value` must be exactly such an object, with a datatype this
// module knows how to check and a value inside that datatype's lexical space. An issuer must not
// sign a "date" that no reader can read as one, and a prefixed name such as `xsd:date` is refused
// rather than signed as the (absolute-looking) IRI `xsd:date`.

import { isAbsoluteIri, safeObjectIri } from "./iri.js";
import type { JsonValue, TypedLiteral } from "./types.js";
import { XSD } from "./vocab.js";

const RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const ZONE = "(?:Z|[+-](?:(?:0\\d|1[0-3]):[0-5]\\d|14:00))?";
const YEAR = "-?(?:[1-9]\\d{3,}|0\\d{3})";
const TIME = "(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?|24:00:00(?:\\.0+)?)";
const DATE = `(${YEAR})-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])`;
const lexical = (pattern: string) => {
  const re = new RegExp(`^(?:${pattern})$`);
  return (value: string) => re.test(value);
};

/** A pattern starting with a date, whose day must also exist in that month and year. */
function calendar(rest: string): (value: string) => boolean {
  const re = new RegExp(`^${DATE}${rest}$`);
  return (value) => {
    const match = re.exec(value);
    if (match === null) return false;
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const longest = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
    return day <= longest;
  };
}

const DOUBLE = lexical("[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?|[+-]?INF|NaN");

/** The XSD datatypes a claim may use, each with its lexical check. Anything else is refused. */
const XSD_LEXICAL: ReadonlyMap<string, (value: string) => boolean> = new Map([
  ["string", (_value: string) => true],
  ["anyURI", (value: string) => isAbsoluteIri(value) && safeObjectIri(value) === value],
  ["boolean", lexical("true|false|0|1")],
  ["integer", lexical("[+-]?\\d+")],
  ["nonNegativeInteger", lexical("\\+?\\d+|-0+")],
  ["positiveInteger", lexical("\\+?0*[1-9]\\d*")],
  ["decimal", lexical("[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)")],
  ["double", DOUBLE],
  ["float", DOUBLE],
  ["date", calendar(ZONE)],
  ["dateTime", calendar(`T${TIME}${ZONE}`)],
  ["time", lexical(`${TIME}${ZONE}`)],
  ["gYear", lexical(`${YEAR}${ZONE}`)],
  ["gYearMonth", lexical(`${YEAR}-(?:0[1-9]|1[0-2])${ZONE}`)],
  [
    "duration",
    lexical(
      "-?P(?=.)(?:\\d+Y)?(?:\\d+M)?(?:\\d+D)?(?:T(?=.)(?:\\d+H)?(?:\\d+M)?(?:\\d+(?:\\.\\d+)?S)?)?",
    ),
  ],
]);

function refuse(why: string): never {
  throw new Error(`@jeswr/solid-vc: refusing a typed literal claim: ${why}`);
}

/**
 * The typed literal a claim value stands for, or `undefined` when it is not one (it carries no
 * `@value`). THROWS on a malformed one.
 */
export function readTypedLiteral(value: JsonValue): TypedLiteral | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (!Object.hasOwn(value, "@value")) return undefined;
  const {
    "@value": text,
    "@type": datatype,
    ...rest
  } = value as Readonly<Record<string, JsonValue>>;
  if (Object.keys(rest).length > 0) {
    refuse(`only "@value" and "@type" are supported, got ${JSON.stringify(Object.keys(rest))}`);
  }
  if (typeof text !== "string") refuse('"@value" must be a string (its lexical form)');
  if (typeof datatype !== "string") refuse('"@type" must be the datatype IRI');
  if (datatype.startsWith(XSD)) {
    const check = XSD_LEXICAL.get(datatype.slice(XSD.length));
    if (check === undefined) refuse(`unsupported XSD datatype <${datatype}>`);
    if (!check(text)) refuse(`${JSON.stringify(text)} is not a valid <${datatype}>`);
  } else if (!/^https?:\/\//.test(datatype) || safeObjectIri(datatype) !== datatype) {
    refuse(`"@type" must be an absolute http(s) datatype IRI, got ${JSON.stringify(datatype)}`);
  } else if (
    /^https:\/\/www\.w3\.org\/(?:2001\/XMLSchema|1999\/02\/22-rdf-syntax-ns)#/.test(datatype)
  ) {
    refuse(`<${datatype}> is not the W3C datatype, whose IRI starts with "http:"`);
  } else if (datatype.startsWith(RDF_NS)) {
    // rdf:langString and rdf:dirLangString need a language tag this form cannot carry, and the
    // other rdf: datatypes have lexical rules that are not checked here.
    refuse(`unsupported RDF datatype <${datatype}>`);
  }
  return { "@value": text, "@type": datatype };
}

/** Run {@link readTypedLiteral} over a whole claim value, for a projection that copies it. */
export function assertTypedLiterals(value: JsonValue | undefined): void {
  if (value === undefined || value === null || typeof value !== "object") return;
  if (!Array.isArray(value) && readTypedLiteral(value as JsonValue) !== undefined) return;
  for (const item of Object.values(value)) assertTypedLiterals(item as JsonValue | undefined);
}
