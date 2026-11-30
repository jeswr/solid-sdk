// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
import type { ApprovalContext, ApprovalStore } from "@jeswr/agent-executor";
import type { AgentMemory, RememberProposal } from "@jeswr/agent-memory";
import { digestBytes, digestOf } from "@jeswr/agent-model";
import { isIri } from "@jeswr/agent-reference";
import { readdir } from "fs/promises";
import { join } from "path";
import { z } from "zod";
import { readPrivate, writePrivate } from "./local.js";

type VerifiedApproval = Awaited<ReturnType<ApprovalStore["findVerified"]>>[number];

/**
 * The executor's verifying approval store (owner WebID assertionMethod proofs checked with
 * agent-mandate's verifyApproval, never parsed only), which also returns each approval's
 * signed document so memory can verify the same bytes again against the staged resource.
 */
export interface RememberApprovalStore {
  findVerified(
    context: ApprovalContext,
  ): Promise<readonly (VerifiedApproval & { readonly document: string })[]>;
}

export interface RememberApprovalOptions {
  /** Existing private (0700) local directory, for example `<stateDirectory>/memory-approvals`. */
  readonly directory: string;
  readonly ownerWebId: string;
  readonly approvals: RememberApprovalStore;
  /** The owner memory whose `approveRemember` verifies and promotes a staged resource. */
  readonly memory: Pick<AgentMemory, "approveRemember">;
  readonly now?: () => Date;
}

export interface PendingRemember {
  readonly proposal: string;
  readonly target: string;
  readonly termsDigest: string;
}

export type RememberOutcome =
  | { readonly proposal: string; readonly status: "pending" }
  | {
      readonly proposal: string;
      readonly status: "approved";
      readonly target: string;
      readonly approval: string;
    }
  | { readonly proposal: string; readonly status: "denied"; readonly approval: string }
  | {
      readonly proposal: string;
      readonly status: "failed";
      readonly reason:
        | "approval-unavailable"
        | "approval-refused"
        | "approval-replayed"
        | "memory-write-failed";
    };

const digest = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const iri = z.string().max(4096).refine(isIri);
const terms = { proposal: iri, target: iri, termsDigest: digest };
const decided = { ...terms, approval: iri, document: digest };
const recordSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("pending"),
    ...terms,
    // Documents memory refused for this proposal; they are never offered to it again.
    refused: z.array(digest).max(64).optional(),
  }),
  // The approval is consumed before memory is written, so a crash can only finish with it.
  z.strictObject({ state: z.literal("settling"), ...decided }),
  z.strictObject({ state: z.literal("approved"), ...decided }),
  z.strictObject({ state: z.literal("denied"), ...decided }),
]);
type RememberRecord = z.infer<typeof recordSchema>;

const filePattern = /^remember-[a-f0-9]{64}\.json$/;
const fileName = (proposal: string) => `remember-${digestOf(proposal).slice(8)}.json`;

/**
 * Durable approval queue for staged `remember` proposals. Pass `queueApproval` to
 * `createAgentMemory`. `settle` pairs each pending proposal, by its exact terms digest, with a
 * verified owner approval and only then calls `approveRemember`, which verifies the signed
 * document again against the staged bytes and destination.
 */
export function createRememberApprovals(options: RememberApprovalOptions) {
  const { directory, ownerWebId, approvals, memory } = options;
  if (!isIri(ownerWebId)) throw new TypeError("Owner WebID must be an IRI");
  const now = options.now ?? (() => new Date());

  async function read(name: string): Promise<RememberRecord | undefined> {
    const text = await readPrivate(join(directory, name));
    if (text === undefined) return undefined;
    const record = recordSchema.parse(JSON.parse(text));
    // A record stored under another proposal's name is tampered state.
    if (fileName(record.proposal) !== name) throw new Error("Remember record name mismatch");
    return record;
  }
  async function records(): Promise<RememberRecord[]> {
    const names = (await readdir(directory)).filter((name) => filePattern.test(name)).sort();
    const result: RememberRecord[] = [];
    for (const name of names) {
      const record = await read(name);
      if (!record) throw new Error("Missing remember record");
      result.push(record);
    }
    return result;
  }
  const write = (record: RememberRecord) =>
    writePrivate(directory, fileName(record.proposal), JSON.stringify(recordSchema.parse(record)));

  let tail: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  }

  async function settleOne(
    record: Extract<RememberRecord, { state: "pending" | "settling" }>,
    consumed: { ids: Set<string>; documents: Set<string> },
  ): Promise<RememberOutcome> {
    const { proposal, target, termsDigest } = record;
    const at = now();
    let found: Awaited<ReturnType<RememberApprovalStore["findVerified"]>>;
    try {
      found = await approvals.findVerified({ proposal, termsDigest, ownerWebId, now: at });
    } catch {
      // An unavailable or unverifiable approval store grants nothing; retry next pass.
      return { proposal, status: "failed", reason: "approval-unavailable" };
    }
    const verified = found.filter(
      // Cross-check what the store verified; a result for other terms is never paired.
      (approval) =>
        approval.approves === proposal &&
        approval.termsDigest === termsDigest &&
        Date.parse(approval.expires) > at.getTime() &&
        typeof approval.document === "string",
    );
    const refused = new Set(record.state === "pending" ? (record.refused ?? []) : []);
    const fresh = verified.filter(({ document }) => !refused.has(digestBytes(document)));
    const usable = (approval: (typeof verified)[number]) =>
      record.state === "settling"
        ? approval.id === record.approval && digestBytes(approval.document) === record.document
        : !consumed.ids.has(approval.id) && !consumed.documents.has(digestBytes(approval.document));
    const candidates = fresh.filter(usable);
    // Only approvals already consumed by another settlement remain: a replay.
    if (record.state === "pending" && candidates.length === 0 && fresh.length > 0)
      return { proposal, status: "failed", reason: "approval-replayed" };
    const denial = candidates.find(({ decision }) => decision === "deny");
    const approval = candidates.find(({ decision }) => decision === "approve");
    const chosen = denial ?? approval;
    if (!chosen) return { proposal, status: "pending" };
    const decision = {
      proposal,
      target,
      termsDigest,
      approval: chosen.id,
      document: digestBytes(chosen.document),
    };
    if (chosen === denial) {
      consumed.ids.add(decision.approval);
      consumed.documents.add(decision.document);
      await write({ state: "denied", ...decision });
      return { proposal, status: "denied", approval: chosen.id };
    }
    consumed.ids.add(decision.approval);
    consumed.documents.add(decision.document);
    await write({ state: "settling", ...decision });
    let written: string;
    try {
      written = await memory.approveRemember(proposal, {
        id: chosen.id,
        document: chosen.document,
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Memory approval refused")) {
        // Memory refused the signed document itself, so nothing was written. Return to
        // pending and never offer that document to this proposal again.
        const previous = record.state === "pending" ? (record.refused ?? []) : [];
        await write({
          state: "pending",
          proposal,
          target,
          termsDigest,
          refused: [...new Set([...previous, decision.document])].slice(-64),
        });
        return { proposal, status: "failed", reason: "approval-refused" };
      }
      return { proposal, status: "failed", reason: "memory-write-failed" };
    }
    if (written !== target) throw new Error("Memory promoted the proposal to another target");
    await write({ state: "approved", ...decision });
    return { proposal, status: "approved", target, approval: chosen.id };
  }

  return {
    /** Durable, idempotent upsert keyed by proposal ID, for `createAgentMemory`. */
    async queueApproval(proposal: RememberProposal): Promise<void> {
      const pending = recordSchema.parse({
        state: "pending",
        proposal: proposal.id,
        target: proposal.target,
        termsDigest: proposal.termsDigest,
      });
      if (proposal.kind !== "remember") throw new TypeError("Expected a remember proposal");
      const existing = await read(fileName(pending.proposal));
      if (!existing) return write(pending);
      if (existing.target !== pending.target || existing.termsDigest !== pending.termsDigest)
        throw new Error("Remember proposal conflicts with the queued terms");
    },
    async pending(): Promise<readonly PendingRemember[]> {
      return (await records())
        .filter(({ state }) => state === "pending" || state === "settling")
        .map(({ proposal, target, termsDigest }) => ({ proposal, target, termsDigest }));
    },
    /** Pair pending proposals with verified owner approvals. Serialized within this instance. */
    settle(): Promise<readonly RememberOutcome[]> {
      return serial(async () => {
        const all = await records();
        const consumed = { ids: new Set<string>(), documents: new Set<string>() };
        for (const record of all)
          if (record.state !== "pending") {
            consumed.ids.add(record.approval);
            consumed.documents.add(record.document);
          }
        const outcomes: RememberOutcome[] = [];
        for (const record of all)
          if (record.state === "pending" || record.state === "settling")
            outcomes.push(await settleOne(record, consumed));
        return outcomes;
      });
    },
  };
}
