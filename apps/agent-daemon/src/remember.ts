// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
import type { ApprovalContext, ApprovalStore } from "@jeswr/agent-executor";
import type { AgentMemory, RememberProposal } from "@jeswr/agent-memory";
import { isRefused } from "@jeswr/agent-memory/contract";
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

export interface SettleOptions {
  /**
   * The daemon's authority fence, checked for each record immediately before memory is
   * written. Return false (or throw) while the agent is stopped.
   */
  readonly proceed?: () => boolean | Promise<boolean>;
  /**
   * What the owner has refused (see `createRefusedMemories`). A proposal it covers waits, and no
   * approval is used up on it: memory would refuse the promotion anyway.
   */
  readonly refused?: { has(addressOrDigest: string): boolean };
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
        | "approval-history-full"
        | "memory-write-failed"
        | "state-write-failed"
        | "stopped"
        | "unexpected-target";
    }
  /** A local record that is unreadable or not stored under its proposal's name. It is skipped. */
  | { readonly record: string; readonly status: "invalid" };

const digest = z.string().regex(/^sha-256:[a-f0-9]{64}$/);
const iri = z.string().max(4096).refine(isIri);
const use = z.strictObject({ approval: iri, document: digest });
/** Approvals one proposal may consume. A denial may still be recorded after the last one. */
const MAX_HISTORY = 64;
const base = {
  proposal: iri,
  target: iri,
  termsDigest: digest,
  // Every approval this proposal ever consumed. None of them can settle another proposal.
  consumed: z
    .array(use)
    .max(MAX_HISTORY + 1)
    .optional(),
  // Documents memory refused for this proposal; they are never offered to it again.
  refused: z.array(digest).max(MAX_HISTORY).optional(),
};
const decided = { ...base, approval: iri, document: digest };
const recordSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("pending"), ...base }),
  // The approval is consumed before memory is written. Recovery retries it while it is valid.
  z.strictObject({ state: z.literal("settling"), ...decided }),
  z.strictObject({ state: z.literal("approved"), ...decided }),
  z.strictObject({ state: z.literal("denied"), ...decided }),
]);
type RememberRecord = z.infer<typeof recordSchema>;
type Use = z.infer<typeof use>;

const filePattern = /^remember-[a-f0-9]{64}\.json$/;
const fileName = (proposal: string) => `remember-${digestOf(proposal).slice(8)}.json`;
const memoryRefusal = (error: unknown) =>
  error instanceof Error && error.message.startsWith("Memory approval refused");

function uses(record: RememberRecord): Use[] {
  const all = [...(record.consumed ?? [])];
  if (record.state !== "pending")
    all.push({ approval: record.approval, document: record.document });
  return all;
}
function unique(list: readonly Use[]): Use[] {
  const seen = new Set<string>();
  // Never truncated: a forgotten consumption could later look fresh.
  return list.filter(({ approval, document }) => {
    const key = `${approval} ${document}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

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
  /** Every record, each either parsed or marked invalid; one bad file never hides the rest. */
  async function records(): Promise<{ name: string; record?: RememberRecord }[]> {
    const names = (await readdir(directory)).filter((name) => filePattern.test(name)).sort();
    const result: { name: string; record?: RememberRecord }[] = [];
    for (const name of names) {
      try {
        result.push({ name, record: await read(name) });
      } catch {
        result.push({ name });
      }
    }
    return result;
  }
  const write = (record: RememberRecord) =>
    writePrivate(directory, fileName(record.proposal), JSON.stringify(recordSchema.parse(record)));

  let tail: Promise<unknown> = Promise.resolve();
  // Verified denials this process has seen, by proposal. A latched record is never promoted,
  // even if writing `denied` failed and the denial later disappears; the write is retried.
  const denials = new Map<string, Use>();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  }

  async function settleOne(
    record: Extract<RememberRecord, { state: "pending" | "settling" }>,
    consumed: { ids: Set<string>; documents: Set<string> },
    proceed: NonNullable<SettleOptions["proceed"]>,
    refused: SettleOptions["refused"],
  ): Promise<RememberOutcome> {
    const { proposal, target, termsDigest } = record;
    const terms = { proposal, target, termsDigest };
    let history = uses(record);
    async function deny(decision: Use): Promise<RememberOutcome> {
      denials.set(proposal, decision);
      await write({
        state: "denied",
        ...terms,
        ...decision,
        consumed: unique([...history, decision]),
      });
      return { proposal, status: "denied", approval: decision.approval };
    }
    const latched = denials.get(proposal);
    if (latched) return deny(latched);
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
    // A verified denial of these terms wins in every state, before anything is written,
    // including over an approval this proposal already consumed.
    const denial = verified.find(({ decision }) => decision === "deny");
    if (denial) return deny({ approval: denial.id, document: digestBytes(denial.document) });
    if (refused && isRefused(refused, proposal, termsDigest))
      return { proposal, status: "pending" };
    const approvals_ = verified.filter(({ decision }) => decision === "approve");
    // Recovery retries the approval it consumed while that approval is still verified: the
    // promotion is idempotent, so a partial write completes under the same authority.
    let chosen =
      record.state === "settling"
        ? approvals_.find(
            (a) => a.id === record.approval && digestBytes(a.document) === record.document,
          )
        : undefined;
    if (!chosen) {
      // Any new write needs fresh authority: an approval no settlement has consumed.
      const refused = new Set(record.refused ?? []);
      const fresh = approvals_.filter(({ document }) => !refused.has(digestBytes(document)));
      chosen = fresh.find(
        (a) => !consumed.ids.has(a.id) && !consumed.documents.has(digestBytes(a.document)),
      );
      if (!chosen)
        // Only approvals another settlement (or an earlier attempt) consumed remain: a replay.
        return fresh.length > 0
          ? { proposal, status: "failed", reason: "approval-replayed" }
          : { proposal, status: "pending" };
      // The history is full: no replacement approval is accepted, so none is ever forgotten.
      if (history.length >= MAX_HISTORY)
        return { proposal, status: "failed", reason: "approval-history-full" };
    }
    const decision = { approval: chosen.id, document: digestBytes(chosen.document) };
    const history2 = unique([...history, decision]);
    history = history2;
    consumed.ids.add(decision.approval);
    consumed.documents.add(decision.document);
    await write({
      state: "settling",
      ...terms,
      ...decision,
      consumed: history2,
      ...(record.refused ? { refused: record.refused } : {}),
    });
    // Look again for a denial that arrived during the lookup or the local write. Any denial
    // the store verified for these terms wins, even one that expired while the lookup ran,
    // and the chosen approval must still be verified at that lookup's clock.
    const again = now();
    let latest: Awaited<ReturnType<RememberApprovalStore["findVerified"]>>;
    try {
      latest = await approvals.findVerified({ proposal, termsDigest, ownerWebId, now: again });
    } catch {
      return { proposal, status: "failed", reason: "approval-unavailable" };
    }
    const forTerms = latest.filter(
      (approval) =>
        approval.approves === proposal &&
        approval.termsDigest === termsDigest &&
        typeof approval.document === "string",
    );
    const late = forTerms.find(({ decision }) => decision === "deny");
    if (late) return deny({ approval: late.id, document: digestBytes(late.document) });
    const still = forTerms.some(
      (a) =>
        a.decision === "approve" &&
        a.id === chosen.id &&
        digestBytes(a.document) === decision.document &&
        Date.parse(a.expires) > again.getTime(),
    );
    if (!still) return { proposal, status: "failed", reason: "approval-unavailable" };
    // The authority fence, immediately before the only external write.
    let allowed: boolean;
    try {
      allowed = (await proceed()) === true;
    } catch {
      allowed = false;
    }
    if (!allowed) return { proposal, status: "failed", reason: "stopped" };
    let written: string;
    try {
      written = await memory.approveRemember(proposal, {
        id: chosen.id,
        document: chosen.document,
      });
    } catch (error) {
      if (memoryRefusal(error)) {
        // Memory refused the signed document itself, so nothing was written. Return to
        // pending; the document stays consumed and refused for this proposal.
        await write({
          state: "pending",
          ...terms,
          consumed: history2,
          refused: [...new Set([...(record.refused ?? []), decision.document])],
        });
        return { proposal, status: "failed", reason: "approval-refused" };
      }
      return { proposal, status: "failed", reason: "memory-write-failed" };
    }
    if (written !== target) return { proposal, status: "failed", reason: "unexpected-target" };
    await write({ state: "approved", ...terms, ...decision, consumed: history2 });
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
    /** Valid pending proposals. Invalid records are reported by `settle`, never listed. */
    async pending(): Promise<readonly PendingRemember[]> {
      return (await records()).flatMap(({ record }) =>
        record && (record.state === "pending" || record.state === "settling")
          ? [{ proposal: record.proposal, target: record.target, termsDigest: record.termsDigest }]
          : [],
      );
    },
    /**
     * Pair pending proposals with verified owner approvals. Serialized within this instance.
     * Each record succeeds or fails on its own; only an unreadable directory rejects.
     */
    settle(settleOptions: SettleOptions = {}): Promise<readonly RememberOutcome[]> {
      const proceed = settleOptions.proceed ?? (() => true);
      return serial(async () => {
        const all = await records();
        const consumed = { ids: new Set<string>(), documents: new Set<string>() };
        for (const { record } of all)
          if (record)
            for (const { approval, document } of uses(record)) {
              consumed.ids.add(approval);
              consumed.documents.add(document);
            }
        const outcomes: RememberOutcome[] = [];
        for (const { name, record } of all) {
          if (!record) {
            // A missing (raced) or unreadable record; quarantined for this pass only.
            outcomes.push({ record: name, status: "invalid" });
            continue;
          }
          if (record.state !== "pending" && record.state !== "settling") continue;
          try {
            outcomes.push(await settleOne(record, consumed, proceed, settleOptions.refused));
          } catch {
            // A local state write failed; this record retries next pass, the others continue.
            outcomes.push({
              proposal: record.proposal,
              status: "failed",
              reason: "state-write-failed",
            });
          }
        }
        return outcomes;
      });
    },
  };
}
