// AUTHORED-BY Claude Fable 5.2
/**
 * Route references (00-sdk-assumptions A-18): base64url without padding of an absolute
 * http(s) URL. The encoding matches the app-local copies it replaces, so existing links
 * keep resolving.
 */

/** A route segment that is not a reference to an http(s) URL. */
export class RefError extends Error {
  constructor(readonly ref: string) {
    super("Not a valid resource reference");
    this.name = "RefError";
  }
}

function httpUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new TypeError("http(s) only");
  // Credentials never belong in a route, and `https://pod.example@evil.example/` reads as the pod.
  if (url.username !== "" || url.password !== "") throw new TypeError("no credentials");
  return url;
}

/** C0 and C1 controls, DEL and the backslash: none is valid in an IRI, and URL parsers rewrite them. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\\]/;
/** A path segment a URL parser would resolve away, written plainly or percent-encoded. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * An identifier is kept byte for byte, so it must already be free of anything a URL parser
 * would silently rewrite: otherwise the text and the URL fetched for it name different things.
 */
function identifier(iri: string): string {
  httpUrl(iri);
  const path = iri.replace(/^[^:]*:\/*[^/?#]*/, "").replace(/[?#].*$/s, "");
  if (UNSAFE.test(iri) || path.split("/").some((segment) => DOT_SEGMENT.test(segment)))
    throw new TypeError("not a normalised identifier");
  return iri;
}

function encode(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decode(ref: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(ref)) throw new RefError(ref);
  const binary = atob(ref.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * Encode the normalised form of an absolute http(s) URL. Throws TypeError for anything else,
 * including a URL that carries credentials.
 */
export function encodeRef(url: string): string {
  return encode(httpUrl(url).href);
}

/**
 * Reverse `encodeRef`. Throws `RefError` unless the reference is a normalised http(s) URL
 * without credentials.
 */
export function decodeRef(ref: string): string {
  try {
    const href = decode(ref);
    if (httpUrl(href).href !== href) throw new RefError(ref);
    return href;
  } catch {
    throw new RefError(ref);
  }
}

/**
 * Lossless reference for an RDF identifier such as a fragment subject. The IRI is not
 * normalised, so it still equals the literal subject in the data. It must be an http(s) IRI
 * without credentials, control characters, backslashes or `.`/`..` path segments (TypeError).
 * The result of decoding is a term to compare with the data, not a URL to prefix-check.
 */
export function encodeIdentifierRef(iri: string): string {
  return encode(identifier(iri));
}

/**
 * Reverse `encodeIdentifierRef`, returning the identifier exactly as it was encoded. Throws
 * `RefError` for anything `encodeIdentifierRef` would refuse.
 */
export function decodeIdentifierRef(ref: string): string {
  try {
    return identifier(decode(ref));
  } catch {
    throw new RefError(ref);
  }
}
