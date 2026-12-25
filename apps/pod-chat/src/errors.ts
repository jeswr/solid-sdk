// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * Typed errors for the Pod-Chat data layer. Each carries the offending `url`
 * and (where the pod answered) the HTTP `status`, so callers branch on the type
 * and `.status` rather than string-matching a message.
 */

/** Base class for every Pod-Chat error (one `instanceof` to catch them all). */
export class PodChatError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PodChatError";
  }
}

/**
 * A Pod-Chat container is not the owner's alone (or its access could not be
 * read), so the store refuses to write chat data into it. A container this
 * store just created is made owner-only first; one that already existed is
 * only verified, never rewritten, so access someone set on purpose is kept.
 */
export class NotOwnerOnlyError extends PodChatError {
  constructor(
    readonly url: string,
    options?: ErrorOptions,
  ) {
    super(
      `Refusing to store chat data in ${url}: other people may be able to read or change it. Make the folder private to you, then try again.`,
      options,
    );
    this.name = "NotOwnerOnlyError";
  }
}

/**
 * The private Type Index could not be shown to be the owner's alone (shared, public, or its
 * access unreadable), so Pod Chat did not record there where the rooms are kept.
 */
export class TypeIndexNotPrivateError extends PodChatError {
  constructor(
    readonly url: string,
    options?: ErrorOptions,
  ) {
    super(
      `Chat keeps a list of where your rooms are in ${url}, and other people may be able to see that file. Make it private to you, then try again.`,
      options,
    );
    this.name = "TypeIndexNotPrivateError";
  }
}

/** A resource could not be written (non-2xx PUT). `status === 412` = precondition. */
export class ResourceWriteError extends PodChatError {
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
export class ResourceDeleteError extends PodChatError {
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
export class OutOfScopeError extends PodChatError {
  constructor(
    readonly url: string,
    readonly container: string,
  ) {
    super(`Refusing to act on a resource outside this app's container: ${url}`);
    this.name = "OutOfScopeError";
  }
}
