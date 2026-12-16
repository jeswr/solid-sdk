// AUTHORED-BY Claude Opus 5.5
import type { AgentMemory, RememberProposal } from "@jeswr/agent-memory";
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
  readonly memory: Pick<AgentMemory, "proposeRemember">;
  readonly ownerWebId: string;
  /** Turn URLs remembered in this process for de-duplication. Defaults to 1024. */
  readonly maxTurns?: number;
}

export interface RememberCommand {
  /**
   * Stage an owner's `/remember <fact>` turn as a pending `remember` proposal. Returns
   * `undefined` for a turn that is not the owner's or not the command. Rejects, without a
   * write, a command with nothing to remember. A repeated turn URL returns the first
   * proposal instead of staging a second one.
   */
  handle(turn: OwnerTurn): Promise<RememberProposal | undefined>;
}

const COMMAND = /^\/remember(?=\s|$)/;
const FACT = /^\/remember\s+(.+)$/s;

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
  const seen = new Map<string, { text: string; proposal: Promise<RememberProposal> }>();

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
      const fact = FACT.exec(text)?.[1]?.trim();
      if (!fact) throw new TypeError("Nothing to remember after /remember");
      const proposal = memory.proposeRemember({
        fact: { template: "preference", value: { propertyID: "note", value: fact } },
        categories: ["pd:Preference"],
        origin: { kind: "owner-conversation", source: url, quote: fact },
      });
      seen.set(url, { text, proposal });
      // A failed proposal wrote nothing durable for this turn; let the host retry it.
      proposal.catch(() => {
        if (seen.get(url)?.proposal === proposal) seen.delete(url);
      });
      while (seen.size > maxTurns) seen.delete(seen.keys().next().value as string);
      return proposal;
    },
  };
}
