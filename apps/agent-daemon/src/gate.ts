// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
import {
  type AuditRecord,
  GATE_DECISION_REASONS,
  MAX_RECORD_ANCHOR_BYTES,
} from "@jeswr/agent-audit";
import {
  type BridgeMessage,
  type ChannelParseRefusalReason,
  DIRECT,
  type ProposalContext,
  readEnvelope,
} from "@jeswr/agent-channels";
import type { ProposalRelease } from "@jeswr/agent-executor";
import { type ActionProposal, canonicalJson, digestBytes, digestOf } from "@jeswr/agent-model";
import {
  AgentRuntime,
  type AgentRuntimeOptions,
  CONFIG_ED25519,
  DEFAULT_LIMITS,
  FileLedger,
  FileStateStore,
  loadMandate,
  readAgent,
  type SigningKey,
  type StepResult,
  signCompact,
  TrustStore,
  type TrustStoreData,
  verifyCompact,
  verifyLedger,
} from "@jeswr/agent-reference";
import type { A2A_BINDING } from "@jeswr/agent-reference/bindings/a2a";
import type { ByteMessage, HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import type { ChannelToken, MCP_BINDING } from "@jeswr/agent-reference/bindings/mcp";
import {
  currentSavedMandate,
  mandateWindowFailure,
  savedVersionFailure,
} from "@jeswr/agent-reference/mechanisms/mandate";
import {
  LEDGER_GENESIS,
  type LedgerHead,
  readLedgerSegment,
  verifyLedgerAtHead,
} from "@jeswr/agent-reference/store/ledger";
import { readRuntimeStateFile } from "@jeswr/agent-reference/store/state";
import { randomUUID } from "crypto";
import { constants } from "fs";
import { lstat, open, readdir, readFile, rename, unlink } from "fs/promises";
import { basename, dirname, join, resolve } from "path";
import { z } from "zod";
import { readPrivate, syncDirectory, writePrivate } from "./local.js";
import { createOutboundGate, type OutboundMapping } from "./outbound.js";
import {
  type AdmissionBasis,
  admissionBases,
  type LookupLimits,
  OWN_LIST,
  type RegisterFetch,
  RegisterLookups,
  readTrustRegisters,
  TRUST_ADMISSION_EVENT,
  TRUST_LOOKUP_EVENT,
  trustSummary,
} from "./trust-registers.js";
import type { ProposerImplementation } from "./types.js";

export type { OutboundMapping } from "./outbound.js";
export type { RegisterFetch } from "./trust-registers.js";

export type GateOutcome = "admitted" | "unstructured" | "refused" | "waiting";
export interface GateVerdict {
  readonly outcome: GateOutcome;
  readonly reason?: string;
  readonly detail?: string;
  readonly messageId?: string;
  readonly conversation?: string;
  readonly digest: string;
}
type GateIdentity = {
  actor: string;
  party: string;
  proposerImplementation?: ProposerImplementation;
};
export interface InboundGatePort {
  check(input: {
    binding: string;
    account: string;
    message: BridgeMessage;
    replayKey?: string;
  }): Promise<GateVerdict>;
  /** Record a body-free refusal before the daemon can commit the cursor. */
  recordParseRefusal?(input: ParseRefusalInput): Promise<GateVerdict>;
  /** Durable ports open only inside the daemon's process lease. */
  open?(identity: GateIdentity): Promise<Gate>;
}
export type DaemonGatePort = InboundGatePort &
  (
    | { open(identity: GateIdentity): Promise<Gate> }
    | (Pick<Gate, "head" | "anchor" | "release"> &
        Partial<
          Pick<
            Gate,
            "decisions" | "evidence" | "verifyAnchor" | "recoverAnchor" | "setReleaseAudit"
          >
        >)
  );
type CheckInput = Parameters<InboundGatePort["check"]>[0];
type CarriageInput =
  | {
      binding: typeof A2A_BINDING;
      delivery: { carriage: "a2a-request"; frame: HttpExchange };
    }
  // AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
  // A peer's response to a message this gate released. `replyTo` is the sent message ID; the
  // runtime admits only a signed reply whose signed inReplyTo names it, in its conversation,
  // from the actor it was sent to (TR-4). `token` carries only the pinned resource (TR-7).
  | {
      binding: typeof A2A_BINDING;
      delivery: { carriage: "a2a-result"; frame: HttpExchange; replyTo: string };
    }
  | {
      binding: typeof MCP_BINDING;
      delivery: {
        carriage: "mcp-result";
        frame: HttpExchange;
        token: ChannelToken;
        replyTo: string;
      };
    }
  | { binding: "direct-http"; delivery: ByteMessage };
type InboundInput = CheckInput | ParseRefusalInput | CarriageInput;
export type ParseRefusal = {
  reason: ChannelParseRefusalReason;
} & ({ raw: string | Uint8Array } | { digest: string });
type Admissions = Map<string, { digest: string; conversation: string }>;
type ParseRefusalInput = { binding: string; account: string; replayKey?: string } & ParseRefusal;
type GateOptions = {
  directory: string;
  now?: () => Date;
  outbound?: OutboundMapping;
  /** Trusted declaration for hosts with a model or a custom proposal program. */
  core?: AgentRuntimeOptions["core"];
  /** Trusted host configuration for operations that admit evidence into a named task. */
  admission?: Pick<NonNullable<AgentRuntimeOptions["gates"]>, "reliance"> & {
    taskId: string;
    handlers: AgentRuntimeOptions["handlers"];
  };
  /**
   * Trusted host seam for register lookups (TF-3 to TF-7). The normal CLI installs none, so a
   * configured register is unreachable and its lookups give `lookup-failed`.
   */
  registerFetch?: RegisterFetch;
  registerTimeoutMs?: number;
  /** One deadline for every register call of a single lookup (default 8 s). */
  registerDeadlineMs?: number;
  /** Register lookup budget per window, for all parties and for one declared party. */
  registerLimits?: Partial<LookupLimits>;
};
const filePattern = /^verdict-([a-f0-9]{64}(?:-[a-f0-9]{64})?)\.json$/;
const reasonCode = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const gateReason = z.enum(GATE_DECISION_REASONS);
export function auditGateReason(reason: string): (typeof GATE_DECISION_REASONS)[number] {
  return gateReason.safeParse(reason).data ?? "indeterminate";
}
type AuditDecision = Extract<AuditRecord, { type: "gate-decision" }>;
type ProjectionTask = Pick<AuditDecision, "taskId" | "conversation">;
type DecisionFields = Pick<AuditDecision, "direction" | "outcome" | "reason" | "messageDigest"> &
  ProjectionTask;
const decisionDigest = z
  .string()
  .length(72)
  .regex(/^sha-256:[a-f0-9]{64}$/);
const decisionFields = z.object({
  direction: z.enum(["in", "out"]),
  outcome: z.enum(["admit", "refuse", "unstructured", "go", "stop", "ask-principal"]),
  reason: gateReason,
  messageDigest: decisionDigest,
  taskId: z.string().optional(),
  conversation: z.string().optional(),
});
const pendingDecisionName = "pending.json";
const decisionAttemptType = "suite-gate-attempt";
const decisionResultType = "suite-gate-result";
/** Written only once a result's proof is durable: the commit point that recovery may finalize. */
const decisionAuthorizedType = "suite-gate-authorized";
const decisionType = "suite-gate-decision";
const completionSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("verdict"),
      hex: z.string().regex(/^[a-f0-9]{64}(?:-[a-f0-9]{64})?$/),
      digest: decisionDigest,
    }),
    z.strictObject({
      type: z.literal("release"),
      name: z.string().regex(/^release-[a-f0-9]{64}\.json$/),
      digest: decisionDigest,
    }),
  ])
  .optional();
const pendingDecisionSchema = z.strictObject({
  binding: z.string(),
  fields: decisionFields.strict(),
  replayKey: decisionDigest.optional(),
  transaction: z.uuid(),
  completion: completionSchema,
});
type PendingDecision = z.infer<typeof pendingDecisionSchema>;
type DecisionCompletion = PendingDecision["completion"];
type ReleaseAudit = {
  proposalDigest: string;
  task: ProjectionTask;
  record(result: ProposalRelease): Promise<ProposalRelease>;
};
type PublishAnchor = (jws: string) => Promise<void>;

export function inboundAuditDecision(verdict: GateVerdict): DecisionFields {
  const outcome = {
    admitted: "admit",
    refused: "refuse",
    unstructured: "unstructured",
    waiting: "refuse",
  } as const;
  const defaultReason = {
    admitted: "admit",
    refused: "indeterminate",
    unstructured: "no-structured-content",
    waiting: "missing-context",
  };
  return {
    direction: "in",
    outcome: outcome[verdict.outcome],
    reason: auditGateReason(
      verdict.outcome === "waiting"
        ? defaultReason.waiting
        : (verdict.reason ?? defaultReason[verdict.outcome]),
    ),
    messageDigest: verdict.digest,
  };
}

export function outboundAuditDecision(
  proposal: ActionProposal,
  result: ProposalRelease,
): DecisionFields {
  return {
    direction: "out",
    outcome: result.ok ? "go" : result.reason === "ask-principal" ? "ask-principal" : "stop",
    reason: result.ok
      ? "go"
      : auditGateReason(result.reason === "pending-agreement" ? "missing-context" : result.reason),
    messageDigest: result.ok ? digestBytes(result.renderable.compactJws) : digestOf(proposal),
  };
}
const time = z.iso.datetime();
const finalFields = { time, transaction: z.uuid().optional() };
/** @internal Exported for tests. Verdict times are always written by `Date#toISOString`. */
export const storedVerdict = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("checking"), time }),
  z.strictObject({
    outcome: z.literal("admitted"),
    verified: z.literal(true).optional(),
    admissionReceipt: z.uuid().optional(),
    messageId: z.string(),
    conversation: z.string(),
    // The reference admission digest a prose reply must name (absent on older verdicts).
    messageDigest: decisionDigest.optional(),
    ...finalFields,
  }),
  z.strictObject({ outcome: z.literal("unstructured"), ...finalFields }),
  z.strictObject({
    outcome: z.literal("waiting"),
    reason: z.literal("pending-agreement"),
    ...finalFields,
  }),
  z.strictObject({
    outcome: z.literal("refused"),
    reason: reasonCode,
    detail: z.string().optional(),
    // Set when only the sender's rate was refused: the message itself was never judged.
    retryAfter: time.optional(),
    ...finalFields,
  }),
]);
export type StoredVerdict = z.infer<typeof storedVerdict>;
type Decision =
  | { outcome: "admitted"; messageId: string; conversation: string; messageDigest?: string }
  | { outcome: "unstructured" }
  | { outcome: "waiting"; reason: "pending-agreement" }
  | { outcome: "refused"; reason: string; detail?: string; retryAfter?: string };
export type VerdictStore = {
  get(hex: string): Promise<StoredVerdict | undefined>;
  put(
    hex: string,
    verdict: StoredVerdict,
    prepare?: (digest: string) => Promise<void>,
    authorize?: (digest: string) => Promise<void>,
  ): Promise<void>;
  digests(): Promise<string[]>;
};

/** The proof is fully written but its durability is unknown; only a restart can resolve it. */
class GateCommitFault extends Error {
  constructor(cause: unknown) {
    super("Gate proof durability is unknown; restart to recover", { cause });
    this.name = "GateCommitFault";
  }
}

async function removeIfPresent(path: string) {
  await unlink(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function verdictConfirmed(base: string, digest: string) {
  return (
    (await readPrivate(`${base}.prepared`)) === undefined &&
    (await readPrivate(`${base}.commit`)) === digest &&
    (await readPrivate(`${base}.confirmed`)) === digest
  );
}

function fileVerdicts(directory: string): VerdictStore {
  return {
    async get(hex) {
      const base = join(directory, `verdict-${hex}`);
      const text = await readPrivate(`${base}.json`);
      if (text === undefined) return undefined;
      const verdict = storedVerdict.parse(JSON.parse(text));
      if (verdict.outcome === "checking") return verdict;
      const { transaction, ...decision } = verdict;
      if (transaction && (await verdictConfirmed(base, digestBytes(text)))) return decision;
      return { outcome: "checking", time: verdict.time };
    },
    async put(hex, verdict, prepare, authorize) {
      const name = `verdict-${hex}.json`;
      if (verdict.outcome === "checking") {
        await writePrivate(directory, name, JSON.stringify(verdict));
        return;
      }
      const record = JSON.stringify({ ...verdict, transaction: randomUUID() });
      const digest = digestBytes(record);
      await prepare?.(digest);
      const staged = `verdict-${hex}.prepared`;
      await writePrivate(directory, staged, digest);
      await writePrivate(directory, name, record);
      const commit = `verdict-${hex}.commit`;
      const confirmed = `verdict-${hex}.confirmed`;
      let fenceRemoval = false;
      try {
        // Keep the synced fence until both proof files have been synced.
        await writePrivate(directory, commit, digest);
        await writePrivate(directory, confirmed, digest);
        fenceRemoval = true;
        await unlink(join(directory, staged));
      } catch (error) {
        if (!fenceRemoval) {
          // The synced fence still blocks both proof files, so cleanup is best effort.
          await unlink(join(directory, confirmed)).catch(() => {});
          await unlink(join(directory, commit)).catch(() => {});
          await syncDirectory(directory).catch(() => {});
          throw error;
        }
        // The fence may be gone. Only a durable withdrawal lets this process answer.
        try {
          await removeIfPresent(join(directory, confirmed));
          await removeIfPresent(join(directory, commit));
          await syncDirectory(directory);
        } catch (cleanup) {
          throw new GateCommitFault(cleanup);
        }
        throw error;
      }
      try {
        // A crash before this sync can restore the fence or keep both proofs. Either way the
        // next start, finding no authorization, withdraws the proofs and records indeterminate.
        await syncDirectory(directory);
      } catch (error) {
        throw new GateCommitFault(error);
      }
      // The proofs are durable. Authorize them in the gate ledger before reporting the verdict.
      await authorize?.(digest);
    },
    async digests() {
      return (await readdir(directory)).flatMap((name) => filePattern.exec(name)?.[1] ?? []).sort();
    },
  };
}

function collectCarriers(message: BridgeMessage) {
  const copies = new Set<string>();
  for (const block of message.jsonLdBlocks ?? []) {
    try {
      copies.add(readEnvelope(block).compactJws);
    } catch {
      if (block.includes('"agent:SignedMessage"')) {
        return {
          copies,
          failure: Buffer.byteLength(block) > DIRECT.maxBytes ? "bounds-exceeded" : "malformed",
        };
      }
    }
  }
  return { copies, failure: copies.size > 1 ? "conflicting-structured-copies" : undefined };
}

function inboundAddress(input: InboundInput) {
  if ("delivery" in input) {
    const { binding, delivery } = input;
    if ("frame" in delivery) {
      const { body, method, path, headers } = delivery.frame;
      return {
        digest: digestBytes(body),
        scope: digestOf([
          binding,
          method,
          path,
          headers["A2A-Version"] ?? null,
          headers["A2A-Extensions"] ?? null,
          // Responses are scoped to the message they answer; request keys are unchanged.
          ...("replyTo" in delivery ? [delivery.carriage, delivery.replyTo] : []),
        ]),
      };
    }
    return { digest: digestBytes(delivery.bytes), scope: digestOf([binding, delivery.mediaType]) };
  }
  const digest =
    "message" in input
      ? `sha-256:${input.message.rawSha256}`
      : "raw" in input
        ? digestBytes(input.raw)
        : input.digest;
  return { digest, scope: digestBytes(input.account) };
}

function refused(reason: string, detail?: string): Extract<Decision, { outcome: "refused" }> {
  return { outcome: "refused", reason, ...(detail !== undefined && { detail }) };
}

/** A refusal for the rate alone answers a redelivery until its window ends, and then no longer. */
function unlessRetryDue(previous: StoredVerdict | undefined, now: Date) {
  const due =
    previous?.outcome === "refused" &&
    previous.retryAfter !== undefined &&
    Date.parse(previous.retryAfter) <= now.getTime();
  return due ? undefined : previous;
}

function savedRefusal(previous: StoredVerdict | undefined) {
  if (previous?.outcome === "checking") return refused("result-uncertain");
  // TA-20: a lookup that failed at integrity established no sender, so the message was never
  // received. Sent again, it is a first delivery. Its records stay in the ledger.
  if (previous?.outcome === "refused" && previous.reason !== "lookup-failed") {
    // Round 6 could save the own-list sentinel as a party name.
    const detail = previous.detail === `${OWN_LIST} is blocked.` ? undefined : previous.detail;
    return refused(previous.reason, detail);
  }
}

// Only the daemon's named own-list refusals carry detail into the content-free verdict.
type GateStep = StepResult & { readonly ownListBlocked?: true };

function inboundDecision(step: GateStep): Decision {
  switch (step.disposition) {
    case "accepted":
      if (step.reason) return refused(reasonCode.safeParse(step.reason).data ?? "indeterminate");
      if (step.admitted === true && step.messageId && step.conversation)
        return {
          outcome: "admitted",
          messageId: step.messageId,
          conversation: step.conversation,
          ...(decisionDigest.safeParse(step.messageDigest).success && {
            messageDigest: step.messageDigest,
          }),
        };
      return refused("indeterminate");
    case "rejected":
      return {
        ...refused(
          reasonCode.safeParse(step.reason).data ?? "indeterminate",
          step.ownListBlocked ? step.detail : undefined,
        ),
        ...(step.retryAfter !== undefined && { retryAfter: step.retryAfter }),
      };
    case "pending-approval":
      return refused("ask-principal");
    case "pending-agreement":
      return { outcome: "waiting", reason: "pending-agreement" };
    case "duplicate":
      return refused("replay-conflict");
    case "local":
      return refused("indeterminate");
  }
}

type GateRuntime = Pick<
  AgentRuntime,
  | "identity"
  | "commitBindingEvent"
  | "admittedFacts"
  | "publicKeys"
  | "recordHead"
  | "witnessRecordHead"
  | "close"
> & {
  receive(...args: Parameters<AgentRuntime["receive"]>): Promise<GateStep>;
};
type RecordHead = ReturnType<GateRuntime["recordHead"]>;

function persistDecision(
  rt: GateRuntime,
  { binding, fields, replayKey, transaction, completion }: PendingDecision,
  type = decisionType,
) {
  return rt.commitBindingEvent({
    type,
    binding,
    ...fields,
    ...(replayKey && { replayKey }),
    transaction,
    ...((type === decisionResultType || type === decisionAuthorizedType) &&
      completion && { completion }),
  });
}

async function clearPendingDecision(directory: string) {
  await unlink(join(directory, pendingDecisionName));
  await syncDirectory(directory);
}

async function decisionCompleted(directory: string, completion: DecisionCompletion) {
  if (!completion) return true;
  if (completion.type === "release") {
    const receipt = await readPrivate(join(directory, completion.name));
    return receipt !== undefined && digestBytes(receipt) === completion.digest;
  }
  const base = join(directory, `verdict-${completion.hex}`);
  const verdict = await readPrivate(`${base}.json`);
  return (
    verdict !== undefined &&
    digestBytes(verdict) === completion.digest &&
    (await verdictConfirmed(base, completion.digest))
  );
}

async function recoverLegacyDecision(rt: GateRuntime, ledger: FileLedger, directory: string) {
  const journal = join(directory, "decision-journal");
  const stat = await lstat(journal).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat) return;
  if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700 || stat.uid !== process.getuid?.())
    throw new Error("Unsafe gate decision journal");
  const text = await readPrivate(join(journal, pendingDecisionName));
  if (text === undefined) return;
  const decision = pendingDecisionSchema.parse(JSON.parse(text));
  const committed = ledger
    .entries()
    .some(
      ({ record }) => record.type === decisionType && record.transaction === decision.transaction,
    );
  // A crash can leave the journal on either side of the ledger checkpoint.
  if (!committed && (await decisionCompleted(directory, decision.completion)))
    await persistDecision(rt, decision);
  await clearPendingDecision(journal);
}

type ReferenceEntries = Parameters<typeof verifyLedger>[0];

function readPending(record: ReferenceEntries[number]["record"]): PendingDecision {
  return pendingDecisionSchema.parse({
    binding: record.binding,
    fields: decisionFields.parse(record),
    replayKey: record.replayKey,
    transaction: record.transaction,
    completion: record.completion,
  });
}

/** Records after the last final decision: at most one interrupted operation. */
function unfinishedDecision(entries: ReferenceEntries) {
  const records = entries.map(({ record }) => record);
  // The gate serializes checks and releases and fences new work after a decision write fails.
  const lastDecision = records.findLastIndex(({ type }) => type === decisionType);
  const unfinished = records.slice(lastDecision + 1);
  // Row hashes of the attempt and result records, which an operator confirmation binds.
  const rows = entries
    .slice(lastDecision + 1)
    .filter(
      ({ record }) => record.type === decisionAttemptType || record.type === decisionResultType,
    )
    .map(({ hash }) => hash);
  const results = unfinished.filter(({ type }) => type === decisionResultType).map(readPending);
  const attemptRecord = unfinished.findLast(({ type }) => type === decisionAttemptType);
  const authorizations = unfinished
    .filter(({ type }) => type === decisionAuthorizedType)
    .map((record) => ({
      transaction: z.uuid().parse(record.transaction),
      digest: completionSchema.parse(record.completion)?.digest,
    }));
  return {
    rows,
    results,
    result: results.at(-1),
    attempt: attemptRecord && readPending(attemptRecord),
    authorized: ({ transaction, completion }: PendingDecision) =>
      completion !== undefined &&
      authorizations.some((a) => a.transaction === transaction && a.digest === completion.digest),
  };
}

/** The gate writes an attempt only as an indeterminate refusal (inbound) or stop (outbound). */
function indeterminateShape({ fields, completion }: PendingDecision) {
  return (
    completion === undefined &&
    fields.reason === "indeterminate" &&
    fields.outcome === (fields.direction === "in" ? "refuse" : "stop")
  );
}

/** Durably withdraw an unauthorized proof so no later read, at any ledger length, confirms it. */
async function withdrawProof(directory: string, completion: DecisionCompletion) {
  if (!completion) return;
  if (completion.type === "release") {
    const path = join(directory, completion.name);
    const text = await readPrivate(path);
    if (text === undefined || digestBytes(text) !== completion.digest) return;
    const { proposal } = z.object({ proposal: decisionDigest }).parse(JSON.parse(text));
    // A checking receipt holds every retry of the proposal as result-uncertain.
    await writePrivate(directory, completion.name, canonicalJson({ state: "checking", proposal }));
    return;
  }
  const confirmed = join(directory, `verdict-${completion.hex}.confirmed`);
  if ((await readPrivate(confirmed)) !== completion.digest) return;
  await unlink(confirmed);
  await syncDirectory(directory);
}

const decisionMismatch =
  "Gate decision does not match its attempt; stop the daemon and run awp gate resolve-mismatch";

async function recoverGateDecision(rt: GateRuntime, entries: ReferenceEntries, directory: string) {
  const unfinished = unfinishedDecision(entries);
  const { results, result, attempt, authorized } = unfinished;
  // The serialized gate never writes these. Stop for the operator rather than guess.
  if (malformedAttemptOf(unfinished)) throw new Error("Malformed gate decision attempt");
  if (result && attempt && result.transaction !== attempt.transaction)
    throw new Error(decisionMismatch);
  let final: PendingDecision | undefined;
  if (result && (!result.completion || authorized(result))) {
    // Only an authorized proof was durable before the gate could report it.
    if (await decisionCompleted(directory, result.completion)) final = result;
  }
  for (const staged of results)
    if (staged.completion && staged.completion.digest !== final?.completion?.digest)
      await withdrawProof(directory, staged.completion);
  // Any other interrupted operation is ambiguous and remains a refusal or stop.
  final ??= attempt ?? (result && indeterminateFrom(result));
  if (final) await persistDecision(rt, final);
}

function indeterminateFrom(result: PendingDecision): PendingDecision {
  const { completion: _completion, fields, ...decision } = result;
  return {
    ...decision,
    fields: {
      ...fields,
      outcome: fields.direction === "in" ? "refuse" : "stop",
      reason: "indeterminate",
    },
  };
}

const witnessSeq = z.number().int().positive();
function gateWitnesses(entries: ReferenceEntries, { actor, party }: Partial<GateIdentity>) {
  return entries.flatMap(({ record }) => {
    if (record.type !== "record-anchor-receipt" || record.actor !== actor || record.party !== party)
      return [];
    return [
      {
        seq: witnessSeq.parse(record.seq),
        hash: decisionDigest.parse(record.hash),
      },
    ];
  });
}

export async function validAnchorSignature(
  jws: string,
  { kid, alg, publicJwk }: Pick<SigningKey, "kid" | "alg" | "publicJwk">,
) {
  const result = await verifyCompact(jws, {
    resolve: (id) => (id === kid ? { kid, alg, publicJwk } : undefined),
    typ: "awp-record-anchor+jws",
    allowedAlgs: ["EdDSA"],
    limits: { ...DEFAULT_LIMITS, maxEnvelopeBytes: MAX_RECORD_ANCHOR_BYTES },
  });
  return result.outcome === "valid";
}

function assertAnchorSize(jws: string): void {
  // Compact JWS is ASCII, so each character is one byte.
  if (jws.length > MAX_RECORD_ANCHOR_BYTES) throw new Error("Record anchor exceeds size bound");
}

export function createGate(
  rt: GateRuntime,
  verdicts: VerdictStore,
  ledger: { entries(): Parameters<typeof verifyLedger>[0] },
  peers: readonly { subject: string; thumbprint: string }[],
  now: () => Date,
  admittedReceipts = new Set<string>(),
  outbound?: Awaited<ReturnType<typeof createOutboundGate>>,
  durable = false,
  /** When set, a fact is recalled only while its admission's retained basis still holds. */
  basisHolds?: (basis: AdmissionBasis | undefined) => boolean,
  admissions?: Admissions,
) {
  let pending: Promise<unknown> = Promise.resolve();
  let closed = false;
  let releaseAudit: ReleaseAudit | undefined;
  let decisionFault: { error: unknown } | undefined;
  const recorded = new Map<string, string>();
  for (const { record } of ledger.entries()) {
    if (record.type === decisionType && typeof record.replayKey === "string")
      recorded.set(record.replayKey, digestOf(decisionFields.parse(record)));
  }

  function decisionWriter(binding: string, replayKey?: string) {
    const key = replayKey === undefined ? undefined : decisionDigest.parse(replayKey);
    const transaction = randomUUID();
    let started = false;
    let stagedFingerprint: string | undefined;
    async function write(fields: DecisionFields, type: string, completion?: DecisionCompletion) {
      try {
        await persistDecision(
          rt,
          { binding, fields, replayKey: key, transaction, completion },
          type,
        );
      } catch (error) {
        decisionFault ??= { error };
        throw error;
      }
    }
    async function begin(fields: DecisionFields) {
      if (!durable) return;
      await write(fields, decisionAttemptType);
      started = true;
    }
    async function prepare(fields: DecisionFields, completion?: DecisionCompletion) {
      if (!durable) return;
      const fingerprint = digestOf(fields);
      if (
        stagedFingerprint === fingerprint ||
        (!started && !stagedFingerprint && key && recorded.get(key) === fingerprint)
      )
        return;
      await write(fields, decisionResultType, completion);
      stagedFingerprint = fingerprint;
    }
    /** After the proof is durable: recovery may finalize only an authorized result. */
    async function authorize(fields: DecisionFields, completion: DecisionCompletion) {
      if (!durable) return;
      await write(fields, decisionAuthorizedType, completion);
    }
    async function commit(fields: DecisionFields) {
      if (decisionFault) throw decisionFault.error;
      const fingerprint = digestOf(fields);
      if (!started && !stagedFingerprint && key && recorded.get(key) === fingerprint) return;
      await prepare(fields);
      await write(fields, decisionType);
      if (key) recorded.set(key, fingerprint);
    }
    return { begin, prepare, authorize, commit };
  }

  async function checked(input: InboundInput) {
    const writer = decisionWriter(
      input.binding,
      "replayKey" in input ? input.replayKey : undefined,
    );
    const {
      admissionReceipt,
      messageDigest,
      retryAfter: _,
      ...verdict
    } = await check(
      input,
      (verdict, completion) => writer.prepare(inboundAuditDecision(verdict), completion),
      (digest) => writer.begin(inboundAuditDecision({ ...refused("indeterminate"), digest })),
      (verdict, completion) => writer.authorize(inboundAuditDecision(verdict), completion),
    ).catch((error) => {
      // Keep the first fault: a later failure to record the check must not mask it.
      decisionFault ??= { error };
      throw decisionFault.error;
    });
    await writer.commit(inboundAuditDecision(verdict));
    if (admissionReceipt) admittedReceipts.add(admissionReceipt);
    if (
      verdict.outcome === "admitted" &&
      verdict.messageId &&
      verdict.conversation &&
      messageDigest
    )
      admissions?.set(verdict.messageId, {
        digest: messageDigest,
        conversation: verdict.conversation,
      });
    return verdict;
  }

  async function check(
    input: InboundInput,
    prepare: (verdict: GateVerdict, completion: DecisionCompletion) => Promise<void>,
    begin: (digest: string) => Promise<void>,
    authorize: (verdict: GateVerdict, completion: DecisionCompletion) => Promise<void>,
  ): Promise<
    GateVerdict & { admissionReceipt?: string; messageDigest?: string; retryAfter?: string }
  > {
    const { binding } = input;
    const message = "message" in input ? input.message : undefined;
    const delivery = "delivery" in input ? input.delivery : undefined;
    const { digest, scope } = inboundAddress(input);
    const validDigest = /^sha-256:[a-f0-9]{64}$/.test(digest);
    const hex = digest.slice(8);
    const event = (type: string, reason: string) =>
      rt.commitBindingEvent({ type, binding, ...(validDigest ? { digest } : {}), reason });
    try {
      if (!validDigest) throw new Error("Invalid raw digest");
      // The same bytes can be refused under different carriage metadata. Do not
      // reuse a polling verdict or an HTTP verdict for a different media type or extension.
      const accountKey = `${hex}-${scope.slice(8)}`;
      const saved = async (key: string) => {
        const verdict = await verdicts.get(key);
        return verdict?.outcome === "waiting" ? undefined : unlessRetryDue(verdict, now());
      };
      const previous = await saved(delivery ? accountKey : hex);
      const priorRefusal =
        // A polling retry can reuse its completed import verdict. An HTTP retry
        // cannot turn a prior admission into a fresh one.
        (delivery && previous?.outcome === "admitted"
          ? refused("replay-conflict")
          : savedRefusal(previous)) ??
        (!delivery ? savedRefusal(await saved(accountKey)) : undefined);
      if (priorRefusal) {
        const verdict = { ...priorRefusal, digest };
        await prepare(verdict, undefined);
        await event("binding-rejection", priorRefusal.reason);
        return verdict;
      }
      const carrier = message && collectCarriers(message);
      const jws = carrier?.copies.values().next().value;
      const failure = "reason" in input ? input.reason : carrier?.failure;
      const parityMismatch =
        jws !== undefined && message?.warnings.includes("human-parity-unverified");
      if (!failure && !parityMismatch && jws !== undefined && previous?.outcome === "admitted") {
        const verdict = {
          outcome: "admitted",
          messageId: previous.messageId,
          conversation: previous.conversation,
          digest,
        } as const;
        await prepare(verdict, undefined);
        await event("channel-observation", "cached-verdict");
        return verdict;
      }
      if (!failure && !delivery && jws === undefined && previous) {
        await prepare({ outcome: "unstructured", digest }, undefined);
        await event("channel-observation", "no-structured-content");
        return { outcome: "unstructured", digest };
      }
      const key =
        delivery ||
        failure === "human-parity-mismatch" ||
        (!failure && parityMismatch) ||
        (failure && previous?.outcome === "admitted")
          ? accountKey
          : hex;
      await verdicts.put(key, { outcome: "checking", time: now().toISOString() });
      // Every path below can publish a verdict proof, so recovery needs the attempt first.
      await begin(digest);
      const admissionReceipt = randomUUID();
      let decision: Decision;
      if (failure) {
        await event("binding-rejection", failure);
        decision = refused(failure);
      } else if (!delivery && jws === undefined) {
        await event("channel-observation", "no-structured-content");
        decision = { outcome: "unstructured" };
      } else if (parityMismatch && previous?.outcome === "admitted") {
        await event("binding-rejection", "human-parity-mismatch");
        decision = refused("human-parity-mismatch");
      } else {
        decision = inboundDecision(
          await rt.receive(delivery ?? { format: "awp-jws-compact/0.1", jws }, {
            binding,
            admissionReceipt,
            // The runtime's local HTTP correlation check: a response must answer this send.
            ...(delivery && "replyTo" in delivery && { directHttp: { replyTo: delivery.replyTo } }),
            checkEmailParity: () =>
              parityMismatch
                ? "The readable channel copy does not match the structured message."
                : undefined,
          }),
        );
      }
      const receipt = decision.outcome === "admitted" ? { admissionReceipt } : {};
      const proof = (hash: string) => ({ type: "verdict", hex: key, digest: hash }) as const;
      await verdicts.put(
        key,
        { ...decision, ...receipt, time: now().toISOString() },
        (hash) => prepare({ ...decision, digest }, proof(hash)),
        (hash) => authorize({ ...decision, digest }, proof(hash)),
      );
      return { ...decision, ...receipt, digest };
    } catch (error) {
      // A proof of unknown durability must not be answered in this process, and nothing may
      // be appended after a decision write faulted: its row or checkpoint may be half-written.
      if (error instanceof GateCommitFault) throw error;
      if (decisionFault) throw decisionFault.error;
      try {
        await event("binding-rejection", "indeterminate");
      } catch {
        throw new Error("Inbound gate could not record the check");
      }
      return { ...refused("indeterminate"), digest };
    }
  }
  function enqueue<T>(work: () => T | Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new Error("Agent gate is closed"));
    const result = pending.then(() => {
      if (decisionFault) throw decisionFault.error;
      return work();
    });
    pending = result.catch(() => undefined);
    return result;
  }
  async function verifyAnchor(record: Extract<AuditRecord, { type: "record-anchor" }>) {
    const { actor, party } = rt.identity;
    const key = rt.publicKeys().find(({ alg }) => alg === "EdDSA");
    return (
      !!key &&
      record.agent === actor &&
      record.owner === party &&
      (await validAnchorSignature(record.jws, key))
    );
  }
  return {
    check: (input: CheckInput) => enqueue(() => checked(input)),
    recordParseRefusal: (input: ParseRefusalInput) => enqueue(() => checked(input)),
    receiveCarriage: (input: CarriageInput, signal: AbortSignal) =>
      enqueue(() => {
        signal.throwIfAborted();
        return checked(input);
      }),
    release(proposal: ActionProposal) {
      const audit = releaseAudit;
      return enqueue<ProposalRelease>(async () => {
        if (audit && audit.proposalDigest !== digestOf(proposal))
          throw new Error("Outbox gate release mismatch");
        const writer = decisionWriter(
          "suite-outbound",
          digestOf({ proposal: proposal.id, direction: "out" }),
        );
        const fields = (result: ProposalRelease) => ({
          ...outboundAuditDecision(proposal, result),
          ...audit?.task,
        });
        const result = (await outbound
          ?.release(
            proposal,
            (result, name, digest) =>
              writer.prepare(fields(result), { type: "release", name, digest }),
            () => writer.begin(fields({ ok: false, reason: "indeterminate" })),
            (result, name, digest) =>
              writer.authorize(fields(result), { type: "release", name, digest }),
          )
          .catch((error) => {
            decisionFault ??= { error };
            throw decisionFault.error;
          })) ?? {
          ok: false,
          reason: "unsupported-operation",
        };
        await writer.commit(fields(result));
        await audit?.record(result);
        return result;
      });
    },
    setReleaseAudit(audit: ReleaseAudit | undefined) {
      releaseAudit = audit;
    },
    decisions(after: number) {
      return committedEntries().flatMap(({ seq, hash, record }) =>
        seq > after && record.type === decisionType
          ? [{ ...decisionFields.parse(record), gateSeq: seq, gateHash: hash }]
          : [],
      );
    },
    evidence() {
      const entries = ledger.entries();
      const head = entries.length ? rt.recordHead() : LEDGER_GENESIS;
      return gateEvidence(entries, rt.identity, checkGateLedger(entries, head).prunedThroughSeq);
    },
    verifyAnchor,
    recoverAnchor: (record: Extract<AuditRecord, { type: "record-anchor" }>) =>
      enqueue(async () => {
        const { actor, party } = rt.identity;
        if (!party || !(await verifyAnchor(record)))
          throw new Error("Cannot witness an invalid audit anchor");
        if (
          gateWitnesses(committedEntries(), rt.identity).some(
            ({ seq, hash }) => seq === record.seq && hash === record.hash,
          )
        )
          return;
        await rt.witnessRecordHead({ actor, party, seq: record.seq, hash: record.hash });
      }),
    head(): RecordHead {
      return rt.recordHead();
    },
    anchor: (head: RecordHead, publish?: PublishAnchor) =>
      enqueue(async () => {
        const { actor, party } = rt.identity;
        if (!party) throw new Error("record signing key unavailable");
        return (
          await rt.witnessRecordHead(
            { actor, party, seq: head.seq, hash: head.hash },
            [],
            async (jws) => {
              assertAnchorSize(jws);
              await publish?.(jws);
            },
          )
        ).jws;
      }),
    verifyOwn: (compactJws: string, expected: ProposalContext | undefined) =>
      enqueue(() => {
        if (!outbound) throw new Error("Outbound gate is not configured");
        return outbound.verifyOwn(compactJws, expected);
      }),
    facts() {
      if (closed) throw new Error("Inbound gate is closed");
      // The retained ledger is read on every recall: a pruned basis stops live recall too.
      const bases = basisHolds && admissionBases(ledger.entries());
      return rt
        .admittedFacts({
          includeSuperseded: true,
          isAdmittedReceipt: (receipt) =>
            admittedReceipts.has(receipt) && (!bases || !!basisHolds?.(bases.get(receipt))),
        })
        .map(({ admittingDelivery: _delivery, ...fact }) => fact);
    },
    async status() {
      await pending;
      return gateStatus(verdicts, ledger, peers, ledger.entries());
    },
    async close() {
      closed = true;
      await pending;
      rt.close();
    },
  };

  function committedEntries() {
    const entries = ledger.entries();
    const last = entries.at(-1);
    if (last && rt.recordHead().hash !== last.hash)
      throw new Error("Gate ledger changed while reading decisions");
    return entries;
  }
}

export type Gate = ReturnType<typeof createGate>;

export async function readGate(directory: string) {
  const path = resolve(directory);
  const stat = await lstat(path);
  if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700 || stat.uid !== process.getuid?.())
    throw new Error("Unsafe gate directory");
  const stored = await readAgent(dirname(path), basename(path));
  if (stored.ownerCustody !== "separate") throw new Error("Unsafe gate owner custody");
  return stored;
}

function checkGateLedger(entries: ReferenceEntries, head: LedgerHead) {
  const check = verifyLedgerAtHead(entries, head);
  if (!check.ok) throw new Error("Inbound gate ledger failed verification");
  return check;
}

function gateEvidence(
  entries: ReferenceEntries,
  identity: Partial<GateIdentity>,
  gatePrunedThroughSeq: number | undefined,
) {
  return {
    gateEntries: entries.map(({ seq, hash }) => ({ seq, hash })),
    gatePrunedThroughSeq,
    witnessedHeads: gateWitnesses(entries, identity),
  };
}

function savedGateLedger(ledger: FileLedger, saved: LedgerHead | undefined) {
  const rows = ledger.entries();
  const head = saved ?? LEDGER_GENESIS;
  const cutoff =
    saved && ledger.head().seq > saved.seq ? rows.findIndex(({ seq }) => seq > saved.seq) : -1;
  if (cutoff >= 0 && rows.slice(cutoff).some(({ seq }) => seq <= head.seq))
    throw new Error("Uncommitted gate rows precede the saved head");
  const entries = cutoff < 0 ? rows : rows.slice(0, cutoff);
  return { entries, check: checkGateLedger(entries, head), hasSuffix: cutoff >= 0 };
}

/** Read the saved gate prefix without taking the runtime lock or rolling back the files. */
export async function readSavedGateEvidence(directory: string, identity: Partial<GateIdentity>) {
  const saved = readRuntimeStateFile(join(directory, "state.json")).ledgerAuditHead;
  const { entries, check } = savedGateLedger(
    new FileLedger(join(directory, "ledger.jsonl")),
    saved,
  );
  return gateEvidence(entries, identity, check.prunedThroughSeq);
}

function pinnedPeers(data: TrustStoreData) {
  return data.keys
    .filter(({ role, subject }) => role === "actor" || (role === "party" && subject !== data.owner))
    .map(({ subject, kid }) => ({ subject, thumbprint: kid }));
}

/** Body-free description of a gate ledger record for the operator. */
function describeDecision({ binding, fields, transaction, completion }: PendingDecision) {
  return {
    transaction,
    binding,
    direction: fields.direction,
    outcome: fields.outcome,
    reason: fields.reason,
    messageDigest: fields.messageDigest,
    ...(completion && { proof: completion.type }),
  };
}

/** Every unfinished result is shown: the resolution withdraws the proof of each one. */
function decisionMismatchOf({
  rows,
  results,
  result,
  attempt,
}: ReturnType<typeof unfinishedDecision>) {
  if (result && attempt && result.transaction !== attempt.transaction)
    return { attempt: describeDecision(attempt), results: results.map(describeDecision), rows };
}

/** The serialized gate writes an attempt only as an indeterminate refusal or stop. */
function malformedAttemptOf({ attempt }: ReturnType<typeof unfinishedDecision>) {
  if (attempt && !indeterminateShape(attempt)) return describeDecision(attempt);
}

async function gateStatus(
  verdicts: VerdictStore,
  ledger: { entries(): Parameters<typeof verifyLedger>[0] },
  peers: readonly { subject: string; thumbprint: string }[],
  checkpointed: ReferenceEntries,
  trust?: ReturnType<typeof trustSummary>,
) {
  // Startup resolves an interrupted operation before any proof it staged is used.
  const unfinished = unfinishedDecision(checkpointed);
  const staged = new Set(
    unfinished.results.flatMap(({ completion }) =>
      completion?.type === "verdict" ? [completion.hex] : [],
    ),
  );
  const counts = { admitted: 0, unstructured: 0, refused: 0 };
  let waiting = 0;
  const uncertainDigests = new Set<string>();
  for (const hex of await verdicts.digests()) {
    const verdict = await verdicts.get(hex);
    if (verdict?.outcome === "checking" || (verdict && staged.has(hex)))
      uncertainDigests.add(`sha-256:${hex.slice(0, 64)}`);
    else if (verdict?.outcome === "waiting") waiting++;
    else if (verdict) counts[verdict.outcome]++;
  }
  const decisionMismatch = decisionMismatchOf(unfinished);
  const malformedAttempt = malformedAttemptOf(unfinished);
  return {
    peers,
    ledger: verifyLedger(ledger.entries()),
    verdicts: { ...counts, ...(waiting > 0 && { waiting }) },
    uncertainDigests: [...uncertainDigests],
    trustLookups: trustLookups(checkpointed),
    ...(trust && { trust }),
    ...(decisionMismatch && { decisionMismatch }),
    // Startup refuses this ledger; the remedy is a restore from backup.
    ...(malformedAttempt && { malformedAttempt }),
  };
}

const lookupRecord = z.object({
  type: z.literal(TRUST_LOOKUP_EVENT),
  binding: z.string(),
  partyDigest: decisionDigest,
  party: z.string().optional(),
  block: z.string().optional(),
  register: z.string().optional(),
  kid: z.string(),
  outcome: z.string(),
  reason: z.string().optional(),
  checkedAt: time,
  expires: time.optional(),
  cached: z.literal(true).optional(),
  path: z
    .array(
      z.object({
        at: z.string(),
        kind: z.string(),
        says: z.string(),
        // Records written before each answer kept its own times have none.
        checkedAt: time.optional(),
        fetchedAt: time.optional(),
        issuedAt: time.optional(),
        expires: time.optional(),
      }),
    )
    .max(64),
});
const STATUS_LOOKUPS = 20;

/** TF-6: each lookup path with the gate decision it supported, without message content. */
function trustLookups(entries: ReferenceEntries) {
  const lookups = [];
  for (let index = entries.length - 1; index >= 0 && lookups.length < STATUS_LOOKUPS; index--) {
    const parsed = lookupRecord.safeParse(entries[index]?.record);
    if (!parsed.success) continue;
    const { type: _type, ...lookup } = parsed.data;
    // The gate serializes checks, so the next decision record is the one this lookup supported.
    const next = entries
      .slice(index + 1)
      .find(({ record }) => record.type === decisionType || record.type === TRUST_LOOKUP_EVENT);
    const decision =
      next?.record.type === decisionType ? decisionFields.safeParse(next.record).data : undefined;
    lookups.unshift({
      ...lookup,
      seq: entries[index]?.seq,
      ...(decision && {
        decision: {
          outcome: decision.outcome,
          reason: decision.reason,
          messageDigest: decision.messageDigest,
        },
      }),
    });
  }
  return lookups;
}

type GateStatusReport = Awaited<ReturnType<typeof gateStatus>>;
/** Without a verified ledger, status reports the failure and no verdicts. */
export type GateStatus = Omit<GateStatusReport, "verdicts" | "uncertainDigests"> &
  Partial<Pick<GateStatusReport, "verdicts" | "uncertainDigests">>;

/** Inspect retained public pins, verdict counts and the ledger without opening the runtime. */
export async function readGateStatus(directory: string): Promise<GateStatus> {
  const stored = await readGate(directory);
  const trust = await TrustStore.load(stored.trust);
  const config = await readTrustRegisters(stored.dir);
  const summary = trustSummary(config);
  const peers = pinnedPeers(stored.trust);
  let ledger: FileLedger | undefined;
  let checkpointed: ReferenceEntries;
  try {
    ledger = new FileLedger(join(stored.dir, "ledger.jsonl"));
    const saved = readRuntimeStateFile(join(stored.dir, "state.json")).ledgerAuditHead;
    checkpointed = savedGateLedger(ledger, saved).entries;
  } catch (error) {
    // Show the failure instead of throwing; no verdict can be trusted without the ledger.
    return {
      peers,
      ledger: failedLedgerCheck(stored.dir, ledger, error),
      trust: summary,
      trustLookups: [],
    };
  }
  // Count verdicts as the live gate would reuse them under the current trust configuration.
  const lookups = new RegisterLookups({
    config,
    trust,
    identity: stored.identity,
    now: () => new Date(),
  });
  lookups.restore(checkpointed);
  return gateStatus(
    trustedVerdicts(fileVerdicts(stored.dir), { entries: () => checkpointed }, lookups),
    ledger,
    peers,
    checkpointed,
    summary,
  );
}

function failedLedgerCheck(
  directory: string,
  ledger: FileLedger | undefined,
  error: unknown,
): ReturnType<typeof verifyLedger> {
  const problem = error instanceof Error ? error.message : "Gate ledger could not be read";
  let entries: ReferenceEntries;
  try {
    if (!ledger) throw error;
    entries = ledger.entries();
  } catch {
    // Keep the first failure; an archive that could not be parsed fails the same way again.
    return { ok: false, entries: 0, scope: "gate ledger", problem };
  }
  let saved: LedgerHead | undefined;
  try {
    saved = readRuntimeStateFile(join(directory, "state.json")).ledgerAuditHead;
  } catch {
    // The verification below reports the chain itself.
  }
  const check = saved ? verifyLedgerAtHead(entries, saved) : verifyLedger(entries);
  return { ...check, ok: false, problem: check.ok ? problem : (check.problem ?? problem) };
}

export async function openGate(options: GateOptions): Promise<Gate> {
  return openStoredGate(await readGate(options.directory), options);
}

async function openStoredGate(
  stored: Awaited<ReturnType<typeof readGate>>,
  options: GateOptions,
): Promise<Gate> {
  const { now = () => new Date(), admission, outbound } = options;
  const { actor, party } = stored.identity;
  if (!party || stored.actorKey.alg !== "EdDSA") throw new Error("record signing key unavailable");
  // Prove that the largest safe-integer sequence and ISO timestamp fit for these exact identities.
  assertAnchorSize(
    await signCompact(stored.actorKey, "awp-record-anchor+jws", {
      type: "RecordAnchorReceipt",
      actor,
      party,
      subject: actor,
      subjectParty: party,
      seq: Number.MAX_SAFE_INTEGER,
      hash: digestBytes("anchor size check"),
      at: "+275760-09-13T00:00:00.000Z",
    }),
  );
  const { runtime, ledger, lookups } = await openRuntime(stored, options);
  try {
    await recoverLegacyDecision(runtime, ledger, stored.dir);
    await recoverGateDecision(runtime, ledger.entries(), stored.dir);
    const verdicts = trustedVerdicts(fileVerdicts(stored.dir), ledger, lookups);
    const admittedReceipts = new Set<string>();
    const admissions: Admissions = new Map();
    // Rebuild both indexes from confirmed verdicts whose trust basis still holds.
    if (admission || outbound?.reply) {
      for (const hex of await verdicts.digests()) {
        const verdict = await verdicts.get(hex);
        if (verdict?.outcome !== "admitted") continue;
        if (admission && verdict.admissionReceipt) admittedReceipts.add(verdict.admissionReceipt);
        if (outbound?.reply && verdict.messageDigest)
          admissions.set(verdict.messageId, {
            digest: verdict.messageDigest,
            conversation: verdict.conversation,
          });
      }
    }
    const outboundGate =
      outbound &&
      (await createOutboundGate(runtime, stored.dir, outbound, (id) => admissions.get(id)));
    const gate = createGate(
      registerRuntime(runtime, lookups, ledger),
      verdicts,
      ledger,
      pinnedPeers(stored.trust),
      now,
      admittedReceipts,
      outboundGate,
      true,
      (basis) => lookups.stillAdmits(basis),
      admissions,
    );
    const trust = trustSummary(lookups.config);
    return { ...gate, status: async () => ({ ...(await gate.status()), trust }) };
  } catch (error) {
    runtime.close();
    throw error;
  }
}

/**
 * Run each receive in its own trust scope. The runtime's key seam checks blocks, pins and
 * registers there, after carriage decoding; the wrapper then records each lookup path in the
 * gate ledger ahead of the gate decision it supports (TF-6).
 */
function registerRuntime(
  runtime: AgentRuntime,
  lookups: RegisterLookups,
  ledger: FileLedger,
): GateRuntime {
  return {
    get identity() {
      return runtime.identity;
    },
    async receive(wire, meta) {
      const binding = meta?.binding ?? "unknown";
      const mark = ledger.head().seq;
      const received = await lookups.receive(() => runtime.receive(wire, meta));
      const { scope } = received;
      let written: Record<string, unknown>[] | undefined;
      const since = () => {
        written ??= ledger
          .entries()
          .filter(({ seq }) => seq > mark)
          .map(({ record }) => record);
        return written;
      };
      // The key seam has no reason for a block or for a party no register lists. When the runtime
      // refused for the seam's reason, the gate decides with the lookup's own.
      const refusal =
        received.result.disposition === "rejected" && received.result.reason === scope.refusal?.seam
          ? scope.refusal
          : undefined;
      let result = refusal ? { ...received.result, reason: refusal.decision } : received.result;
      let block = refusal?.block;
      const verifiedWith = (kid: string) =>
        since().some(
          (r) =>
            r.type === "verification" && r.outcome === "valid" && r.verificationMaterial === kid,
        );
      // An accepted lookup is recorded only when the runtime verified the message with that
      // key: forged traffic naming a cached key leaves no audit record of its own. One that
      // brought a signed answer ending an earlier key is kept: its issuer is the evidence.
      const records = scope.records.filter(
        (lookup) =>
          lookup.outcome !== "accepted" || verifiedWith(lookup.kid) || scope.ending.has(lookup),
      );
      if (scope.accepted && verifiedWith(scope.accepted.kid)) lookups.confirm(scope);
      let basis: AdmissionBasis | undefined;
      if (inboundDecision(result).outcome === "admitted") {
        // The envelope's verified sender and declared party meet the own list before the daemon
        // uses the admission; the basis is bound to this receive's admission receipt.
        const admitted = lookups.admission(
          since(),
          {
            id: result.messageId,
            conversation: result.conversation,
            receipt: meta?.admissionReceipt,
          },
          scope,
        );
        if (admitted.block) {
          block = admitted.block;
          const blocked = lookups.blockedRecord(block, admitted.kid ?? "");
          if (blocked) records.push(blocked);
          result = {
            disposition: "rejected",
            reason: "source-not-authoritative",
            outbound: [],
            decisions: [],
          };
        } else basis = admitted.basis;
      }
      for (const lookup of records)
        await runtime.commitBindingEvent({ type: TRUST_LOOKUP_EVENT, binding, ...lookup });
      if (basis)
        await runtime.commitBindingEvent({ binding, ...basis, type: TRUST_ADMISSION_EVENT });
      return block && block !== OWN_LIST
        ? { ...result, detail: `${block} is blocked.`, ownListBlocked: true }
        : result;
    },
    commitBindingEvent: (record) => runtime.commitBindingEvent(record),
    admittedFacts: (options) => runtime.admittedFacts(options),
    publicKeys: () => runtime.publicKeys(),
    recordHead: () => runtime.recordHead(),
    witnessRecordHead: (...args) => runtime.witnessRecordHead(...args),
    close: () => runtime.close(),
  };
}

/**
 * A saved admission is reused only while the basis recorded for its own admission receipt is
 * still retained in the ledger and still holds: no identity behind it blocked, and the same pin
 * or the same register scope and root keys in effect, with the register's answer neither expired
 * nor ended by a later signed status. A verdict without a receipt, or whose basis is missing or
 * pruned, needs fresh evidence. The retained ledger is read on every reuse,
 * so a basis pruned after an earlier read is never served from memory. Exported for tests.
 */
export function trustedVerdicts(
  verdicts: VerdictStore,
  ledger: { entries(): ReferenceEntries },
  lookups: Pick<RegisterLookups, "stillAdmits">,
): VerdictStore {
  return {
    ...verdicts,
    async get(hex) {
      const verdict = await verdicts.get(hex);
      if (verdict?.outcome !== "admitted") return verdict;
      const receipt = verdict.admissionReceipt;
      const basis = receipt ? admissionBases(ledger.entries()).get(receipt) : undefined;
      if (lookups.stillAdmits(basis)) return verdict;
      return { outcome: "refused", reason: "unknown-key", time: verdict.time };
    },
  };
}

async function openRuntime(
  stored: Awaited<ReturnType<typeof readGate>>,
  {
    now = () => new Date(),
    admission,
    outbound,
    core,
    registerFetch,
    registerTimeoutMs,
    registerDeadlineMs,
    registerLimits,
  }: GateOptions,
) {
  const trust = await TrustStore.load(stored.trust);
  // Operator-configured roots, registers and blocks; the pinned trust store stays the own list.
  const lookups = new RegisterLookups({
    config: await readTrustRegisters(stored.dir),
    trust,
    identity: stored.identity,
    ...(registerFetch && { fetch: registerFetch }),
    ...(registerTimeoutMs !== undefined && { timeoutMs: registerTimeoutMs }),
    ...(registerDeadlineMs !== undefined && { deadlineMs: registerDeadlineMs }),
    ...(registerLimits && { limits: registerLimits }),
    now,
  });
  const store = new FileStateStore(join(stored.dir, "state.json"));
  try {
    const saved = store.load().ledgerAuditHead;
    const ledger = await openGateLedger(stored.dir, saved);
    // Verify the same saved prefix that the offline auditor uses before rolling back writes.
    if (savedGateLedger(ledger, saved).hasSuffix && saved) ledger.recoverUncommittedSuffix(saved);
    lookups.restore(ledger.entries());
    const runtime = await AgentRuntime.create({
      identity: stored.identity,
      actorKeys: [stored.actorKey],
      trust,
      mandateJws: stored.mandateJws,
      representationJws: stored.representationJws,
      accepted: [CONFIG_ED25519],
      core,
      handlers: [...new Set([...(admission?.handlers ?? []), ...(outbound?.handlers ?? [])])],
      gates: {
        ...(admission && { taskId: admission.taskId, reliance: admission.reliance }),
        resolver: lookups.resolver,
        webId: lookups.keySeam,
      },
      store,
      ledger,
      now,
    });
    return { runtime, ledger, lookups };
  } catch (error) {
    store.close();
    throw error;
  }
}

/** The line that ends each RDF record block: the entry hash, moved last when it is written. */
const entryHashLine =
  /^\s*<urn:awp:record:[a-f0-9]{64}>[ \t]+<https:\/\/w3id\.org\/jeswr\/awp#entryHash>[ \t]+/;
const tornLedgerName = "torn-ledger.tmp";
const tornLedger =
  "Gate ledger has a damaged or torn record that cannot be repaired automatically; restore the gate directory from backup";

/**
 * Open the gate ledger. A crash during an append can leave a torn record block at the end of
 * the current segment, which the ledger refuses to read. Such a block was never checkpointed:
 * keep exactly the rows through the saved head, verified across every segment, and drop the
 * rest. Anything else, including a torn legacy JSONL segment, stops startup unchanged.
 */
async function openGateLedger(directory: string, saved: LedgerHead | undefined) {
  const path = join(directory, "ledger.jsonl");
  try {
    return new FileLedger(path);
  } catch (error) {
    // A torn row, or a cut inside a multibyte character, is a TypeError from the reader.
    if (!(error instanceof TypeError)) throw error;
    await repairTornGateSegment(directory, saved, error);
    return new FileLedger(path);
  }
}

/** Replace the current segment with its verified prefix through the saved head, or throw. */
export async function repairTornGateSegment(
  directory: string,
  saved: LedgerHead | undefined,
  cause?: unknown,
) {
  const head = saved ?? LEDGER_GENESIS;
  const path = join(directory, "ledger.jsonl");
  const bytes = await readFile(path);
  const first = bytes.find((byte) => byte !== 0x20 && byte !== 0x09 && byte !== 0x0a);
  // Legacy JSONL segments are never repaired automatically.
  if (first !== undefined && first !== 0x3c && first !== 0x23)
    throw new Error(
      "Gate ledger has a torn legacy JSONL segment; restore the gate directory from backup",
      { cause },
    );
  // Block ends on raw bytes, before any decoding: each block ends with its entry-hash line.
  const ends: number[] = [];
  for (let start = 0, newline = bytes.indexOf(0x0a); newline >= 0; ) {
    if (entryHashLine.test(bytes.subarray(start, newline).toString("latin1")))
      ends.push(newline + 1);
    start = newline + 1;
    newline = bytes.indexOf(0x0a, start);
  }
  const archived = (await readdir(directory))
    .filter((name) => name.startsWith("ledger.jsonl.seg-"))
    .sort();
  // With no saved checkpoint, only a lone torn first block (nothing complete, nothing
  // archived) is known to be uncommitted; anything else might erase committed rows.
  if (saved === undefined && (ends.length > 0 || archived.length > 0))
    throw new Error(tornLedger, { cause });
  const temporary = join(directory, tornLedgerName);
  let prefix: string | undefined;
  try {
    const earlier = archived.flatMap((name) => readLedgerSegment(join(directory, name)));
    const keep = head.seq - (earlier.at(-1)?.seq ?? 0);
    if (keep >= 0 && keep <= ends.length) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, keep === 0 ? 0 : ends[keep - 1]),
      );
      await unlink(temporary).catch(() => {});
      await writePrivate(directory, tornLedgerName, text);
      const rows = readLedgerSegment(temporary);
      const tail = rows.at(-1) ?? earlier.at(-1);
      if (
        rows.length === keep &&
        (tail?.seq ?? 0) === head.seq &&
        (tail?.hash ?? LEDGER_GENESIS.hash) === head.hash &&
        verifyLedgerAtHead([...earlier, ...rows], head).ok
      )
        prefix = text;
    }
  } catch {
    prefix = undefined;
  }
  if (prefix === undefined) {
    await unlink(temporary).catch(() => {});
    throw new Error(tornLedger, { cause });
  }
  await rename(temporary, path);
  await syncDirectory(directory);
}

/** The operator holds the daemon process lease while replacing an owner-signed mandate. */
export async function installGateMandate(options: {
  directory: string;
  path: string;
  now?: () => Date;
  identity?: GateIdentity;
}): Promise<"installed" | "already-active"> {
  const file = await open(
    options.path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let jws: string;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > DEFAULT_LIMITS.maxEnvelopeBytes)
      throw new Error("Invalid gate mandate file");
    const bytes = Buffer.alloc(DEFAULT_LIMITS.maxEnvelopeBytes + 1);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead !== stat.size) throw new Error("Gate mandate file changed while reading");
    jws = bytes.subarray(0, bytesRead).toString("utf8").trim();
  } finally {
    await file.close();
  }
  const stored = await readGate(options.directory);
  if (
    options.identity &&
    (stored.identity.actor !== options.identity.actor ||
      stored.identity.party !== options.identity.party)
  )
    throw new Error("Gate identity does not match daemon configuration");
  // Reinstalling the installed file opens no runtime, which would record a fresh
  // implementation activation. It still has to be the mandate startup would accept.
  if (jws === stored.mandateJws) {
    const failure = await savedMandateFailure(stored, jws, options.now ?? (() => new Date()));
    if (failure) throw new Error(`Gate mandate was refused: ${failure}`);
    return "already-active";
  }
  const { runtime } = await openRuntime(stored, options);
  try {
    const result = await runtime.reloadMandate(jws);
    if (!result.ok) throw new Error(`Gate mandate was refused: ${result.reason}`);
    await writePrivate(stored.dir, "mandate.jws", jws);
    return "installed";
  } finally {
    runtime.close();
  }
}

/** The checks the runtime applies to its saved mandate at startup, without opening it. */
async function savedMandateFailure(
  stored: Awaited<ReturnType<typeof readGate>>,
  jws: string,
  now: () => Date,
): Promise<string | undefined> {
  const at = now().toISOString();
  const result = await loadMandate(jws, {
    trust: await TrustStore.load(stored.trust),
    actor: stored.identity.actor,
    limits: DEFAULT_LIMITS,
    at,
  });
  if (!result.ok) return result.reason;
  const { mandate, digest } = result.loaded;
  const state = readRuntimeStateFile(join(stored.dir, "state.json"));
  const current = currentSavedMandate(
    state,
    () =>
      savedGateLedger(new FileLedger(join(stored.dir, "ledger.jsonl")), state.ledgerAuditHead)
        .entries,
  );
  const versionFailure = savedVersionFailure(state.mandateVersions, mandate, digest, current);
  if (versionFailure) return versionFailure;
  if (
    state.revokedMandates.some(
      (r) => r.digest === digest || (r.id === mandate.id && mandate.version <= r.version),
    )
  )
    return "mandate-withdrawn";
  return mandateWindowFailure(mandate, at);
}

/** Read-only: the checkpointed mismatch that stops startup, described for the operator. */
export async function inspectGateDecisionMismatch(directory: string) {
  const stored = await readGate(directory);
  const saved = readRuntimeStateFile(join(stored.dir, "state.json")).ledgerAuditHead;
  const { entries } = savedGateLedger(new FileLedger(join(stored.dir, "ledger.jsonl")), saved);
  return decisionMismatchOf(unfinishedDecision(entries));
}

/**
 * Operator recovery when startup stops on a result and an attempt from different transactions.
 * Hold the daemon process lease and pass the transactions the operator inspected. This
 * durably withdraws every proof the interrupted results staged, then records the attempt's own
 * indeterminate refusal or stop as the final decision.
 */
export async function resolveGateDecisionMismatch(options: {
  directory: string;
  /** The attempt, every result transaction and the row hashes the operator was shown. */
  expected: { attempt: string; results: readonly string[]; rows: readonly string[] };
  now?: () => Date;
}): Promise<ReturnType<typeof describeDecision>> {
  const stored = await readGate(options.directory);
  // Refuse from the checkpointed records before opening the runtime, which writes records.
  const saved = readRuntimeStateFile(join(stored.dir, "state.json")).ledgerAuditHead;
  const { entries } = savedGateLedger(new FileLedger(join(stored.dir, "ledger.jsonl")), saved);
  resolvableMismatch(unfinishedDecision(entries), options.expected);
  const { runtime, ledger } = await openRuntime(stored, options);
  try {
    // Same order as startup: a legacy journal entry precedes the current records.
    await recoverLegacyDecision(runtime, ledger, stored.dir);
    const unfinished = unfinishedDecision(ledger.entries());
    const attempt = resolvableMismatch(unfinished, options.expected);
    for (const staged of unfinished.results) await withdrawProof(stored.dir, staged.completion);
    await persistDecision(runtime, attempt);
    return describeDecision(attempt);
  } finally {
    runtime.close();
  }
}

/** The attempt to record, if the records are the ones inspected and all name one operation. */
function resolvableMismatch(
  { attempt, result, results, rows }: ReturnType<typeof unfinishedDecision>,
  expected: { attempt: string; results: readonly string[]; rows: readonly string[] },
): PendingDecision {
  if (!attempt || !result || attempt.transaction === result.transaction)
    throw new Error("No mismatched gate decision to resolve");
  if (
    attempt.transaction !== expected.attempt ||
    canonicalJson(results.map(({ transaction }) => transaction)) !==
      canonicalJson([...expected.results]) ||
    canonicalJson(rows) !== canonicalJson([...expected.rows])
  )
    throw new Error("Gate ledger changed since it was inspected");
  if (!indeterminateShape(attempt))
    throw new Error("The attempt is not an indeterminate refusal or stop; restore from backup");
  const { fields } = attempt;
  // An outbound operation is identified only by its replay key.
  if (fields.direction === "out" && attempt.replayKey === undefined)
    throw new Error("The outbound attempt has no replay key; restore from backup");
  for (const staged of results)
    if (
      staged.fields.direction !== fields.direction ||
      staged.binding !== attempt.binding ||
      staged.replayKey !== attempt.replayKey ||
      (fields.direction === "in" && staged.fields.messageDigest !== fields.messageDigest)
    )
      throw new Error("The attempt and result name different operations; restore from backup");
  return attempt;
}

/** The daemon opens the durable gate under its existing process lease. */
export function createInboundGate(
  options: GateOptions,
): InboundGatePort &
  Required<Pick<InboundGatePort, "open">> &
  Pick<Gate, "facts" | "receiveCarriage" | "verifyOwn" | "release"> {
  let active: Gate | undefined;
  return {
    async check() {
      throw new Error("Inbound gate requires an active daemon lease");
    },
    async receiveCarriage(input, signal) {
      if (!active) throw new Error("Inbound gate requires an active daemon lease");
      return active.receiveCarriage(input, signal);
    },
    facts() {
      if (!active) throw new Error("Inbound gate requires an active daemon lease");
      return active.facts();
    },
    async release(proposal) {
      if (!active) throw new Error("Outbound gate requires an active daemon lease");
      return active.release(proposal);
    },
    async verifyOwn(compactJws, expected) {
      if (!active) throw new Error("Outbound gate requires an active daemon lease");
      return active.verifyOwn(compactJws, expected);
    },
    async open(identity) {
      const stored = await readGate(options.directory);
      if (stored.identity.actor !== identity.actor || stored.identity.party !== identity.party)
        throw new Error("Inbound gate identity does not match daemon configuration");
      const gate = await openStoredGate(stored, {
        ...options,
        core: identity.proposerImplementation ?? options.core,
      });
      active = gate;
      return {
        ...gate,
        async close() {
          try {
            await gate.close();
          } finally {
            if (active === gate) active = undefined;
          }
        },
      };
    },
  };
}
