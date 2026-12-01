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

/**
 * Map a `StorageError`, `CapabilitiesError` or pod-auth error to the category the shell
 * renders. Matching is structural (`code`, then `status`), so errors from another copy of
 * a package and app model errors classify the same way. `online` defaults to
 * `navigator.onLine`.
 */
export function classifyError(error: unknown, online: boolean = isOnline()): ErrorCategory {
  const value = (typeof error === "object" && error !== null ? error : {}) as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
    status?: unknown;
  };
  if (
    (typeof value.name === "string" && REAUTH_ERRORS.has(value.name)) ||
    value.message === "Session expired"
  )
    return "reauth";
  const status = typeof value.status === "number" ? value.status : undefined;
  let code = typeof value.code === "string" ? value.code : undefined;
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
