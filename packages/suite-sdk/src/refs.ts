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
  return url;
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

/** Encode the normalised form of an absolute http(s) URL. Throws TypeError for anything else. */
export function encodeRef(url: string): string {
  return encode(httpUrl(url).href);
}

/** Reverse `encodeRef`. Throws `RefError` unless the reference is a normalised http(s) URL. */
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
 * normalised, so it still equals the literal subject in the data. It must be an http(s) IRI.
 */
export function encodeIdentifierRef(iri: string): string {
  httpUrl(iri);
  return encode(iri);
}

/** Reverse `encodeIdentifierRef`, returning the identifier exactly as it was encoded. */
export function decodeIdentifierRef(ref: string): string {
  try {
    const iri = decode(ref);
    httpUrl(iri);
    return iri;
  } catch {
    throw new RefError(ref);
  }
}
