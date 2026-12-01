// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { type StorageClient, StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { canonicalize, LEGACY_NAMESPACES } from "@jeswr/suite-vocab";
import type {
  FindOptions,
  FoundRegistration,
  RegistrationOptions,
  TypeLocation,
  TypeSource,
} from "./types.js";

const ALL_SOURCES: readonly TypeSource[] = ["private", "public", "lws-search"];

/** Validate `options` and `sources` before any I/O; anything unexpected fails closed. */
export function selectSources(options?: FindOptions): Set<TypeSource> {
  if (options === undefined) return new Set(ALL_SOURCES);
  if (
    options === null ||
    typeof options !== "object" ||
    (Object.getPrototypeOf(options) !== Object.prototype &&
      Object.getPrototypeOf(options) !== null) ||
    Reflect.ownKeys(options).some((key) => key !== "sources" && key !== "signal")
  ) {
    throw new TypeError("Invalid type index options");
  }
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) {
    throw new TypeError("Invalid type index signal");
  }
  const requested = options.sources;
  if (requested === undefined) return new Set(ALL_SOURCES);
  // Array.from turns holes into undefined, so sparse arrays are rejected too.
  if (!Array.isArray(requested) || Array.from(requested).some((v) => !ALL_SOURCES.includes(v))) {
    throw new TypeError("Invalid type index sources");
  }
  return new Set(requested);
}

/** Locations de-duplicated across sources, first occurrence wins (legacy `find` shape). */
export function locations(found: FoundRegistration[]): string[] {
  return [...new Set(found.map((entry) => entry.location))];
}

// Regex literals are hoisted to named module-level constants: an inline literal after `(`, `!` or
// `||` can be misread as division by bundler import-analysis lexers (see regex-literals.test.ts).
// None carries the `g` or `y` flag, so `.test()` keeps no `lastIndex` state between calls.
/** Absolute IRI: scheme, colon, then no whitespace, control characters or IRI-forbidden characters. */
export const CLASS_IRI_PATTERN = /^[a-z][a-z0-9+.-]*:[^\s\p{Cc}<>"{}|^`\\]+$/iu;
const HTTP_PROTOCOL_PATTERN = /^https?:$/;
const HTTP_SCHEME_PREFIX_PATTERN = /^https?:\/\//i;
const UNSAFE_URL_CHARS_PATTERN = /[\s\p{Cc}\\]/u;

export function error(code: StorageErrorCode, url: string, method = "GET"): StorageError {
  return new StorageError(code, { url, method, feature: "typeIndex" });
}

/**
 * The caller's signal combined with the package's 30 s ceiling, so a caller can cancel any
 * request chain early but never extend it.
 */
export function deadline(signal?: AbortSignal): AbortSignal {
  const ceiling = AbortSignal.timeout(30_000);
  return signal ? AbortSignal.any([signal, ceiling]) : ceiling;
}

/**
 * Throw the package's non-retryable `network` error, with the abort reason as `cause`, when the
 * caller's signal has fired. Only the caller's signal counts: the 30 s ceiling keeps its own path.
 */
export function throwIfAborted(signal: AbortSignal | undefined, url: string, method = "GET") {
  if (signal?.aborted) {
    throw new StorageError("network", {
      url,
      method,
      feature: "typeIndex",
      retryable: false,
      cause: signal.reason,
      message: `${method} ${url} aborted`,
    });
  }
}

export function classIri(value: string): string {
  if (!CLASS_IRI_PATTERN.test(value)) {
    throw new TypeError("Expected an absolute class IRI");
  }
  return canonicalize(value);
}

export function aliases(value: string): string[] {
  const canonical = classIri(value);
  return [
    ...new Set([
      canonical,
      ...Object.entries(LEGACY_NAMESPACES)
        .filter(([, base]) => canonical.startsWith(base))
        .map(([legacy, base]) => legacy + canonical.slice(base.length)),
    ]),
  ];
}

/** Validate independently of backend test doubles; never retain unsafe URLs in errors. */
export function scoped(storage: StorageClient, value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      !HTTP_PROTOCOL_PATTERN.test(url.protocol) ||
      url.username ||
      url.password ||
      !HTTP_SCHEME_PREFIX_PATTERN.test(value) ||
      UNSAFE_URL_CHARS_PATTERN.test(value) ||
      !storage.isWithinStorage(value)
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function requireScoped(storage: StorageClient, value: string): string {
  const url = scoped(storage, value);
  if (!url) throw error("scope", storage.root);
  return url;
}

export function documentUrl(value: string): string {
  const url = new URL(value);
  url.hash = "";
  return url.href;
}

export function registration(
  storage: StorageClient,
  iri: string,
  location: TypeLocation,
  options: RegistrationOptions,
) {
  const canonical = classIri(iri);
  const index = options.index ?? "private";
  if (index !== "public" && index !== "private")
    throw new TypeError("Invalid type index visibility");
  if ((location.instance === undefined) === (location.container === undefined)) {
    throw new TypeError("Provide exactly one instance or container");
  }
  const target = requireScoped(storage, (location.instance ?? location.container) as string);
  if (
    storage.protocol === "solid" &&
    (!isSafeAbsoluteIri(canonical) || !isSafeAbsoluteIri(target))
  ) {
    throw error("scope", storage.root);
  }
  if (
    location.container !== undefined &&
    storage.protocol === "solid" &&
    (!target.endsWith("/") || new URL(target).search || new URL(target).hash)
  ) {
    throw new TypeError("A Solid instance container must end in '/'");
  }
  return { canonical, index, target, container: location.container !== undefined };
}
