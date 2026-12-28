// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// Ported from apps/pod-docs/src/errors.ts.
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * Typed errors for the Pod-Docs data layer. Each carries the offending `url`
 * and (where the pod answered) the HTTP `status`, so callers branch on the type
 * and `.status` rather than string-matching a message.
 */

/** Base class for every Pod-Docs error (one `instanceof` to catch them all). */
export class PodDocsError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PodDocsError";
  }
}

/** A replacement has no single strong ETag; reject before sending a PUT. */
export class ConcurrencyValidatorError extends PodDocsError {
  constructor(readonly url: string) {
    super(`A strong ETag is required to replace ${url}; reload before saving`);
    this.name = "ConcurrencyValidatorError";
  }
}

/** A resource could not be written (non-2xx PUT). `status === 412` = precondition. */
export class ResourceWriteError extends PodDocsError {
  constructor(
    readonly url: string,
    readonly status: number,
    options?: ErrorOptions,
  ) {
    super(`Failed to write ${url} (HTTP ${status})`, options);
    this.name = "ResourceWriteError";
  }
}

/** A resource could not be deleted (non-2xx DELETE, other than an idempotent 404/410). */
export class ResourceDeleteError extends PodDocsError {
  constructor(
    readonly url: string,
    readonly status: number,
    options?: ErrorOptions,
  ) {
    super(`Failed to delete ${url} (HTTP ${status})`, options);
    this.name = "ResourceDeleteError";
  }
}

/**
 * A caller-supplied URL is not strictly inside this store's own container — a
 * confused-deputy guard so a crafted link can never redirect an authenticated
 * read/write/delete elsewhere. Fail closed before any I/O.
 */
export class OutOfScopeError extends PodDocsError {
  constructor(
    readonly url: string,
    readonly container: string,
  ) {
    super(`Refusing to act on a resource outside this app's container: ${url}`);
    this.name = "OutOfScopeError";
  }
}

/** Both local and remote titles changed relative to the last successful read/save. */
export class TitleConflictError extends PodDocsError {
  constructor(
    readonly url: string,
    readonly localTitle: string,
    readonly remoteTitle: string,
  ) {
    super(`The document title changed elsewhere: ${url}`);
    this.name = "TitleConflictError";
  }
}

export class ResourceReadError extends PodDocsError {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`Failed to read ${url} (HTTP ${status})`);
    this.name = "ResourceReadError";
  }
}

/** The effective private-index policy could not be verified as owner-only. */
export class PrivateIndexAccessError extends PodDocsError {
  constructor(readonly url: string) {
    super(`Owner-only access could not be verified for private Type Index: ${url}`);
    this.name = "PrivateIndexAccessError";
  }
}

/** The pod answered, and said no: unlike a lost connection, asking again soon changes nothing. */
export const isRefusal = (error: unknown): boolean =>
  error instanceof Error && (("status" in error && error.status === 403) || isRefusal(error.cause));
