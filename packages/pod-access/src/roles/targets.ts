// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.3-Astra
import type { StorageClient } from "@jeswr/storage-client";

// Extracted from requests-solid approval.ts (Codex GPT-6) so every grant path shares one check.

/**
 * Whether a grant may target `target` in `storage`. Refused: anything outside storage,
 * access-control and metadata documents (`.acl`, `.acr`, `.meta`), queries, fragments, empty
 * path segments, percent-encodings a server may decode into another name (unreserved
 * characters, `%`, `/`, `\`, control characters), the storage root (with or without its
 * trailing slash), the owner's `settings/` folder and every top-level folder named in
 * `reserved`, with everything under them, compared case-insensitively by decoded path, and path
 * segments ending in a dot or space or containing `::` (Windows aliases). Ordinary encoded names
 * (spaces, non-ASCII) stay grantable. The target is compared by its decoded path, never as a
 * raw string. The target must already be in its WHATWG-serialised form (`new URL(target).href`)
 * and neither it nor `storage` may carry userinfo, so the helper is safe to call on its own,
 * without scoping the target first.
 */
export function isGrantableTarget(
  target: string,
  storage: string,
  reserved: readonly string[] = [],
): boolean {
  let url: URL;
  let base: URL;
  try {
    url = new URL(target);
    base = new URL(storage);
  } catch {
    return false;
  }
  if (
    url.origin !== base.origin ||
    url.href !== target ||
    url.username ||
    url.password ||
    base.username ||
    base.password
  )
    return false;
  const path = canonicalPath(target, url.pathname);
  const root = decoded(base.pathname);
  if (path === undefined || root === undefined || !root.endsWith("/") || !path.startsWith(root))
    return false;
  return !(
    /\.(acl|acr|meta)$/.test(path) ||
    path === root ||
    ["settings", ...reserved].some((name) => {
      const folder = `${root}${name.toUpperCase().toLowerCase()}`;
      return path === folder || path.startsWith(`${folder}/`);
    })
  );
}

/** The lower-cased decoded path, or undefined when its encoding is not valid UTF-8. */
function decoded(path: string): string | undefined {
  try {
    // Upper then lower case folds letters such as the long s into ASCII, as case-insensitive
    // filesystems do.
    return decodeURIComponent(path).toUpperCase().toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * Whether `target` is a single canonical spelling of a resource: an absolute URL already in its
 * WHATWG-serialised form (no dot segments, lower-case scheme and host), with no query, fragment,
 * empty path segment, path parameter (a raw `;`, which servlet containers strip, as in `..;/`),
 * Windows alias (a segment ending in a dot or space, or `::`) or percent-encoding a server may
 * decode into another name. Two canonical targets name the same resource only when they are
 * equal (compared case-insensitively), so plain string checks against them (such as reserved
 * service prefixes) cannot be bypassed by another spelling.
 */
export function isCanonicalTarget(target: string): boolean {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  return url.href === target && canonicalPath(target, url.pathname) !== undefined;
}

/**
 * The folded decoded path of a canonical target, or undefined when the target has a query,
 * fragment, empty segment, path parameter, Windows alias, ambiguous percent-encoding or invalid
 * UTF-8 (shared by both checks).
 */
function canonicalPath(target: string, pathname: string): string | undefined {
  const ambiguous = [...pathname.matchAll(/%([0-9a-f]{2})/gi)].some(([, hex]) => {
    const code = Number.parseInt(hex as string, 16);
    return code < 0x20 || code === 0x7f || /[A-Za-z0-9\-._~%/\\]/.test(String.fromCharCode(code));
  });
  const path = decoded(pathname);
  if (
    path === undefined ||
    target.includes("?") ||
    target.includes("#") ||
    pathname.includes("//") ||
    pathname.includes(";") ||
    ambiguous ||
    // Windows backends drop a trailing dot or space and expose `name::$DATA` streams.
    /[. ](?:\/|$)|::/.test(path)
  )
    return undefined;
  return path;
}

/**
 * An advertised service endpoint in the form canonical targets are compared in: serialised, with
 * no query, fragment, path parameters or trailing slash, percent-encoded unreserved characters
 * decoded, and case folded. Only for service comparisons, normalize separators and treat a
 * whole ~ segment as an alias on either side. Leave actual resource identifiers intact.
 */
function endpointPrefix(endpoint: string): string {
  const url = new URL(endpoint);
  const path = url.pathname
    .replace(/%(?:2f|5c)/gi, "/")
    .replace(/%([0-9a-f]{2})/gi, (encoded, hex: string) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16));
      return /[A-Za-z0-9\-._~]/.test(char) ? char : encoded;
    })
    .split("/")
    .map((segment) => segment.replace(/;.*$/, ""))
    .filter((segment) => segment && segment !== "~")
    .map((segment) => `/${segment}`)
    .join("");
  return `${url.origin}${path}`.toUpperCase().toLowerCase();
}

/**
 * The storage's own access grant and request service endpoints, when advertised, as
 * `endpointPrefix` forms (no query, fragment, path parameters or trailing slash; unreserved
 * escapes decoded; case folded).
 */
export function reservedTargets(storage: StorageClient): string[] {
  const out: string[] = [];
  for (const kind of ["accessGrants", "accessRequests"] as const) {
    const feature = storage.features[kind];
    if (feature.state === "available" && feature.detail.endpoint !== undefined)
      out.push(endpointPrefix(feature.detail.endpoint));
  }
  return out;
}
/**
 * A service endpoint (with or without its trailing slash) or anything under it: a grant there
 * could create or alter grants. Both sides use the same service spelling. Comparison is
 * case-insensitive, as on case-insensitive backends.
 */
export function isReservedTarget(target: string, reserved: readonly string[]): boolean {
  const lower = endpointPrefix(target);
  return reserved.some((endpoint) => lower === endpoint || lower.startsWith(`${endpoint}/`));
}
