// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80i)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { digestOf } from "@jeswr/agent-reference/core/canonical";
import type { ActionIntent } from "@jeswr/agent-reference/core/types";
import { actionDigest } from "@jeswr/agent-reference/mechanisms/mandate";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import type { OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { Cast, mandateOf, permit } from "@jeswr/agent-reference/scenarios/common";
import { FileLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore } from "@jeswr/agent-reference/store/state";
import { snapshotApprovalRelease } from "@jeswr/agent-reference/wire/approval-release";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, test, vi } from "vitest";
import { Adapter, approvalPrompts } from "../src/adapter.js";
import * as requests from "../src/approvals.js";
import { answerRequest } from "../src/approve.js";
import { ledgerFile, ledgerStatus, stateFile } from "../src/setup.js";

const operation = { id: "urn:fictional:offer", version: "0.1" };
const purpose = "urn:fictional:purpose";
const peer = { actor: "urn:fictional:peer-agent", party: "urn:fictional:peer" };
const sender = {
  name: "sender",
  actor: "urn:fictional:sender-agent",
  party: "urn:fictional:sender",
};
const handler: OperationHandler = {
  requiresRepresentation: true,
  contentProfile: { vocabulary: { "terms.amount": { type: "number", values: [10] } } },
  description: {
    ...operation,
    label: "Fictional offer",
    pattern: "negotiate",
    access: "represented",
    roles: ["initiator", "responder"],
    models: [],
    effects: [],
    outcomes: [],
  },
  intentForProposal: ({ conversation }, terms) => ({
    operation: operation.id,
    action: "use",
    target: operation.id,
    purpose,
    recipient: peer.party,
    conversation: conversation.id,
    parameters: terms,
  }),
};

async function fixture(directory: string) {
  let timestamp = Date.parse("2026-11-13T09:00:00.000Z");
  let expireAnswer = false;
  const now = () => new Date(timestamp);
  const cast = new Cast(now);
  const agent = await cast.add(
    sender,
    mandateOf("approval-resume", [], [permit("use", operation.id, [purpose], [peer.party])]),
    [operation.id],
  );
  await cast.add({ name: "peer", ...peer }, mandateOf("fictional-peer", []), [operation.id]);
  cast.introduce(sender.name, "peer");
  const trust = await TrustStore.load(cast.trust.get(sender.name));
  const approvals = join(directory, "approvals");
  mkdirSync(approvals, { mode: 0o700 });
  const carry = vi.fn(async () => []);
  const ledgerPath = ledgerFile(directory);
  const open = async () => {
    const { prompts, sink } = approvalPrompts(undefined, directory);
    const store = new FileStateStore(stateFile(directory));
    try {
      const ledger = new FileLedger(ledgerPath);
      const runtime = await AgentRuntime.create({
        identity: agent.identity,
        actorKeys: [agent.actorKey],
        mandateJws: agent.mandateJws,
        representationJws: agent.representationJws,
        handlers: [handler],
        accepted: [CONFIG_ED25519],
        trust,
        store,
        ledger,
        now,
        gates: {
          sink: {
            ...sink,
            emit(event, observation) {
              if (expireAnswer && event.kind === "principal-reply") {
                expireAnswer = false;
                timestamp += 5 * 60_000;
              }
              sink.emit(event, observation);
            },
          },
        },
      });
      const adapter = new Adapter({
        runtime,
        approvals,
        stateDir: directory,
        prompts,
        carry,
        operations: new Map([
          [
            "offer",
            (_input, conversation) =>
              runtime.startNegotiation({
                peer,
                operation,
                terms: { amount: 10 },
                models: [],
                conversation,
                configuration: CONFIG_ED25519,
                discover: false,
              }),
          ],
        ]),
      });
      return { adapter, runtime, ledger, store };
    } catch (error) {
      store.close();
      throw error;
    }
  };
  return {
    open,
    carry,
    approvals,
    ownerKey: agent.ownerKey,
    now,
    async answer(id: string, expiresOnResume = false) {
      const request = requests.approvalRequest(approvals, id);
      if (!request) throw new Error("Missing approval request");
      await answerRequest(approvals, request, agent.ownerKey, "approve", now());
      expireAnswer = expiresOnResume;
    },
  };
}

test.each([
  "complete",
  "torn",
] as const)("submits a retained answer after a %s ledger append", async (tail) => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-crash-tail-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    await f.answer(held.requestId);
    const head = gate.store.load().ledgerAuditHead;
    const committed = gate.ledger.entries();
    const path = ledgerFile(directory);
    const committedBytes = readFileSync(path);
    gate.runtime.recordObservation({ type: "uncommitted", observedBy: sender.actor });
    expect(gate.ledger.head()).not.toEqual(head);
    if (tail === "torn") writeFileSync(path, readFileSync(path).subarray(0, -4));
    gate.store.close();

    gate = await f.open();
    expect(ledgerStatus(directory)).toMatchObject({ head, ledgerHead: head, ledger: { ok: true } });
    expect(gate.ledger.entries()).toEqual(committed);
    expect(readFileSync(path)).toEqual(committedBytes);
    expect(f.carry).not.toHaveBeenCalled();
    const released = await gate.adapter.status(held.id);
    expect(released.outcome, JSON.stringify(released)).toBe("go");
    expect(f.carry).toHaveBeenCalledOnce();
    expect(requests.listRequests(f.approvals)).toEqual([]);
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("refreshes a payment request with the saved task-budget scope on restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-payment-renewal-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const { approvals } = f;
    const conversation = "urn:fictional:payment-conversation";
    const intent: ActionIntent = {
      action: "pay",
      operation: operation.id,
      target: operation.id,
      recipient: peer.party,
      purpose,
      conversation,
      parameters: {
        amount: 600,
        currency: "GBP",
        payee: "urn:fictional:merchant",
        account: "urn:fictional:merchant-account",
        reference: "urn:fictional:invoice",
        agreement: digestOf({ invoice: "urn:fictional:invoice" }),
        instalment: 1,
        validUntil: "2026-11-14T09:00:00.000Z",
      },
    };
    const id = actionDigest(intent);
    const continuation = {
      type: "invoke" as const,
      operation,
      input: intent.parameters,
      basis: { kind: "public" },
      purpose,
    };
    const releaseBinding = snapshotApprovalRelease(intent, continuation);
    const pending = {
      actionDigest: id,
      intent,
      conversation,
      continuation,
      releaseBinding,
      createdAt: f.now().toISOString(),
    };
    const state = gate.store.load();
    state.pending[id] = pending;
    gate.store.save(state);
    const prompt = join(directory, "gate-prompts", id);
    writeFileSync(prompt, "May I pay the fictional invoice?");
    gate.runtime.close();

    gate = await f.open();
    await gate.adapter.pollApprovals();
    const original = requests.approvalRequest(approvals, id);
    if (!original?.payment) throw new Error("Missing payment request");
    expect(original.payment).not.toHaveProperty("taskBudget");
    const sign = (request: requests.ApprovalRequest) =>
      answerRequest(approvals, request, f.ownerKey, "approve", f.now());
    await sign(original);

    // Reproduce the crash boundary with the replacement saved under the same digest.
    const taskBudget = {
      task: "urn:fictional:payment-task",
      maxSteps: 4,
      maxActions: 3,
      actionWindowMs: 60_000,
    };
    const renewed = gate.store.load();
    renewed.pending[id] = {
      ...pending,
      releaseBinding: { ...releaseBinding, paymentBudget: taskBudget },
    };
    gate.store.save(renewed);
    writeFileSync(prompt, "May I pay the fictional invoice and extend the task budget?");
    expect(requests.approvalRequest(approvals, id)).toEqual(original);
    gate.runtime.close();

    gate = await f.open();
    expect(requests.approvalRequest(approvals, id)).toMatchObject({
      id,
      payment: { ...original.payment, taskBudget },
      text: expect.stringContaining("task budget"),
    });
    const submit = vi.spyOn(gate.runtime, "submitApproval");
    const rejectStaleScope = async () => {
      await gate.adapter.pollApprovals();
      expect(await submit.mock.results.at(-1)?.value).toMatchObject({
        disposition: "rejected",
        reason: "approval-denied",
        detail: expect.stringContaining("must match the task budget scope"),
        outbound: [],
      });
      expect(gate.runtime.pendingApprovals()).toHaveLength(1);
      expect(requests.readAnswer(approvals, id)).toBeUndefined();
    };
    await rejectStaleScope();
    const refreshed = requests.approvalRequest(approvals, id);
    if (!refreshed) throw new Error("Missing refreshed request");
    for (const stale of [
      { ...refreshed, text: original.text },
      { ...refreshed, payment: original.payment },
    ]) {
      requests.writeRequest(approvals, stale, true);
      await gate.adapter.pollApprovals();
      expect(requests.approvalRequest(approvals, id)).toEqual(refreshed);
    }

    // A fresh signature on the old scope is refused as well.
    await sign(original);
    await rejectStaleScope();
    await sign(refreshed);
    await gate.adapter.pollApprovals();
    expect(gate.ledger.entries()).toContainEqual(
      expect.objectContaining({
        record: expect.objectContaining({ type: "approval", actionDigest: id }),
      }),
    );
    expect(gate.runtime.pendingApprovals()).toEqual([]);
    expect(requests.listRequests(approvals)).toEqual([]);
    expect(f.carry).not.toHaveBeenCalled();
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps an identical renewed request answerable when an answer expires during resume", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-renewed-request-"));
  const f = await fixture(directory);
  const gate = await f.open();
  const publish = vi.spyOn(requests, "writeRequest");
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const before = requests.approvalRequest(f.approvals, held.requestId);
    publish.mockClear();
    await f.answer(held.requestId, true);
    expect(await gate.adapter.status(held.id)).toEqual(held);
    expect(f.carry).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(requests.approvalRequest(f.approvals, held.requestId)).toEqual(before);
    expect(requests.readAnswer(f.approvals, held.requestId)).toBeUndefined();
    await f.answer(held.requestId);
    const released = await gate.adapter.status(held.id);
    expect(released.outcome, JSON.stringify(released)).toBe("go");
    expect(f.carry).toHaveBeenCalledOnce();
    expect(requests.listRequests(f.approvals)).toEqual([]);
  } finally {
    publish.mockRestore();
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
