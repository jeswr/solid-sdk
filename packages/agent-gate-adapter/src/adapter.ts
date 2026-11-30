// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { CORE_REASON_CODES, type JsonObject } from "@jeswr/agent-reference";
import type { AdmittedFact } from "@jeswr/agent-reference/gates/common";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import type { TraceSink } from "@jeswr/agent-reference/trace/recorder";
import { randomUUID } from "crypto";
import { mkdirSync, readdirSync } from "fs";
import { join } from "path";
import {
  type ApprovalRequest,
  answerDeclines,
  answerDigest,
  inspectRequest,
  parseRequest,
  readAnswer,
  removeAnswer,
  removeRequest,
  requestIdPattern,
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
);
type Status = { conversation: string; result: Outcome };
const proposalId = /^urn:uuid:[0-9a-f-]{36}$/;
const reasons = new Set<string>(CORE_REASON_CODES);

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
  /** Requests the adapter itself built from a gate prompt, kept outside the shared folder. */
  private readonly presentedDir: string;
  /** Markers written before an answer is submitted, to recognise an interrupted release. */
  private readonly consumingDir: string;
  /** Proposal id to the approval request its saved status waits on. */
  private readonly awaiting = new Map<string, string>();

  constructor(
    private readonly options: {
      runtime: AgentRuntime;
      stateDir: string;
      approvals: string;
      prompts: Map<string, string>;
      operations: ReadonlyMap<string, Operation>;
      carry: Carriage;
      receipts?: Map<string, InboxReceipt>;
      newProposalId?: () => string;
    },
  ) {
    this.statuses = join(options.stateDir, "proposals");
    this.admissions = join(options.stateDir, "admissions");
    this.presentedDir = join(options.stateDir, "presented");
    this.consumingDir = join(options.stateDir, "consuming");
    for (const dir of [this.statuses, this.admissions, this.presentedDir, this.consumingDir])
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const id of readdirSync(this.statuses)) {
      const result = this.readStatus(id)?.result;
      if (result?.outcome === "ask-principal") this.awaiting.set(id, result.requestId);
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

  private saveStatus(conversation: string, result: Outcome): Outcome {
    writeLocal(join(this.statuses, result.id), JSON.stringify({ conversation, result }));
    if (result.outcome === "ask-principal") this.awaiting.set(result.id, result.requestId);
    else this.awaiting.delete(result.id);
    return result;
  }

  private isPending(digest: string) {
    return this.options.runtime
      .pendingApprovals()
      .some((pending) => pending.actionDigest === digest);
  }

  private privateFile(directory: string, digest: string): string | undefined {
    if (!requestIdPattern.test(digest)) return undefined;
    try {
      return readOptional(join(directory, digest));
    } catch {
      return undefined;
    }
  }

  /** The request the adapter built for this digest, if it ever presented one. */
  private presented(digest: string): ApprovalRequest | undefined {
    const raw = this.privateFile(this.presentedDir, digest);
    if (raw === undefined) return undefined;
    try {
      return parseRequest(raw, digest);
    } catch {
      return undefined;
    }
  }

  /**
   * Publish one request per pending approval that has a gate prompt bound to its digest. A
   * pending approval without such a prompt is never published and so never answered: it fails
   * closed on its own (`approval-prompt-missing`) and the others proceed. A request entry that
   * does not match the gate's request is replaced, never followed or read as the request.
   */
  private publishApprovals(notices: string[] = []) {
    const { runtime, approvals, prompts } = this.options;
    try {
      for (const { actionDigest: digest, conversation } of runtime.pendingApprovals()) {
        if (!requestIdPattern.test(digest)) continue;
        try {
          let request = this.presented(digest);
          if (!request) {
            const text =
              prompts.get(digest) ??
              this.privateFile(join(this.options.stateDir, "gate-prompts"), digest);
            const issuer = runtime.identity.party;
            if (!text || !issuer) continue;
            const payment = runtime.paymentApprovalBinding(digest);
            request = {
              id: digest,
              actor: runtime.identity.actor,
              issuer,
              conversation,
              text,
              ...(payment ? { payment } : {}),
            };
            writeLocal(join(this.presentedDir, digest), JSON.stringify(request));
          }
          const existing = inspectRequest(approvals, digest);
          if (
            existing.state === "valid" &&
            JSON.stringify(existing.request) === JSON.stringify(request)
          )
            continue;
          if (existing.state !== "absent") {
            removeRequest(approvals, digest);
            notices.push(
              `${digest}.request.json: replaced an entry that did not match the gate's request`,
            );
          }
          writeRequest(approvals, request);
        } catch {
          notices.push(`${digest}.request.json: the approval request could not be published`);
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

  private receipt(conversation: string, handoff: Handoff): Receipt {
    try {
      return { conversation, ...handoff, head: this.options.runtime.recordHead() };
    } catch {
      return { conversation, messages: handoff.messages, delivery: "unresolved" };
    }
  }

  private outcome(id: string, conversation: string, step: StepResult, handoff: Handoff): Outcome {
    const pending = this.options.runtime
      .pendingApprovals()
      .filter((request) => request.conversation === conversation);
    const presented = pending.find((request) => this.presented(request.actionDigest));
    if (presented) return { id, outcome: "ask-principal", requestId: presented.actionDigest };
    if (handoff.messages.length > 0)
      return { id, outcome: "go", receipt: this.receipt(conversation, handoff) };
    if (pending.length > 0) return { id, outcome: "stop", reason: "approval-prompt-missing" };
    const reason = step.reason && reasons.has(step.reason) ? step.reason : "not-authorised";
    return { id, outcome: "stop", reason };
  }

  propose(operation: string, input: Record<string, unknown>): Promise<Outcome> {
    return this.serial(async () => {
      const id = this.options.newProposalId?.() ?? `urn:uuid:${randomUUID()}`;
      const installed = this.options.operations.get(operation);
      if (!installed)
        return this.saveStatus(id, { id, outcome: "stop", reason: "operation-not-installed" });
      this.saveStatus(id, { id, outcome: "stop", reason: "interrupted" });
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
      const messages: string[] = [];
      try {
        this.publishApprovals();
        const handoff = await this.dispatch(step.outbound, messages);
        this.publishApprovals();
        return this.saveStatus(conversation, this.outcome(id, conversation, step, handoff));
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
      this.publishApprovals();
      await this.dispatch(step.outbound);
      this.publishApprovals();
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

  /** Consume answers. Returns notices about approvals-folder entries that were skipped. */
  pollApprovals(): Promise<string[]> {
    return this.serial(() => this.consumeAnswers());
  }

  /**
   * A saved status that waits on a request the engine no longer holds, and whose outcome the
   * adapter did not record, ends as `interrupted` (an answer was being submitted when the
   * process stopped) or `approval-not-pending` (expired, closed or stopped in the engine).
   */
  private reconcile() {
    const pending = new Set(this.options.runtime.pendingApprovals().map((p) => p.actionDigest));
    for (const [id, requestId] of [...this.awaiting]) {
      if (pending.has(requestId)) continue;
      const status = this.readStatus(id);
      if (status?.result.outcome !== "ask-principal") {
        this.awaiting.delete(id);
        continue;
      }
      const interrupted = this.privateFile(this.consumingDir, requestId) !== undefined;
      this.saveStatus(status.conversation, {
        id,
        outcome: "stop",
        reason: interrupted ? "interrupted" : "approval-not-pending",
      });
    }
    for (const marker of readdirSync(this.consumingDir))
      if (requestIdPattern.test(marker) && !pending.has(marker))
        removeOptional(join(this.consumingDir, marker));
  }

  private async consumeAnswers(): Promise<string[]> {
    const notices: string[] = [];
    const { runtime, approvals } = this.options;
    this.publishApprovals(notices);
    this.reconcile();
    for (const { actionDigest: digest, conversation } of runtime.pendingApprovals()) {
      // Only an answer to a request this adapter presented is ever submitted.
      if (!this.isPending(digest) || !this.presented(digest)) continue;
      let answer: string | undefined;
      try {
        answer = readAnswer(approvals, digest);
      } catch {
        notices.push(`${digest}.answer.jws: skipped an unreadable answer entry`);
        continue;
      }
      if (answer === undefined) continue;
      if (answerDigest(answer) !== digest) {
        removeAnswer(approvals, digest);
        notices.push(`${digest}.answer.jws: removed an answer that names another action`);
        continue;
      }
      const ids = [...this.awaiting]
        .filter(([, requestId]) => requestId === digest)
        .map(([proposal]) => proposal);
      const marker = join(this.consumingDir, digest);
      writeLocal(marker, "");
      let step: StepResult | undefined;
      try {
        step = await runtime.submitApproval(answer);
      } catch {
        step = undefined;
      }
      removeAnswer(approvals, digest);
      if (this.isPending(digest)) {
        // Refused by the engine (forged, expired, replayed or mismatched): still waiting.
        removeOptional(marker);
        continue;
      }
      removeRequest(approvals, digest);
      if (!step) {
        for (const id of ids)
          this.saveStatus(conversation, { id, outcome: "stop", reason: "interrupted" });
        removeOptional(marker);
        continue;
      }
      const released = step;
      // A consumed deny stops the proposal, even when the engine sends the peer a notice.
      const declined = answerDeclines(answer);
      const save = (handoff: Handoff) => {
        for (const id of ids)
          this.saveStatus(
            conversation,
            declined
              ? { id, outcome: "stop", reason: "approval-denied" }
              : this.outcome(id, conversation, released, handoff),
          );
      };
      // Record the release before handing anything on, so a crash cannot lose it.
      save({ messages: released.outbound.map((message) => message.id), delivery: "unresolved" });
      try {
        this.publishApprovals(notices);
        const handoff = await this.dispatch(released.outbound);
        this.publishApprovals(notices);
        save(handoff);
      } finally {
        removeOptional(marker);
      }
    }
    return notices;
  }
}
