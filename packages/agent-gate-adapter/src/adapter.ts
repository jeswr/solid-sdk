// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { CORE_REASON_CODES, digestOf, type JsonObject } from "@jeswr/agent-reference";
import { DECLINING_KINDS } from "@jeswr/agent-reference/bindings/receipt";
import type { AdmittedFact } from "@jeswr/agent-reference/gates/common";
import { type SigningKey, signCompact } from "@jeswr/agent-reference/mechanisms/jws";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import {
  AgreementRetries,
  waitsForReceipt,
} from "@jeswr/agent-reference/runtime/agreement-retries";
import {
  type LedgerEntry,
  type LedgerHead,
  verifyLedgerAtHead,
} from "@jeswr/agent-reference/store/ledger";
import type { StateStore } from "@jeswr/agent-reference/store/state";
import type { TraceSink } from "@jeswr/agent-reference/trace/recorder";
import { createHash, randomUUID } from "crypto";
import { mkdirSync, readdirSync } from "fs";
import { join } from "path";
import { isDeepStrictEqual } from "util";
import {
  type ApprovalRequest,
  answerBinding,
  answerDigest,
  answeredDigests,
  answerPath,
  type ClaimedAnswer,
  canonicalCompact,
  checkRequest,
  claimAnswer,
  claims,
  compactPayload,
  REQUEST_TYP,
  readClaim,
  readRequest,
  removeEntry,
  requestHash,
  requestIdPattern,
  requestPath,
  setRequestWithheld,
  verifyRequest,
  writeRequest,
} from "./approvals.js";
import { object, readOptional, removeOptional, writeLocal } from "./files.js";

export interface Delivery {
  readonly input: unknown;
  readonly binding: string;
}
/**
 * Carry one message and return the replies. A list, also an empty one, says that the peer took the
 * message. It can also return `waiting` when the agreement of the message is not in effect,
 * `duplicate` when it was sent before and did not go out again, so that this shows no reply,
 * `not-sent` when it surely did not go, or `uncertain` when it may have arrived, or when the peer
 * answered this one message with an error in place of a result.
 *
 * `transmits` says that every message goes through the engine's `transmit`, which checks it right
 * before the send and saves each try. Only then does the adapter try a message again by itself.
 */
export type Carriage = ((
  runtime: AgentRuntime,
  out: OutboundMessage,
) => Promise<readonly Delivery[] | "waiting" | "duplicate" | "not-sent" | "uncertain">) & {
  readonly transmits?: true;
};
export type Operation = (
  input: Record<string, unknown>,
  id: string,
  earlier: (id: string) => string | undefined,
) => Promise<StepResult>;
type Handoff = { messages: string[]; delivery: "completed" | "unresolved" | "waiting" };
/** `head` is absent only when the record head could not be read after a release. */
type Receipt = Handoff & { conversation: string; head?: { seq: number; hash: string } };
type Outcome = { id: string } & (
  | { outcome: "go"; receipt: Receipt }
  | { outcome: "ask-principal"; requestId: string }
  | { outcome: "waiting"; reason: "pending-agreement" }
  | { outcome: "stop"; reason: string }
  | { outcome: "unknown"; reason: string }
);
/**
 * A saved proposal status. `link` is the approval request this proposal's own step held, kept
 * while it waits on it, and `from` is the record position of that hold (its
 * `approval-requested` row), so evidence is read only for that one hold of the action and
 * never for an earlier or later hold of the same digest. `heldBefore` is saved before the
 * operation runs, so a restart can attribute the actions that operation held (pending now
 * minus pending before).
 */
type Status = {
  conversation: string;
  result: Outcome;
  link?: string;
  from?: number;
  heldBefore?: string[];
  /**
   * The committed record head when the operation started; holds after it are its own. Kept with a
   * link that has no `from` yet, so that an earlier hold of the action is not taken for this one.
   */
  heldFrom?: number;
  /**
   * Under agreement rules 0.2: the messages that this proposal made itself. What a reply leads to
   * belongs to its own conversation. The outcome is worked out from where each message stands, so
   * it is right after a restart too.
   */
  members?: Member[];
  /** Messages of its own that are being sent, or whose reply was not read. */
  exchanging?: string[];
};
type Member = {
  id: string;
  /** `lost`: neither the engine nor its verified record shows what became of the message. */
  state: "open" | "sent" | "unconfirmed" | "stopped" | "lost";
  released?: true;
  /** The approval that this message was held for. */
  question?: string;
  reason?: string;
};
type Following = Pick<Status, "members" | "exchanging">;
/** The binding on record for a message that the host's own carriage could not account for. */
const HOST = { binding: "host-carriage" } as const;
/** In `exchanging`: the engine has not saved these messages yet. */
const UNSAVED = "unsaved";
type Link = { digest: string; from?: number; heldFrom?: number };
/**
 * What the committed record says about one hold of an approval request after `from`.
 * `unsettled` means the committed record could not be established, or rows past the saved
 * checkpoint exist that the engine may still roll back.
 */
type Evidence =
  | { kind: "unsettled" }
  /** `from`: the question that is open now, because the answers so far were not enough. */
  | { kind: "no-approval"; from?: number }
  | { kind: "declined" }
  | { kind: "released"; messages: string[] }
  | { kind: "held-again"; from: number; reason?: string }
  | { kind: "refused"; reason: string }
  | { kind: "unreleased" };
type Committed = { rows: readonly LedgerEntry[]; settled: boolean };
type Marker = "in-flight" | "submitted";
type RequestScope = Omit<ApprovalRequest, "text" | "issuance" | "issuedAt" | "occurrence">;
const proposalId = /^urn:uuid:[0-9a-f-]{36}$/;
const reasons = new Set<string>(CORE_REASON_CODES);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const promptFile = (directory: string, digest: string) => join(directory, "gate-prompts", digest);
const isHold = (row: LedgerEntry["record"], digest: string) =>
  (row.type === "approval-requested" || row.type === "configuration-approval-requested") &&
  row.actionDigest === digest;

/** Whether the engine keeps the message of this step until its agreement is in effect. */
const waitsForAgreement = (step: StepResult): step is StepResult & { messageId: string } =>
  step.disposition === "pending-agreement" && step.messageId !== undefined;

/** Whether the runtime was created with a record mirror (`gates.recordMirror`). */
export function recordMirror(runtime: AgentRuntime): boolean {
  return runtime.hasRecordMirror;
}

/**
 * Wrap the runtime's state store so the adapter knows the ledger checkpoint that was actually
 * persisted: the head loaded at start, then the head of each save that succeeded. Rows past it
 * are an uncommitted tail the engine drops on restart, so they are never evidence.
 */
export function trackCheckpoint(store: StateStore): {
  store: StateStore;
  checkpoint: () => LedgerHead | undefined;
} {
  let saved: LedgerHead | undefined;
  const copy = (head: LedgerHead | undefined) =>
    head ? { seq: head.seq, hash: head.hash } : undefined;
  return {
    store: {
      load() {
        const state = store.load();
        saved = copy(state.ledgerAuditHead);
        return state;
      },
      save(state) {
        store.save(state);
        saved = copy(state.ledgerAuditHead);
      },
      close() {
        store.close();
      },
    },
    checkpoint: () => saved,
  };
}

/**
 * Collect the gate's principal prompts. Each prompt is bound to the action digest the gate put
 * on that ask-principal event itself, never to a neighbouring decision event, so a prompt raised
 * for one action (for example a peer-influenced trust question) can never be presented or
 * answered as the approval of another.
 */
export function approvalPrompts(next?: TraceSink, directory?: string) {
  if (directory) mkdirSync(join(directory, "gate-prompts"), { recursive: true, mode: 0o700 });
  const prompts = new Map<string, string>();
  const sink: TraceSink = {
    agent: next?.agent ?? "adapter",
    observePayloads: next?.observePayloads,
    linked: next?.linked,
    emit(event, observation) {
      const digest = event.actionDigest;
      if (
        event.part === "principal" &&
        event.kind === "ask-principal" &&
        event.chat?.who === "agent" &&
        digest &&
        requestIdPattern.test(digest) &&
        !prompts.has(digest)
      ) {
        if (directory) writeLocal(promptFile(directory, digest), event.chat.text);
        prompts.set(digest, event.chat.text);
      }
      next?.emit(event, observation);
    },
  };
  return { prompts, sink };
}

function projection(fact: AdmittedFact) {
  const content: JsonObject | undefined = fact.statement;
  return {
    id: fact.id,
    claimType: fact.claimType,
    label: fact.label,
    source: fact.source,
    terms: {
      item: fact.terms ?? null,
      grant: fact.dataUseGrant ?? null,
      purpose: fact.admittedPurpose ?? null,
    },
    quality: {
      method: fact.method ?? null,
      asOf: fact.asOf ?? null,
      confidence: content?.confidence ?? null,
      completeness: content?.completeness ?? null,
      disputedWith: fact.disputedWith ?? [],
    },
    content,
  };
}

export interface InboxReceipt {
  id: string;
  claimType: "message:receipt";
  source: string;
  terms: { agreement: string | null };
  quality: { method: "reported-by-peer"; asOf: string };
  content: JsonObject;
}

const MAX_PENDING_NOTICES = 128;

/** Keep separate events in observation order, but report a persistent failure once per poll. */
class ApprovalNotices {
  private readonly entries = new Map<symbol | string, string>();
  private omitted = 0;

  push(message: string) {
    this.entries.set(Symbol(), message);
  }

  condition(message: string) {
    this.entries.set(message, message);
  }

  trim() {
    for (const key of this.entries.keys()) {
      if (this.entries.size <= MAX_PENDING_NOTICES) break;
      this.entries.delete(key);
      this.omitted++;
    }
  }

  drain(): string[] {
    const messages = [...this.entries.values()];
    if (this.omitted) {
      const noun = this.omitted === 1 ? "notice" : "notices";
      messages.unshift(`${this.omitted} earlier approval ${noun} omitted`);
    }
    this.entries.clear();
    this.omitted = 0;
    return messages;
  }
}

/** The kinds of message that ask for no reply. */
const ANSWERS: ReadonlySet<string> = new Set(["receipt", ...DECLINING_KINDS]);

/** A refused reply answers nothing. One that waits for a person here has arrived. */
const hasArrived = ({ admitted, disposition }: StepResult) =>
  admitted === true || disposition === "pending-approval";

export class Adapter {
  readonly ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly statuses: string;
  private readonly admissions: string;
  /** Gate-signed requests the adapter presented, kept outside the shared folder. */
  private readonly presentedDir: string;
  /**
   * One marker per answer the adapter took, named by the hash of its canonical form:
   * `in-flight` before it goes to the engine and `submitted` once the engine returned, so no
   * answer is submitted twice and an answer the engine never saw is not lost by a stop.
   */
  private readonly answersDir: string;
  /** Proposal id to the hold its own step made, while it waits on it. */
  private readonly awaiting = new Map<string, Link>();
  /**
   * The last committed-record computation, keyed by checkpoint and ledger shape. Its rows are
   * the snapshot that verified; any change of key verifies the whole prefix again.
   */
  private cached?: { key: string; value?: Committed };
  /** Startup and status checks can observe an event before the operator polls. */
  private readonly pendingNotices = new ApprovalNotices();
  /** Legacy holds whose shared request cannot be matched to the saved prompt and scope. */
  private readonly withheld = new Set<string>();
  /** Proposals with a message that is still open. */
  private readonly following = new Set<string>();
  /** The proposals that each followed message belongs to. */
  private readonly owners = new Map<string, Set<string>>();
  /** The pauses between two tries of a message that waits. */
  private readonly retries: AgreementRetries;

  constructor(
    private readonly options: {
      runtime: AgentRuntime;
      stateDir: string;
      approvals: string;
      prompts?: Map<string, string>;
      operations: ReadonlyMap<string, Operation>;
      carry: Carriage;
      /** The gate's key, which signs every request it presents to the principal. */
      requestKey: SigningKey;
      /** The runtime's evidence ledger, read to reconcile approvals by digest. */
      ledger: { entries(): readonly LedgerEntry[] };
      /** The ledger checkpoint the runtime last persisted (see `trackCheckpoint`). */
      checkpoint: () => LedgerHead | undefined;
      receipts?: Map<string, InboxReceipt>;
      newProposalId?: () => string;
      /** A fresh `urn:uuid:` issuance id for each request signed. */
      newIssuance?: () => string;
      now?: () => Date;
    },
  ) {
    if (recordMirror(options.runtime))
      throw new Error("The gate adapter cannot use a runtime with a record mirror");
    this.retries = new AgreementRetries(options.runtime, options.now);
    this.statuses = join(options.stateDir, "proposals");
    this.admissions = join(options.stateDir, "admissions");
    this.presentedDir = join(options.stateDir, "presented");
    this.answersDir = join(options.stateDir, "answers");
    for (const dir of [this.statuses, this.admissions, this.presentedDir, this.answersDir])
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    options.runtime.recoverRecord();
    const pending = this.pendingDigests();
    for (const id of readdirSync(this.statuses)) {
      const status = this.readStatus(id);
      if (!status) continue;
      this.index(id, status);
      const unknown = (why: string) => {
        this.pendingNotices.push(`${id}: ${why}; the status is unknown`);
        this.saveStatus(status.conversation, {
          id,
          outcome: "unknown",
          reason: "approval-outcome-unknown",
        });
      };
      if (status.heldBefore) {
        // The process stopped while this proposal ran: attribute what its step held, but only
        // to the one committed hold of that digest made after the operation started.
        const before = new Set(status.heldBefore);
        const held = pending.find((digest) => !before.has(digest));
        const from = held ? this.onlyHold(held, status.heldFrom ?? 0) : undefined;
        // Nothing saved says which messages the operation made, and another caller can have made
        // those that the engine keeps. So the status names none of them, and stays unknown.
        const following: Following | undefined = options.runtime.holdsForAgreement
          ? { exchanging: [...new Set([...(status.exchanging ?? []), "interrupted"])] }
          : undefined;
        const conversation = (following && this.conversationOf([], held)) ?? status.conversation;
        if (held && from !== undefined)
          this.saveStatus(
            conversation,
            { id, outcome: "ask-principal", requestId: held },
            { digest: held, from },
            undefined,
            undefined,
            following,
          );
        else if (held) unknown(`the hold of ${held} it made cannot be told apart from others`);
        else
          this.saveStatus(conversation, status.result, undefined, undefined, undefined, following);
        continue;
      }
      // Statuses saved before links existed name the request only in `result.requestId`.
      const legacy =
        status.result.outcome === "ask-principal" && requestIdPattern.test(status.result.requestId)
          ? status.result.requestId
          : undefined;
      const digest = status.link ?? legacy;
      if (!digest) continue;
      if (status.link !== undefined && status.from !== undefined) {
        this.awaiting.set(id, { digest, from: status.from });
        continue;
      }
      // Saved without a hold position: migrate only when the record has one hold of it.
      const from = this.onlyHold(digest, status.heldFrom);
      if (from !== undefined) this.saveStatus(status.conversation, status.result, { digest, from });
      else unknown(`an earlier version's status cannot be tied to one hold of ${digest}`);
    }
    this.ready = (
      options.prompts
        ? Promise.resolve()
        : this.serial(() => this.publishApprovals(this.pendingNotices))
    )
      .then(() => this.serial(() => this.recoverAgreements()))
      .finally(() => this.pendingNotices.trim());
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private readStatus(id: string): Status | undefined {
    if (!proposalId.test(id)) return undefined;
    const raw = readOptional(join(this.statuses, id));
    return raw === undefined ? undefined : (JSON.parse(raw) as Status);
  }

  private saveStatus(
    conversation: string,
    result: Outcome,
    link?: Link,
    heldBefore?: string[],
    heldFrom = link?.from === undefined ? link?.heldFrom : undefined,
    following?: Following,
  ): Outcome {
    const { members, exchanging } =
      following ??
      (this.options.runtime.holdsForAgreement ? this.readStatus(result.id) : undefined) ??
      {};
    const status: Status = {
      conversation,
      result,
      ...(link ? { link: link.digest } : {}),
      ...(link?.from !== undefined ? { from: link.from } : {}),
      ...(heldBefore ? { heldBefore } : {}),
      ...(heldFrom !== undefined ? { heldFrom } : {}),
      ...(members?.length ? { members } : {}),
      ...(exchanging?.length ? { exchanging } : {}),
    };
    writeLocal(join(this.statuses, result.id), JSON.stringify(status));
    if (link) this.awaiting.set(result.id, link);
    else this.awaiting.delete(result.id);
    this.index(result.id, status);
    return result;
  }

  private index(id: string, { members }: Following) {
    for (const member of members ?? []) {
      const owners = this.owners.get(member.id) ?? new Set();
      this.owners.set(member.id, owners.add(id));
    }
    if (members?.some(({ state }) => state === "open")) this.following.add(id);
    else this.following.delete(id);
  }

  /**
   * Run this work, and note in `kept` which messages the engine keeps from its own calls, and in
   * `unsaved` which of them it could not save yet.
   */
  private collect<T>(kept: Set<string>, work: () => Promise<T>, unsaved?: Set<string>): Promise<T> {
    const { runtime } = this.options;
    return runtime.holdsForAgreement ? runtime.collectKept(kept, work, unsaved) : work();
  }

  /** The conversation of this hold or of these kept messages, when they name only one. */
  private conversationOf(messages: readonly string[], held?: string): string | undefined {
    const { runtime } = this.options;
    const found = new Set([
      ...runtime
        .conversations()
        .filter(({ id }) => runtime.outboxMessages(id).some((out) => messages.includes(out.id)))
        .map(({ id }) => id),
      ...runtime
        .agreementMessages()
        .filter(({ id }) => messages.includes(id))
        .map(({ conversation }) => conversation),
      ...runtime
        .pendingApprovals()
        .filter(
          ({ actionDigest, conversation }) => actionDigest === held && this.under02(conversation),
        )
        .map(({ conversation }) => conversation),
    ]);
    return found.size === 1 ? [...found][0] : undefined;
  }

  /** Whether version 0.2 of the agreement rules applies in this conversation. */
  private under02(conversation: string) {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return false;
    return runtime.holdsForAgreementUnder(runtime.conversation(conversation)?.configuration);
  }

  private withMembers(members: readonly Member[] = [], ids: Iterable<string>): Member[] {
    const known = new Set(members.map(({ id }) => id));
    const added = [...new Set(ids)].filter((id) => !known.has(id));
    return [...members, ...added.map((id): Member => ({ id, state: "open" }))];
  }

  private pendingDigests(): string[] {
    return this.options.runtime.pendingApprovals().map((pending) => pending.actionDigest);
  }

  private isPending(digest: string) {
    return this.pendingDigests().includes(digest);
  }

  /** Digests this step held: the engine's own report first, then pending now minus before. */
  private held(before: ReadonlySet<string>, step?: StepResult): string[] {
    const reported = step?.pendingApproval?.actionDigest;
    const fresh = this.pendingDigests().filter((digest) => !before.has(digest));
    return [...new Set([...(reported && this.isPending(reported) ? [reported] : []), ...fresh])];
  }

  /**
   * The committed record: the physical prefix of the ledger through the checkpoint the runtime
   * persisted, verified to end at that checkpoint. `settled` is false when rows past it exist.
   * Undefined when no checkpoint is known or the prefix does not verify; never the live tail.
   */
  private committed(): Committed | undefined {
    let head: LedgerHead | undefined;
    try {
      head = this.options.checkpoint();
    } catch {
      return undefined;
    }
    if (!head) return undefined;
    const rows = this.options.ledger.entries();
    const first = rows[0]?.hash ?? "";
    const key = `${head.seq}:${head.hash}:${rows.length}:${first}`;
    if (this.cached?.key === key) return this.cached.value;
    let value: Committed | undefined;
    if (head.seq === 0) value = { rows: [], settled: rows.length === 0 };
    else {
      const end = rows.findIndex(({ seq, hash }) => seq === head.seq && hash === head.hash);
      // The whole prefix is verified every time; the kept snapshot is the one that verified.
      const prefix = end < 0 ? undefined : structuredClone(rows.slice(0, end + 1));
      if (prefix && verifyLedgerAtHead(prefix, head).ok)
        value = { rows: prefix, settled: end === rows.length - 1 };
    }
    this.cached = { key, ...(value ? { value } : {}) };
    return value;
  }

  /**
   * Record positions of the committed holds of this digest, oldest first. Undefined while the
   * record cannot be established or rows past the saved checkpoint exist: the engine's live
   * pending entry may then belong to a hold that is not yet on the record.
   */
  private holds(digest: string): number[] | undefined {
    const record = this.committed();
    if (!record?.settled) return undefined;
    return record.rows.filter(({ record: row }) => isHold(row, digest)).map(({ seq }) => seq);
  }

  /** The record position of the latest committed hold of this digest (see `holds`). */
  private occurrence(digest: string): number | undefined {
    return this.holds(digest)?.at(-1);
  }

  /** The one committed hold of this digest after `after`, or undefined when not exactly one. */
  private onlyHold(digest: string, after = 0): number | undefined {
    const holds = this.holds(digest)?.filter((seq) => seq > after);
    return holds?.length === 1 ? holds[0] : undefined;
  }

  /** Link to the current hold, or to the one that will be on record after `heldFrom`. */
  private linkTo(digest: string, heldFrom?: number): Link {
    const from = this.occurrence(digest);
    if (from !== undefined) return { digest, from };
    return heldFrom === undefined ? { digest } : { digest, heldFrom };
  }

  /**
   * Read the committed record for one hold of an approval request: rows after its
   * `approval-requested` row (`from`), up to the next hold of the same digest. The held action
   * counts as released only when a `message-out` row carries the approval binding for that
   * digest and that approval, and no later row says that this release was aborted. A `permit`
   * decision alone is never a release.
   */
  private evidence(digest: string, from: number): Evidence {
    const record = this.committed();
    if (!record?.settled) return { kind: "unsettled" };
    let approval: { id: unknown; decision: unknown; named?: true } | undefined;
    let asked: number | undefined;
    let refusal: string | undefined;
    let asksAgain = false;
    let next: number | undefined;
    const messages: string[] = [];
    const bindings = new Map<string, unknown>();
    for (const { seq, record: row } of record.rows) {
      if (seq <= from) continue;
      if (isHold(row, digest)) {
        if (approval?.named && asksAgain) {
          // One more of the named approvers or role holders has to agree. It is the same question.
          approval = undefined;
          asked = seq;
          continue;
        }
        next = seq;
        break;
      }
      if (
        (row.type === "approval" || row.type === "organisation-approval") &&
        row.actionDigest === digest
      ) {
        approval = {
          id: row.id,
          decision: row.decision,
          ...(row.type === "organisation-approval" && { named: true }),
        };
        refusal = undefined;
        asksAgain = false;
        messages.length = 0;
      } else if (!approval) continue;
      else if (row.type === "authorisation-decision" && row.actionDigest === digest) {
        asksAgain = row.outcome === "approval-required";
        refusal =
          row.outcome === "permit"
            ? undefined
            : typeof row.reason === "string" && reasons.has(row.reason)
              ? row.reason
              : "not-authorised";
      } else if (row.type === "approval-message-binding" && typeof row.id === "string")
        // The row of a sent invocation leaves its approval to this one, just before it.
        bindings.set(row.id, row.approvalBinding);
      else if (row.type === "message-out" && typeof row.id === "string") {
        const binding = row.approvalBinding ?? bindings.get(row.id);
        if (
          object(binding) &&
          binding.intentDigest === digest &&
          (binding.approval === approval.id ||
            (Array.isArray(binding.approvals) && binding.approvals.includes(approval.id)))
        )
          messages.push(row.id);
      } else if (row.type === "message-release-aborted" && messages.includes(String(row.id))) {
        // Its row was written, and then a last check stopped it: this message never left.
        messages.splice(0, messages.length, ...messages.filter((id) => id !== row.id));
        refusal =
          typeof row.reason === "string" && reasons.has(row.reason) ? row.reason : "not-authorised";
      }
    }
    if (!approval) return { kind: "no-approval", ...(asked !== undefined && { from: asked }) };
    if (approval.decision !== "approve") return { kind: "declined" };
    if (messages.length > 0) return { kind: "released", messages };
    if (next !== undefined)
      return {
        kind: "held-again",
        from: next,
        ...(refusal && !asksAgain ? { reason: refusal } : {}),
      };
    if (refusal) return { kind: "refused", reason: refusal };
    return { kind: "unreleased" };
  }

  /** True when the committed record holds the engine's approval row for these exact bytes. */
  private recorded(jws: string) {
    const proof = digestOf(jws);
    return (
      this.committed()?.rows.some(
        ({ record }) => record.type === "approval" && record.proofDigest === proof,
      ) ?? false
    );
  }

  private privateFile(directory: string, digest: string): string | undefined {
    if (!requestIdPattern.test(digest)) return undefined;
    try {
      return readOptional(join(directory, digest));
    } catch {
      return undefined;
    }
  }

  /**
   * The gate-signed request the adapter presents for the current hold of this digest, if any.
   * A copy signed for an earlier hold of the same digest is not the active request.
   */
  private presented(
    digest: string,
  ): { jws: string; hash: string; request: ApprovalRequest } | undefined {
    const jws = this.privateFile(this.presentedDir, digest);
    if (jws === undefined) return undefined;
    try {
      const request = checkRequest(compactPayload(jws), digest);
      if (request.occurrence !== this.occurrence(digest)) return undefined;
      return { jws, hash: requestHash(jws), request };
    } catch {
      return undefined;
    }
  }

  private activeRequest(digest: string) {
    return this.withheld.has(digest) ? undefined : this.presented(digest);
  }

  private async legacyPrompt(scope: RequestScope, occurrence: number, raw: string) {
    const sidecar = this.privateFile(join(this.options.stateDir, "gate-prompts"), scope.id);
    if (!sidecar) return;
    let legacy: unknown;
    try {
      if (canonicalCompact(raw)) {
        const {
          issuance,
          issuedAt,
          occurrence: from,
          ...request
        } = await verifyRequest(raw, scope.id, this.options.requestKey);
        if (from !== occurrence) return;
        legacy = request;
      } else {
        // An unsigned request can seed a new signed issuance only for an unambiguous hold.
        if (this.onlyHold(scope.id) !== occurrence) return;
        legacy = JSON.parse(raw);
      }
    } catch {
      return;
    }
    if (isDeepStrictEqual(legacy, { ...scope, text: sidecar })) return sidecar;
  }

  private removeShared(file: string, what: string, notices: ApprovalNotices, onSuccess?: string) {
    try {
      removeEntry(file);
      if (onSuccess) notices.push(`${what}: ${onSuccess}`);
    } catch {
      notices.condition(`${what}: could not be removed`);
    }
  }

  /**
   * Publish one gate-signed request per pending approval that has a gate prompt bound to its
   * digest. A pending approval without such a prompt is never published and so never answered:
   * it fails closed on its own (`approval-prompt-missing`) and the others proceed. Each request
   * names the hold it presents and a fresh issuance, and is signed again for a new hold, a new
   * prompt or a new payment binding. A request entry that differs from the signed request is
   * replaced, never followed or trusted.
   */
  private async publishApprovals(notices = new ApprovalNotices(), renewedDigest?: string) {
    const { runtime, approvals, prompts, requestKey } = this.options;
    try {
      for (const { actionDigest: digest, conversation, intent } of runtime.pendingApprovals()) {
        if (!requestIdPattern.test(digest)) continue;
        const name = `${digest}.request.json`;
        try {
          // A hold that is not yet on the committed record is not presented.
          const occurrence = this.occurrence(digest);
          if (occurrence === undefined) continue;
          const issuer = runtime.identity.party;
          const payment = runtime.paymentApprovalBinding(digest);
          const existing = readRequest(approvals, digest);
          const previous = this.presented(digest);
          if (!issuer) continue;
          const scope: RequestScope = {
            id: digest,
            actor: runtime.identity.actor,
            issuer,
            conversation,
            ...(payment ? { payment } : {}),
          };
          let text: string | undefined;
          if (intent.action !== "pay" || payment) {
            if (prompts) {
              text =
                prompts.get(digest) ??
                previous?.request.text ??
                this.privateFile(join(this.options.stateDir, "gate-prompts"), digest);
            } else {
              text = runtime.approvalPrompt(digest);
              const raw = existing.state === "present" ? existing.raw : previous?.jws;
              if (!text && raw !== undefined && existing.state !== "invalid") {
                const legacy = await this.legacyPrompt(scope, occurrence, raw);
                text = runtime.approvalPrompt(digest, () => legacy);
              }
            }
          }
          if (!text) {
            if (
              !prompts &&
              (existing.state !== "absent" || previous || this.withheld.has(digest))
            ) {
              this.withheld.add(digest);
              setRequestWithheld(approvals, digest, true);
            }
            continue;
          }
          const { issuance, issuedAt, occurrence: from, ...prior } = previous?.request ?? {};
          const presented = isDeepStrictEqual(prior, { ...scope, text }) ? previous : undefined;
          let jws = presented?.jws;
          if (!jws) {
            const request: ApprovalRequest = {
              ...scope,
              text,
              issuance: this.options.newIssuance?.() ?? `urn:uuid:${randomUUID()}`,
              issuedAt: (this.options.now?.() ?? new Date()).toISOString(),
              occurrence,
            };
            jws = await signCompact(requestKey, REQUEST_TYP, request);
            writeLocal(join(this.presentedDir, digest), jws);
          }
          if (existing.state !== "present" || existing.raw !== jws) {
            writeRequest(approvals, digest, jws, existing.state !== "absent");
            if (
              !presented &&
              existing.state === "present" &&
              this.issuedHere(existing.raw, digest)
            ) {
              if (digest !== renewedDigest)
                notices.push(
                  `${name}: replaced the request with one for the action's current hold`,
                );
            } else if (existing.state !== "absent")
              notices.push(
                `${name}: replaced an entry that did not match the gate's signed request`,
              );
          }
          if (!prompts) setRequestWithheld(approvals, digest, false);
          this.withheld.delete(digest);
        } catch {
          // Keep any previously signed request inactive until publication fully succeeds.
          this.withheld.add(digest);
          notices.condition(`${name}: the approval request could not be published`);
        }
      }
    } finally {
      prompts?.clear();
    }
  }

  /** Whether a folder entry is a request this gate signed for this digest (any hold). */
  private issuedHere(raw: string, digest: string) {
    try {
      return (
        checkRequest(compactPayload(raw), digest).actor === this.options.runtime.identity.actor
      );
    } catch {
      return false;
    }
  }

  private async accept(delivery: Delivery): Promise<StepResult> {
    const receipt = randomUUID();
    const step = await this.options.runtime.receive(delivery.input, {
      binding: delivery.binding,
      admissionReceipt: receipt,
    });
    const view = step.messageId ? this.options.receipts?.get(step.messageId) : undefined;
    this.options.receipts?.clear();
    if (step.admitted === true)
      writeLocal(join(this.admissions, receipt), view ? JSON.stringify(view) : "");
    return step;
  }

  /** Hand messages to the carriage. `messages` records progress even if the caller fails later. */
  private async dispatch(
    out: readonly OutboundMessage[],
    messages: string[] = [],
  ): Promise<Handoff> {
    const queue = [...out];
    let delivery: Handoff["delivery"] = "completed";
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (messages.length === 32) return { messages, delivery: "unresolved" };
      messages.push(message.id);
      // The engine keeps this work, and it goes once its receipt has arrived.
      if (waitsForReceipt(this.options.runtime)(message)) continue;
      this.retries.attempted(message.id);
      const opened = this.openExchange(message.id);
      try {
        const { runtime, carry } = this.options;
        // The engine does not see what such a carriage does. The message is taken from the ones to
        // send before the carriage gets it, so that no failure afterwards makes it go twice.
        const unseen = !carry.transmits && this.kept(message.id);
        if (unseen) {
          if (!this.mayGo(message.id)) {
            this.closeExchange(message.id, opened);
            continue;
          }
          await runtime.markHandedOff([message.id], { ...HOST, uncertain: true });
        }
        const replies = await carry(runtime, message);
        if (replies === "waiting" && !unseen) {
          // It goes as soon as its agreement is in effect, whatever pause came before.
          this.retries.forget(message.id);
          this.closeExchange(message.id, opened);
          continue;
        }
        // An earlier send can still have lost its reply, so its exchange stays as it was.
        if (replies === "duplicate") continue;
        // One message that did not get through does not hold back the others.
        if (replies === "not-sent" || replies === "waiting") {
          this.closeExchange(message.id, opened);
          delivery = "unresolved";
          continue;
        }
        if (replies === "uncertain") {
          delivery = "unresolved";
          continue;
        }
        const arrivedAtPeer = () =>
          runtime.markHandedOff([message.id], HOST).catch(() => {
            delivery = "unresolved";
          });
        // Whether the peer took our final answer to an acceptance shows only in its replies.
        const answer = !carry.transmits && message.kind !== "accept" && this.owed(message.id);
        // The replies count also when this cannot be saved now.
        if (unseen && !answer) await arrivedAtPeer();
        const answered = new Set<string>();
        let arrived = false;
        let refused = false;
        let declined = false;
        for (const reply of replies) {
          const step = await this.accept(reply);
          queue.push(...step.outbound);
          if (hasArrived(step)) arrived = true;
          else if (step.reason !== "no-structured-content") refused = true;
          if (step.kind && DECLINING_KINDS.has(step.kind)) declined = true;
          const parent = this.answers(step);
          if (parent) answered.add(parent);
        }
        if (refused && !arrived) delivery = "unresolved";
        if (answer && !refused && !declined) await arrivedAtPeer();
        // A peer that has nothing to say can answer with a result that holds no message. That ends
        // every exchange but that of an acceptance. An answer of ours asks for no reply, so it is
        // done whatever else came back.
        if (!refused && message.kind !== "accept" && (!arrived || ANSWERS.has(message.kind)))
          this.closeExchange(message.id, opened);
        // Every other exchange ends with the answer to its own message, whichever message that
        // answer came back for.
        for (const parent of answered) this.closeAnswered(parent);
      } catch {
        // While the engine keeps the message, nothing of its exchange has been lost.
        if (this.kept(message.id)) this.closeExchange(message.id, opened);
        return { messages, delivery: "unresolved" };
      }
    }
    return { messages, delivery };
  }

  /** The message of a proposal that this admitted message answers. */
  private answers(step: StepResult): string | undefined {
    const { messageId } = step;
    if (!hasArrived(step) || !messageId || this.owners.size === 0) return;
    const parent = this.options.runtime.answeredMessage(messageId);
    return parent !== undefined && this.owners.has(parent) ? parent : undefined;
  }

  private closeAnswered(message: string) {
    if (!this.owed(message)) this.closeExchange(message, this.owners.get(message));
  }

  /** An acceptance waits for its final answer, whatever other reply came first. */
  private owed(message: string) {
    const { runtime } = this.options;
    return (
      !!runtime.holdsForAgreement && runtime.owedCommitments().some(({ id }) => id === message)
    );
  }

  private kept(message: string) {
    const { runtime } = this.options;
    return !!runtime.holdsForAgreement && runtime.messageProgress(message).state === "kept";
  }

  /** Whether the engine still lists this message as one to send. */
  private mayGo(message: string) {
    const { runtime } = this.options;
    return (
      !runtime.principalControl().stopped &&
      runtime.agreementMessages().some(({ id, state }) => id === message && state === "due")
    );
  }

  /**
   * Note in its proposals that this message is about to be sent, and return those that did not
   * have the note yet. A message whose replies were all read is not noted again: a later repeat
   * takes nothing away from that.
   */
  private openExchange(message: string): string[] {
    const opened: string[] = [];
    for (const id of this.owners.get(message) ?? []) {
      const status = this.readStatus(id);
      if (!status || status.exchanging?.includes(message)) continue;
      if (this.options.runtime.messageProgress(message).state === "sent") continue;
      this.update(id, status, {
        ...status,
        exchanging: [...(status.exchanging ?? []), message],
      });
      opened.push(id);
    }
    return opened;
  }

  /** Every reply was read, or nothing was sent. */
  private closeExchange(message: string, proposals: Iterable<string> = []) {
    for (const id of proposals) {
      const status = this.readStatus(id);
      if (!status?.exchanging?.includes(message)) continue;
      this.update(id, status, {
        ...status,
        exchanging: status.exchanging.filter((other) => other !== message),
      });
    }
  }

  /** Save what a proposal follows, and leave the rest of its status as it is. */
  private update(id: string, status: Status, { members, exchanging }: Following) {
    const next: Status = { ...status };
    delete next.members;
    delete next.exchanging;
    if (members?.length) next.members = members;
    if (exchanging?.length) next.exchanging = exchanging;
    writeLocal(join(this.statuses, id), JSON.stringify(next));
    this.index(id, next);
  }

  /** At start-up: complete the agreement work that the last process left open. */
  private async recoverAgreements() {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return;
    // Tie the answers and the messages to their proposals before anything is sent.
    this.reconcile(this.pendingNotices);
    await this.dispatch(await this.retries.recover());
    await this.advanceAgreements();
  }

  /**
   * Send the messages whose agreement took effect, and bring the proposals that wait on them in
   * line. The engine keeps every such message through a restart, so nothing here depends on the
   * reply that settled the agreement. A try that fails is repeated after a growing pause, which
   * each message has for itself.
   */
  private async advanceAgreements() {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return;
    try {
      const released = await this.retries.release();
      if (released.outbound.length > 0 || released.pendingApproval) {
        await this.publishApprovals();
        await this.dispatch(released.outbound);
      }
    } catch (error) {
      // The peer needs a commitment that is owed, also when other messages cannot be released.
      // If that fails too, the next poll tries it again. The first error says what went wrong.
      await this.dispatchOwed().catch(() => undefined);
      throw error;
    }
    await this.dispatchOwed();
    // The stop is asked for again before each message, because it can come during a send.
    for (let next = this.retries.nextDue(); next; next = this.retries.nextDue())
      await this.dispatch([next]);
    this.retries.prune();
    if (this.following.size === 0) return;
    await this.publishApprovals();
    for (const id of [...this.following]) this.settle(id);
  }

  /** Receipts go before the work they allow: a peer without the receipt refuses that work. */
  private async dispatchOwed() {
    for (const { id } of this.retries.owed()) {
      // The reply to an earlier one can have settled this one.
      const next = this.retries.owed().find((message) => message.id === id);
      if (next) await this.dispatch([next]);
    }
  }

  /** Where a message stands now. A state that is final is kept. */
  private standing(member: Member): Member {
    if (member.state === "sent" || member.state === "stopped") return member;
    const progress = this.options.runtime.messageProgress(member.id);
    switch (progress.state) {
      case "kept":
        return { ...member, state: "open", ...(progress.released ? { released: true } : {}) };
      case "asked":
        return { ...member, state: "open", question: progress.actionDigest };
      case "sent":
      case "unconfirmed":
        return { ...member, state: progress.state, released: true };
      default:
        break;
    }
    // The engine's state has let it go. Its committed record can still tell. That the message was
    // open before says nothing about what became of it.
    const record = this.committed();
    let state: Member["state"] = member.state === "unconfirmed" ? "unconfirmed" : "lost";
    let reason: string | undefined;
    for (const { record: row } of record?.settled ? record.rows : []) {
      if (row.type === "transmission" && row.message === member.id)
        state = row.status === "sent" ? "sent" : "unconfirmed";
      else if (row.type === "message-out" && row.id === member.id) state = "unconfirmed";
      else if (row.type === "action-stopped" && row.subject === member.id)
        reason = String(row.reason);
      else if (
        row.type === "gate-decision" &&
        row.outcome === "stop" &&
        row.messageId === member.id
      )
        reason = String(row.reason);
    }
    if (state === "lost" && reason !== undefined)
      return {
        ...member,
        state: "stopped",
        reason: reasons.has(reason) ? reason : "not-authorised",
      };
    return { ...member, state, ...(state === "lost" ? {} : { released: true }) };
  }

  /**
   * Work out the outcome of a proposal from all of its messages, and save it at once with them.
   * `ended` names a question that was answered without a release, and why.
   */
  private settle(
    id: string,
    status = this.readStatus(id),
    ended?: { question: string; reason: string },
  ): Outcome | undefined {
    if (!status || status.link) return status?.result;
    // What the engine could not save yet can still be lost.
    if (status.exchanging?.includes(UNSAVED) && !this.committed()?.settled) return status.result;
    let members = (status.members ?? []).map((member) => this.standing(member));
    const { conversation } = status;
    const exchanging = (status.exchanging ?? []).filter((message) => message !== UNSAVED);
    const following = () => ({ members, exchanging });
    const asked = members.find(({ state, question }) => {
      return state === "open" && question !== undefined && this.isPending(question);
    });
    if (ended) {
      const { question, reason } = ended;
      const own = `question:${question}`;
      const saved = status.members ?? [];
      const known = saved.some((member) => member.question === question || member.id === own);
      const stopped = { state: "stopped", reason } as const;
      members = members.map((member, i) =>
        saved[i]?.question === question && saved[i].state !== "stopped"
          ? { ...member, ...stopped }
          : member,
      );
      if (!known) members.push({ id: own, ...stopped });
    }
    if (asked?.question) {
      const outcome = this.heldOutcome(id, [asked.question]);
      if (outcome)
        return this.saveStatus(
          conversation,
          outcome,
          this.linkTo(asked.question, status.heldFrom),
          undefined,
          undefined,
          following(),
        );
    }
    if (members.length === 0) return status.result;
    const all = (...states: Member["state"][]) =>
      members.every(({ state }) => states.includes(state));
    const open = members.some(({ state }) => state === "open");
    const released = members.filter((member) => member.released && member.state !== "lost");
    const stop = members.findLast(({ state }) => state === "stopped");
    let result: Outcome;
    if (released.length > 0)
      result = {
        id,
        outcome: "go",
        receipt: this.receipt(conversation, {
          messages: released.map((member) => member.id),
          delivery: open
            ? "waiting"
            : all("sent") && exchanging.length === 0
              ? "completed"
              : "unresolved",
        }),
      };
    else if (open) result = { id, outcome: "waiting", reason: "pending-agreement" };
    else if (stop && all("stopped"))
      result = { id, outcome: "stop", reason: stop.reason ?? "not-authorised" };
    else result = { id, outcome: "unknown", reason: "outcome-not-recorded" };
    const same =
      result.outcome === "go" &&
      status.result.outcome === "go" &&
      result.receipt.delivery === status.result.receipt.delivery &&
      isDeepStrictEqual(result.receipt.messages, status.result.receipt.messages);
    // The receipt names the record head of the moment when the outcome was reached.
    return this.saveStatus(
      conversation,
      same ? status.result : result,
      undefined,
      undefined,
      status.heldFrom,
      following(),
    );
  }

  /** A receipt names the committed record head; without one the delivery is unresolved. */
  private receipt(conversation: string, handoff: Handoff): Receipt {
    let head: LedgerHead | undefined;
    try {
      head = this.options.checkpoint();
    } catch {
      head = undefined;
    }
    return head && head.seq > 0
      ? { conversation, ...handoff, head: { seq: head.seq, hash: head.hash } }
      : {
          conversation,
          messages: handoff.messages,
          delivery: handoff.delivery === "waiting" ? "waiting" : "unresolved",
        };
  }

  /** A held proposal: asked when its own request is presented, else failed closed. */
  private heldOutcome(id: string, held: readonly string[]): Outcome | undefined {
    const pending = held.filter((digest) => this.isPending(digest));
    const presented = pending.find((digest) => this.activeRequest(digest));
    if (presented) return { id, outcome: "ask-principal", requestId: presented };
    const first = pending[0];
    if (first)
      return {
        id,
        outcome: "stop",
        reason: this.withheld.has(first) ? "approval-required" : "approval-prompt-missing",
      };
    return undefined;
  }

  private stopReason(step: StepResult | undefined) {
    return step?.reason && reasons.has(step.reason) ? step.reason : "not-authorised";
  }

  /** Save an outcome, linked to the current hold when it waits on one. */
  private save(conversation: string, result: Outcome, held: readonly string[], heldFrom?: number) {
    const digest =
      result.outcome === "ask-principal"
        ? result.requestId
        : result.outcome === "stop" &&
            (result.reason === "approval-prompt-missing" || result.reason === "approval-required")
          ? held.find((digest) => this.isPending(digest))
          : undefined;
    return this.saveStatus(
      conversation,
      result,
      digest ? this.linkTo(digest, heldFrom) : undefined,
    );
  }

  /** The outcome the committed record gives a proposal whose hold left the engine. */
  private recordOutcome(
    id: string,
    conversation: string,
    evidence: Exclude<Evidence, { kind: "held-again" | "unsettled" }>,
    fallback: Outcome,
    handoff: Handoff = { messages: [], delivery: "unresolved" },
  ): Outcome {
    switch (evidence.kind) {
      case "released":
        return {
          id,
          outcome: "go",
          receipt: this.receipt(conversation, {
            messages: handoff.messages.length > 0 ? handoff.messages : evidence.messages,
            delivery: handoff.delivery,
          }),
        };
      case "declined":
        return { id, outcome: "stop", reason: "approval-denied" };
      case "refused":
        return { id, outcome: "stop", reason: evidence.reason };
      default:
        return fallback;
    }
  }

  propose(operation: string, input: Record<string, unknown>): Promise<Outcome> {
    return this.serial(async () => {
      const outcome = await this.run(operation, input);
      try {
        await this.advanceAgreements();
      } catch {
        // The outcome is saved. The next poll goes on with the messages that wait.
        return outcome;
      }
      return this.readStatus(outcome.id)?.result ?? outcome;
    });
  }

  private async run(operation: string, input: Record<string, unknown>): Promise<Outcome> {
    const id = this.options.newProposalId?.() ?? `urn:uuid:${randomUUID()}`;
    const installed = this.options.operations.get(operation);
    if (!installed)
      return this.saveStatus(id, { id, outcome: "stop", reason: "operation-not-installed" });
    const before = new Set(this.pendingDigests());
    let heldFrom: number | undefined;
    try {
      heldFrom = this.options.checkpoint()?.seq;
    } catch {
      heldFrom = undefined;
    }
    const { runtime } = this.options;
    const holds = !!runtime.holdsForAgreement;
    const kept = new Set<string>();
    /** Made by this operation too, but its save failed. */
    const lingering = new Set<string>();
    this.saveStatus(
      id,
      { id, outcome: "unknown", reason: "interrupted" },
      undefined,
      [...before],
      heldFrom,
      {},
    );
    /** Everything this operation made: released, kept for its agreement, or held for a question. */
    const made = (step?: StepResult): string[] => {
      if (!holds) return [];
      const outbound = step?.outbound ?? [];
      // The engine keeps messages, and names the one it holds, only under version 0.2.
      const held = [
        ...(step && waitsForAgreement(step) ? [step.messageId] : []),
        ...kept,
        // The save of another turn can have taken these along already.
        ...lingering,
      ];
      const under02 = outbound.some(({ message }) =>
        runtime.holdsForAgreementUnder(message.configuration),
      );
      return held.length > 0 || under02 ? [...outbound.map(({ id }) => id), ...held] : [];
    };
    /** What the engine has not saved can be lost, so the outcome is open until it is. */
    const unsaved = (conversation?: string, step?: StepResult) => {
      if (!holds || this.committed()?.settled) return undefined;
      // The next save of any caller takes them along. They are followed from then on.
      const left = made(step);
      return this.saveStatus(
        conversation ?? this.conversationOf(left) ?? id,
        { id, outcome: "unknown", reason: "interrupted" },
        undefined,
        undefined,
        heldFrom,
        { members: this.withMembers([], left), exchanging: [UNSAVED] },
      );
    };
    let step: StepResult;
    try {
      step = await this.collect(
        kept,
        () =>
          installed(input, id, (prior) => {
            const status = this.readStatus(prior)?.result;
            return status?.outcome === "go" ? status.receipt.conversation : undefined;
          }),
        lingering,
      );
    } catch {
      const open = unsaved();
      if (open) return open;
      const left = made();
      if (left.length === 0) return this.failed(id, id, before, heldFrom);
      const following = { members: this.withMembers([], left), exchanging: [] };
      const conversation = this.conversationOf(left) ?? id;
      const interrupted: Status = {
        conversation,
        result: { id, outcome: "unknown", reason: "interrupted" },
        ...(heldFrom !== undefined ? { heldFrom } : {}),
        ...following,
      };
      return (
        (this.held(before).length === 0 ? this.settle(id, interrupted) : undefined) ??
        this.failed(id, conversation, before, heldFrom, undefined, following)
      );
    }
    const conversation = step.conversation ?? this.conversationOf(made(step)) ?? id;
    const open = unsaved(conversation, step);
    if (open) return open;
    const members = this.withMembers([], made(step)).map((member) => this.standing(member));
    // Persist the proposal-to-action association before any request is published.
    const questions = this.held(before, step);
    const first = questions[0];
    if (first)
      this.saveStatus(
        conversation,
        { id, outcome: "ask-principal", requestId: first },
        this.linkTo(first, heldFrom),
        undefined,
        undefined,
        { members },
      );
    else if (members.length > 0)
      this.saveStatus(
        conversation,
        { id, outcome: "unknown", reason: "interrupted" },
        undefined,
        undefined,
        heldFrom,
        { members },
      );
    const messages: string[] = [];
    try {
      await this.publishApprovals();
      const handoff = await this.dispatch(step.outbound, messages);
      await this.publishApprovals();
      if (members.length > 0) {
        // Only its own question counts here, not one that a reply led to.
        const own = this.heldOutcome(id, questions);
        if (own) return this.save(conversation, own, questions, heldFrom);
        const settled = this.settle(id);
        if (settled) return settled;
      }
      const held = this.held(before, step);
      const asked = this.heldOutcome(id, held);
      return this.save(
        conversation,
        asked ??
          (handoff.messages.length > 0
            ? { id, outcome: "go", receipt: this.receipt(conversation, handoff) }
            : { id, outcome: "stop", reason: this.stopReason(step) }),
        held,
        heldFrom,
      );
    } catch {
      if (members.length > 0) {
        const settled = this.settle(id);
        if (settled) return settled;
      }
      // Messages the gate released and handed on are never reported as stopped.
      if (messages.length === 0) return this.failed(id, conversation, before, heldFrom, step);
      return this.saveStatus(conversation, {
        id,
        outcome: "go",
        receipt: this.receipt(conversation, { messages, delivery: "unresolved" }),
      });
    }
  }

  /** Note, before the answer goes to the engine, which message this question holds. */
  private asks(id: string, message: string, question: string) {
    const status = this.readStatus(id);
    if (!status) return;
    this.update(id, status, {
      ...status,
      members: this.withMembers(status.members, [message]).map((member) =>
        member.id === message ? { ...member, question } : member,
      ),
    });
  }

  /**
   * Take the answered question off a proposal, and work out its outcome from its messages, in one
   * save. When the question held a known message, that message decides. Undefined when the proposal
   * has no message to follow.
   */
  private answered(
    id: string,
    question: string,
    evidence: Evidence,
    messages: readonly string[],
    otherwise: string,
    /** More may have been made than is known, for example because the process stopped. */
    interrupted = false,
  ): Outcome | undefined {
    const status = this.readStatus(id);
    if (!status || !(status.members || this.under02(status.conversation))) return undefined;
    const { link: _link, from: _from, ...unlinked } = status;
    const released = evidence.kind === "released" ? evidence.messages : [];
    const asked = (status.members ?? []).filter(
      (member) => member.question === question && member.state !== "stopped",
    );
    // What the approval led to in the same plan is the proposal's own too.
    const found = [...messages, ...(asked.length > 0 ? [] : released)];
    const members = this.withMembers(status.members, found);
    // The approval is on record, and nothing says which message it was for or where that stands.
    const unknown =
      interrupted && evidence.kind === "unreleased" && asked.length === 0 && found.length === 0;
    if (members.length === 0)
      return unknown
        ? this.saveStatus(status.conversation, { id, outcome: "unknown", reason: "interrupted" })
        : undefined;
    // The message went on after the answer, or it waits, also for another question.
    const goes =
      unknown ||
      (asked.length === 0 && found.length > 0) ||
      asked.some((member) => {
        const { state } = this.standing(member);
        return released.includes(member.id) || (state !== "stopped" && state !== "lost");
      });
    const reason =
      evidence.kind === "declined"
        ? "approval-denied"
        : evidence.kind === "refused"
          ? evidence.reason
          : otherwise;
    const exchanging =
      goes && interrupted
        ? [...new Set([...(status.exchanging ?? []), "interrupted"])]
        : status.exchanging;
    return this.settle(
      id,
      { ...unlinked, members, exchanging },
      goes ? undefined : { question, reason },
    );
  }

  /**
   * A proposal that failed inside the adapter. When the engine still holds an action this step
   * made, the principal can approve it later, so the status is unknown and follows that hold.
   */
  private failed(
    id: string,
    conversation: string,
    before: ReadonlySet<string>,
    heldFrom?: number,
    step?: StepResult,
    following?: Following,
  ): Outcome {
    const digest = this.held(before, step)[0];
    const hold = this.options.runtime
      .pendingApprovals()
      .find(({ actionDigest }) => actionDigest === digest);
    return hold
      ? this.saveStatus(
          hold.conversation,
          { id, outcome: "unknown", reason: "approval-outcome-unknown" },
          this.linkTo(hold.actionDigest, heldFrom),
          undefined,
          undefined,
          following,
        )
      : this.saveStatus(conversation, { id, outcome: "stop", reason: "adapter-error" });
  }

  status(id: string): Promise<Outcome> {
    return this.serial(async () => {
      await this.consumeAnswers("status");
      // A send without an answer can still turn out well after its time limit.
      if (this.options.runtime.holdsForAgreement) this.settle(id);
      return this.readStatus(id)?.result ?? { id, outcome: "stop", reason: "proposal-not-found" };
    });
  }

  receive(delivery: Delivery): Promise<void> {
    return this.serial(async () => {
      const step = await this.accept(delivery);
      const parent = this.answers(step);
      if (parent) this.closeAnswered(parent);
      await this.publishApprovals();
      await this.dispatch(step.outbound);
      await this.publishApprovals();
      await this.advanceAgreements();
    });
  }

  facts(incomingOnly: boolean) {
    return this.serial(async () => {
      const { runtime } = this.options;
      const confirmed = runtime.admittedFacts({
        isAdmittedReceipt: (id) =>
          /^[0-9a-f-]{36}$/.test(id) && readOptional(join(this.admissions, id)) !== undefined,
      });
      const local = incomingOnly
        ? []
        : runtime.admittedFacts().filter((fact) => !fact.admittingDelivery);
      const unique = new Map([...local, ...confirmed].map((fact) => [fact.id, fact]));
      const receipts = incomingOnly
        ? readdirSync(this.admissions).flatMap((receipt) => {
            if (!/^[0-9a-f-]{36}$/.test(receipt)) return [];
            const json = readOptional(join(this.admissions, receipt));
            return json ? [JSON.parse(json) as InboxReceipt] : [];
          })
        : [];
      return { items: [...[...unique.values()].map(projection), ...receipts] };
    });
  }

  /** Consume answers. Returns notices about approvals-folder entries and refused answers. */
  pollApprovals(): Promise<string[]> {
    return this.serial(() => this.consumeAnswers("poll"));
  }

  /**
   * Bring waiting statuses in line with the engine. A status whose hold is still pending is
   * asked when presented and `approval-prompt-missing` otherwise. A status whose hold left the
   * engine is settled from the committed record for that one hold: released (`go`), declined or
   * refused (`stop`), never approved (`approval-not-pending`), or followed to the next hold when
   * the approved action was held again. While the committed record cannot be established the
   * status is `unknown` and stays linked, so a later poll settles it. Requests, presented copies,
   * prompts, claims, answers and answer markers of digests that are neither pending nor awaited
   * are then retired.
   */
  private reconcile(notices: ApprovalNotices) {
    const pending = new Set(this.pendingDigests());
    for (const [id, link] of [...this.awaiting]) {
      const status = this.readStatus(id);
      if (!status || status.link !== link.digest || status.from !== link.from) {
        this.awaiting.delete(id);
        continue;
      }
      if (pending.has(link.digest)) {
        const current = this.occurrence(link.digest);
        // Holds cannot be told apart without a settled record: leave the status as saved.
        if (current === undefined) continue;
        // A status saved without a hold position adopts the current hold only when it is the
        // one hold of that digest on record since its operation started.
        let from = link.from ?? this.onlyHold(link.digest, link.heldFrom);
        if (from !== undefined && from !== current) {
          const evidence = this.evidence(link.digest, from);
          if (evidence.kind === "no-approval" && evidence.from === current) from = current;
        }
        if (from === current) {
          // Still this hold: it waits on the principal.
          const held = this.heldOutcome(id, [link.digest]);
          if (
            held &&
            (JSON.stringify(held) !== JSON.stringify(status.result) || current !== status.from)
          )
            this.saveStatus(status.conversation, held, { digest: link.digest, from });
          continue;
        }
        if (from === undefined) {
          notices.push(`${id}: its hold of ${link.digest} cannot be told apart from others`);
          this.saveStatus(status.conversation, {
            id,
            outcome: "unknown",
            reason: "approval-outcome-unknown",
          });
          continue;
        }
      }
      if (link.from === undefined) {
        this.saveStatus(status.conversation, {
          id,
          outcome: "unknown",
          reason: "approval-outcome-unknown",
        });
        continue;
      }
      const evidence = this.evidence(link.digest, link.from);
      if (evidence.kind === "unsettled") {
        const unknown: Outcome = { id, outcome: "unknown", reason: "approval-outcome-unknown" };
        if (JSON.stringify(unknown) !== JSON.stringify(status.result))
          this.saveStatus(status.conversation, unknown, link);
        continue;
      }
      const otherwise =
        evidence.kind === "held-again"
          ? (evidence.reason ?? "not-authorised")
          : evidence.kind === "unreleased"
            ? "not-authorised"
            : "approval-not-pending";
      if (this.answered(id, link.digest, evidence, [], otherwise, true)) continue;
      // A later hold is followed only on the live path, where the engine reports it as the
      // continuation of that submission. Here it cannot be proved, so the proposal stops.
      this.saveStatus(
        status.conversation,
        evidence.kind === "held-again"
          ? { id, outcome: "stop", reason: evidence.reason ?? "not-authorised" }
          : this.recordOutcome(
              id,
              status.conversation,
              evidence,
              evidence.kind === "unreleased"
                ? { id, outcome: "stop", reason: "not-authorised" }
                : { id, outcome: "stop", reason: "approval-not-pending" },
            ),
      );
    }
    this.sweep(pending, notices);
  }

  /** Retire everything kept for digests that are neither pending nor awaited. */
  private sweep(pending: ReadonlySet<string>, notices: ApprovalNotices) {
    const { approvals, stateDir } = this.options;
    const awaited = new Set([...this.awaiting.values()].map((link) => link.digest));
    const live = (digest: string) => pending.has(digest) || awaited.has(digest);
    // Nothing is removed while the record is unsettled: the engine's saved state may still be
    // waiting for an answer, and a restart that restores the hold needs its signed request.
    if (!this.committed()?.settled) return;
    for (const digest of this.withheld) {
      if (live(digest)) continue;
      try {
        setRequestWithheld(approvals, digest, false);
        this.withheld.delete(digest);
      } catch {
        notices.condition(`${digest}.withheld: could not be removed`);
      }
    }
    // A request or prompt that a claimed answer still names is kept with it.
    const claimed = new Set(claims(approvals).map(({ digest }) => digest));
    for (const digest of readdirSync(this.presentedDir)) {
      if (!requestIdPattern.test(digest) || live(digest) || claimed.has(digest)) continue;
      this.removeShared(requestPath(approvals, digest), `${digest}.request.json`, notices);
      removeOptional(join(this.presentedDir, digest));
      removeOptional(join(stateDir, "gate-prompts", digest));
    }
    const kept = new Set<string>();
    for (const { digest, claim } of claims(approvals)) {
      if (pending.has(digest)) continue;
      const read = readClaim(claim);
      const jws = read.state === "claimed" ? canonicalCompact(read.jws) : undefined;
      const name = jws ? sha256(jws) : undefined;
      if (jws && name && this.marker(name)?.state === "in-flight") {
        // An answer that went to the engine is removed only once the record holds it.
        if (!this.recorded(jws)) {
          kept.add(name);
          continue;
        }
        this.mark(name, digest, "submitted");
      }
      this.removeShared(claim, `${digest}.answer.jws`, notices);
    }
    for (const digest of answeredDigests(approvals)) {
      if (live(digest)) continue;
      this.removeShared(
        answerPath(approvals, digest),
        `${digest}.answer.jws`,
        notices,
        "removed an answer for an action that is not waiting",
      );
    }
    for (const name of readdirSync(this.answersDir)) {
      const marker = this.marker(name);
      if (!marker || (!live(marker.digest) && !kept.has(name)))
        removeOptional(join(this.answersDir, name));
    }
  }

  /** Read an answer marker. A marker from before states existed holds only the digest. */
  private marker(name: string): { digest: string; state: Marker } | undefined {
    if (!/^[0-9a-f]{64}$/.test(name)) return undefined;
    let raw: string | undefined;
    try {
      raw = readOptional(join(this.answersDir, name), 1024);
    } catch {
      return undefined;
    }
    if (raw === undefined) return undefined;
    if (requestIdPattern.test(raw)) return { digest: raw, state: "in-flight" };
    try {
      const value: unknown = JSON.parse(raw);
      if (
        object(value) &&
        typeof value.digest === "string" &&
        requestIdPattern.test(value.digest) &&
        (value.state === "in-flight" || value.state === "submitted")
      )
        return { digest: value.digest, state: value.state };
    } catch {
      return undefined;
    }
    return undefined;
  }

  private mark(name: string, digest: string, state: Marker) {
    writeLocal(join(this.answersDir, name), JSON.stringify({ digest, state }));
  }

  private async consumeAnswers(source: "status" | "poll"): Promise<string[]> {
    try {
      await this.collectAnswers(this.pendingNotices);
      await this.advanceAgreements();
      return source === "poll" ? this.pendingNotices.drain() : [];
    } finally {
      // Bound what survives a status check or failed poll, never a successful poll's own output.
      this.pendingNotices.trim();
    }
  }

  private async collectAnswers(notices: ApprovalNotices): Promise<void> {
    const { runtime, approvals } = this.options;
    await this.publishApprovals(notices);
    this.reconcile(notices);
    for (const { actionDigest: digest, conversation } of runtime.pendingApprovals()) {
      // Only an answer to a request this adapter presents for the current hold is submitted.
      // Claims a stopped process left behind are taken first, then the public answer.
      for (const { claim } of claims(approvals).filter((entry) => entry.digest === digest)) {
        if (!this.isPending(digest) || !this.activeRequest(digest)) break;
        await this.consume(digest, conversation, readClaim(claim), notices);
      }
      if (!this.isPending(digest) || !this.activeRequest(digest)) continue;
      await this.consume(digest, conversation, claimAnswer(approvals, digest), notices);
    }
  }

  private async consume(
    digest: string,
    conversation: string,
    claimed: ClaimedAnswer,
    notices: ApprovalNotices,
  ) {
    const { runtime, approvals } = this.options;
    const name = `${digest}.answer.jws`;
    if (claimed.state === "none") return;
    if (claimed.state === "unreadable") {
      this.removeShared(
        claimed.claim ?? answerPath(approvals, digest),
        name,
        notices,
        "removed an unreadable answer entry",
      );
      return;
    }
    const { claim } = claimed;
    const refuse = (why: string) => this.removeShared(claim, name, notices, why);
    const active = this.activeRequest(digest);
    const from = this.occurrence(digest);
    const jws = canonicalCompact(claimed.jws);
    if (!active || from === undefined)
      return refuse("removed an answer to a request not presented");
    if (!jws) return refuse("removed an answer that is not a compact JWS");
    if (answerDigest(jws) !== digest) return refuse("removed an answer that names another action");
    // The principal's signature covers the hash of the exact request it answers.
    if (answerBinding(jws) !== active.hash)
      return refuse("removed an answer to another issuance of the request");
    const markerName = sha256(jws);
    const marker = this.marker(markerName);
    if (marker?.state === "submitted")
      return refuse("removed an answer that was already submitted");
    if (marker?.state === "in-flight" && this.recorded(jws)) {
      // The engine recorded this answer before the process stopped; the record settles it.
      this.mark(markerName, digest, "submitted");
      this.removeShared(claim, name, notices);
      return;
    }
    const ids = [...this.awaiting]
      .filter(([, link]) => link.digest === digest && link.from === from)
      .map(([proposal]) => proposal);
    const before = new Set(this.pendingDigests());
    const kept = new Set<string>();
    const asked = runtime
      .pendingApprovals()
      .find(({ actionDigest }) => actionDigest === digest)?.message;
    if (asked) for (const id of ids) this.asks(id, asked, digest);
    // Marked before submission. It becomes `submitted` only once the engine definitively
    // refused the answer or its saved record holds the result, so no stop or failure loses it.
    this.mark(markerName, digest, "in-flight");
    let step: StepResult | undefined;
    try {
      step = await this.collect(kept, () => runtime.submitApproval(jws));
    } catch {
      step = undefined;
    }
    const uncertain = (why: string) => {
      // The claim and the in-flight marker stay: the next poll submits the answer again while
      // the same hold waits, or the saved record settles it.
      notices.condition(`${name}: ${why}; the answer is kept and retried`);
      for (const id of ids)
        this.saveStatus(
          conversation,
          { id, outcome: "unknown", reason: "approval-outcome-unknown" },
          { digest, from },
        );
    };
    if (!step) return uncertain("the submission failed");
    if (!this.committed()?.settled) return uncertain("the engine's record is not saved");
    if (this.isPending(digest) && this.occurrence(digest) === from) {
      // The engine returned with its state saved and the same hold still waiting: a refusal.
      this.mark(markerName, digest, "submitted");
      notices.push(
        `${name}: the engine did not accept the answer (${this.stopReason(step)}); answer again`,
      );
      this.removeShared(claim, name, notices);
      return;
    }
    this.mark(markerName, digest, "submitted");
    // The engine took the answer. The committed record for this hold decides the outcome.
    const evidence = this.evidence(digest, from);
    // A new hold is followed only when the engine reports it as this submission's own.
    const follow =
      evidence.kind === "held-again" &&
      evidence.reason === undefined &&
      step.pendingApproval?.actionDigest === digest;
    if (follow)
      notices.push(`${name}: the action was approved and held again; answer the new request`);
    const result = step;
    // Read before anything is sent, so that nothing a reply leads to is counted.
    const questions = runtime.pendingApprovals().filter((next) => !before.has(next.actionDigest));
    const waits = waitsForAgreement(result);
    const released = waits || evidence.kind === "released";
    const made = released
      ? [
          ...(waits ? [result.messageId] : []),
          ...kept,
          ...(evidence.kind === "released" ? result.outbound.map(({ id }) => id) : []),
        ]
      : [];
    const unnamed = released && questions.some(({ message }) => !message);
    const settle = (handoff: Handoff) => {
      const held = this.held(before, result);
      for (const id of ids) {
        if (evidence.kind === "unsettled") {
          this.saveStatus(
            conversation,
            { id, outcome: "unknown", reason: "approval-outcome-unknown" },
            { digest, from },
          );
          continue;
        }
        if (evidence.kind === "held-again") {
          const again = follow ? this.heldOutcome(id, [digest, ...held]) : undefined;
          if (again) this.save(conversation, again, [digest, ...held]);
          else if (follow)
            this.saveStatus(
              conversation,
              { id, outcome: "unknown", reason: "approval-outcome-unknown" },
              { digest, from: evidence.from },
            );
          else {
            const reason = evidence.reason ?? this.stopReason(result);
            if (!this.answered(id, digest, evidence, [], reason))
              this.saveStatus(conversation, { id, outcome: "stop", reason });
          }
          continue;
        }
        const own = evidence.kind === "declined" ? [] : made;
        const reason = this.stopReason(result);
        if (this.answered(id, digest, evidence, own, reason, unnamed)) continue;
        this.save(
          conversation,
          (evidence.kind === "released" ? this.heldOutcome(id, held) : undefined) ??
            this.recordOutcome(
              id,
              conversation,
              evidence,
              { id, outcome: "stop", reason: this.stopReason(result) },
              handoff,
            ),
          held,
        );
      }
    };
    // Save the outcome before any shared-folder cleanup or hand-off, so neither can lose it.
    settle({ messages: step.outbound.map((message) => message.id), delivery: "unresolved" });
    this.removeShared(claim, name, notices);
    if (!this.isPending(digest))
      this.removeShared(requestPath(approvals, digest), `${digest}.request.json`, notices);
    // Refusal notices and released messages are both handed on; the status is from evidence.
    await this.publishApprovals(notices, follow ? digest : undefined);
    const handoff = await this.dispatch(step.outbound);
    await this.publishApprovals(notices);
    settle(handoff);
  }
}
