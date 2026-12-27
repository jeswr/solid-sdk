/**
 * Typed errors for the integrations framework. The UI branches on
 * `instanceof` (AGENTS.md Part 2 §TypeScript), never on message strings.
 */
// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";

/** JSON-LD context URLs cannot use the host's global authenticated transport. */
export class RemoteContextRefusedError extends RdfFetchError {
  constructor(url: string) {
    super("Remote JSON-LD contexts are disabled for connector RDF reads.", { url });
    this.name = "RemoteContextRefusedError";
  }
}

/** Base class: anything thrown by an integration adapter or the framework. */
export class IntegrationError extends Error {
  /** Catalog id of the adapter involved (e.g. `"spotify"`). */
  readonly adapterId: string;
  constructor(adapterId: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "IntegrationError";
    this.adapterId = adapterId;
  }
}

/** Why an authorization attempt failed — the UI maps these to copy. */
export type AuthFailureReason =
  | "not-configured" // no client id (demo mode) — connect button should not call authorize
  | "popup-blocked"
  | "cancelled" // user closed the popup / denied the grant
  | "state-mismatch" // possible CSRF — always surfaced, never retried silently
  | "reauthorise" // refresh credential revoked/expired; reconnect explicitly
  | "exchange-failed"; // token endpoint said no

/** The OAuth dance failed before we ever had a token. */
export class IntegrationAuthError extends IntegrationError {
  readonly reason: AuthFailureReason;
  constructor(
    adapterId: string,
    reason: AuthFailureReason,
    message?: string,
    options?: { cause?: unknown },
  ) {
    super(adapterId, message ?? `Authorization failed (${reason}).`, options);
    this.name = "IntegrationAuthError";
    this.reason = reason;
  }
}

/**
 * A saved refresh credential exists but cannot be decrypted or validated (for example after a
 * vault key rotation). `reason` stays `reauthorise`; a fresh code exchange replaces the record
 * without reading it, so interactive hosts may start login instead of stopping.
 */
export class UnreadableCredentialError extends IntegrationAuthError {
  constructor(adapterId: string) {
    super(adapterId, "reauthorise", "Reconnect this source account.");
    this.name = "UnreadableCredentialError";
  }
}

/** A pull from the source API (or a pod write during import) failed. */
export class IntegrationSyncError extends IntegrationError {
  /** The URL that failed, when known. */
  readonly url?: string;
  /** HTTP status, when the failure was an HTTP answer. */
  readonly status?: number;
  constructor(
    adapterId: string,
    message: string,
    options?: { url?: string; status?: number; cause?: unknown },
  ) {
    super(adapterId, message, { cause: options?.cause });
    this.name = "IntegrationSyncError";
    this.url = options?.url;
    this.status = options?.status;
  }
}

/** The file was read to its end, and holds nothing that this adapter can add. */
export class NothingToImportError extends IntegrationSyncError {
  constructor(adapterId: string) {
    super(
      adapterId,
      "No importable records were found in that file. Double-check you selected the right export file.",
    );
    this.name = "NothingToImportError";
  }
}

export class PrivateDestinationError extends IntegrationSyncError {
  readonly phase: "before-write" | "after-write";
  readonly removed?: boolean;

  constructor(adapterId: string, written?: { url: string; removed: boolean; uncertain?: boolean }) {
    super(
      adapterId,
      written?.uncertain
        ? "The pod did not confirm the save. The file may be visible to other people. Check its sharing before trying again."
        : written
          ? `A file was written to your pod and may be visible to other people. ${written.removed ? "The file was removed." : "Removal of the file could not be confirmed."}`
          : "Could not verify an owner-private import destination.",
      written,
    );
    this.name = "PrivateDestinationError";
    this.phase = written ? "after-write" : "before-write";
    this.removed = written?.removed;
  }
}

// AUTHORED-BY Claude Opus 5.6
/** Sample data was asked for where a person's own data is stored. Nothing was written. */
export class SampleRefusedError extends IntegrationSyncError {
  constructor(adapterId: string) {
    super(
      adapterId,
      "You already have your own data from this service, so sample data wasn't added. Nothing was changed.",
    );
    this.name = "SampleRefusedError";
  }
}

// AUTHORED-BY Claude Opus 5.5
/** The Pod cannot support a safe conditional update (no strong ETag); retrying cannot help. */
export class PreconditionUnsupportedError extends IntegrationSyncError {
  constructor(adapterId: string, message: string) {
    super(adapterId, message);
    this.name = "PreconditionUnsupportedError";
  }
}

/** The platform rate-limited us (HTTP 429). Retry after the given delay. */
export class RateLimitedError extends IntegrationSyncError {
  /** Parsed `Retry-After`, in seconds, when the platform sent one. */
  readonly retryAfterSeconds?: number;
  constructor(adapterId: string, url: string, retryAfterSeconds?: number) {
    super(adapterId, `Rate limited by the platform at ${url}.`, { url, status: 429 });
    this.name = "RateLimitedError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

// AUTHORED-BY Claude Opus 5.6
/** An export that stops part way or breaks its own format: a new copy is the only cure. */
export class DamagedExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DamagedExportError";
  }
}
