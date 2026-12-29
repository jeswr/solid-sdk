// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80j)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { CORE_REASON_CODES, digestOf, type JsonObject } from "@jeswr/agent-reference";
import type { AdmittedFact } from "@jeswr/agent-reference/gates/common";
import { type SigningKey, signCompact } from "@jeswr/agent-reference/mechanisms/jws";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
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
/** Carry one message and return the replies, or `waiting` when its agreement is not in effect. */
export type Carriage = (
  runtime: AgentRuntime,
  out: OutboundMessage,
) => Promise<readonly Delivery[] | "waiting">;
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
  /** Messages of this proposal that the engine keeps until their agreement is in effect. */
  waits?: string[];
};
type Link = { digest: string; from?: number; heldFrom?: number };
/**
 * What the committed record says about one hold of an approval request after `from`.
 * `unsettled` means the committed record could not be established, or rows past the saved
 * checkpoint exist that the engine may still roll back.
 */
type Evidence =
  | { kind: "unsettled" }
  | { kind: "no-approval" }
  | { kind: "declined" }
  | { kind: "released"; messages: string[] }
  | { kind: "held-again"; from: number; reason?: string }
  | { kind: "refused"; reason: string }
  | { kind: "unreleased" };
type Committed = { rows: readonly LedgerEntry[]; settled: boolean };
type Marker = "in-flight" | "submitted";
type RequestScope = Omit<ApprovalRequest, "text" | "issuance" | "issuedAt" | "occurrence">;
/** The first and the longest pause between two tries of a message that waits. */
const retryDelay = { first: 30_000, longest: 3_600_000 };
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
  /** Proposals with messages that wait for their agreement. The engine keeps the messages. */
  private readonly waiting = new Set<string>();
  /** When a message that waits may be tried again, and the pause after that try. */
  private readonly tries = new Map<string, { next: number; delay: number }>();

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
      if (status.waits) this.waiting.add(id);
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
        if (held && from !== undefined)
          this.saveStatus(
            status.conversation,
            { id, outcome: "ask-principal", requestId: held },
            { digest: held, from },
          );
        else if (held) unknown(`the hold of ${held} it made cannot be told apart from others`);
        else this.saveStatus(status.conversation, status.result);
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
    waits: readonly string[] = result.outcome === "go" && result.receipt.delivery === "waiting"
      ? result.receipt.messages
      : [],
  ): Outcome {
    const status: Status = {
      conversation,
      result,
      ...(link ? { link: link.digest } : {}),
      ...(link?.from !== undefined ? { from: link.from } : {}),
      ...(heldBefore ? { heldBefore } : {}),
      ...(heldFrom !== undefined ? { heldFrom } : {}),
      ...(waits.length > 0 ? { waits: [...waits] } : {}),
    };
    writeLocal(join(this.statuses, result.id), JSON.stringify(status));
    if (link) this.awaiting.set(result.id, link);
    else this.awaiting.delete(result.id);
    if (waits.length > 0) this.waiting.add(result.id);
    else this.waiting.delete(result.id);
    return result;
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
   * digest and that approval, or when the message that the engine held with this question is
   * released after the approval. A message held only for its content gets no binding, so it is
   * recognised by its digest in the hold and in the gate's decision. A `permit` decision alone
   * is never a release.
   */
  private evidence(digest: string, from: number): Evidence {
    const record = this.committed();
    if (!record?.settled) return { kind: "unsettled" };
    let approval: { id: unknown; decision: unknown } | undefined;
    let refusal: string | undefined;
    let asksAgain = false;
    let next: number | undefined;
    const messages: string[] = [];
    let heldMessage: unknown;
    let holding = true;
    const out = new Set<string>();
    for (const { seq, record: row } of record.rows) {
      if (seq <= from) continue;
      if (isHold(row, digest)) {
        next = seq;
        break;
      }
      // The engine writes the held message right after its question.
      if (row.type === "message-held" && holding) heldMessage = row.digest;
      if (row.type === "message-held" || row.type === "approval-requested") holding = false;
      if (row.type === "approval" && row.actionDigest === digest) {
        approval = { id: row.id, decision: row.decision };
        refusal = undefined;
        asksAgain = false;
        messages.length = 0;
        out.clear();
      } else if (!approval) continue;
      else if (row.type === "gate-decision") {
        const message = String(row.messageId);
        if (
          row.outcome === "go" &&
          heldMessage !== undefined &&
          row.messageDigest === heldMessage &&
          out.has(message) &&
          !messages.includes(message)
        )
          messages.push(message);
      } else if (row.type === "authorisation-decision" && row.actionDigest === digest) {
        asksAgain = row.outcome === "approval-required";
        refusal =
          row.outcome === "permit"
            ? undefined
            : typeof row.reason === "string" && reasons.has(row.reason)
              ? row.reason
              : "not-authorised";
      } else if (row.type === "message-out" && typeof row.id === "string") {
        out.add(row.id);
        const binding = row.approvalBinding;
        if (
          object(binding) &&
          binding.intentDigest === digest &&
          (binding.approval === approval.id ||
            (Array.isArray(binding.approvals) && binding.approvals.includes(approval.id)))
        )
          messages.push(row.id);
      }
    }
    if (!approval) return { kind: "no-approval" };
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
    // One message whose sending is uncertain ends the hand-off. The ones that the engine still
    // keeps for their agreement are followed all the same.
    const unresolved = (): Handoff => ({
      messages,
      delivery: this.stillWaiting(messages) ? "waiting" : "unresolved",
    });
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (messages.length === 32) return unresolved();
      messages.push(message.id);
      try {
        const replies = await this.options.carry(this.options.runtime, message);
        if (replies === "waiting") {
          delivery = "waiting";
          continue;
        }
        for (const reply of replies) queue.push(...(await this.accept(reply)).outbound);
      } catch {
        return unresolved();
      }
    }
    return { messages, delivery };
  }

  /** Whether the engine still keeps one of these messages for its agreement. */
  private stillWaiting(messages: readonly string[]): boolean {
    const { runtime } = this.options;
    return (
      !!runtime.holdsForAgreement &&
      runtime.agreementMessages().some(({ id }) => messages.includes(id))
    );
  }

  /** The message that this approval released, if it waits for its agreement. */
  private approvedAndWaiting(digest: string): string | undefined {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return undefined;
    return runtime
      .agreementMessages()
      .find((message) => message.state !== "due" && message.approval === digest)?.id;
  }

  /** A proposal whose message the engine keeps. A question about it comes after `heldFrom`. */
  private saveWaiting(id: string, conversation: string, message: string, heldFrom?: number) {
    return this.saveStatus(
      conversation,
      { id, outcome: "waiting", reason: "pending-agreement" },
      undefined,
      undefined,
      heldFrom,
      [message],
    );
  }

  /** At start-up: complete the agreement work that the last process left open. */
  private async recoverAgreements() {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return;
    await this.dispatch((await runtime.recover()).outbound);
    await this.advanceAgreements();
  }

  /**
   * Send the messages whose agreement took effect, and bring the proposals that wait on them in
   * line. The engine keeps every such message through a restart, so nothing here depends on the
   * reply that settled the agreement. A try that fails is repeated after a growing pause.
   */
  private async advanceAgreements() {
    const { runtime } = this.options;
    if (!runtime.holdsForAgreement) return;
    const now = (this.options.now?.() ?? new Date()).getTime();
    const tried = new Set<string>();
    const take = (id: string) => {
      const last = this.tries.get(id);
      if (tried.has(id) || (last && now < last.next)) return false;
      const delay = last ? Math.min(last.delay * 2, retryDelay.longest) : retryDelay.first;
      this.tries.set(id, { next: now + delay, delay });
      tried.add(id);
      return true;
    };
    const retry = runtime
      .agreementMessages()
      .filter(({ state, id }) => state === "retry" && take(id));
    if (retry.length > 0) await this.dispatch((await runtime.recover()).outbound);
    for (;;) {
      // Read again each time: a reply can release more messages, or replace the agreement.
      const next = runtime
        .agreementMessages()
        .find((message) => message.state === "due" && take(message.id));
      if (next?.state !== "due") break;
      await this.dispatch([next.message]);
    }
    const kept = new Set(runtime.agreementMessages().map(({ id }) => id));
    for (const id of this.tries.keys()) if (!kept.has(id)) this.tries.delete(id);
    if (this.waiting.size === 0) return;
    await this.publishApprovals();
    this.settleWaiting(kept);
  }

  /** Give each waiting proposal the outcome that the engine and its committed record show. */
  private settleWaiting(kept: ReadonlySet<string>) {
    const held = this.options.runtime.pendingApprovals();
    const record = this.committed();
    for (const id of [...this.waiting]) {
      const status = this.readStatus(id);
      const waits = status?.waits;
      if (!status || !waits) {
        this.waiting.delete(id);
        continue;
      }
      if (waits.some((message) => kept.has(message))) continue;
      const { conversation } = status;
      const question = held.find(({ message }) => message && waits.includes(message));
      if (question) {
        const digest = question.actionDigest;
        const outcome = this.heldOutcome(id, [digest]);
        if (outcome) this.saveStatus(conversation, outcome, this.linkTo(digest, status.heldFrom));
        continue;
      }
      if (!record?.settled) continue;
      const sent = new Map<string, boolean>();
      let reason: string | undefined;
      for (const { record: row } of record.rows) {
        if (row.type === "message-out" && waits.includes(String(row.id)))
          sent.set(String(row.id), false);
        else if (row.type === "transmission" && sent.has(String(row.message)))
          sent.set(String(row.message), row.status === "sent");
        else if (row.type === "action-stopped" && waits.includes(String(row.subject)))
          reason = String(row.reason);
        else if (
          row.type === "gate-decision" &&
          row.outcome === "stop" &&
          waits.includes(String(row.messageId))
        )
          reason = String(row.reason);
      }
      const delivery =
        sent.size === waits.length && [...sent.values()].every(Boolean)
          ? "completed"
          : "unresolved";
      if (status.result.outcome === "go" || sent.size > 0)
        this.saveStatus(conversation, {
          id,
          outcome: "go",
          receipt: this.receipt(conversation, { messages: waits, delivery }),
        });
      else
        this.saveStatus(conversation, {
          id,
          outcome: "stop",
          reason: reason && reasons.has(reason) ? reason : "not-authorised",
        });
    }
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
    this.saveStatus(
      id,
      { id, outcome: "unknown", reason: "interrupted" },
      undefined,
      [...before],
      heldFrom,
    );
    let step: StepResult;
    try {
      step = await installed(input, id, (prior) => {
        const status = this.readStatus(prior)?.result;
        return status?.outcome === "go" ? status.receipt.conversation : undefined;
      });
    } catch {
      return this.failed(id, id, before, heldFrom);
    }
    const conversation = step.conversation ?? id;
    // Persist the proposal-to-action association before any request is published.
    const first = this.held(before, step)[0];
    if (first)
      this.saveStatus(
        conversation,
        { id, outcome: "ask-principal", requestId: first },
        this.linkTo(first, heldFrom),
      );
    const messages: string[] = [];
    try {
      await this.publishApprovals();
      const handoff = await this.dispatch(step.outbound, messages);
      await this.publishApprovals();
      const held = this.held(before, step);
      const asked = this.heldOutcome(id, held);
      if (!asked && messages.length === 0 && waitsForAgreement(step))
        return this.saveWaiting(id, conversation, step.messageId, heldFrom);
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
      // Messages the gate released and handed on are never reported as stopped.
      if (messages.length === 0) return this.failed(id, conversation, before, heldFrom, step);
      return this.saveStatus(conversation, {
        id,
        outcome: "go",
        receipt: this.receipt(conversation, { messages, delivery: "unresolved" }),
      });
    }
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
        )
      : this.saveStatus(conversation, { id, outcome: "stop", reason: "adapter-error" });
  }

  status(id: string): Promise<Outcome> {
    return this.serial(async () => {
      await this.consumeAnswers("status");
      return this.readStatus(id)?.result ?? { id, outcome: "stop", reason: "proposal-not-found" };
    });
  }

  receive(delivery: Delivery): Promise<void> {
    return this.serial(async () => {
      const step = await this.accept(delivery);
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
        const from = link.from ?? this.onlyHold(link.digest, link.heldFrom);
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
      const waits =
        evidence.kind === "refused" || evidence.kind === "unreleased"
          ? this.approvedAndWaiting(link.digest)
          : undefined;
      if (waits) {
        this.saveWaiting(id, status.conversation, waits, link.from);
        continue;
      }
      if (evidence.kind === "released" && this.stillWaiting(evidence.messages)) {
        // Released, and the engine still has to see it sent.
        const handoff: Handoff = { messages: evidence.messages, delivery: "waiting" };
        this.saveStatus(
          status.conversation,
          this.recordOutcome(id, status.conversation, evidence, status.result, handoff),
        );
        continue;
      }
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
    // Marked before submission. It becomes `submitted` only once the engine definitively
    // refused the answer or its saved record holds the result, so no stop or failure loses it.
    this.mark(markerName, digest, "in-flight");
    let step: StepResult | undefined;
    try {
      step = await runtime.submitApproval(jws);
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
          else
            this.saveStatus(conversation, {
              id,
              outcome: "stop",
              reason: evidence.reason ?? this.stopReason(result),
            });
          continue;
        }
        if (evidence.kind !== "released" && waitsForAgreement(result)) {
          this.saveWaiting(id, conversation, result.messageId, from);
          continue;
        }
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
    const released = step.outbound.map((message) => message.id);
    settle({
      messages: released,
      delivery: this.stillWaiting(released) ? "waiting" : "unresolved",
    });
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
