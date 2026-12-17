// AUTHORED-BY Claude Opus 5.5
import type { AgentMemory, RememberClaim, RememberProposal } from "@jeswr/agent-memory";
import { isIri } from "@jeswr/agent-reference";

/**
 * One owner conversation turn as the host read it from the pod. `author` must be the
 * agent the host verified wrote the resource (for example from the owner-only container
 * and the authenticated writer), never a value taken from the turn's own content.
 */
export interface OwnerTurn {
  readonly url: string;
  readonly author: string;
  readonly text: string;
}

export interface RememberCommandOptions {
  /**
   * The owner's memory. Build it with `queueApproval: guardRememberQueue(queue)` so a
   * queue failure after staging is recognised and never retried (see `handle`).
   */
  readonly memory: Pick<AgentMemory, "proposeRemember">;
  /** Must be the `ownerWebId` the memory was created with; memory does not expose it. */
  readonly ownerWebId: string;
  /** Turn URLs remembered in this process for de-duplication. Defaults to 1024. */
  readonly maxTurns?: number;
}

export interface RememberCommand {
  /**
   * Stage an owner's `/remember <fact>` turn as a pending `remember` proposal. Returns
   * `undefined` for a turn that is not the owner's or not the command. Rejects, without a
   * write, a command with nothing visible to remember, a fact over 300 characters or one with
   * control or bidirectional-override characters. A repeated turn URL returns the first
   * proposal instead of staging a second one. A failure the host can retry is forgotten; a
   * `RememberNotQueuedError` (staged but not queued) is kept, so repeats of that turn reject
   * with the same error and never stage a second resource.
   */
  handle(turn: OwnerTurn): Promise<RememberProposal | undefined>;
}

const COMMAND = /^\/remember(?=\s|$)/;
const FACT = /^\/remember\s+(.+)$/s;
/** `@jeswr/pkg-memory` caps an origin quote, which is the whole fact, at 300 code points. */
export const MAX_REMEMBER_FACT_LENGTH = 300;
// Control characters other than tab and line breaks, and bidirectional overrides/isolates.
function refused(fact: string): boolean {
  for (const char of fact) {
    const code = char.codePointAt(0) as number;
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return true;
  }
  return false;
}
// At least one character that is not whitespace, a separator, a control or a format character.
const VISIBLE = /[^\p{White_Space}\p{Z}\p{Cc}\p{Cf}]/u;

/** Why a `/remember` fact is refused before anything is staged. */
export type RememberFactRefusal = "empty" | "control" | "too-long";

/**
 * Check the trimmed text after `/remember`: `undefined` when it may be staged, otherwise why
 * not (nothing visible, control or bidirectional-override characters, over
 * MAX_REMEMBER_FACT_LENGTH code points). Every owner `/remember` path uses this check.
 */
export function checkRememberFact(fact: string): RememberFactRefusal | undefined {
  if (!VISIBLE.test(fact)) return "empty";
  if (refused(fact)) return "control";
  if ([...fact].length > MAX_REMEMBER_FACT_LENGTH) return "too-long";
  return undefined;
}

/**
 * The claim an owner's `/remember <fact>` turn at `source` stages: a self-reported
 * preference with property id `note`. Call only with a fact `checkRememberFact` accepted.
 */
export function rememberClaim(source: string, fact: string): RememberClaim {
  return {
    fact: { template: "preference", value: { propertyID: "note", value: fact } },
    categories: ["pd:Preference"],
    origin: { kind: "owner-conversation", source, quote: fact },
  };
}

/**
 * A remember proposal was written to `memory/pending/` but the host's approval queue
 * rejected it. `pending` names the staged resource, which no queue record points at: the
 * host must queue or delete it. `handle` does not retry such a turn.
 */
export class RememberNotQueuedError extends Error {
  override readonly name = "RememberNotQueuedError";
  readonly pending: string;
  readonly proposal: RememberProposal;
  constructor(proposal: RememberProposal, cause: unknown) {
    super(`Remember proposal staged at ${proposal.id} but not queued for approval`, { cause });
    this.pending = proposal.id;
    this.proposal = proposal;
  }
}

/**
 * Wrap the host's approval queue before passing it to `createAgentMemory` as
 * `queueApproval`: a rejection becomes a `RememberNotQueuedError` naming the staged
 * resource. `createAgentMemory` stages before it queues and does not roll back, so without
 * this wrapper a queue failure looks like any other failure and a retry stages a second
 * pending resource.
 */
export function guardRememberQueue(
  queueApproval: (proposal: RememberProposal) => Promise<void>,
): (proposal: RememberProposal) => Promise<void> {
  if (typeof queueApproval !== "function") throw new TypeError("Missing approval queue");
  return async (proposal) => {
    try {
      await queueApproval(proposal);
    } catch (error) {
      throw new RememberNotQueuedError(proposal, error);
    }
  };
}

/**
 * The owner-only `/remember` path from DESIGN §7. Only the host may call `handle`, with a
 * turn it read from the owner's conversation; model output must never reach it, because the
 * resulting nanopublication is marked `pkg:SelfReportedExplicit`.
 */
export function createRememberCommand(options: RememberCommandOptions): RememberCommand {
  const { memory, ownerWebId, maxTurns = 1024 } = options;
  if (!isIri(ownerWebId)) throw new TypeError("Owner WebID must be an IRI");
  if (typeof memory?.proposeRemember !== "function") throw new TypeError("Missing owner memory");
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1)
    throw new RangeError("maxTurns must be a positive integer");
  // Settled and in-flight proposals by turn URL, oldest first.
  const seen = new Map<
    string,
    { text: string; proposal: Promise<RememberProposal>; settled: boolean }
  >();
  function evict() {
    // In-flight entries are never evicted, so a repeat of one cannot stage it again.
    for (const [key, entry] of seen) {
      if (seen.size <= maxTurns) return;
      if (entry.settled) seen.delete(key);
    }
  }

  return {
    async handle(turn) {
      const { url, author, text } = turn;
      if (author !== ownerWebId || typeof text !== "string" || !COMMAND.test(text))
        return undefined;
      if (typeof url !== "string" || !isIri(url)) throw new TypeError("Turn URL must be an IRI");
      const previous = seen.get(url);
      if (previous) {
        // Conversation turns are immutable resources; a changed text is not the same turn.
        if (previous.text !== text) throw new Error("Turn text changed since it was remembered");
        return previous.proposal;
      }
      const fact = FACT.exec(text)?.[1]?.trim() ?? "";
      const refusal = checkRememberFact(fact);
      if (refusal === "empty") throw new TypeError("Nothing to remember after /remember");
      if (refusal === "control")
        throw new TypeError("A remembered fact must not contain control characters");
      if (refusal === "too-long")
        throw new RangeError(
          `A remembered fact must be at most ${MAX_REMEMBER_FACT_LENGTH} characters`,
        );
      const proposal = memory.proposeRemember(rememberClaim(url, fact));
      const entry = { text, proposal, settled: false };
      seen.set(url, entry);
      proposal.then(
        () => {
          entry.settled = true;
          evict();
        },
        (error: unknown) => {
          entry.settled = true;
          // A failure after staging left a pending resource: keep the rejection so a repeat
          // does not stage another. Other failures are forgotten so the host can retry.
          if (!(error instanceof RememberNotQueuedError) && seen.get(url) === entry)
            seen.delete(url);
          evict();
        },
      );
      evict();
      return proposal;
    },
  };
}
