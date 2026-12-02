// AUTHORED-BY Claude Opus 5.5
import { IssuerNotAuthorizedError } from "@jeswr/pod-auth";
import { UnknownAccountError } from "@jeswr/pod-auth/accounts";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";

/** The UI error categories of 01-design-system §9; suite-ui's `errorStateCopy` gives their copy. */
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

/** A-7: every `StorageErrorCode`; `network` is resolved against connectivity separately. */
const storageCategories: Readonly<Record<StorageErrorCode, ErrorCategory>> = {
  unauthenticated: "reauth",
  forbidden: "forbidden",
  "not-found": "not-found",
  conflict: "name-taken",
  "precondition-failed": "conflict",
  // A 428 means the client omitted a precondition: a bug, not something the user can resolve.
  "precondition-required": "unknown",
  "unsupported-media-type": "unsupported",
  "method-not-allowed": "unsupported",
  "payload-too-large": "too-large",
  "insufficient-storage": "quota",
  "rate-limited": "unreachable",
  "bad-request": "unknown",
  server: "unreachable",
  network: "unreachable",
  "invalid-response": "unknown",
  "not-rdf": "unknown",
  unsupported: "unsupported",
  scope: "unknown",
};

/** HTTP statuses for structural errors that carry `status` but no storage `code`. */
const statusCodes: Readonly<Record<number, StorageErrorCode>> = {
  401: "unauthenticated",
  403: "forbidden",
  404: "not-found",
  409: "conflict",
  410: "not-found",
  412: "precondition-failed",
  413: "payload-too-large",
  429: "rate-limited",
  507: "insufficient-storage",
};

function isStorageCode(code: unknown): code is StorageErrorCode {
  return typeof code === "string" && Object.hasOwn(storageCategories, code);
}

function currentlyOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function fromCode(code: StorageErrorCode, online: boolean): ErrorCategory {
  if (code === "network") return online ? "unreachable" : "offline";
  return storageCategories[code];
}

function fromStatus(status: number, online: boolean): ErrorCategory {
  const code = statusCodes[status];
  if (code !== undefined) return fromCode(code, online);
  if (status === 0) return fromCode("network", online);
  return status >= 500 ? "unreachable" : "unknown";
}

/**
 * The façade's rejection for a request made while the active account's session has expired
 * (`useSession().status === "expired"`). Its message matches pod-auth's own expiry error.
 */
export class SessionExpiredError extends Error {
  constructor(readonly webId?: string) {
    super("Session expired");
    this.name = "SessionExpiredError";
  }
}

/**
 * The façade's rejection for a call whose account session ended (the user switched account or
 * signed out while it was in flight, or a façade kept from that session was used). Its `code` is
 * still `unauthenticated`, but `classifyError` maps it to `unknown`: nothing needs a sign-in, and
 * UIs normally ignore it (review N3).
 */
export class SessionEndedError extends StorageError {
  constructor(url: string) {
    super("unauthenticated", {
      url,
      method: "GET",
      message: "The account session this call belongs to has ended",
    });
    this.name = "SessionEndedError";
  }
}

/** How far `classifyError` follows `error.cause`; bounds hostile or cyclic chains. */
const MAX_CAUSE_DEPTH = 8;

function needsSignIn(error: object): boolean {
  return (
    error instanceof IssuerNotAuthorizedError ||
    error instanceof UnknownAccountError ||
    // A storage `unauthenticated` anywhere in the chain, including the façade's "no session"
    // rejection that storage-client wraps as `network` (review L4).
    (error as { code?: unknown }).code === "unauthenticated" ||
    (error instanceof Error &&
      (error.name === "SessionExpiredError" || error.message === "Session expired"))
  );
}

/**
 * A failed transport without a status: fetch's `TypeError` ("Failed to fetch", "NetworkError
 * when attempting to fetch resource.", "Load failed", "fetch failed") or fetch-rdf's
 * `RdfFetchError`. Other code-less errors (a bad route ref, a programming error) are not
 * connectivity problems (review L4).
 */
function isTransportFailure(error: object): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "RdfFetchError") return true;
  return error instanceof TypeError && TRANSPORT_MESSAGE.test(error.message);
}

function hasEnded(error: object): boolean {
  return error instanceof Error && error.name === "SessionEndedError";
}

/**
 * Whether `test` holds for the error or a cause. pod-auth's fetch throws `Error("Session
 * expired")`, and storage-client wraps every thrown fetch as `StorageError("network", { cause })`:
 * the signal is usually one or more causes deep.
 */
function inChain(error: unknown, test: (error: object) => boolean): boolean {
  const seen = new Set<object>();
  let current = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null || seen.has(current)) return false;
    if (test(current)) return true;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Exact engine messages for a failed fetch: Chromium, Firefox, WebKit, Node (undici). */
const TRANSPORT_MESSAGE =
  /^(?:Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|fetch failed)$/;

/**
 * Maps an error from the SDK to the category the shell's `<ErrorState>` renders (A-7). Handles
 * `StorageError` (by `code`), `CapabilitiesError`, the pod-auth sign-in errors and any error
 * object carrying a storage `code` or an HTTP `status`. A sign-in error anywhere in the
 * `cause` chain (for example pod-auth's "Session expired" inside a storage `network` error) is
 * `reauth`, as is a storage `unauthenticated` in the chain (for example the façade's rejection
 * while no session is available, even when storage-client wrapped it as `network`). A
 * `SessionEndedError` anywhere in the chain (a call outliving a deliberate switch or sign-out)
 * is `unknown` and is checked first. An error with neither `code` nor
 * `status` is a connectivity error only when it is transport-shaped (fetch's network
 * `TypeError` or fetch-rdf's `RdfFetchError`): `offline` while offline, `unreachable` while
 * online. Everything else is `unknown`. `online` defaults to `navigator.onLine`.
 */
export function classifyError(error: unknown, online = currentlyOnline()): ErrorCategory {
  if (inChain(error, hasEnded)) return "unknown";
  if (inChain(error, needsSignIn)) return "reauth";
  if (error instanceof CapabilitiesError) {
    if (error.code === "network") return fromCode("network", online);
    if (error.code === "description-unreachable") {
      // A missing description is the storage's problem, not a missing item: only auth maps through.
      if (error.status === 401) return "reauth";
      return error.status === 403 ? "forbidden" : "unreachable";
    }
    return "unknown";
  }
  if (typeof error !== "object" || error === null) return "unknown";
  const { code, status } = error as { code?: unknown; status?: unknown };
  if (isStorageCode(code)) return fromCode(code, online);
  if (typeof status === "number") return fromStatus(status, online);
  if (code !== undefined || !isTransportFailure(error)) return "unknown";
  return online ? "unreachable" : "offline";
}
