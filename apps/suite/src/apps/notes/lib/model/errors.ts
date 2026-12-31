// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { ResourceWriteError } from "../../../docs/lib/model/errors";

export { OutOfScopeError } from "../../../docs/lib/model/errors";

export const NO_ACCESS = "You don't have access.";

export const CHECK_COPIES =
  "This note may be in two places. Check Notes, Archive and Trash before trying again.";

const REFUSED_CHECK = `${NO_ACCESS} ${CHECK_COPIES}`;

export const isCopyReview = (message?: string) =>
  message === CHECK_COPIES || message === REFUSED_CHECK;

export const accessDenied = (error: unknown) =>
  (error as { status?: number } | null | undefined)?.status === 403;

export class NoteCaptureUncertainError extends Error {
  readonly status: number | undefined;
  constructor(options?: ErrorOptions) {
    const denied = accessDenied(options?.cause);
    super(denied ? REFUSED_CHECK : CHECK_COPIES, options);
    this.status = denied ? 403 : undefined;
    this.name = "NoteCaptureUncertainError";
  }
}

/** Own or unknown ACLs must never be carried to a different resource. */
export class NoteMoveBlockedError extends Error {
  constructor(
    readonly url: string,
    options?: ErrorOptions,
  ) {
    super("Stop sharing this note before archiving or deleting it.", options);
    this.name = "NoteMoveBlockedError";
  }
}

export class NoteConflictError extends ResourceWriteError {
  constructor(url: string, options?: ErrorOptions) {
    super(url, 412, options);
    this.name = "NoteConflictError";
  }
}

/** Fence permission hints from reads started before the denied write. */
export class NotePermissionError extends ResourceWriteError {
  constructor(
    url: string,
    readonly localGeneration: number,
    cause: unknown,
  ) {
    super(url, 403, { cause });
  }
}

export class NoteMoveUncertainError extends Error {
  readonly status: number | undefined;
  constructor(
    readonly source: string,
    readonly destination: string,
    options: ErrorOptions,
  ) {
    super(
      "Couldn't verify the move. The note may exist twice; both copies have been kept.",
      options,
    );
    this.status =
      accessDenied(options.cause) ||
      (options.cause instanceof AggregateError && options.cause.errors.some(accessDenied))
        ? 403
        : undefined;
    this.name = "NoteMoveUncertainError";
  }
}

/** A move failed and its new copy (at `copy`) could not be removed: the note may exist twice. */
export class NoteMoveCleanupError extends AggregateError {
  readonly status: number | undefined;
  constructor(
    readonly copy: string,
    errors: readonly unknown[],
    options: ErrorOptions,
  ) {
    super(errors, "Move failed and its new copy could not be removed", options);
    this.status = errors.some(accessDenied) ? 403 : undefined;
    this.name = "NoteMoveCleanupError";
  }
}

/** A refused check or rollback still needs both the access warning and the way to review it. */
export const moveReview = (error: NoteMoveUncertainError | NoteMoveCleanupError) =>
  accessDenied(error) ? REFUSED_CHECK : CHECK_COPIES;
