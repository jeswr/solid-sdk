// AUTHORED-BY Codex GPT-6.2 Sol
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { CORE_REASON_CODES, type JsonObject } from "@jeswr/agent-reference";
import type { AdmittedFact } from "@jeswr/agent-reference/gates/common";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import { randomUUID } from "crypto";
import { mkdirSync, readdirSync } from "fs";
import { join } from "path";
import { isDeepStrictEqual } from "util";
import {
  type ApprovalRequest,
  approvalRequest,
  readAnswer,
  removeAnswer,
  removeRequest,
  setRequestWithheld,
  writeRequest,
} from "./approvals.js";
import { readOptional, writeLocal } from "./files.js";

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
type Receipt = Handoff & { conversation: string; head: { seq: number; hash: string } };
type Outcome = { id: string } & (
  | { outcome: "go"; receipt: Receipt }
  | { outcome: "ask-principal"; requestId: string }
  | { outcome: "stop"; reason: string }
);
type Status = { conversation: string; result: Outcome };
type PendingApproval = ReturnType<AgentRuntime["pendingApprovals"]>[number];
const proposalId = /^urn:uuid:[0-9a-f-]{36}$/;
const reasons = new Set<string>(CORE_REASON_CODES);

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

  constructor(
    private readonly options: {
      runtime: AgentRuntime;
      stateDir: string;
      approvals: string;
      operations: ReadonlyMap<string, Operation>;
      carry: Carriage;
      receipts?: Map<string, InboxReceipt>;
      newProposalId?: () => string;
    },
  ) {
    options.runtime.recoverRecord();
    this.statuses = join(options.stateDir, "proposals");
    this.admissions = join(options.stateDir, "admissions");
    mkdirSync(this.statuses, { recursive: true, mode: 0o700 });
    mkdirSync(this.admissions, { recursive: true, mode: 0o700 });
    this.publishApprovals();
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
    return result;
  }

  private requestFor(
    pending: PendingApproval,
    existing: ApprovalRequest | undefined,
  ): ApprovalRequest | undefined {
    const { runtime, stateDir } = this.options;
    const id = pending.actionDigest;
    const issuer = runtime.identity.party;
    if (!issuer) return;
    const payment = runtime.paymentApprovalBinding(id);
    if (pending.intent.action === "pay" && !payment) return;
    const scope = {
      id,
      actor: runtime.identity.actor,
      issuer,
      conversation: pending.conversation,
      ...(payment ? { payment } : {}),
    };
    const text = runtime.approvalPrompt(id, () => {
      // Earlier versions wrote the question before saving the hold. Reuse only a
      // request they also published with the same question and current binding.
      if (
        existing?.text &&
        isDeepStrictEqual(existing, { ...scope, text: existing.text }) &&
        readOptional(join(stateDir, "gate-prompts", id)) === existing.text
      )
        return existing.text;
    });
    return text ? { ...scope, text } : undefined;
  }

  private publishApprovals(): ReadonlySet<string> {
    const { runtime, approvals } = this.options;
    const published = new Set<string>();
    for (const pending of runtime.pendingApprovals()) {
      const id = pending.actionDigest;
      let existing: ApprovalRequest | undefined;
      let request: ApprovalRequest | undefined;
      try {
        existing = approvalRequest(approvals, id);
        request = this.requestFor(pending, existing);
      } catch {
        // A damaged request or an unreadable legacy prompt leaves the hold parked.
      }
      if (request && !isDeepStrictEqual(existing, request))
        writeRequest(approvals, request, !!existing);
      setRequestWithheld(approvals, id, request === undefined);
      if (!request) continue;
      published.add(id);
    }
    return published;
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

  private async dispatch(out: readonly OutboundMessage[]): Promise<Handoff> {
    const messages: string[] = [];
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

  private outcome(
    id: string,
    conversation: string,
    step: StepResult,
    handoff: Handoff,
    published: ReadonlySet<string>,
  ): Outcome {
    const { runtime } = this.options;
    const pending = runtime
      .pendingApprovals()
      .filter((request) => request.conversation === conversation);
    const request =
      pending.find(({ actionDigest }) => actionDigest === step.pendingApproval?.actionDigest) ??
      pending[0];
    if (request)
      return published.has(request.actionDigest)
        ? { id, outcome: "ask-principal", requestId: request.actionDigest }
        : { id, outcome: "stop", reason: "approval-required" };
    if (handoff.messages.length > 0)
      return {
        id,
        outcome: "go",
        receipt: { conversation, ...handoff, head: runtime.recordHead() },
      };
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
      try {
        const step = await installed(input, id, (prior) => {
          const status = this.readStatus(prior)?.result;
          return status?.outcome === "go" ? status.receipt.conversation : undefined;
        });
        const conversation = step.conversation ?? id;
        this.publishApprovals();
        const handoff = await this.dispatch(step.outbound);
        const published = this.publishApprovals();
        return this.saveStatus(
          conversation,
          this.outcome(id, conversation, step, handoff, published),
        );
      } catch {
        return this.saveStatus(id, { id, outcome: "stop", reason: "adapter-error" });
      }
    });
  }

  status(id: string): Promise<Outcome> {
    return this.serial(async () => {
      const published = await this.consumeAnswers();
      const result = this.readStatus(id)?.result;
      if (result?.outcome === "ask-principal" && !published.has(result.requestId))
        return { id, outcome: "stop", reason: "approval-required" };
      return result ?? { id, outcome: "stop", reason: "proposal-not-found" };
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

  pollApprovals(): Promise<void> {
    return this.serial(async () => {
      await this.consumeAnswers();
    });
  }

  private async consumeAnswers() {
    const { runtime, approvals } = this.options;
    let published = this.publishApprovals();
    const before = runtime.pendingApprovals();
    for (const { actionDigest } of before) {
      if (!published.has(actionDigest)) continue;
      const answer = readAnswer(approvals, actionDigest);
      if (answer === undefined) continue;
      const step = await runtime.submitApproval(answer);
      removeAnswer(approvals, actionDigest);
      const awaiting = new Set(runtime.pendingApprovals().map((pending) => pending.actionDigest));
      const renewedId = step.pendingApproval?.actionDigest;
      const released = before.find(
        (pending) =>
          (!awaiting.has(pending.actionDigest) || pending.actionDigest === renewedId) &&
          published.has(pending.actionDigest),
      );
      if (!released) continue;
      const { actionDigest: releasedId, conversation } = released;
      this.publishApprovals();
      if (!awaiting.has(releasedId)) removeRequest(approvals, releasedId);
      const handoff = await this.dispatch(step.outbound);
      published = this.publishApprovals();
      for (const id of readdirSync(this.statuses)) {
        const status = this.readStatus(id);
        if (status?.result.outcome === "ask-principal" && status.result.requestId === releasedId)
          this.saveStatus(conversation, this.outcome(id, conversation, step, handoff, published));
      }
    }
    return published;
  }
}
