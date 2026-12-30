// AUTHORED-BY Claude Opus 5.6
// Credentials that a site puts in its addresses: recognised by parameter name, remembered so that
// they are redacted everywhere, and never learned as inputs or probe addresses.

import { isCsrfFieldName } from "./forms.js";
import { descendants, parseHtml } from "./html.js";
import { scriptTexts, UNKNOWN_PART } from "./scripts.js";
import { nameWords, tryJson } from "./util.js";

const CREDENTIAL =
  /^(?:secret|password|passwd|passcode|pwd|otp|jwt|csrf|xsrf|sid|sessid|phpsessid|jsessionid|sessionid|sessiontoken|signature|sig|auth|authorization|authtoken|accesstoken|idtoken|refreshtoken|bearer|credentials?|apikey|accesskey|formkey)$/;
/** `token` beside one of these words is a place in a list, not a credential. */
const PAGING = /^(?:page|next|prev|previous|continuation|cursor|sync|start)$/;
const KEYED = /^(?:api|access|form|secret|private|session|auth)$/;

/**
 * True when a name says that its value is a credential. The one rule for parameters in addresses,
 * the controls of GET forms and what is redacted.
 */
export function isCredentialParam(name: string): boolean {
  const parts = nameWords(name);
  if (parts.some((word) => CREDENTIAL.test(word))) return true;
  if (parts.includes("token")) return !parts.some((word) => PAGING.test(word));
  if (parts.length === 1 && parts[0] === "session") return true;
  if (isCsrfFieldName(name)) return true;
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
  const fragment = url.hash.replace(/^#!?\/?/, "").replace(/^[^?=&]*\?/, "");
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

const NAMED_VALUE = /[?&#]([\w.[\]-]{1,100})=([^&#"'`\s$<>{}\\]{1,4000})/g;

/**
 * An answer without the scripts that can't be parsed and build texts with `${...}`: nothing tells
 * where the texts in them end, so nothing in them is kept.
 */
export function withoutUnreadableScripts(body: string, script: boolean): string {
  const unreadable = (text: string) => text.includes("${") && !scriptTexts(text);
  if (script) return unreadable(body) ? "" : body;
  if (!body.includes("${") || !/^\s*</.test(body)) return body;
  const parts: string[] = [];
  let from = 0;
  for (const el of descendants(parseHtml(body))) {
    // Data and templates of the page's own have another type.
    if (el.name !== "script" || !/^$|script|^module$/i.test((el.attribs.type ?? "").trim()))
      continue;
    // By its place in the page: the same text may stand elsewhere too.
    for (const child of el.children)
      if (child.type === "text" && unreadable(child.data)) {
        parts.push(body.slice(from, child.startIndex ?? from));
        from = (child.endIndex ?? body.length - 1) + 1;
      }
  }
  return parts.join("") + body.slice(from);
}

/** The credentials in the addresses that a page, script or JSON answer mentions. */
export function linkedCredentials(body: string, base: string): string[] {
  const out = new Set<string>();
  const link = (text: string) => {
    if (!/[?#][^=]*=/.test(text)) return;
    try {
      for (const value of urlCredentials(new URL(text.trim(), base).href))
        if (!value.includes(UNKNOWN_PART)) out.add(value);
    } catch {
      // Not an address.
    }
  };
  const script = (text: string) => {
    const parsed = scriptTexts(text);
    if (!parsed) return prose(text);
    for (const found of parsed.texts) link(found);
    for (const comment of parsed.comments) prose(comment);
  };
  /** A comment, or a script that can't be parsed. */
  const prose = (text: string) => {
    for (const [, , literal = ""] of text.matchAll(STRING_LITERAL)) link(unescaped(literal));
    // Without its syntax, every value under such a name counts, up to where it can end.
    // Parameters without an address, whose names may be encoded.
    for (const [, bare = ""] of text.matchAll(
      /(?:^|[\s"'`(<>=:])((?:\?|#!?\/?)[\w%[][^\s"'`<>]{0,4000})/g,
    ))
      link(bare.replace(/[.,;:!)\]}*]+$/, ""));
    for (const [, name = "", value = ""] of text.matchAll(NAMED_VALUE))
      if (isCredentialParam(name)) out.add(value);
  };
  const html = (text: string) => {
    for (const [, comment = ""] of text.matchAll(/<!--(.*?)-->/gs)) prose(comment);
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
    } else if (value !== null && typeof value === "object")
      // One by one: a long list has more members than a call can have arguments.
      for (const member of Object.values(value)) open.push(member);
  }
  return [...out];
}
