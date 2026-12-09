// AUTHORED-BY Claude Opus 5.5
/**
 * Typed errors for the v1 {@link ./store.js | SolidUpdateStore} and the untrusted-update apply
 * path, so callers classify failures by field instead of by message text. Messages are kept
 * exactly as before for callers that still log or match them.
 */

/** The store operation that failed. */
export type SolidStoreOperation = "appendUpdate" | "list" | "readUpdate" | "deleteUpdate";

/**
 * Why a store operation failed:
 * - `status`: the server answered with a non-ok status (see {@link SolidStoreError.status});
 * - `too-large`: the body exceeded the store's byte cap (`maxUpdateBytes` / `maxListingBytes`);
 * - `redirected`: the server answered with a redirect, which is never followed.
 */
export type SolidStoreErrorReason = "status" | "too-large" | "redirected";

/** A failed {@link ./store.js | SolidUpdateStore} request or capped read. */
export class SolidStoreError extends Error {
  readonly operation: SolidStoreOperation;
  readonly reason: SolidStoreErrorReason;
  /** The HTTP status for `status` and `redirected` (0 for an opaque redirect), else null. */
  readonly status: number | null;
  /** The canonical URL the request was sent to. */
  readonly url: string;

  constructor(
    message: string,
    init: {
      operation: SolidStoreOperation;
      reason: SolidStoreErrorReason;
      url: string;
      status?: number | null;
    },
  ) {
    super(message);
    this.name = "SolidStoreError";
    this.operation = init.operation;
    this.reason = init.reason;
    this.url = init.url;
    this.status = init.status ?? null;
  }
}

/** A log member (or relay payload) whose bytes did not decode as a Yjs update; it was skipped. */
export class CorruptUpdateError extends Error {
  constructor(cause: Error) {
    super(`[y-solid] skipped a corrupt update: ${cause.message}`, { cause });
    this.name = "CorruptUpdateError";
  }
}
