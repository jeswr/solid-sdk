// AUTHORED-BY Claude Fable 5.2
import type { StorageErrorCode } from "@jeswr/storage-client";

/** The UI error categories of 01-design-system §9. */
export type ErrorCategory =
  | "reauth"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "name-taken"
  | "unsupported"
  | "offline"
  | "unreachable"
  | "quota"
  | "too-large"
  | "unknown";

/** One category for every storage-client error code (00-sdk-assumptions A-7). */
export const STORAGE_ERROR_CATEGORIES: Readonly<
  Record<Exclude<StorageErrorCode, "network">, ErrorCategory>
> = Object.freeze({
  unauthenticated: "reauth",
  forbidden: "forbidden",
  "not-found": "not-found",
  "precondition-failed": "conflict",
  conflict: "name-taken",
  unsupported: "unsupported",
  server: "unreachable",
  "rate-limited": "unreachable",
  "insufficient-storage": "quota",
  "payload-too-large": "too-large",
  "precondition-required": "unknown",
  "unsupported-media-type": "unknown",
  "method-not-allowed": "unknown",
  "bad-request": "unknown",
  "invalid-response": "unknown",
  "not-rdf": "unknown",
  scope: "unknown",
});

const STATUS_CODES: Readonly<Record<number, StorageErrorCode>> = {
  401: "unauthenticated",
  403: "forbidden",
  404: "not-found",
  410: "not-found",
  412: "precondition-failed",
  409: "conflict",
  413: "payload-too-large",
  429: "rate-limited",
  507: "insufficient-storage",
};

/** pod-auth failures after which only a new sign-in helps. */
const REAUTH_ERRORS = new Set([
  "AmbiguousIssuerError",
  "IssuerNotAuthorizedError",
  "OwnershipChangedError",
  "SessionSupersededError",
  "UnknownAccountError",
]);

/** storage-capabilities discovery failures that are transport problems. */
const UNREACHABLE = new Set(["network", "description-unreachable"]);

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/** How far `classifyError` follows `error.cause`; wrappers nest only a few levels deep. */
const CAUSE_DEPTH = 5;

interface ErrorShape {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  cause?: unknown;
}

/** The error and its causes, outermost first. */
function chain(error: unknown): ErrorShape[] {
  const values: ErrorShape[] = [];
  let current = error;
  while (typeof current === "object" && current !== null && values.length < CAUSE_DEPTH) {
    values.push(current as ErrorShape);
    current = (current as ErrorShape).cause;
  }
  return values;
}

/**
 * Map a `StorageError`, `CapabilitiesError` or pod-auth error to the category the shell
 * renders. Matching is structural (`code`, then `status`), so errors from another copy of
 * a package and app model errors classify the same way. `online` defaults to
 * `navigator.onLine`.
 *
 * A lost session is `reauth` wherever it sits in the `cause` chain: storage-client wraps the
 * session fetch's "Session expired" as a `network` error. A bare fetch failure (a `TypeError`,
 * or an `RdfFetchError` with no status) is `offline` while the browser reports no connection.
 */
export function classifyError(error: unknown, online: boolean = isOnline()): ErrorCategory {
  const causes = chain(error);
  if (
    causes.some(
      (cause) =>
        (typeof cause.name === "string" && REAUTH_ERRORS.has(cause.name)) ||
        cause.message === "Session expired",
    )
  )
    return "reauth";
  const value: ErrorShape = causes[0] ?? {};
  const status = typeof value.status === "number" ? value.status : undefined;
  let code = typeof value.code === "string" ? value.code : undefined;
  if (
    !online &&
    code === undefined &&
    status === undefined &&
    (value.name === "RdfFetchError" || causes.some((cause) => cause.name === "TypeError"))
  )
    return "offline";
  // A discovery failure carrying an HTTP status is classified by that status.
  if (code === undefined || (value.name === "CapabilitiesError" && status !== undefined)) {
    code =
      status === undefined
        ? "invalid-response"
        : (STATUS_CODES[status] ?? (status >= 500 ? "server" : "invalid-response"));
  }
  if (UNREACHABLE.has(code)) return online ? "unreachable" : "offline";
  return Object.hasOwn(STORAGE_ERROR_CATEGORIES, code)
    ? STORAGE_ERROR_CATEGORIES[code as keyof typeof STORAGE_ERROR_CATEGORIES]
    : "unknown";
}
