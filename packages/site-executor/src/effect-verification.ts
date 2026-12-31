// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// Runtime evidence for existing resources; flashes never establish an effect.
import { type Extraction, type Parameter, SCHEMA } from "@jeswr/site-model";
import { jsonPointer } from "./dom.js";
import { extract } from "./extract.js";
import { jsonEnvelope, responsePageError } from "./response-evidence.js";
import { canonicalValue, expandIri, validateValue } from "./values.js";
import { type EffectVerification, readBackIdentityMatches } from "./write-response.js";

export interface EffectSnapshot {
  values: Map<string, string[]>;
  envelope?: string[][];
  collection?: boolean;
}

/** The read must return one complete, explicitly identified target in its learned namespace. */
export async function effectSnapshot(
  ex: Extraction,
  body: string,
  url: string,
  identity: string,
  declaration: EffectVerification,
  redact: (value: string) => string,
): Promise<EffectSnapshot | undefined> {
  const ct = ex.format === "json" ? "application/json" : "text/html";
  if (responsePageError(body, ct, false) || redact(identity) !== identity) return;
  try {
    const out = await extract(ex, body, { baseUrl: url, redact, rendered: true });
    const item = out.items[0];
    if (!item || out.items.length !== 1 || out.truncation.items || out.truncation.values) return;
    const identityUrls = [
      ...(item.values.get(`${SCHEMA}url`) ?? []),
      ...(item.iri ? [item.iri] : []),
    ].map((value) => {
      if (!declaration.displaySlug || !/^\d+$/.test(identity)) return value;
      const candidate = new URL(value, url);
      const patterns = [declaration.identityPattern, ...(declaration.identityAliases ?? [])];
      return patterns.some((pattern) => {
        const expected = new URL(pattern.replace("{id}", encodeURIComponent(identity)), url);
        return (
          candidate.origin === expected.origin &&
          !candidate.search &&
          !candidate.hash &&
          candidate.pathname.startsWith(`${expected.pathname}/`) &&
          candidate.pathname.split("/").length === expected.pathname.split("/").length + 1 &&
          /^(?:-|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)$/i.test(candidate.pathname.split("/").at(-1) ?? "")
        );
      })
        ? candidate.href.slice(0, candidate.href.lastIndexOf("/"))
        : value;
    });
    if (
      !readBackIdentityMatches(
        item.values.get(`${SCHEMA}identifier`) ?? [],
        identityUrls,
        identity,
        new URL(url).origin,
        [declaration.identityPattern, ...(declaration.identityAliases ?? [])],
      )
    )
      return;
    // This private equality extraction never enters observations or flow bindings.
    const equality = await extract(
      { ...ex, fields: ex.fields.map((field) => ({ ...field, untrusted: false })) },
      body,
      { baseUrl: url, redact, rendered: true },
    );
    if (equality.truncation.items || equality.truncation.values) return;
    const values = equality.items[0]?.values;
    if (!values) return;
    const envelope = ex.format === "json" ? jsonEnvelope(JSON.parse(body), ex.itemPath) : undefined;
    if (envelope?.failed) return;
    return {
      values,
      ...(envelope ? { envelope: envelope.keys } : {}),
      collection:
        ex.format === "json" && Array.isArray(jsonPointer(JSON.parse(body), ex.itemPath ?? "")),
    };
  } catch {
    return;
  }
}

/** An empty, identity-filtered list is evidence only in the baseline's success envelope. */
export function emptyEffectCollection(
  ex: Extraction,
  body: string,
  baseline: EffectSnapshot,
): boolean {
  if (
    ex.format !== "json" ||
    !baseline.collection ||
    responsePageError(body, "application/json", false)
  )
    return false;
  try {
    const doc: unknown = JSON.parse(body);
    const rows = jsonPointer(doc, ex.itemPath ?? "");
    const envelope = jsonEnvelope(doc, ex.itemPath);
    return (
      Array.isArray(rows) &&
      rows.length === 0 &&
      !envelope.failed &&
      JSON.stringify(envelope.keys) === JSON.stringify(baseline.envelope) &&
      (ex.totalPath === undefined || jsonPointer(doc, ex.totalPath) === 0)
    );
  } catch {
    return false;
  }
}

export function effectChangesMatch(
  declaration: EffectVerification,
  baseline: EffectSnapshot,
  after: EffectSnapshot,
  submitted: (input: string) => string | undefined,
  range: (input: string) => string | undefined = () => undefined,
  /** The datatype of a property as the check reads it. */
  datatype: (property: string) => string | undefined = () => undefined,
): boolean {
  return (
    // A value that was already in place shows nothing about this write: something must move.
    [
      ...declaration.changes.map((c) => ({
        property: c.property,
        range: range(c.input),
        format: c.format,
      })),
      ...(declaration.constantChanges ?? []).map((c) => ({
        property: c.property,
        constant: c.value,
      })),
    ].some((change) => {
      const { property } = change;
      const [before, now] = [baseline.values.get(property), after.values.get(property)];
      const same = (a: string, b: string) =>
        "constant" in change
          ? sameConstant(a, b, datatype(property), change.constant)
          : sameObservedValue(a, b, change.range, change.format);
      return (
        before?.length !== now?.length || !!before?.some((value, i) => !same(value, now?.[i] ?? ""))
      );
    }) &&
    (declaration.constantChanges ?? []).every(({ property, value }) => {
      const values = after.values.get(property);
      return values?.length === 1 && sameConstant(values[0] ?? "", value, datatype(property));
    }) &&
    declaration.changes.every((change) => {
      const sent = submitted(change.input);
      const values = after.values.get(change.property);
      if (sent === undefined || values?.length !== 1) return false;
      if (change.mode !== "delta")
        return effectValueEquals(sent, values[0] ?? "", range(change.input), change.format);
      const before = baseline.values.get(change.property);
      return (
        before?.length === 1 &&
        [before[0], values[0], sent].every((v) => v !== undefined && /^[+-]?\d{1,100}$/.test(v)) &&
        BigInt(values[0] ?? "0") - BigInt(before[0] ?? "0") === BigInt(sent)
      );
    })
  );
}

const NUMERIC =
  /#(?:decimal|double|float|(?:\w*Integer|integer)|(?:unsigned)?(?:Int|Long|Short|Byte))$/i;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
/** A code such as `010` is text, unless the field is declared as a number. */
const PLAIN_NUMBER = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/**
 * Whether two values of a field that takes a fixed value are equal: by the declared datatype, or
 * as numbers when none is declared and the fixed value is written as one.
 */
function sameConstant(a: string, b: string, datatype: string | undefined, fixed = b): boolean {
  const range = datatype && expandIri(datatype);
  const float = /^http:\/\/www\.w3\.org\/2001\/XMLSchema#(double|float)$/.exec(range ?? "")?.[1];
  if (float) {
    const number = (text: string) => (float === "float" ? Math.fround(+text) : +text);
    // Two values that are too large would both be infinite, also when they are written alike.
    return (
      NUMBER.test(a) && NUMBER.test(b) && Number.isFinite(number(a)) && number(a) === number(b)
    );
  }
  if (a === b) return true;
  if (range ? !NUMERIC.test(range) : !PLAIN_NUMBER.test(fixed))
    return !!range && effectValueEquals(b, a, range);
  if (!NUMBER.test(a) || !NUMBER.test(b)) return false;
  const decimal: Parameter = {
    name: "constant",
    range: "http://www.w3.org/2001/XMLSchema#decimal",
    path: [],
    location: "body",
    required: false,
  };
  try {
    return canonicalValue(decimal, a) === canonicalValue(decimal, b);
  } catch {
    return false;
  }
}

type ValueFormat = EffectVerification["changes"][number]["format"];

/** The exact number that a value shows in the field's learned format. */
function formattedNumber(value: string, format: NonNullable<ValueFormat>): string | undefined {
  const [prefix, suffix] = [format.prefix.trim(), format.suffix.trim()];
  const text = value.trim();
  if (!text.startsWith(prefix) || !text.endsWith(suffix)) return;
  const [, sign, whole = "", fraction = ""] =
    /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(
      text
        .slice(prefix.length, text.length - suffix.length)
        .trim()
        .replace(/(\d),(?=\d{3}(?!\d))/g, "$1"),
    ) ?? [];
  if (!whole) return;
  const number = `${whole.replace(/^0+(?=\d)/, "")}.${fraction.replace(/0+$/, "")}`;
  return sign === "-" && number !== "0." ? `-${number}` : number;
}

/** Two readings of one field that differ at most in how its range or format writes a value. */
function sameObservedValue(
  a: string,
  b: string,
  range: string | undefined,
  format: ValueFormat,
): boolean {
  if (a === b || effectValueEquals(a, b, range)) return true;
  const number = format && formattedNumber(a, format);
  return !!format && number !== undefined && number === formattedNumber(b, format);
}

/** Private submitted-value equality, using the input's datatype without relabelling the read. */
export function effectValueEquals(
  submitted: string,
  observed: string,
  range?: string,
  format?: EffectVerification["changes"][number]["format"],
): boolean {
  if (format) return observed === formatEffectValue(submitted, format);
  if (!range) return observed === submitted;
  const parameter = {
    name: "verification",
    range,
    path: [],
    location: "body" as const,
    required: false,
  };
  try {
    validateValue(parameter, submitted);
    validateValue(parameter, observed);
    return canonicalValue(parameter, submitted) === canonicalValue(parameter, observed);
  } catch {
    return false;
  }
}

/** Effect-only presentation matching never changes observations or money evidence. */
export function formatEffectValue(
  value: string,
  format: NonNullable<EffectVerification["changes"][number]["format"]>,
): string | undefined {
  if (
    !Number.isSafeInteger(format.scale) ||
    format.scale < 0 ||
    format.scale > 20 ||
    format.prefix.length > 32 ||
    format.suffix.length > 32
  )
    return;
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return;
  const fraction = match[3] ?? "";
  if (/[^0]/.test(fraction.slice(format.scale))) return;
  const whole = (match[2] ?? "0").replace(/^0+(?=\d)/, "");
  const sign = match[1] === "-" && /[1-9]/.test(whole + fraction) ? "-" : "";
  return `${format.prefix}${sign}${whole}${format.scale ? `.${fraction.slice(0, format.scale).padEnd(format.scale, "0")}` : ""}${format.suffix}`;
}

export function learnEffectValueFormat(
  submitted: string,
  observed: string,
): EffectVerification["changes"][number]["format"] {
  const match = /^([^\d+-]{0,32})([+-]?\d+(?:\.\d{1,20})?)([^\d]{0,32})$/.exec(observed);
  if (!match || submitted === observed) return;
  const format = {
    prefix: match[1] ?? "",
    suffix: match[3] ?? "",
    scale: match[2]?.split(".")[1]?.length ?? 0,
  };
  return formatEffectValue(submitted, format) === observed ? format : undefined;
}
