// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// Rule W sees concrete fields, including model constants and CSRF decoration.
import type { CsrfRule } from "@jeswr/site-model";
import { type CompiledRequest, normaliseFormFieldName } from "./compile.js";
import { canonicalJson } from "./gate.js";

export interface WireField {
  name: string;
  value: string;
  location: "query" | "path" | "header" | "body";
  /** The JSON type of a JSON body member; other surfaces carry text only. */
  type?: "string" | "number" | "boolean" | "null" | "object";
  /** A decorated reserved path slot, never a planner input. */
  sessionToken?: true;
}

const jsonType = (value: unknown): NonNullable<WireField["type"]> =>
  value === null ? "null" : (typeof value as NonNullable<WireField["type"]>);

/** Equal values of the same JSON type. A surface without types compares by its text. */
export function sameWireValue(a: WireField, b: WireField): boolean {
  return a.value === b.value && (!a.type || !b.type || a.type === b.type);
}

/** The kind of a whole JSON body; undefined for any other body. */
export function jsonBodyType(compiled: CompiledRequest): string | undefined {
  if (compiled.body?.kind !== "json") return;
  return Array.isArray(compiled.body.value) ? "array" : jsonType(compiled.body.value);
}

const pointerPart = (name: string): string => name.replaceAll("~", "~0").replaceAll("/", "~1");

export function csrfFieldName(compiled: CompiledRequest, rule: CsrfRule): string {
  const name =
    rule.target.kind === "form" && compiled.body?.kind === "json"
      ? `/${pointerPart(rule.target.name)}`
      : rule.target.kind === "form"
        ? normaliseFormFieldName(rule.target.name, compiled.body?.kind === "multipart")
        : rule.target.name;
  return rule.target.kind === "header" ? name.toLowerCase() : name;
}

const CSRF_NAME =
  /csrf|xsrf|authenticity|anti-?forgery|_token$|^token$|(?<!an)nonce|requestverification|form[_-]?key/i;
/** The names that frameworks give only to form tokens; `token` or a nonce can also name a sale. */
const PLAIN_FORM_TOKEN =
  /csrf|xsrf|authenticity_?token|anti-?forgery|requestverificationtoken|^form[_-]?key$|^_token$|^_wpnonce$|^woocommerce-[a-z-]+-nonce$/i;

const lastPart = (name: string): string =>
  name
    .split(/[[\]./]/)
    .filter(Boolean)
    .at(-1) ?? "";

/** Whether a field's name says that it carries a form token. */
export function isCsrfFieldName(name: string): boolean {
  return CSRF_NAME.test(name) || CSRF_NAME.test(lastPart(name));
}

/** Whether a field's name can't mean anything but a form token, such as a checkout's key. */
export const isPlainFormToken = (name: string): boolean => PLAIN_FORM_TOKEN.test(lastPart(name));

const tokenLocation = (compiled: CompiledRequest, rule: CsrfRule): WireField["location"] =>
  rule.target.kind === "header"
    ? "header"
    : rule.target.kind === "form"
      ? "body"
      : compiled.pathTokens?.names.includes(rule.target.name)
        ? "path"
        : "query";

const carriesToken = (compiled: CompiledRequest, field: WireField): boolean =>
  !!field.sessionToken ||
  compiled.csrf.some(
    (rule) =>
      field.location === tokenLocation(compiled, rule) &&
      field.name === csrfFieldName(compiled, rule),
  );

/** The request's fields and address with each token's place in it instead of its value. */
export function withoutTokenValues(
  compiled: CompiledRequest,
  address: string,
): { url: string; wire: WireField[] } {
  const wire = effectiveWireFields(compiled);
  const tokens = wire.filter((field) => carriesToken(compiled, field));
  const url = new URL(address);
  for (const { location, name, value } of tokens) {
    if (location === "query" && url.searchParams.has(name)) url.searchParams.set(name, "{token}");
    if (location === "path")
      url.pathname = url.pathname
        .split("/")
        .map((part) => {
          try {
            return decodeURIComponent(part) === value ? "{token}" : part;
          } catch {
            return part;
          }
        })
        .join("/");
  }
  return {
    url: url.href,
    wire: wire.map((field) => (tokens.includes(field) ? { ...field, value: "" } : field)),
  };
}

/** Session/vault headers are attached by send(), so never appear in this inventory. */
export function effectiveWireFields(compiled: CompiledRequest): WireField[] {
  const fields: WireField[] = [];
  const add = (name: string, value: string, location: WireField["location"]): void => {
    fields.push({ name: location === "header" ? name.toLowerCase() : name, value, location });
  };
  for (const [name, value] of compiled.url.searchParams) add(name, value, "query");
  for (const [name, value] of compiled.pathFields ?? []) {
    fields.push({
      name,
      value,
      location: "path",
      ...(compiled.pathTokens?.names.includes(name) ? { sessionToken: true } : {}),
    });
  }
  const headers = new Headers(compiled.headers);
  for (const name of compiled.modelHeaders) {
    const value = headers.get(name);
    if (value !== null) add(name, value, "header");
  }
  if (compiled.body?.kind === "json") {
    const walk = (node: unknown, pointer: string): void => {
      // An empty list has no members that would show it. An empty object says nothing, as no body.
      const empty = Array.isArray(node) && !node.length;
      if (pointer !== "" || node === null || typeof node !== "object" || empty)
        fields.push({
          name: pointer,
          value: node !== null && typeof node === "object" ? canonicalJson(node) : String(node),
          location: "body",
          type: jsonType(node),
        });
      if (node !== null && typeof node === "object")
        for (const [name, value] of Object.entries(node))
          walk(value, `${pointer}/${pointerPart(name)}`);
    };
    walk(compiled.body.value, "");
  } else if (compiled.body)
    for (const [name, value] of compiled.body.fields) add(name, value, "body");
  return fields;
}

/** Token values after decoration and the send path's body/header normalization. */
export function transmittedCsrfSecrets(compiled: CompiledRequest): string[] {
  const fields = effectiveWireFields(compiled);
  return compiled.csrf.flatMap((rule) => {
    const location = tokenLocation(compiled, rule);
    return fields
      .filter(
        (field) => field.location === location && field.name === csrfFieldName(compiled, rule),
      )
      .flatMap((field) => [
        field.value,
        // Retain the encoded spelling from the actual final URL as well as the
        // decoded slot. No parallel implementation of URL encoding is needed.
        ...(location === "path"
          ? compiled.url.pathname.split("/").filter((part) => {
              try {
                return decodeURIComponent(part) === field.value;
              } catch {
                return false;
              }
            })
          : []),
      ]);
  });
}
