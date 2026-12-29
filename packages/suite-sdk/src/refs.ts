// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
/**
 * Route references (00-sdk-assumptions A-18): base64url (no padding) of an absolute http(s) URL,
 * used for every resource-addressing route segment such as `/drive/f/[ref]`.
 */

/** Thrown by `decodeRef`/`decodeIdentifierRef` for anything that is not an encoded http(s) URL. */
export class RefError extends Error {
  constructor(readonly ref: string) {
    super("Not a valid resource reference");
    this.name = "RefError";
  }
}

/** An absolute http(s) URL without userinfo: `https://user:pw@evil.example/` is never a ref. */
function assertHttpUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new TypeError("http(s) only");
  if (url.username !== "" || url.password !== "") throw new TypeError("URL userinfo not allowed");
  return url;
}

/** `.` or `..` path segments, which a URL parser would collapse to another resource. */
function hasDotSegment(iri: string): boolean {
  const path = iri.replace(/^[a-z]+:\/\/[^/?#]*/i, "").split(/[?#]/, 1)[0] as string;
  return path.split("/").some((segment) => /^(?:\.|%2e){1,2}$/i.test(segment));
}

function toBase64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Decodes only the canonical encoding: `atob` ignores non-zero trailing bits, so several refs
 * would otherwise decode to the same text. Re-encoding and comparing rejects the aliases.
 */
function fromBase64Url(ref: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(ref)) throw new RefError(ref);
  const binary = atob(ref.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (toBase64Url(text) !== ref) throw new RefError(ref);
  return text;
}

/**
 * Encodes the normalised form (`new URL(url).href`) of an absolute http(s) URL.
 * @throws {TypeError} When `url` is not an absolute http(s) URL, or carries userinfo.
 */
export function encodeRef(url: string): string {
  return toBase64Url(assertHttpUrl(url).href);
}

/** Options for `decodeRef`. */
export interface DecodeRefOptions {
  /**
   * A storage root (an absolute http(s) container URL). When given, `decodeRef` only accepts a
   * URL inside it: the same origin (scheme, host and port, so `http:` never passes for an
   * `https:` root), a path at or below the root's path on a segment boundary, no userinfo, and
   * no remaining segment that is a percent-encoded dot segment or contains an encoded `/` or `\`.
   * The root must already be in normal form (`new URL(within).href === within`, apart from a
   * missing trailing slash): `https://pod.example/alice/../` or `https://POD.example/` throws
   * rather than being silently normalised (here to the origin root, widening the scope), and
   * so does a root segment holding `%2F` or `%5C`. A missing trailing slash on the root is added,
   * so `/alice` scopes to `/alice/`.
   *
   * The check assumes the server percent-decodes a request path at most once, and strictly.
   * Forms such as `..;`, overlong UTF-8 (`%c0%ae`) or double encoding (`%252e`) are ordinary
   * names to such a server and are accepted; a server that decodes twice or loosely needs its
   * own guard.
   */
  within?: string;
}

/** A path segment a server could read as `.`/`..` or as more than one segment once decoded. */
const unsafeSegment = /^(?:\.|%2e){1,2}$|%2f|%5c/i;

/**
 * Parses a storage root for `within`. Only a root already in normal form is accepted (a bare
 * origin may omit its `/`); a missing trailing slash is then added.
 * @throws {TypeError} For anything but a normal-form http(s) root without userinfo, query,
 *   fragment or a segment holding an encoded `/` or `\`.
 */
function storageRoot(within: string): URL {
  const root = assertHttpUrl(within);
  if (root.username || root.password || root.search || root.hash)
    throw new TypeError("within must be a storage root without userinfo, query or fragment");
  if (root.href !== within && root.href !== `${within}/`)
    throw new TypeError("within must be in normal form (new URL(within).href)");
  if (root.pathname.split("/").some((segment) => unsafeSegment.test(segment)))
    throw new TypeError("within must not hold an encoded slash or backslash");
  if (!root.pathname.endsWith("/")) root.pathname = `${root.pathname}/`;
  return root;
}

function isWithin(url: URL, root: URL): boolean {
  if (url.origin !== root.origin || url.username || url.password) return false;
  if (!url.pathname.startsWith(root.pathname)) return false;
  return url.pathname
    .slice(root.pathname.length)
    .split("/")
    .every((segment) => !unsafeSegment.test(segment));
}

/**
 * Reverses `encodeRef`. Only canonical references decode: the base64url must be the canonical
 * encoding and the URL must already be in its normalised form, so each resource has exactly one
 * reference. URLs with userinfo never decode. Without `within`, a decoded URL can name any http(s) origin and scoping it to the
 * user's storage is the route's job; with `within`, a URL outside that storage root is refused.
 * @throws {RefError} For anything else, including a URL outside `within`; routes render 404.
 * @throws {TypeError} When `within` is not a normal-form http(s) URL, or has userinfo, a query,
 *   a fragment or a segment holding an encoded `/` or `\`.
 */
export function decodeRef(ref: string, options: DecodeRefOptions = {}): string {
  const root = options.within === undefined ? undefined : storageRoot(options.within);
  try {
    const href = fromBase64Url(ref);
    const url = assertHttpUrl(href);
    if (url.href !== href) throw new RefError(ref);
    if (root && !isWithin(url, root)) throw new RefError(ref);
    return href;
  } catch {
    throw new RefError(ref);
  }
}

/**
 * Lossless references for RDF identifiers (for example a message subject IRI). Unlike
 * `encodeRef`, the IRI is not normalised through `new URL().href`, so `#naïve` survives as written
 * and still matches the literal subject in the data. The value must still be an http(s) IRI
 * without userinfo or dot segments.
 * @throws {TypeError} When `iri` is not such an IRI.
 */
export function encodeIdentifierRef(iri: string): string {
  assertHttpUrl(iri);
  if (hasDotSegment(iri)) throw new TypeError("IRI dot segments not allowed");
  return toBase64Url(iri);
}

/**
 * Reverses `encodeIdentifierRef`, returning the identifier exactly as encoded. Rejects control
 * characters, ASCII space, backslash, userinfo and `.`/`..` path segments. Unicode spaces in an
 * IRI are preserved verbatim. The result is an RDF term to compare against data, never a URL to
 * fetch, link or prefix-check: it is not normalised.
 * @throws {RefError} For anything that is not a canonically encoded http(s) IRI.
 */
export function decodeIdentifierRef(ref: string): string {
  try {
    const iri = fromBase64Url(ref);
    if (/[\p{Cc} \\]/u.test(iri) || hasDotSegment(iri)) throw new RefError(ref);
    assertHttpUrl(iri);
    return iri;
  } catch {
    throw new RefError(ref);
  }
}
