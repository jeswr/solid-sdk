// AUTHORED-BY Claude Opus 5.6
// Credentials that a site puts in its addresses: recognised by parameter name, remembered so that
// they are redacted everywhere, and never learned as inputs or probe addresses.

import { descendants, parseHtml } from "./html.js";
import { tryJson } from "./util.js";

/** The lower-case words of a parameter name, split at punctuation and camel-case humps. */
const words = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const CREDENTIAL =
  /^(?:secret|password|passwd|passcode|pwd|otp|jwt|csrf|xsrf|sid|sessid|phpsessid|jsessionid|sessionid|sessiontoken|signature|sig|auth|authorization|authtoken|accesstoken|idtoken|refreshtoken|bearer|credentials?|apikey|accesskey|formkey)$/;
/** `token` beside one of these words is a place in a list, not a credential. */
const PAGING = /^(?:page|next|prev|previous|continuation|cursor|sync|start)$/;
const KEYED = /^(?:api|access|form|secret|private|session|auth)$/;

/** True when a query or fragment parameter's name says that its value is a credential. */
export function isCredentialParam(name: string): boolean {
  const parts = words(name);
  if (parts.some((word) => CREDENTIAL.test(word))) return true;
  if (parts.includes("token")) return !parts.some((word) => PAGING.test(word));
  if (parts.length === 1 && parts[0] === "session") return true;
  return parts.some(
    (word, i) =>
      (word === "key" && KEYED.test(parts[i - 1] ?? "")) ||
      (word === "id" && parts[i - 1] === "session"),
  );
}

/** The parameters of a query, decoded, with each value also as it is written. */
function parameters(query: string): { name: string; value: string; written: string }[] {
  return query.split("&").flatMap((part) => {
    const [pair] = new URLSearchParams(part);
    if (!pair?.[1]) return [];
    return [{ name: pair[0], value: pair[1], written: part.slice(part.indexOf("=") + 1) }];
  });
}

/** The credentials in an address: its query, and a fragment written as parameters. */
export function urlCredentials(href: string): string[] {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return [];
  }
  const fragment = url.hash.replace(/^#[/!]?/, "").replace(/^[^?=&]*\?/, "");
  const found = [...parameters(url.search.slice(1)), ...parameters(fragment)].filter(({ name }) =>
    isCredentialParam(name),
  );
  return [
    ...new Set([
      ...(url.password ? [url.password] : []),
      ...found.flatMap(({ value, written }) => [value, written]),
    ]),
  ];
}

const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\]){1,8000})\1/gs;
const unescaped = (literal: string) =>
  literal.replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gis, (_all, u, x, char) =>
    char === undefined ? String.fromCharCode(Number.parseInt(u ?? x, 16)) : char,
  );

/** The credentials in the addresses that a page, script or JSON answer mentions. */
export function linkedCredentials(body: string, base: string): string[] {
  const out = new Set<string>();
  const link = (text: string) => {
    if (!/[?#][^=]*=/.test(text) || text.includes("${")) return;
    try {
      for (const value of urlCredentials(new URL(text.trim(), base).href)) out.add(value);
    } catch {
      // Not an address.
    }
  };
  const script = (text: string) => {
    for (const [, , literal = ""] of text.matchAll(STRING_LITERAL)) link(unescaped(literal));
  };
  const html = (text: string) => {
    for (const el of descendants(parseHtml(text))) {
      for (const [name, value] of Object.entries(el.attribs)) {
        if (/^on/i.test(name)) script(value);
        else if (/^srcset$/i.test(name)) for (const part of value.split(/[\s,]+/)) link(part);
        // A refresh names its address after a delay.
        else link(value.replace(/^\s*[\d.]+\s*[;,]\s*(?:url\s*=)?\s*['"]?/i, ""));
      }
      if (el.name === "script")
        for (const child of el.children) if (child.type === "text") script(child.data);
    }
  };
  let data: unknown;
  if (/^\s*[[{"]/.test(body)) data = tryJson(body);
  if (data === undefined) {
    if (/^\s*</.test(body)) html(body);
    else script(body);
    // Addresses in running text end at a space or at a character that no address holds.
    for (const [address] of body.matchAll(/(?:https?:\/)?\/[^\s"'<>`\\(){}]{1,4000}/gi))
      link(address);
    return [...out];
  }
  const open = [data];
  while (open.length) {
    const value = open.pop();
    if (typeof value === "string") {
      link(value);
      if (/<[a-z]/i.test(value)) html(value);
    } else if (value !== null && typeof value === "object") open.push(...Object.values(value));
  }
  return [...out];
}
