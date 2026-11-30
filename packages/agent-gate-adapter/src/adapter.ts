// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { CORE_REASON_CODES, type JsonObject } from "@jeswr/agent-reference";
import type { AdmittedFact } from "@jeswr/agent-reference/gates/common";
import { type SigningKey, signCompact } from "@jeswr/agent-reference/mechanisms/jws";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import type { LedgerEntry } from "@jeswr/agent-reference/store/ledger";
import type { TraceSink } from "@jeswr/agent-reference/trace/recorder";
import { createHash, randomUUID } from "crypto";
import { mkdirSync, readdirSync } from "fs";
import { join } from "path";
import {
  type ApprovalRequest,
  answerDigest,
  checkRequest,
  claimAnswer,
  compactPayload,
  REQUEST_TYP,
  readRequest,
  removeEntry,
  requestIdPattern,
  requestPath,
  writeRequest,
} from "./approvals.js";
import { readOptional, removeOptional, writeLocal } from "./files.js";

export interface Delivery {
  readonly input: unknown;
  readonly binding: string;
}
export type Carriage = (
  runtime: AgentRuntime,
  out: OutboundMessage,
) => Promise<readonly Delivery[]>;
export type Operation = (
  input: Record<string, unknown>,
  id: string,
  earlier: (id: string) => string | undefined,
) => Promise<StepResult>;
type Handoff = { messages: string[]; delivery: "completed" | "unresolved" };
/** `head` is absent only when the record head could not be read after a release. */
type Receipt = Handoff & { conversation: string; head?: { seq: number; hash: string } };
type Outcome = { id: string } & (
  | { outcome: "go"; receipt: Receipt }
  | { outcome: "ask-principal"; requestId: string }
  | { outcome: "stop"; reason: string }
  | { outcome: "unknown"; reason: string }
);
/**
 * A saved proposal status. `link` is the approval request this proposal's own step held, kept
 * while it waits on it. `heldBefore` is saved before the operation runs, so a restart can
 * attribute the actions that operation held (pending now minus pending before).
 */
type Status = { conversation: string; result: Outcome; link?: string; heldBefore?: string[] };
/** What the committed record says about an approval request after it left the engine. */
type Evidence =
  | { kind: "no-approval" }
  | { kind: "declined" }
  | { kind: "released" }
  | { kind: "refused"; reason: string }
  | { kind: "undecided" };
const proposalId = /^urn:uuid:[0-9a-f-]{36}$/;
const reasons = new Set<string>(CORE_REASON_CODES);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const promptFile = (directory: string, digest: string) => join(directory, "gate-prompts", digest);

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

export class Adapter {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly statuses: string;
  private readonly admissions: string;
  /** Gate-signed requests the adapter presented, kept outside the shared folder. */
  private readonly presentedDir: string;
  /** Digests of every answer the adapter submitted, so none is ever submitted twice. */
  private readonly answersDir: string;
  /** Proposal id to the approval request its own step held, while it waits on it. */
  private readonly awaiting = new Map<string, string>();

  constructor(
    private readonly options: {
      runtime: AgentRuntime;
      stateDir: string;
      approvals: string;
      prompts: Map<string, string>;
      operations: ReadonlyMap<string, Operation>;
      carry: Carriage;
      /** The gate's key, which signs every request it presents to the principal. */
      requestKey: SigningKey;
      /** The runtime's evidence ledger, read to reconcile approvals by digest. */
      ledger: { entries(): readonly LedgerEntry[] };
      receipts?: Map<string, InboxReceipt>;
      newProposalId?: () => string;
    },
  ) {
    this.statuses = join(options.stateDir, "proposals");
    this.admissions = join(options.stateDir, "admissions");
    this.presentedDir = join(options.stateDir, "presented");
    this.answersDir = join(options.stateDir, "answers");
    for (const dir of [this.statuses, this.admissions, this.presentedDir, this.answersDir])
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    const pending = this.pendingDigests();
    for (const id of readdirSync(this.statuses)) {
      const status = this.readStatus(id);
      if (!status) continue;
      if (status.heldBefore) {
        // The process stopped while this proposal ran: attribute what its step held.
        const before = new Set(status.heldBefore);
        const held = pending.find((digest) => !before.has(digest));
        if (held)
          this.saveStatus(
            status.conversation,
            { id, outcome: "ask-principal", requestId: held },
            held,
          );
        else this.saveStatus(status.conversation, status.result);
      } else if (status.link) this.awaiting.set(id, status.link);
    }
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
    link?: string,
    heldBefore?: string[],
  ): Outcome {
    const status: Status = {
      conversation,
      result,
      ...(link ? { link } : {}),
      ...(heldBefore ? { heldBefore } : {}),
    };
    writeLocal(join(this.statuses, result.id), JSON.stringify(status));
    if (link) this.awaiting.set(result.id, link);
    else this.awaiting.delete(result.id);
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

  private privateFile(directory: string, digest: string): string | undefined {
    if (!requestIdPattern.test(digest)) return undefined;
    try {
      return readOptional(join(directory, digest));
    } catch {
      return undefined;
    }
  }

  /** The gate-signed request the adapter presented for this digest, if any. */
  private presented(digest: string): { jws: string; request: ApprovalRequest } | undefined {
    const jws = this.privateFile(this.presentedDir, digest);
    if (jws === undefined) return undefined;
    try {
      return { jws, request: checkRequest(compactPayload(jws), digest) };
    } catch {
      return undefined;
    }
  }

  private removeShared(file: string, what: string, notices: string[]) {
    try {
      removeEntry(file);
    } catch {
      notices.push(`${what}: could not be removed`);
    }
  }

  /**
   * Publish one gate-signed request per pending approval that has a gate prompt bound to its
   * digest. A pending approval without such a prompt is never published and so never answered:
   * it fails closed on its own (`approval-prompt-missing`) and the others proceed. A request
   * entry that differs from the signed request is replaced, never followed or trusted.
   */
  private async publishApprovals(notices: string[] = []) {
    const { runtime, approvals, prompts, requestKey } = this.options;
    try {
      for (const { actionDigest: digest, conversation } of runtime.pendingApprovals()) {
        if (!requestIdPattern.test(digest)) continue;
        const name = `${digest}.request.json`;
        try {
          const payment = runtime.paymentApprovalBinding(digest);
          const fresh = prompts.get(digest);
          let presented = this.presented(digest);
          // A re-held action with a new prompt or payment binding gets a new request.
          if (
            presented &&
            ((fresh !== undefined && fresh !== presented.request.text) ||
              JSON.stringify(presented.request.payment) !== JSON.stringify(payment))
          )
            presented = undefined;
          let jws = presented?.jws;
          if (!jws) {
            const text =
              fresh ?? this.privateFile(join(this.options.stateDir, "gate-prompts"), digest);
            const issuer = runtime.identity.party;
            if (!text || !issuer) continue;
            const request: ApprovalRequest = {
              id: digest,
              actor: runtime.identity.actor,
              issuer,
              conversation,
              text,
              ...(payment ? { payment } : {}),
            };
            jws = await signCompact(requestKey, REQUEST_TYP, request);
            writeLocal(join(this.presentedDir, digest), jws);
          }
          const existing = readRequest(approvals, digest);
          if (existing.state === "present" && existing.raw === jws) continue;
          if (existing.state !== "absent") {
            removeEntry(requestPath(approvals, digest));
            notices.push(`${name}: replaced an entry that did not match the gate's signed request`);
          }
          writeRequest(approvals, digest, jws);
        } catch {
          notices.push(`${name}: the approval request could not be published`);
        }
      }
    } finally {
      prompts.clear();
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
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (messages.length === 32) return { messages, delivery: "unresolved" };
      messages.push(message.id);
      try {
        const replies = await this.options.carry(this.options.runtime, message);
        for (const reply of replies) queue.push(...(await this.accept(reply)).outbound);
      } catch {
        return { messages, delivery: "unresolved" };
      }
    }
    return { messages, delivery: "completed" };
  }

  private headSeq(): number {
    try {
      return this.options.runtime.recordHead().seq;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  private receipt(conversation: string, handoff: Handoff): Receipt {
    try {
      return { conversation, ...handoff, head: this.options.runtime.recordHead() };
    } catch {
      return { conversation, messages: handoff.messages, delivery: "unresolved" };
    }
  }

  /**
   * Read the committed record for an approval request after `since`: the last owner approval
   * recorded for the digest, then the last authorisation decision for that exact digest after
   * it. Only a `permit` decision is evidence that the held action itself was released.
   */
  private evidence(digest: string, since = 0): Evidence {
    const through = this.headSeq();
    let approval: unknown;
    let decision: { outcome: unknown; reason: unknown } | undefined;
    for (const { seq, record } of this.options.ledger.entries()) {
      if (seq <= since || seq > through || record.actionDigest !== digest) continue;
      if (record.type === "approval") {
        approval = record.decision;
        decision = undefined;
      } else if (record.type === "authorisation-decision" && approval !== undefined)
        decision = { outcome: record.outcome, reason: record.reason };
    }
    if (approval === undefined) return { kind: "no-approval" };
    if (approval === "deny") return { kind: "declined" };
    if (decision?.outcome === "permit") return { kind: "released" };
    if (decision)
      return {
        kind: "refused",
        reason:
          typeof decision.reason === "string" && reasons.has(decision.reason)
            ? decision.reason
            : "not-authorised",
      };
    return { kind: "undecided" };
  }

  /** A held proposal: asked when its own request is presented, else failed closed. */
  private heldOutcome(id: string, held: readonly string[]): Outcome | undefined {
    const pending = held.filter((digest) => this.isPending(digest));
    const presented = pending.find((digest) => this.presented(digest));
    if (presented) return { id, outcome: "ask-principal", requestId: presented };
    if (pending.length > 0) return { id, outcome: "stop", reason: "approval-prompt-missing" };
    return undefined;
  }

  private stopReason(step: StepResult | undefined) {
    return step?.reason && reasons.has(step.reason) ? step.reason : "not-authorised";
  }

  private save(conversation: string, result: Outcome, held: readonly string[]) {
    const link =
      result.outcome === "ask-principal"
        ? result.requestId
        : result.outcome === "stop" && result.reason === "approval-prompt-missing"
          ? held.find((digest) => this.isPending(digest))
          : undefined;
    return this.saveStatus(conversation, result, link);
  }

  propose(operation: string, input: Record<string, unknown>): Promise<Outcome> {
    return this.serial(async () => {
      const id = this.options.newProposalId?.() ?? `urn:uuid:${randomUUID()}`;
      const installed = this.options.operations.get(operation);
      if (!installed)
        return this.saveStatus(id, { id, outcome: "stop", reason: "operation-not-installed" });
      const before = new Set(this.pendingDigests());
      this.saveStatus(id, { id, outcome: "unknown", reason: "interrupted" }, undefined, [
        ...before,
      ]);
      let step: StepResult;
      try {
        step = await installed(input, id, (prior) => {
          const status = this.readStatus(prior)?.result;
          return status?.outcome === "go" ? status.receipt.conversation : undefined;
        });
      } catch {
        return this.saveStatus(id, { id, outcome: "stop", reason: "adapter-error" });
      }
      const conversation = step.conversation ?? id;
      // Persist the proposal-to-action association before any request is published.
      const first = this.held(before, step)[0];
      if (first)
        this.saveStatus(conversation, { id, outcome: "ask-principal", requestId: first }, first);
      const messages: string[] = [];
      try {
        await this.publishApprovals();
        const handoff = await this.dispatch(step.outbound, messages);
        await this.publishApprovals();
        const held = this.held(before, step);
        return this.save(
          conversation,
          this.heldOutcome(id, held) ??
            (handoff.messages.length > 0
              ? { id, outcome: "go", receipt: this.receipt(conversation, handoff) }
              : { id, outcome: "stop", reason: this.stopReason(step) }),
          held,
        );
      } catch {
        // Messages the gate released and handed on are never reported as stopped.
        return this.saveStatus(
          conversation,
          messages.length > 0
            ? {
                id,
                outcome: "go",
                receipt: this.receipt(conversation, { messages, delivery: "unresolved" }),
              }
            : { id, outcome: "stop", reason: "adapter-error" },
        );
      }
    });
  }

  status(id: string): Promise<Outcome> {
    return this.serial(async () => {
      await this.consumeAnswers();
      return this.readStatus(id)?.result ?? { id, outcome: "stop", reason: "proposal-not-found" };
    });
  }

  receive(delivery: Delivery): Promise<void> {
    return this.serial(async () => {
      const step = await this.accept(delivery);
      await this.publishApprovals();
      await this.dispatch(step.outbound);
      await this.publishApprovals();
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
    return this.serial(() => this.consumeAnswers());
  }

  /**
   * Bring waiting statuses in line with the engine. A status whose request is still pending is
   * asked when presented and `approval-prompt-missing` otherwise. A status whose request left
   * the engine is settled from the committed record for that digest: released (`go`), declined
   * or refused (`stop`), never approved (`approval-not-pending`), or `unknown` when the record
   * cannot decide. Requests, presented copies and prompts of settled digests are then retired.
   */
  private reconcile(notices: string[]) {
    const pending = new Set(this.pendingDigests());
    for (const [id, link] of [...this.awaiting]) {
      const status = this.readStatus(id);
      if (!status || status.link !== link) {
        this.awaiting.delete(id);
        continue;
      }
      if (pending.has(link)) {
        const held = this.heldOutcome(id, [link]);
        if (held && JSON.stringify(held) !== JSON.stringify(status.result))
          this.save(status.conversation, held, [link]);
        continue;
      }
      const evidence = this.evidence(link);
      this.saveStatus(
        status.conversation,
        evidence.kind === "released"
          ? {
              id,
              outcome: "go",
              receipt: this.receipt(status.conversation, { messages: [], delivery: "unresolved" }),
            }
          : evidence.kind === "declined"
            ? { id, outcome: "stop", reason: "approval-denied" }
            : evidence.kind === "refused"
              ? { id, outcome: "stop", reason: evidence.reason }
              : evidence.kind === "no-approval"
                ? { id, outcome: "stop", reason: "approval-not-pending" }
                : { id, outcome: "unknown", reason: "approval-outcome-unknown" },
      );
    }
    const awaited = new Set(this.awaiting.values());
    for (const digest of readdirSync(this.presentedDir)) {
      if (!requestIdPattern.test(digest) || pending.has(digest) || awaited.has(digest)) continue;
      this.removeShared(
        requestPath(this.options.approvals, digest),
        `${digest}.request.json`,
        notices,
      );
      removeOptional(join(this.presentedDir, digest));
      removeOptional(join(this.options.stateDir, "gate-prompts", digest));
    }
  }

  private async consumeAnswers(): Promise<string[]> {
    const notices: string[] = [];
    const { runtime, approvals } = this.options;
    await this.publishApprovals(notices);
    this.reconcile(notices);
    for (const { actionDigest: digest, conversation } of runtime.pendingApprovals()) {
      // Only an answer to a request this adapter presented is ever submitted.
      if (!this.isPending(digest) || !this.presented(digest)) continue;
      const name = `${digest}.answer.jws`;
      const claimed = claimAnswer(approvals, digest);
      if (claimed.state === "none") continue;
      if (claimed.state === "unreadable") {
        notices.push(`${name}: removed an unreadable answer entry`);
        this.removeShared(claimed.claim ?? join(approvals, name), name, notices);
        continue;
      }
      const { jws, claim } = claimed;
      if (answerDigest(jws) !== digest) {
        notices.push(`${name}: removed an answer that names another action`);
        this.removeShared(claim, name, notices);
        continue;
      }
      const used = join(this.answersDir, sha256(jws));
      if (readOptional(used) !== undefined) {
        notices.push(`${name}: removed an answer that was already submitted`);
        this.removeShared(claim, name, notices);
        continue;
      }
      // Recorded before submission, so this answer is never submitted twice.
      writeLocal(used, digest);
      const ids = [...this.awaiting]
        .filter(([, link]) => link === digest)
        .map(([proposal]) => proposal);
      const before = new Set(this.pendingDigests());
      const since = this.headSeq() === Number.POSITIVE_INFINITY ? 0 : this.headSeq();
      let step: StepResult | undefined;
      try {
        step = await runtime.submitApproval(jws);
      } catch {
        step = undefined;
      }
      if (this.isPending(digest)) {
        notices.push(
          `${name}: the engine did not accept the answer (${step ? this.stopReason(step) : "error"}); answer again`,
        );
        this.removeShared(claim, name, notices);
        continue;
      }
      // The engine consumed the answer. Its committed record decides the outcome.
      const evidence = this.evidence(digest, since);
      const settle = (handoff: Handoff) => {
        const held = this.held(before, step);
        for (const id of ids)
          this.save(
            conversation,
            evidence.kind === "released"
              ? (this.heldOutcome(id, held) ?? {
                  id,
                  outcome: "go",
                  receipt: this.receipt(conversation, handoff),
                })
              : evidence.kind === "declined"
                ? { id, outcome: "stop", reason: "approval-denied" }
                : evidence.kind === "refused"
                  ? { id, outcome: "stop", reason: evidence.reason }
                  : step
                    ? { id, outcome: "stop", reason: this.stopReason(step) }
                    : { id, outcome: "unknown", reason: "approval-outcome-unknown" },
            held,
          );
      };
      // Save the outcome before any shared-folder cleanup or hand-off, so neither can lose it.
      settle({
        messages: step?.outbound.map((message) => message.id) ?? [],
        delivery: "unresolved",
      });
      this.removeShared(claim, name, notices);
      this.removeShared(requestPath(approvals, digest), `${digest}.request.json`, notices);
      if (!step) continue;
      // Refusal notices and released messages are both handed on; the status is from evidence.
      await this.publishApprovals(notices);
      const handoff = await this.dispatch(step.outbound);
      await this.publishApprovals(notices);
      settle(handoff);
    }
    return notices;
  }
}
