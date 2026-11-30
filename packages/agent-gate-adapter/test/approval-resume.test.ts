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
import { paymentFixture } from "../../agent-reference/test/helpers/payment.js";
import { Adapter } from "../src/adapter.js";
import * as requests from "../src/approvals.js";
import { answerRequest, approvalCli } from "../src/approve.js";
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
        retainApprovalPrompts: true,
        gates: {
          sink: {
            agent: sender.actor,
            emit(event) {
              if (expireAnswer && event.kind === "principal-reply") {
                expireAnswer = false;
                timestamp += 5 * 60_000;
              }
            },
          },
        },
      });
      const adapter = new Adapter({
        runtime,
        approvals,
        stateDir: directory,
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
  "newline-terminated torn",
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
    if (tail === "newline-terminated torn") {
      const bytes = readFileSync(path);
      const cut = bytes.indexOf(0x0a, committedBytes.length) + 1;
      expect(cut).toBeGreaterThan(committedBytes.length);
      writeFileSync(path, bytes.subarray(0, cut));
    }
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

test("reopens a pending approval captured without a prompt directory", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-memory-prompts-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const original = requests.approvalRequest(f.approvals, held.requestId);
    expect(original?.text).toBeTruthy();
    gate.runtime.close();

    gate = await f.open();
    expect(requests.approvalRequest(f.approvals, held.requestId)).toEqual(original);
    await f.answer(held.requestId);
    expect(await gate.adapter.status(held.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledOnce();
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

function writeLegacyCheckpoint(
  store: FileStateStore,
  directory: string,
  id: string,
  sidecar: "saved" | "different" | "missing",
) {
  const state = store.load();
  const pending = state.pending[id];
  if (!pending?.prompt) throw new Error("Missing saved approval prompt");
  const { prompt, ...legacy } = pending;
  state.pending[id] = legacy;
  store.save(state);
  if (sidecar === "missing") return;
  const sidecars = join(directory, "gate-prompts");
  mkdirSync(sidecars, { mode: 0o700 });
  writeFileSync(
    join(sidecars, id),
    sidecar === "saved" ? prompt : "A question from another revision.",
    {
      mode: 0o600,
    },
  );
}

test.each([
  "queued",
  "later",
] as const)("resumes a legacy disk-backed request with a %s answer after upgrading", async (when) => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-upgrade-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const id = held.requestId;
    const original = requests.approvalRequest(f.approvals, id);
    if (!original?.text) throw new Error("Missing approval request");
    if (when === "queued") await f.answer(id);
    const answer = requests.readAnswer(f.approvals, id);
    if (when === "queued") expect(answer).toBeTruthy();
    writeLegacyCheckpoint(gate.store, directory, id, "saved");
    gate.runtime.close();

    gate = await f.open();
    expect(requests.approvalRequest(f.approvals, id)).toEqual(original);
    expect(requests.readAnswer(f.approvals, id)).toBe(answer);
    if (when === "later") {
      expect(await gate.adapter.status(held.id)).toEqual(held);
      await f.answer(id);
    }
    expect(await gate.adapter.status(held.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledOnce();
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test.each([
  ["different prompt", "different"],
  ["missing prompt", "missing"],
  ["different scope", "saved"],
] as const)("withholds legacy approvals with a %s and preserves their files", async (mismatch, sidecar) => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-legacy-prompts-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const id = held.requestId;
    await f.answer(id);
    const answer = requests.readAnswer(f.approvals, id);
    const original = requests.approvalRequest(f.approvals, id);
    if (!answer || !original) throw new Error("Missing approval files");
    const request =
      mismatch === "different scope"
        ? { ...original, conversation: "urn:fictional:other" }
        : original;
    if (request !== original) requests.writeRequest(f.approvals, request, true);
    writeLegacyCheckpoint(gate.store, directory, id, sidecar);
    gate.runtime.close();

    gate = await f.open();
    expect(await gate.adapter.status(held.id)).toEqual({
      id: held.id,
      outcome: "stop",
      reason: "approval-required",
    });
    expect(requests.listRequests(f.approvals)).toEqual([]);
    expect(requests.approvalRequest(f.approvals, id)).toEqual(request);
    expect(requests.readAnswer(f.approvals, id)).toBe(answer);
    expect(gate.runtime.pendingApprovals()).toHaveLength(1);
    expect(f.carry).not.toHaveBeenCalled();
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("reopens and processes other holds with a truncated legacy request", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-truncated-request-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const legacy = await gate.adapter.propose("offer", {});
    const current = await gate.adapter.propose("offer", {});
    if (legacy.outcome !== "ask-principal" || current.outcome !== "ask-principal")
      throw new Error("Expected two pending approvals");
    writeLegacyCheckpoint(gate.store, directory, legacy.requestId, "saved");
    const path = join(f.approvals, `${legacy.requestId}.request.json`);
    const truncated = readFileSync(path, "utf8").slice(0, -1);
    writeFileSync(path, truncated);
    gate.runtime.close();

    gate = await f.open();
    expect(await gate.adapter.status(legacy.id)).toEqual({
      id: legacy.id,
      outcome: "stop",
      reason: "approval-required",
    });
    expect(requests.listRequests(f.approvals).map(({ id }) => id)).toEqual([current.requestId]);
    expect(readFileSync(path, "utf8")).toBe(truncated);
    await f.answer(current.requestId);
    expect(await gate.adapter.status(current.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledOnce();
  } finally {
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the principal CLI hides and refuses a legacy request withheld on restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-withheld-request-"));
  const f = await fixture(directory);
  let gate = await f.open();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const umask = process.umask();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const original = requests.approvalRequest(f.approvals, held.requestId);
    if (!original) throw new Error("Missing approval request");
    writeLegacyCheckpoint(gate.store, directory, held.requestId, "missing");
    gate.runtime.close();
    gate = await f.open();
    expect(await gate.adapter.status(held.id)).toMatchObject({ reason: "approval-required" });

    const key = join(directory, "principal.jwk.json");
    const jwk = await crypto.subtle.exportKey("jwk", f.ownerKey.privateKey);
    writeFileSync(key, JSON.stringify({ jwk, alg: f.ownerKey.alg }), { mode: 0o600 });
    const args = ["--approvals", f.approvals];
    await approvalCli([...args, "list"]);
    expect.soft(log).not.toHaveBeenCalled();
    for (const decision of ["approve", "deny"]) {
      await expect
        .soft(approvalCli([...args, "--key", key, decision, held.requestId]))
        .rejects.toThrow(/approval request .*withheld/i);
      expect.soft(requests.readAnswer(f.approvals, held.requestId)).toBeUndefined();
      requests.removeAnswer(f.approvals, held.requestId);
    }
    expect(f.carry).not.toHaveBeenCalled();

    const sidecars = join(directory, "gate-prompts");
    mkdirSync(sidecars, { mode: 0o700 });
    writeFileSync(join(sidecars, held.requestId), original.text, { mode: 0o600 });
    expect(await gate.adapter.status(held.id)).toEqual(held);
    await approvalCli([...args, "list"]);
    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify(original));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(f.now());
    await approvalCli([...args, "--key", key, "approve", held.requestId]);
    expect(await gate.adapter.status(held.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    process.umask(umask);
    log.mockRestore();
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("keeps a payment prompt and signing scope paired when renewal crashes before saving", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-unsaved-renewal-"));
  const approvals = join(directory, "approvals");
  mkdirSync(approvals, { mode: 0o700 });
  let store = new FileStateStore(stateFile(directory));
  try {
    let prompt: string | undefined;
    const f = await paymentFixture(
      "pay",
      true,
      {
        sink: {
          agent: "payer",
          emit(event) {
            if (event.part === "principal" && event.kind === "ask-principal")
              prompt = event.chat?.text;
          },
        },
      },
      false,
      ["urn:payee"],
      { maxActionsPerTaskWindow: 3 },
      { store, ledger: new FileLedger(ledgerFile(directory)), retainApprovalPrompts: true },
    );
    await f.pay(f.rt, "waiting", 600);
    const pending = f.rt.pendingApprovals()[0];
    if (!pending) throw new Error("Missing pending payment");
    const id = pending.actionDigest;
    const payment = f.rt.paymentApprovalBinding(id);
    if (!payment || !prompt) throw new Error("Missing initial payment scope or prompt");
    expect(payment.taskBudget).toBeUndefined();
    const original = {
      id,
      actor: f.payer.identity.actor,
      issuer: f.payer.identity.party,
      conversation: pending.conversation,
      text: prompt,
      payment,
    };
    expect(original.text).not.toContain("task budget");
    requests.writeRequest(approvals, original);
    await f.pay(f.rt, "fills-budget");
    expect(f.effects()).toBe(1);
    const signed = await f.cast.approval("payer", id, pending.conversation, "approve", "", payment);
    const saved = readFileSync(stateFile(directory));
    const save = store.save.bind(store);
    const crash = vi.spyOn(store, "save").mockImplementation((state) => {
      if (state.pending[id]?.releaseBinding?.paymentBudget) {
        expect(state.pending[id]?.prompt).toBe(prompt);
        expect(prompt).toContain("task budget");
        throw new Error("Crash before save");
      }
      save(state);
    });
    await expect(f.rt.submitApproval(signed)).rejects.toThrow("Crash before save");
    expect(crash).toHaveBeenCalled();
    expect(f.rt.approvalPrompt(id)).toBeUndefined();
    expect(requests.approvalRequest(approvals, id)).toEqual(original);
    expect(readFileSync(stateFile(directory))).toEqual(saved);
    store.close();

    store = new FileStateStore(stateFile(directory));
    const runtime = await AgentRuntime.create({
      identity: f.payer.identity,
      actorKeys: [f.payer.actorKey],
      mandateJws: f.payer.mandateJws,
      representationJws: f.payer.representationJws,
      accepted: [CONFIG_ED25519],
      trust: await TrustStore.load(f.cast.trust.get("payer")),
      handlers: [],
      ledger: new FileLedger(ledgerFile(directory)),
      store,
      retainApprovalPrompts: true,
      now: () => new Date("2026-11-13T09:00:00.000Z"),
    });
    new Adapter({
      runtime,
      approvals,
      stateDir: directory,
      operations: new Map(),
      carry: vi.fn(async () => []),
    });
    const request = requests.approvalRequest(approvals, id);
    if (!request) throw new Error("Missing reopened payment request");
    await answerRequest(approvals, request, f.payer.ownerKey, "approve");
    const payload = requests.readAnswer(approvals, id)?.split(".")[1];
    if (!payload) throw new Error("Missing signed answer");
    const answer = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(answer.payment).toEqual(original.payment);
    expect(request).toEqual(original);
  } finally {
    store.close();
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
      prompt: "May I pay the fictional invoice?",
      createdAt: f.now().toISOString(),
    };
    const state = gate.store.load();
    state.pending[id] = pending;
    gate.store.save(state);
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
      prompt: "May I pay the fictional invoice and extend the task budget?",
    };
    gate.store.save(renewed);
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
