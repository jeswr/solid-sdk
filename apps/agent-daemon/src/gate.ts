// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80c)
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
import { type ActionProposal, digestBytes, digestOf } from "@jeswr/agent-model";
import {
  AgentRuntime,
  type AgentRuntimeOptions,
  CONFIG_ED25519,
  DEFAULT_LIMITS,
  FileLedger,
  FileStateStore,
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
import {
  LEDGER_GENESIS,
  type LedgerHead,
  verifyLedgerAtHead,
} from "@jeswr/agent-reference/store/ledger";
import { readRuntimeStateFile } from "@jeswr/agent-reference/store/state";
import { randomUUID } from "crypto";
import { constants } from "fs";
import { lstat, open, readdir, unlink } from "fs/promises";
import { basename, dirname, join, resolve } from "path";
import { z } from "zod";
import { readPrivate, syncDirectory, writePrivate } from "./local.js";
import { createOutboundGate, type OutboundMapping } from "./outbound.js";
import {
  type AdmissionBasis,
  admissionBases,
  type LookupLimits,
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

export type GateOutcome = "admitted" | "unstructured" | "refused";
export interface GateVerdict {
  readonly outcome: GateOutcome;
  readonly reason?: string;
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
  | { binding: "direct-http"; delivery: ByteMessage };
type InboundInput = CheckInput | ParseRefusalInput | CarriageInput;
export type ParseRefusal = {
  reason: ChannelParseRefusalReason;
} & ({ raw: string | Uint8Array } | { digest: string });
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
const decisionType = "suite-gate-decision";
const pendingDecisionSchema = z.strictObject({
  binding: z.string(),
  fields: decisionFields.strict(),
  replayKey: decisionDigest.optional(),
  transaction: z.uuid(),
  completion: z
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
    .optional(),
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
  const outcome = { admitted: "admit", refused: "refuse", unstructured: "unstructured" } as const;
  const defaultReason = {
    admitted: "admit",
    refused: "indeterminate",
    unstructured: "no-structured-content",
  };
  return {
    direction: "in",
    outcome: outcome[verdict.outcome],
    reason: auditGateReason(verdict.reason ?? defaultReason[verdict.outcome]),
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
    reason: result.ok ? "go" : auditGateReason(result.reason),
    messageDigest: result.ok ? digestBytes(result.renderable.compactJws) : digestOf(proposal),
  };
}
const time = z.iso.datetime();
const finalFields = { time, transaction: z.uuid().optional() };
const storedVerdict = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("checking"), time }),
  z.strictObject({
    outcome: z.literal("admitted"),
    verified: z.literal(true).optional(),
    admissionReceipt: z.uuid().optional(),
    messageId: z.string(),
    conversation: z.string(),
    ...finalFields,
  }),
  z.strictObject({ outcome: z.literal("unstructured"), ...finalFields }),
  z.strictObject({ outcome: z.literal("refused"), reason: reasonCode, ...finalFields }),
]);
export type StoredVerdict = z.infer<typeof storedVerdict>;
type Decision =
  | { outcome: "admitted"; messageId: string; conversation: string }
  | { outcome: "unstructured" }
  | { outcome: "refused"; reason: string };
export type VerdictStore = {
  get(hex: string): Promise<StoredVerdict | undefined>;
  put(
    hex: string,
    verdict: StoredVerdict,
    prepare?: (digest: string) => Promise<void>,
  ): Promise<void>;
  digests(): Promise<string[]>;
};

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
    async put(hex, verdict, prepare) {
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
      try {
        // Keep the synced fence until both proof files have been synced.
        await writePrivate(directory, commit, digest);
        await writePrivate(directory, confirmed, digest);
        await unlink(join(directory, staged));
      } catch (error) {
        // A failed cleanup can leave both proof files visible. The fence still blocks them.
        await unlink(join(directory, confirmed)).catch(() => {});
        await unlink(join(directory, commit)).catch(() => {});
        await syncDirectory(directory).catch(() => {});
        throw error;
      }
      // All positive evidence is durable. If a crash restores the fence, it only holds the retry.
      await syncDirectory(directory).catch(() => {});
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

function refused(reason: string): Extract<Decision, { outcome: "refused" }> {
  return { outcome: "refused", reason };
}

function refusalReason(previous: StoredVerdict | undefined) {
  if (previous?.outcome === "checking") return "result-uncertain";
  if (previous?.outcome === "refused") return previous.reason;
}

function inboundDecision(step: StepResult): Decision {
  switch (step.disposition) {
    case "accepted":
      if (step.reason) return refused(reasonCode.safeParse(step.reason).data ?? "indeterminate");
      if (step.admitted === true && step.messageId && step.conversation)
        return { outcome: "admitted", messageId: step.messageId, conversation: step.conversation };
      return refused("indeterminate");
    case "rejected":
      return refused(reasonCode.safeParse(step.reason).data ?? "indeterminate");
    case "pending-approval":
      return refused("ask-principal");
    case "duplicate":
      return refused("replay-conflict");
    default:
      return refused("indeterminate");
  }
}

type GateRuntime = Pick<
  AgentRuntime,
  | "identity"
  | "receive"
  | "commitBindingEvent"
  | "admittedFacts"
  | "publicKeys"
  | "recordHead"
  | "witnessRecordHead"
  | "close"
>;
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
    ...(type === decisionResultType && completion && { completion }),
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

async function recoverGateDecision(rt: GateRuntime, entries: ReferenceEntries, directory: string) {
  const records = entries.map(({ record }) => record);
  // The gate serializes checks and releases and fences new work after a decision write fails.
  const lastDecision = records.findLastIndex(({ type }) => type === decisionType);
  const unfinished = records.slice(lastDecision + 1);
  const result = unfinished.findLast(({ type }) => type === decisionResultType);
  const attempt = unfinished.findLast(({ type }) => type === decisionAttemptType);

  function read(record: NonNullable<typeof result>): PendingDecision {
    return pendingDecisionSchema.parse({
      binding: record.binding,
      fields: decisionFields.parse(record),
      replayKey: record.replayKey,
      transaction: record.transaction,
      completion: record.completion,
    });
  }

  if (result) {
    const decision = read(result);
    if (attempt && decision.transaction !== attempt.transaction)
      throw new Error("Gate decision does not match its attempt");
    if (await decisionCompleted(directory, decision.completion)) {
      await persistDecision(rt, decision);
      return;
    }
  }
  // An interrupted operation with no completed receipt remains a refusal or stop.
  if (attempt) await persistDecision(rt, read(attempt));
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
        decisionFault = { error };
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
    async function commit(fields: DecisionFields) {
      if (decisionFault) throw decisionFault.error;
      const fingerprint = digestOf(fields);
      if (!started && !stagedFingerprint && key && recorded.get(key) === fingerprint) return;
      await prepare(fields);
      await write(fields, decisionType);
      if (key) recorded.set(key, fingerprint);
    }
    return { begin, prepare, commit };
  }

  async function checked(input: InboundInput) {
    const writer = decisionWriter(
      input.binding,
      "replayKey" in input ? input.replayKey : undefined,
    );
    const { admissionReceipt, ...verdict } = await check(
      input,
      (verdict, completion) => writer.prepare(inboundAuditDecision(verdict), completion),
      (digest) => writer.begin(inboundAuditDecision({ ...refused("indeterminate"), digest })),
    ).catch((error) => {
      decisionFault = { error };
      throw error;
    });
    await writer.commit(inboundAuditDecision(verdict));
    if (admissionReceipt) admittedReceipts.add(admissionReceipt);
    return verdict;
  }

  async function check(
    input: InboundInput,
    prepare: (verdict: GateVerdict, completion: DecisionCompletion) => Promise<void>,
    begin: (digest: string) => Promise<void>,
  ): Promise<GateVerdict & { admissionReceipt?: string }> {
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
      const previous = await verdicts.get(delivery ? accountKey : hex);
      const priorRefusal =
        // A polling retry can reuse its completed import verdict. An HTTP retry
        // cannot turn a prior admission into a fresh one.
        (delivery && previous?.outcome === "admitted"
          ? "replay-conflict"
          : refusalReason(previous)) ??
        (!delivery ? refusalReason(await verdicts.get(accountKey)) : undefined);
      if (priorRefusal) {
        await prepare({ ...refused(priorRefusal), digest }, undefined);
        await event("binding-rejection", priorRefusal);
        return { ...refused(priorRefusal), digest };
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
        await begin(digest);
        decision = inboundDecision(
          await rt.receive(delivery ?? { format: "awp-jws-compact/0.1", jws }, {
            binding,
            admissionReceipt,
            checkEmailParity: () =>
              parityMismatch
                ? "The readable channel copy does not match the structured message."
                : undefined,
          }),
        );
      }
      const receipt = decision.outcome === "admitted" ? { admissionReceipt } : {};
      await verdicts.put(key, { ...decision, ...receipt, time: now().toISOString() }, (hash) =>
        prepare({ ...decision, digest }, { type: "verdict", hex: key, digest: hash }),
      );
      return { ...decision, ...receipt, digest };
    } catch {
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
          )
          .catch((error) => {
            decisionFault = { error };
            throw error;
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
      return gateStatus(verdicts, ledger, peers);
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

async function gateStatus(
  verdicts: VerdictStore,
  ledger: { entries(): Parameters<typeof verifyLedger>[0] },
  peers: readonly { subject: string; thumbprint: string }[],
  trust?: ReturnType<typeof trustSummary>,
) {
  const counts = { admitted: 0, unstructured: 0, refused: 0 };
  const uncertainDigests = new Set<string>();
  for (const hex of await verdicts.digests()) {
    const verdict = await verdicts.get(hex);
    if (verdict?.outcome === "checking") uncertainDigests.add(`sha-256:${hex.slice(0, 64)}`);
    else if (verdict) counts[verdict.outcome]++;
  }
  const entries = ledger.entries();
  return {
    peers,
    ledger: verifyLedger(entries),
    verdicts: counts,
    uncertainDigests: [...uncertainDigests],
    trustLookups: trustLookups(entries),
    ...(trust && { trust }),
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
  path: z.array(z.object({ at: z.string(), kind: z.string(), says: z.string() })).max(64),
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

/** Inspect retained public pins, verdict counts and the ledger without opening the runtime. */
export async function readGateStatus(directory: string) {
  const stored = await readGate(directory);
  const trust = await TrustStore.load(stored.trust);
  const config = await readTrustRegisters(stored.dir);
  const ledger = new FileLedger(join(stored.dir, "ledger.jsonl"));
  // Count verdicts as the live gate would reuse them under the current trust configuration.
  const lookups = new RegisterLookups({
    config,
    trust,
    identity: stored.identity,
    now: () => new Date(),
  });
  return gateStatus(
    trustedVerdicts(fileVerdicts(stored.dir), ledger, lookups),
    ledger,
    pinnedPeers(stored.trust),
    trustSummary(config),
  );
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
    if (admission) {
      for (const hex of await verdicts.digests()) {
        const verdict = await verdicts.get(hex);
        if (verdict?.outcome === "admitted" && verdict.admissionReceipt)
          admittedReceipts.add(verdict.admissionReceipt);
      }
    }
    const outboundGate = outbound && (await createOutboundGate(runtime, stored.dir, outbound));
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
      // The key seam can only say the key is unknown or the lookup failed; when the runtime
      // refused for exactly that, the gate decides with the lookup's own reason.
      let result =
        scope.refusal &&
        received.result.disposition === "rejected" &&
        received.result.reason === scope.refusal.seam
          ? { ...received.result, reason: scope.refusal.decision }
          : received.result;
      const verifiedWith = (kid: string) =>
        since().some(
          (r) =>
            r.type === "verification" && r.outcome === "valid" && r.verificationMaterial === kid,
        );
      // An accepted lookup is recorded only when the runtime verified the message with that
      // key: forged traffic naming a cached key leaves no audit record of its own.
      const records = scope.records.filter(
        (lookup) => lookup.outcome !== "accepted" || verifiedWith(lookup.kid),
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
          const blocked = lookups.blockedRecord(admitted.block, admitted.kid ?? "");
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
      return result;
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
 * or the same register scope and root keys in effect. A verdict without a receipt, or whose
 * basis is missing or pruned, needs fresh evidence. The retained ledger is read on every reuse,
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
    const ledger = new FileLedger(join(stored.dir, "ledger.jsonl"));
    const saved = store.load().ledgerAuditHead;
    // Verify the same saved prefix that the offline auditor uses before rolling back writes.
    if (savedGateLedger(ledger, saved).hasSuffix && saved) ledger.recoverUncommittedSuffix(saved);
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
        // The resolver answers source and recipient questions only when the operator has
        // configured registers or blocks; without them the pinned trust store decides as before.
        ...((lookups.config.registers.length > 0 || lookups.config.blocked.length > 0) && {
          resolver: lookups.resolver,
        }),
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

/** The operator holds the daemon process lease while replacing an owner-signed mandate. */
export async function installGateMandate(options: {
  directory: string;
  path: string;
  now?: () => Date;
  identity?: GateIdentity;
}): Promise<void> {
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
  const { runtime } = await openRuntime(stored, options);
  try {
    const result = await runtime.reloadMandate(jws);
    if (!result.ok) throw new Error(`Gate mandate was refused: ${result.reason}`);
    await writePrivate(stored.dir, "mandate.jws", jws);
  } finally {
    runtime.close();
  }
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
