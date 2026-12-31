// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
/**
 * Persistent runtime state with crash-safe snapshots and a conservative process lock.
 *
 * Snapshots: the whole state is written to a temporary file, fsync'd, atomically renamed
 * over the previous snapshot, and the containing directory is fsync'd so the rename itself
 * survives power loss where the platform honours directory fsync. (On macOS, fsync does not
 * force the drive cache to stable media — F_FULLFSYNC is not exposed by Node — so power-loss
 * durability there is weaker than on Linux; a crash of the process alone is covered.)
 *
 * Lock protocol (one live writer per state path, across and within processes):
 *  - the lock file is created by hard-linking a fully written temporary file, so a lock is
 *    never observed empty or half written;
 *  - it records pid, host and a random ownership token; any live pid (including this
 *    process's own) holds it — a second store for the same path in the same process fails;
 *  - a lock whose pid is dead on this host is removed only while holding a separate
 *    recovery marker (created with O_EXCL), so two recoverers cannot both remove a lock;
 *  - an unreadable lock, a lock from another host, or a leftover recovery marker is never
 *    removed automatically: the operator must check and remove it;
 *  - close() removes the lock only if it still carries this store's token.
 */

import type { ConversationState } from "../core/conversation.js";
import type {
  ActionIntent,
  Agreement,
  AnyMessage,
  Iri,
  Json,
  JsonObject,
  OutcomeConclusion,
} from "../core/types.js";
import type { ContextItem } from "../gates/common.js";
import type { PinnedKey } from "../mechanisms/trust.js";
import { readStateSnapshot, SnapshotMemo, SnapshotReader } from "../model/store/state.js";
import {
  closeSync,
  dirname,
  fsyncSync,
  hostname,
  isDeepStrictEqual,
  linkSync,
  mkdirSync,
  openSync,
  process,
  randomUUID,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "../platform/index.js";
import type { TransmissionRecord } from "../runtime/transmission.js";
import { isRootIdentifier } from "../trust/roots/entry.js";
import { validIssuerAnswer } from "../trust/roots/inbound.js";
import { missingChainDocuments, validMandate } from "../trust/roots/proofs.js";
import { decodeSnapshotEntry, readLocalStoreFile } from "../wire/store-quads.js";

export interface SeenEntry {
  /** The profile selection that governed this delivery, fixed across restarts. */
  readonly usageControl?: {
    readonly configuration: string;
    readonly version: string;
    readonly vocabularies: readonly string[];
  };
  readonly digest: string;
  /** Digest of the received wire bytes for replay budgeting. */
  readonly wireDigest?: string;
  /** Verified signing key for budgeting exact redeliveries after a restart. */
  readonly senderKid?: string;
  /** Selected suite digest of the complete admitted native document. */
  readonly documentDigest?: string;
  readonly expiresAt: string;
  /** `processing` while (or if interrupted while) dispatching; then the final disposition. */
  readonly disposition: string;
  /** Outbound message ids produced for this inbound message (recorded as they are made). */
  readonly responses: readonly Iri[];
  readonly conversation?: Iri;
}

export interface OutboxEntry {
  readonly id: Iri;
  readonly conversation: Iri;
  readonly kind: string;
  readonly toActor?: Iri;
  readonly wire: WireMessage;
  /** Host rendering projection; the exact signed document remains in wire. */
  readonly message?: AnyMessage;
  readonly createdAt: string;
  /** Set when a binding confirmed it took the message (only with hand-off tracking). */
  readonly handedOff?: string;
  /** Set when a request to send it was put off or refused before any attempt. */
  readonly refusedSend?: true;
  /** Parties whose identities or authority this release relied on. */
  readonly authorities?: readonly Iri[];
  /**
   * What was asked about the sources behind the relayed parts, and answered yes. Each is asked
   * again before the message leaves (CORE-S-2).
   */
  readonly sources?: readonly Omit<import("../trust/resolver.js").SourceQuery, "at">[];
  /**
   * The action authorised when this message was emitted (propose/accept/invoke/deliver
   * under the mandate). Provider transmission re-authorises exactly this intent.
   */
  readonly intent?: ActionIntent;
  /** The evidence supplied for this action, for an answer that counts when the reply goes again. */
  readonly approvalEvidence?: import("../gates/approval-release.js").ReleaseEvidence;
  /** The scope and action approvals used to decide what the message carries. */
  readonly conveyance?: {
    /** The claim types found in the body, and the operation whose vocabulary types it. */
    readonly bodyClaims?: readonly string[];
    /** The task whose items the gate read for these claims. A restart can set another task. */
    readonly task?: string;
    /** Whether the saved task was configured. Older entries may omit this. */
    readonly taskConfigured?: boolean;
    readonly contentOperation?: { readonly id: Iri; readonly version: string };
    readonly purpose?: Iri;
    readonly retentionDays?: number;
    readonly operation?: Iri;
    readonly opening?: Pick<ActionIntent, "operation" | "purpose" | "target">;
    readonly ownerApproval?: Iri;
    readonly namedApprovals?: readonly Iri[];
  };
  /** The mandate this message was sent under. It must still stand before the message is sent again. */
  readonly mandate?: Omit<MandateRevocation, "at"> & { readonly validUntil: string };
  /** The action digest of the approval that let a held message go. */
  readonly approval?: string;
  /** The digest of the message that this approval let go: its content and its recipient. */
  readonly approvedMessage?: string;
  /** The exact message approval, including the verified recipient. */
  readonly approvedIntent?: ActionIntent;
  /** The exact held prose release, with its action rule when that also needed a yes. */
  readonly heldRelease?: {
    readonly intent: ActionIntent;
    readonly rule?: string;
    readonly ruleText?: string;
    readonly ruleDigest?: string;
  };
  /** Exact action digest of a private approval request. Its recipient is resolved at send time. */
  readonly namedApproval?: {
    readonly actionDigest: string;
    /** The waiting question that this request asks. Absent if the question has no identifier. */
    readonly question?: string;
    readonly previousAnswer?: string;
  };
  /**
   * Payload-free authorisation basis of a protected disclosure (domain conditions such as an
   * access grant); re-evaluated by the hosting role's checkers before every transmission.
   */
  readonly conditions?: readonly { readonly kind: string; readonly ref: JsonObject }[];
}

/** A binding-neutral wire unit: a compact JWS, or an unsigned public request. */
export type WireMessage =
  | import("../wire/message-packet.js").MessagePacket
  | { readonly format: "awp-jws-compact/0.1"; readonly jws: string }
  | { readonly format: "awp-unsigned-json/0.1"; readonly payload: string };

/**
 * Effect lifecycle: `planned` (recorded, definitely not attempted) → `attempting` (the
 * attempt is durable; outcome unknown until concluded or reconciled) → `concluded`.
 * A concluded effect whose receipt is owed has `receiptSent: false` until the receipt is
 * in the outbox — both are persisted in the same snapshot.
 */
export interface EmailChallenge {
  readonly nonce: string;
  readonly to: string;
  readonly purpose: Iri;
}

export interface EffectState {
  readonly key: string;
  readonly adapter: string;
  readonly activity: Iri;
  /** Conversation id, or a local task id for effects without a peer. */
  readonly conversation: Iri;
  readonly basis: Iri;
  readonly params: Json;
  readonly erasedParamsDigest?: string;
  /** Outbound message that closed the conversation before this agreement plan finished. */
  readonly closedBy?: Iri;
  readonly intentDigest: string;
  /** Parties whose identities or authority were checked before executing this effect. */
  readonly authorities?: readonly Iri[];
  readonly activityType?: string;
  readonly status: "planned" | "attempting" | "concluded";
  readonly conclusion?: OutcomeConclusion;
  readonly observed?: Json;
  readonly attempts: number;
  readonly receiptSent: boolean;
  readonly uncertainReported?: boolean;
  /**
   * Set once a final receipt that was never sent can no longer be sent because its
   * conversation closed (a failed release moved it to `failed`, or it expired idle). The
   * runtime records `receipt-undeliverable` in the ledger when it sets this.
   */
  readonly receiptDisposition?: "conversation-closed";
  readonly emailChallenge?: EmailChallenge;
  /** An observed result of the latest attempt, until its row is in the record (CORE-R-1). */
  readonly unrecorded?: {
    readonly result: import("../runtime/operations.js").EffectResult & {
      /** What the adapter said in its own words. */
      readonly detail?: string;
    };
    readonly method: "direct-response" | "reconciliation" | "recovery";
    readonly at: string;
    /** Where the ledger stood before the row, so an earlier outcome is not taken for it. Absent
     * in state saved before it was kept. */
    readonly after?: number;
  };
  readonly startedAt: string;
  readonly endedAt?: string;
}

export interface PendingAction {
  readonly actionDigest: string;
  readonly intent: ActionIntent;
  readonly conversation: Iri;
  /** The serialisable continuation the runtime resumes once approved. */
  readonly continuation: Json;
  readonly releaseBinding?: import("../gates/approval-release.js").ApprovalReleaseBinding;
  readonly prompt?: string;
  /** Digest of the words shown, kept also where the words themselves are not. */
  readonly promptDigest?: string;
  readonly namedApproval?: { readonly people: readonly Iri[] };
  /** Names this question on this device. A changed or new question has another one. Absent in
   * state saved before it was kept. */
  readonly question?: string;
  readonly createdAt: string;
}

/** A local task: an effect with no peer conversation (e.g. a conventional-service booking). */
export interface TaskState {
  readonly id: Iri;
  readonly kind: string;
  readonly effectKey: string;
  readonly status: "pending-approval" | "denied" | "running" | "concluded";
  readonly conclusion?: OutcomeConclusion;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MandateRevocation {
  readonly id: Iri;
  readonly version: number;
  readonly digest: string;
  readonly at: string;
}

export interface PrincipalControl {
  readonly stopped: boolean;
  readonly sequence: number;
  /** Approvals issued up to and including this instant cannot release another action. */
  readonly stoppedAt?: string;
}

export interface TaskBudget {
  steps: number;
  actions: number[];
}

export interface RememberedConfiguration {
  readonly configuration: string;
  /** Older snapshots did not record when the party was last seen. */
  readonly lastSeenAt?: string;
}

export interface ConfigurationMemoryEviction {
  readonly party: Iri;
  readonly configuration?: Iri;
  readonly lastSeenAt: string;
  readonly at: string;
}

/** A gate-only hold, bound to the exact wire and the principal's configuration decision. */
export interface ConfigurationHold {
  readonly createdAt?: string;
  readonly intent: ActionIntent;
  readonly prompt?: string;
  readonly wire: WireMessage;
  readonly binding?: string;
  readonly admissionReceipt?: string;
  readonly settlement?: boolean;
  /** Verified delivery identity retained until the principal answers a settlement question. */
  readonly settlementReplay?: { key: string; entry: SeenEntry };
  readonly messageId: Iri;
  readonly expiresAt: string;
}

export interface RuntimeState {
  principalControl?: PrincipalControl;
  senderWindows?: Record<string, number[]>;
  /** Evidence retained by the opt-in roots gate without retaining a request. */
  rootEvidence?: {
    pendingContinuity?: import("../trust/roots/continuity.js").Continuity;
    credentials?: Record<string, string>;
    mandates?: Record<Iri, import("../trust/roots/proofs.js").SavedMandate>;
    senders?: Record<Iri, { message: Iri; actor: Iri; party: Iri; kid: string }>;
  };
  taskBudgets?: Record<Iri, TaskBudget>;
  strongestConfigurations?: Record<Iri, RememberedConfiguration>;
  /** Recent floor evictions, oldest first. */
  configurationEvictions?: ConfigurationMemoryEviction[];
  /** Eviction times in the replay window, independent of which evicted parties return. */
  configurationEvictionTimes?: number[];
  configurationHolds?: Record<string, ConfigurationHold>;
  configurationRefusals?: Record<string, string>;
  ledgerAuditHead?: import("./ledger.js").LedgerHead;
  authoredProofs: Record<
    string,
    import("./ledger.js").LedgerHead & { task: Iri; requestDigest: string }
  >;
  auditApprovalProofs: Record<Iri, string>;
  emailChallenges: Record<string, string>;
  duties: import("../runtime/duties.js").DutyState;
  pendingPodGrants: Record<string, import("../standins/pod-access.js").PodGrantAttempt>;
  recordMessages: Record<
    string,
    {
      direction: "in" | "out";
      conversation: string;
      digest: string;
      /** A deletion leaves only the message metadata and proof digest. */
      jws?: string;
      proofDigest?: string;
      kind?: string;
      /** Local recording time and digest of the original envelope bytes. */
      recordedAt?: string;
      envelopeDigest?: string;
      /** Inbound credential bytes are eligible for reuse only after completed admission. */
      credentialsAdmitted?: boolean;
      /** Exact digests admitted by a roots gate, including a proper subset of the evidence. */
      admittedCredentials?: string[];
      /** Which presentation passed when the message offered several. */
      representationIndex?: number;
      requestPurpose?: Iri;
      performancePending?: boolean;
      /** The first final decision on this offer, checkpointed before release. */
      settledAccept?: Iri;
      settledDigest?: string;
      settledWire?: string;
      settledDocument?: string;
      settledConfiguration?: string;
      settledUsage?: string;
      settledUntil?: string;
      refusalReason?: import("../core/types.js").ReasonCode;
      refusedIntegrity?: true;
      /** A verified answer to an acceptance, even after the conversation is compacted. */
      answer?: Iri;
      acceptanceReceipt?: boolean;
      /** The verified sender of this answer, and the digest of its document without the proof. */
      answerActor?: string;
      answerDocument?: string;
    }
  >;
  precedenceHolds: Record<string, import("../gates/common.js").AdmittedFact>;
  readonly version: 1;
  conversations: Record<Iri, ConversationState>;
  seen: Record<Iri, SeenEntry>;
  outbox: Record<Iri, OutboxEntry>;
  effects: Record<string, EffectState>;
  pending: Record<string, PendingAction>;
  namedApprovalInbox?: Record<
    Iri,
    import("../wire/approval-release.js").PendingNamedApproval & {
      readonly configuration: string;
      readonly answer?: string;
    }
  >;
  approvals: Record<
    string,
    {
      id: Iri;
      decision: "approve" | "deny";
      issuedAt?: string;
      validUntil: string;
      jws: string;
      payment?: import("../settlement/types.js").PaymentApprovalBinding;
      releaseBinding?: import("../gates/approval-release.js").ApprovalReleaseBinding;
    }
  >;
  agreements: Record<Iri, Agreement & { readonly crossingEligible?: boolean }>;
  /** Operation-scoped state; owned entries wrap their JSON as { owner, value }. Legacy/shared entries stay unowned. */
  domain: Record<string, Json>;
  /** Owner revocations of mandates (by id + version, and digest). Never dropped. */
  revokedMandates: MandateRevocation[];
  /** Highest installed mandate version and its policy digest, by mandate id. */
  mandateVersions?: Record<Iri, { version: number; digest: string }>;
  tasks: Record<Iri, TaskState>;
  /** Provider transmissions of outbound messages, keyed by message id (see transmission.ts). */
  transmissions: Record<Iri, TransmissionRecord>;
  contextItems: Record<Iri, ContextItem[]>;
  knownIdentifiers: Record<Iri, string[]>;
  /** Current and former local Agent-Description addresses, excluded from knownIdentifiers. */
  descriptionAddresses?: string[];
  generatedConversations: Record<Iri, true>;
  /** Single-use approvals remain remembered after their permitted release. */
  usedApprovals: Record<Iri, true>;
  /** Late answers that were refused, each with its end. Nothing left on them. */
  refusedApprovals?: Record<Iri, string>;
  notificationDuties: Record<
    string,
    {
      id: string;
      rule: string;
      use: string;
      recipient: string;
      due: string;
      status: "pending" | "discharged" | "failed";
      at?: string;
      message?: string;
    }
  >;
  trustPins: {
    kid: string;
    party: string;
    purpose: string;
    expiresAt: string;
    verifiedKey?: PinnedKey;
  }[];
  trustHolds: Record<
    string,
    {
      readonly createdAt?: string;
      digest: string;
      message: import("../core/types.js").AnyMessage;
      wire: WireMessage;
      binding: string;
      kid: string;
      party: string;
      purpose: string;
      expiresAt: string;
      verifiedKey?: PinnedKey;
      question?: string;
      resolution?: import("../trace/types.js").TraceEventInput["resolution"];
    }
  >;
  trustRefusals: Record<string, true>;
  statementRefusals: Record<string, string>;
  /** Gate records only, excluded from facts, domain memory and core context. */
  relianceHolds: Record<string, import("../gates/common.js").RelianceHold>;
  relianceBindings: Record<string, string>;
  paymentOrders: Record<
    string,
    { data: import("../model/payment.js").PaymentData; provider: string; intentDigest: string }
  >;
  paymentOrderKeys: Record<string, string>;
  paymentReceipts: Record<string, { document: unknown; order: string }>;
  paymentTotals: Record<string, number>;
  paymentReleases: Record<string, true>;
  paymentReservations: Record<string, { digest: string; period: string; amountMinor: number }>;
  organisationApprovals: Record<string, import("../gates/approvals.js").OrganisationApproval[]>;
}

/** Explicit conversation/task ownership. Legacy JSON without this envelope has no owner. */
export function domainOwner(record: Json | undefined): Iri | undefined {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return undefined;
  return typeof record.owner === "string" && Object.hasOwn(record, "value")
    ? record.owner
    : undefined;
}

/** Keep callers' JSON view compatible with snapshots written before ownership was recorded. */
export function domainValue(record: Json | undefined): Json | undefined {
  if (domainOwner(record) === undefined) return record;
  return (record as { value: Json }).value;
}

export function emptyState(): RuntimeState {
  return {
    version: 1,
    duties: { transfers: [], incoming: [], work: {} },
    pendingPodGrants: {},
    precedenceHolds: {},
    recordMessages: {},
    authoredProofs: {},
    auditApprovalProofs: {},
    emailChallenges: {},
    conversations: {},
    seen: {},
    outbox: {},
    effects: {},
    pending: {},
    approvals: {},
    agreements: {},
    domain: {},
    revokedMandates: [],
    tasks: {},
    transmissions: {},
    contextItems: {},
    knownIdentifiers: {},
    generatedConversations: {},
    usedApprovals: {},
    notificationDuties: {},
    organisationApprovals: {},
    paymentOrders: {},
    paymentOrderKeys: {},
    paymentReceipts: {},
    paymentTotals: {},
    statementRefusals: {},
    relianceHolds: {},
    relianceBindings: {},
    trustPins: [],
    trustHolds: {},
    trustRefusals: {},
    paymentReleases: {},
    paymentReservations: {},
  };
}

/** Fill fields added after a snapshot was written (forward-compatible load). */
export function normaliseState(value: unknown): RuntimeState {
  const s = value as Partial<RuntimeState> & { version?: unknown };
  if (s.version !== 1) throw new Error(`unsupported state version ${String(s.version)}`);
  const state = { ...emptyState(), ...s } as RuntimeState;
  if (state.rootEvidence) {
    // The RDF memo may reuse verified entries. Copy before dropping older mandates
    // that kept only the verdict and now require new evidence.
    let migrated: typeof state.rootEvidence.mandates;
    for (const [id, mandate] of Object.entries(state.rootEvidence.mandates ?? {})) {
      if (missingChainDocuments(mandate)) {
        migrated ??= { ...state.rootEvidence.mandates };
        delete migrated[id];
      } else if (!validMandate(mandate) || id !== mandate.conversation)
        throw new TypeError("Invalid saved mandate");
    }
    if (migrated) state.rootEvidence = { ...state.rootEvidence, mandates: migrated };
    const senders = state.rootEvidence.senders;
    if (senders) {
      const valid = Object.entries(senders).filter(([id, sender]) => {
        if (
          !sender ||
          typeof sender !== "object" ||
          ![sender.message, sender.actor, sender.party, sender.kid].every(
            (value) => typeof value === "string" && value.length > 0,
          )
        )
          return false;
        const peer = state.conversations[id]?.peer;
        const seen = state.seen[sender.message];
        const recorded = state.recordMessages[sender.message];
        return (
          sender.actor.length <= 512 &&
          sender.party.length <= 512 &&
          /^[\w-]{43}$/.test(sender.kid) &&
          isRootIdentifier(sender.actor) &&
          isRootIdentifier(sender.party) &&
          peer?.actor === sender.actor &&
          (peer.party ?? peer.actor) === sender.party &&
          seen?.conversation === id &&
          seen.senderKid === sender.kid &&
          recorded?.direction === "in" &&
          recorded.conversation === id &&
          recorded.digest === seen.digest
        );
      });
      if (valid.length !== Object.keys(senders).length)
        state.rootEvidence = { ...state.rootEvidence, senders: Object.fromEntries(valid) };
    }
    for (const fact of [
      ...Object.values(state.contextItems).flat(),
      ...Object.values(state.precedenceHolds),
    ]) {
      if (fact.issuerAnswer !== undefined && !validIssuerAnswer(fact.issuerAnswer))
        throw new TypeError("Invalid saved issuer answer");
    }
  }
  if (state.strongestConfigurations) {
    state.strongestConfigurations = Object.fromEntries(
      Object.entries(state.strongestConfigurations).map(([party, entry]) => [
        party,
        typeof entry === "string" ? { configuration: entry } : entry,
      ]),
    );
  }
  return state;
}

export interface StateStore {
  load(): RuntimeState;
  save(state: RuntimeState): void;
  close(): void;
}

function assertSameSnapshot(expected: RuntimeState, actual: RuntimeState): void {
  if (!isDeepStrictEqual(actual, expected)) throw new Error("state changed during RDF round trip");
  for (const section of Object.keys(expected) as (keyof RuntimeState)[]) {
    const value = expected[section];
    if (
      value &&
      typeof value === "object" &&
      !isDeepStrictEqual(Object.keys(value), Object.keys(actual[section]!))
    )
      throw new Error(`state section key order changed in ${section}`);
  }
}

export class MemoryStateStore implements StateStore {
  private text = JSON.stringify(emptyState());
  private saves = 0;

  static from(state: unknown): MemoryStateStore {
    const store = new MemoryStateStore();
    const saved = typeof state === "string" ? decodeSnapshotEntry(state) : state;
    store.text = JSON.stringify(normaliseState(saved));
    return store;
  }

  constructor() {
    if (process.env.AWP_STORE_RDF === "1") {
      const memo = new SnapshotMemo();
      const save = this.save;
      this.save = (state) => {
        save.call(this, state);
        const expected = this.load();
        const actual = normaliseState(memo.decode(memo.write(expected)));
        assertSameSnapshot(expected, actual);
      };
    }
  }

  load(): RuntimeState {
    return normaliseState(JSON.parse(this.text));
  }

  /** Current JSON snapshot for a host-managed checkpoint. */
  snapshot(): string {
    return this.text;
  }

  /** Number of saves made by this store instance since construction or load. */
  get revision(): number {
    return this.saves;
  }

  save(state: RuntimeState): void {
    this.text = JSON.stringify(state);
    this.saves++;
  }
  close(): void {}
}

export class StateLockedError extends Error {
  constructor(
    path: string,
    readonly detail: string,
  ) {
    super(`state is locked: ${path} (${detail})`);
    this.name = "StateLockedError";
  }
}

export class SnapshotNotSyncedError extends Error {
  constructor(cause: unknown) {
    super("State snapshot was replaced but could not be synced. Reopen the runtime.", { cause });
    this.name = "SnapshotNotSyncedError";
  }

  static find(error: unknown): SnapshotNotSyncedError | undefined {
    const seen = new Set<object>();
    while (error && typeof error === "object" && !seen.has(error)) {
      if (error instanceof SnapshotNotSyncedError) return error;
      if (!("cause" in error)) break;
      seen.add(error);
      error = error.cause;
    }
    return undefined;
  }
}

export interface LockRecord {
  readonly pid: number;
  readonly host: string;
  readonly token: string;
  readonly createdAt: string;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readLock(path: string): LockRecord | undefined | "missing" {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    return undefined;
  }
  try {
    const r = JSON.parse(text) as Partial<LockRecord>;
    if (
      typeof r.pid === "number" &&
      Number.isInteger(r.pid) &&
      r.pid > 0 &&
      typeof r.host === "string" &&
      typeof r.token === "string" &&
      typeof r.createdAt === "string"
    ) {
      return r as LockRecord;
    }
  } catch {
    // fall through
  }
  return undefined;
}

/** fsync a directory so a rename/link inside it is durable (best effort where unsupported). */
export function fsyncDir(dir: string): void {
  let fd: number | undefined;
  try {
    fd = openSync(dir, "r");
    fsyncSync(fd);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EISDIR" && code !== "EINVAL" && code !== "EPERM" && code !== "EBADF") throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function writeFileDurable(path: string, content: string, flags: string): void {
  const fd = openSync(path, flags, 0o600);
  try {
    writeFileSync(fd, content, "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Read one atomic snapshot without acquiring a writer lease. */
export function readRuntimeStateFile(path: string): RuntimeState {
  return loadRuntimeStateFile(path, readStateSnapshot);
}

function loadRuntimeStateFile(path: string, readRdf: (text: string) => RuntimeState): RuntimeState {
  let text: string;
  try {
    text = readLocalStoreFile(path, "application/n-quads");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw error;
  }
  return text.trimStart().startsWith("{")
    ? normaliseState(decodeSnapshotEntry(text))
    : normaliseState(readRdf(text));
}

export class FileStateStore implements StateStore {
  readonly lockPath: string;
  private readonly recoveryPath: string;
  private memo?: SnapshotMemo;
  private reader?: SnapshotReader;
  private token: string | undefined;
  private snapshotNotSynced = false;

  constructor(private readonly path: string) {
    this.lockPath = `${path}.lock`;
    this.recoveryPath = `${path}.lock.recovering`;
    mkdirSync(dirname(path), { recursive: true });
    this.acquire();
  }

  /** Whether a stale lock was recovered during acquisition (for the evidence ledger). */
  recoveredStaleLock: LockRecord | undefined;

  private acquire(): void {
    const token = randomUUID();
    const record: LockRecord = {
      pid: process.pid,
      host: hostname(),
      token,
      createdAt: new Date().toISOString(),
    };
    const tmp = `${this.lockPath}.${token}.tmp`;
    writeFileDurable(tmp, JSON.stringify(record), "wx");
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          linkSync(tmp, this.lockPath); // atomic: fails if a lock exists
          fsyncDir(dirname(this.lockPath));
          this.token = token;
          return;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
        this.recoverIfStale();
      }
      throw new StateLockedError(this.lockPath, "lock re-acquired by another process");
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  /** Remove the existing lock only if its holder is provably gone. Otherwise throw. */
  private recoverIfStale(): void {
    const holder = readLock(this.lockPath);
    if (holder === "missing") return;
    if (!holder) {
      throw new StateLockedError(
        this.lockPath,
        "unreadable lock file; verify no process uses this state, then remove it",
      );
    }
    if (holder.host !== hostname()) {
      throw new StateLockedError(
        this.lockPath,
        `held on another host (${holder.host}); cannot check liveness`,
      );
    }
    if (pidAlive(holder.pid)) {
      throw new StateLockedError(
        this.lockPath,
        holder.pid === process.pid
          ? "already open in this process"
          : `held by live process ${holder.pid}`,
      );
    }
    // The holder is dead. Serialise recovery with an O_EXCL marker.
    let marker: number;
    try {
      marker = openSync(this.recoveryPath, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new StateLockedError(
          this.lockPath,
          "another stale-lock recovery is in progress or was interrupted; check and remove the .recovering marker",
        );
      }
      throw error;
    }
    try {
      writeSync(marker, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      const again = readLock(this.lockPath);
      if (again === "missing") return;
      if (!again || again.token !== holder.token) {
        throw new StateLockedError(this.lockPath, "lock changed during stale recovery");
      }
      unlinkSync(this.lockPath);
      fsyncDir(dirname(this.lockPath));
      this.recoveredStaleLock = holder;
    } finally {
      closeSync(marker);
      rmSync(this.recoveryPath, { force: true });
    }
  }

  load(): RuntimeState {
    this.reader ??= new SnapshotReader();
    const reader = this.reader;
    return loadRuntimeStateFile(this.path, (text) => reader.read(text, !this.memo));
  }

  save(state: RuntimeState): void {
    if (this.snapshotNotSynced) throw new Error("Reopen the runtime before saving state again.");
    if (!this.token) throw new Error("state store is closed");
    const tmp = `${this.path}.tmp-${this.token}`;
    let bytes: string;
    try {
      this.memo ??= this.reader?.takeWriteMemo() ?? new SnapshotMemo();
      bytes = this.memo.write(state);
      const expected = normaliseState(decodeSnapshotEntry(JSON.stringify(state)));
      assertSameSnapshot(expected, normaliseState(this.memo.decode(bytes)));
    } catch (cause) {
      this.memo = undefined;
      const detail = cause instanceof Error ? `: ${cause.message}` : "";
      throw new Error(`cannot save state snapshot${detail}`, { cause });
    }
    try {
      writeFileDurable(tmp, bytes, "w");
      renameSync(tmp, this.path);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
    try {
      fsyncDir(dirname(this.path));
    } catch (cause) {
      this.snapshotNotSynced = true;
      throw new SnapshotNotSyncedError(cause);
    }
  }

  close(): void {
    this.reader = undefined;
    if (!this.token) return;
    const holder = readLock(this.lockPath);
    if (holder !== "missing" && holder?.token === this.token) {
      rmSync(this.lockPath, { force: true });
    }
    this.token = undefined;
  }
}
