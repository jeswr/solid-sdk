// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6

import { isStrongEtag } from "../../../../lib/strong-etag";
import {
  type CommitChecks,
  type CommitEffects,
  commitHttp,
  type ResourceAssertion,
} from "./commit";
import { type DeletionRequest, deletionLedger, protectionLedger } from "./protection-ledger";
import { isCheckedTag } from "./server-gaps";

export type DeleteOutcome = "done" | "not-performed" | "unknown";
const refusedRequests = new WeakSet<Error>();

/** A refusal of a precondition is definitive; acceptance is not completion. */
export function classifyDelete(status: number | undefined): DeleteOutcome {
  if (status === undefined) return "unknown";
  if ((status >= 200 && status < 300 && status !== 202) || status === 404 || status === 410)
    return "done";
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) return "not-performed";
  return "unknown";
}

export class DriveDeletePendingError extends Error {
  readonly kind = "delete-pending";
  constructor(
    readonly url: string,
    options?: ErrorOptions,
  ) {
    super("Still deleting on the server", options);
    this.name = "DriveDeletePendingError";
  }
}

/** Housekeeping must surface DELETE refusals as well as unresolved requests. */
export function isDeletionFailure(error: unknown): error is Error {
  return (
    error instanceof DriveDeletePendingError ||
    (error instanceof Error && refusedRequests.has(error))
  );
}

export function rethrowPendingDeletion(error: unknown): void {
  if (isDeletionFailure(error)) throw error;
}

/** Accepted/ambiguous deletes must settle before either endpoint can be reused. */
export function deletionControl(http: typeof fetch, error: (status: number, url: string) => Error) {
  const pending = deletionLedger(http);
  const protection = protectionLedger(http);
  const refusal = (status: number, url: string) => {
    const rejected = error(status, url);
    refusedRequests.add(rejected);
    return rejected;
  };
  const retire = async (record: DeletionRequest, clearProtection = false) => {
    if (clearProtection) await protection.clear(record.source);
    await pending.retire(record);
  };
  const forget = async (url: string) => {
    await guard(url);
    await protection.clear(url);
  };
  const reread = async (record: DeletionRequest): Promise<DeleteOutcome> => {
    try {
      const response = await http(record.source, { method: "HEAD", cache: "no-store" });
      if (response.status === 404 || response.status === 410) return "done";
      const etag = response.headers.get("etag");
      // A changed strong version defeats an outstanding If-Match. With a
      // weak source the bridge may have sent an unconditional DELETE, which
      // can still remove a replacement. Only absence settles that request.
      if (
        response.ok &&
        isStrongEtag(record.etag ?? null) &&
        !isCheckedTag(record.etag) &&
        isStrongEtag(etag) &&
        !isCheckedTag(etag) &&
        etag !== record.etag
      )
        return "not-performed";
    } catch {
      // A lost read cannot establish completion. Keep the independent record.
    }
    return "unknown";
  };
  // Read the durable records once for the endpoints of *one* write.
  // Never carry that result across a write, a lock or a sibling.
  const guard = async (target: string | ReadonlySet<string>) => {
    const includes = (url: string) =>
      typeof target === "string" ? target === url : target.has(url);
    let unresolved: string | undefined;
    for (const record of await pending.records()) {
      if (!includes(record.source) && !(record.recovery && includes(record.recovery))) continue;
      if ((await reread(record)) === "unknown") unresolved = record.source;
      else await retire(record);
    }
    if (unresolved) throw new DriveDeletePendingError(unresolved);
  };
  const remove = async (
    url: string,
    etag: string,
    recovery: string | undefined,
    commit: CommitChecks &
      CommitEffects & {
        readonly verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>;
        readonly survivors?: readonly ResourceAssertion[];
        readonly afterCommit?: (response: Response) => void;
      },
  ) => {
    await guard(url);
    // Persist both sides before the request: reload or response loss cannot turn
    // a retained copy into a disposable duplicate while its source is deleting.
    const record: DeletionRequest = {
      id: crypto.randomUUID(),
      source: url,
      etag,
      ...(recovery ? { recovery } : {}),
    };
    await pending.add(record);
    try {
      const response = await commitHttp({
        ...commit,
        http: async (input, init) => {
          try {
            return await http(input, init);
          } catch (cause) {
            if (init?.method !== "DELETE") throw cause;
            throw new DriveDeletePendingError(url, { cause });
          }
        },
        url,
        init: { method: "DELETE", headers: { "if-match": etag } },
        error,
        // Idempotent cleanup can find an already absent target. A move
        // still needs this original's version, discovery and lease check.
        allowMissing: recovery === undefined,
        finalIdentities: [
          ...(commit.survivors ?? []).map((identity) => ({ ...identity, http, error })),
        ],
        response: async (response) => {
          let outcome = classifyDelete(response.status);
          if (outcome === "not-performed") throw refusal(response.status, url);
          if (outcome === "unknown") outcome = await reread(record);
          if (outcome === "done") return response;
          if (outcome === "not-performed") throw refusal(412, url);
          throw new DriveDeletePendingError(url, { cause: error(response.status, url) });
        },
      });
      commit.afterCommit?.(response);
    } catch (cause) {
      if (!(cause instanceof DriveDeletePendingError)) await retire(record);
      throw cause;
    }
    // Compensations are already disarmed, even if this persistence now fails.
    await retire(record, true);
  };
  const recheck = async (
    root: string,
    onRecheck?: (url: string) => void,
  ): Promise<readonly string[]> => {
    const unresolved = new Set<string>();
    for (const record of await pending.records()) {
      if (!record.source.startsWith(root)) continue;
      onRecheck?.(record.source);
      if ((await reread(record)) === "unknown") unresolved.add(record.source);
      else await retire(record);
    }
    return [...unresolved];
  };
  return { guard, remove, forget, recheck };
}
