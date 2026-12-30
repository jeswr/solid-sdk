// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80i)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6 (Review round 7)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { digestOf } from "@jeswr/agent-reference/core/canonical";
import type { ActionIntent } from "@jeswr/agent-reference/core/types";
import { signCompact } from "@jeswr/agent-reference/mechanisms/jws";
import { actionDigest } from "@jeswr/agent-reference/mechanisms/mandate";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import type { OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { Cast, mandateOf, permit } from "@jeswr/agent-reference/scenarios/common";
import { FileLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore } from "@jeswr/agent-reference/store/state";
import { snapshotApprovalRelease } from "@jeswr/agent-reference/wire/approval-release";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { expect, test, vi } from "vitest";
import { meetingQuestion } from "../../agent-reference/test/helpers/meeting.js";
import { paymentFixture } from "../../agent-reference/test/helpers/payment.js";
import { Adapter, approvalPrompts, trackCheckpoint } from "../src/adapter.js";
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
function queuedAnswer(directory: string, id: string) {
  const path = requests.answerPath(directory, id);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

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
  const { kid, alg, publicJwk } = agent.actorKey;
  const gateKeyPath = join(directory, "gate.public.json");
  writeFileSync(gateKeyPath, JSON.stringify({ kid, alg, publicJwk }), { mode: 0o600 });
  const request = (id: string) => requests.approvalRequest(approvals, id, agent.actorKey);
  const list = async () =>
    (await requests.listRequests(approvals, agent.actorKey)).requests.map(({ request }) => request);
  const carry = vi.fn(async () => []);
  const ledgerPath = ledgerFile(directory);
  const open = async () => {
    const store = new FileStateStore(stateFile(directory));
    const tracked = trackCheckpoint(store);
    try {
      const ledger = new FileLedger(ledgerPath, { allowIncompleteTail: true });
      const runtime = await AgentRuntime.create({
        identity: agent.identity,
        actorKeys: [agent.actorKey],
        mandateJws: agent.mandateJws,
        representationJws: agent.representationJws,
        handlers: [handler],
        accepted: [CONFIG_ED25519],
        trust,
        store: tracked.store,
        ledger,
        now,
        retainApprovalPrompts: true,
        gates: {
          resolver: cast.ownListResolver(sender.name, trust),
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
        requestKey: agent.actorKey,
        ledger,
        checkpoint: tracked.checkpoint,
        now,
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
      await adapter.ready;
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
    gateKeyPath,
    request,
    list,
    gateKey: agent.actorKey,
    ownerKey: agent.ownerKey,
    now,
    async answer(id: string, expiresOnResume = false) {
      const verified = await request(id);
      if (!verified) throw new Error("Missing approval request");
      await answerRequest(approvals, verified, agent.ownerKey, "approve", now());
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
    expect(await f.list()).toEqual([]);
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
    const original = await f.request(held.requestId);
    expect(original?.request.text).toBeTruthy();
    gate.runtime.close();

    gate = await f.open();
    expect(await f.request(held.requestId)).toEqual(original);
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
  "before request hashes",
] as const)("resumes a legacy disk-backed request with a %s answer after upgrading", async (when) => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-upgrade-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const id = held.requestId;
    const original = await f.request(id);
    if (!original?.request.text) throw new Error("Missing approval request");
    if (when === "queued") await f.answer(id);
    if (when === "before request hashes") {
      const { occurrence, issuance, issuedAt, ...legacy } = original.request;
      writeFileSync(requests.requestPath(f.approvals, id), JSON.stringify(legacy));
      await answerRequest(
        f.approvals,
        original,
        f.ownerKey,
        "approve",
        f.now(),
        "urn:fictional:pre-hash-answer",
      );
      rmSync(join(directory, "presented", id));
    }
    const answer = queuedAnswer(f.approvals, id);
    if (when !== "later") expect(answer).toBeTruthy();
    writeLegacyCheckpoint(gate.store, directory, id, "saved");
    gate.runtime.close();

    gate = await f.open();
    const reopened = await f.request(id);
    if (when === "before request hashes") {
      expect(reopened?.request).toMatchObject({ id, text: original.request.text });
      expect(reopened?.requestHash).not.toBe(original.requestHash);
    } else {
      expect(reopened).toEqual(original);
    }
    expect(queuedAnswer(f.approvals, id)).toBe(answer);
    if (when !== "queued") {
      expect(await gate.adapter.status(held.id)).toEqual(held);
      expect(queuedAnswer(f.approvals, id)).toBeUndefined();
      expect(f.carry).not.toHaveBeenCalled();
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
    const answer = queuedAnswer(f.approvals, id);
    const original = await f.request(id);
    if (!answer || !original) throw new Error("Missing approval files");
    const request =
      mismatch === "different scope"
        ? { ...original.request, conversation: "urn:fictional:other" }
        : original.request;
    if (request !== original.request)
      requests.writeRequest(
        f.approvals,
        id,
        await signCompact(f.gateKey, requests.REQUEST_TYP, request),
        true,
      );
    writeLegacyCheckpoint(gate.store, directory, id, sidecar);
    gate.runtime.close();

    gate = await f.open();
    expect(await gate.adapter.status(held.id)).toEqual({
      id: held.id,
      outcome: "stop",
      reason: "approval-required",
    });
    expect(await f.list()).toEqual([]);
    expect((await f.request(id))?.request).toEqual(request);
    expect(queuedAnswer(f.approvals, id)).toBe(answer);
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
    expect((await f.list()).map(({ id }) => id)).toEqual([current.requestId]);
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
    const original = await f.request(held.requestId);
    if (!original) throw new Error("Missing approval request");
    writeLegacyCheckpoint(gate.store, directory, held.requestId, "missing");
    gate.runtime.close();
    gate = await f.open();
    expect(await gate.adapter.status(held.id)).toMatchObject({ reason: "approval-required" });

    const key = join(directory, "principal.jwk.json");
    const jwk = await crypto.subtle.exportKey("jwk", f.ownerKey.privateKey);
    writeFileSync(key, JSON.stringify({ jwk, alg: f.ownerKey.alg }), { mode: 0o600 });
    const args = ["--approvals", f.approvals, "--gate-key", f.gateKeyPath];
    await approvalCli([...args, "list"]);
    expect.soft(log).not.toHaveBeenCalled();
    for (const decision of ["approve", "deny"]) {
      await expect
        .soft(approvalCli([...args, "--key", key, decision, held.requestId]))
        .rejects.toThrow(/approval request .*withheld/i);
      expect.soft(queuedAnswer(f.approvals, held.requestId)).toBeUndefined();
    }
    expect(f.carry).not.toHaveBeenCalled();

    const sidecars = join(directory, "gate-prompts");
    mkdirSync(sidecars, { mode: 0o700 });
    writeFileSync(join(sidecars, held.requestId), original.request.text, { mode: 0o600 });
    expect(await gate.adapter.status(held.id)).toEqual(held);
    await approvalCli([...args, "list"]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ ...original.request, requestHash: original.requestHash }),
    );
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

test.each([
  "key loading",
  "signing",
] as const)("the principal CLI refuses to queue a legacy request withheld during %s", async (when) => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-withholding-race-"));
  const f = await fixture(directory);
  let gate = await f.open();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const umask = process.umask();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    const id = held.requestId;
    writeLegacyCheckpoint(gate.store, directory, id, "saved");
    gate.runtime.close();
    gate = await f.open();
    expect(await gate.adapter.status(held.id)).toEqual(held);

    const key = join(directory, "principal.jwk.json");
    const jwk = await crypto.subtle.exportKey("jwk", f.ownerKey.privateKey);
    writeFileSync(key, JSON.stringify({ jwk, alg: f.ownerKey.alg }), { mode: 0o600 });
    const withhold = async () => {
      rmSync(join(directory, "gate-prompts", id));
      await gate.adapter.pollApprovals();
      expect(requests.requestWithheld(f.approvals, id)).toBe(true);
    };
    const importKey = crypto.subtle.importKey.bind(crypto.subtle);
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    const pause =
      when === "key loading"
        ? vi.spyOn(crypto.subtle, "importKey").mockImplementation(async (...args) => {
            if (args[4].includes("sign")) await withhold();
            return importKey(...args);
          })
        : vi.spyOn(crypto.subtle, "sign").mockImplementationOnce(async (...args) => {
            const signature = await sign(...args);
            await withhold();
            return signature;
          });
    try {
      const args = ["--approvals", f.approvals, "--gate-key", f.gateKeyPath, "--key", key];
      await expect.soft(approvalCli([...args, "approve", id])).rejects.toThrow(/withheld/i);
      expect.soft(log).not.toHaveBeenCalled();
      expect(queuedAnswer(f.approvals, id)).toBeUndefined();
    } finally {
      pause.mockRestore();
    }
  } finally {
    process.umask(umask);
    log.mockRestore();
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("restart parks a hold whose withholding marker cannot be cleared", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-damaged-marker-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const legacy = await gate.adapter.propose("offer", {});
    const current = await gate.adapter.propose("offer", {});
    if (legacy.outcome !== "ask-principal" || current.outcome !== "ask-principal")
      throw new Error("Expected two pending approvals");
    const id = legacy.requestId;
    await f.answer(id);
    const answer = queuedAnswer(f.approvals, id);
    if (!answer) throw new Error("Missing queued answer");
    writeLegacyCheckpoint(gate.store, directory, id, "saved");
    const sidecar = join(directory, "gate-prompts", id);
    const prompt = readFileSync(sidecar);
    rmSync(sidecar);
    gate.runtime.close();

    gate = await f.open();
    expect(await gate.adapter.status(legacy.id)).toMatchObject({ reason: "approval-required" });
    const marker = join(f.approvals, `${id}.withheld`);
    rmSync(marker);
    mkdirSync(marker, { mode: 0o700 });
    const markerContents = join(marker, "unexpected-file");
    writeFileSync(markerContents, "damaged marker");
    writeFileSync(sidecar, prompt, { mode: 0o600 });
    gate.runtime.close();

    gate = await f.open();
    expect(await gate.adapter.pollApprovals()).toContain(
      `${id}.request.json: the approval request could not be published`,
    );
    expect(await gate.adapter.status(legacy.id)).toEqual({
      id: legacy.id,
      outcome: "stop",
      reason: "approval-required",
    });
    expect(queuedAnswer(f.approvals, id)).toBe(answer);
    expect(readFileSync(markerContents, "utf8")).toBe("damaged marker");
    expect(f.carry).not.toHaveBeenCalled();
    await f.answer(current.requestId);
    expect(await gate.adapter.status(current.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledOnce();

    rmSync(marker, { recursive: true });
    expect(await gate.adapter.status(legacy.id)).toMatchObject({ outcome: "go" });
    expect(f.carry).toHaveBeenCalledTimes(2);
  } finally {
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
    let ledger = new FileLedger(ledgerFile(directory));
    let tracked = trackCheckpoint(store);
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
      { store: tracked.store, ledger, retainApprovalPrompts: true },
    );
    await f.pay(f.rt, "waiting", 600);
    const pending = f.rt.pendingApprovals()[0];
    if (!pending) throw new Error("Missing pending payment");
    const id = pending.actionDigest;
    const payment = f.rt.paymentApprovalBinding(id);
    if (!payment || !prompt) throw new Error("Missing initial payment scope or prompt");
    expect(payment.taskBudget).toBeUndefined();
    const adapter = new Adapter({
      // The shared test fixture loads AgentRuntime from source; the adapter uses its build.
      runtime: f.rt as unknown as AgentRuntime,
      approvals,
      stateDir: directory,
      operations: new Map(),
      carry: vi.fn(async () => []),
      requestKey: f.payer.actorKey,
      ledger,
      checkpoint: tracked.checkpoint,
    });
    await adapter.ready;
    const requestForPayment = () => requests.approvalRequest(approvals, id, f.payer.actorKey);
    const original = await requestForPayment();
    expect(original?.request).toMatchObject({ id, text: prompt, payment });
    expect(original?.request.text).not.toContain("task budget");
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
    expect(await requestForPayment()).toEqual(original);
    expect(readFileSync(stateFile(directory))).toEqual(saved);
    store.close();

    store = new FileStateStore(stateFile(directory));
    ledger = new FileLedger(ledgerFile(directory));
    tracked = trackCheckpoint(store);
    const runtime = await AgentRuntime.create({
      identity: f.payer.identity,
      actorKeys: [f.payer.actorKey],
      mandateJws: f.payer.mandateJws,
      representationJws: f.payer.representationJws,
      accepted: [CONFIG_ED25519],
      trust: await TrustStore.load(f.cast.trust.get("payer")),
      handlers: [],
      ledger,
      store: tracked.store,
      retainApprovalPrompts: true,
      now: () => new Date("2026-11-13T09:00:00.000Z"),
    });
    const restarted = new Adapter({
      runtime,
      approvals,
      stateDir: directory,
      operations: new Map(),
      carry: vi.fn(async () => []),
      requestKey: f.payer.actorKey,
      ledger,
      checkpoint: tracked.checkpoint,
    });
    await restarted.ready;
    const request = await requestForPayment();
    if (!request) throw new Error("Missing reopened payment request");
    await answerRequest(approvals, request, f.payer.ownerKey, "approve");
    const payload = queuedAnswer(approvals, id)?.split(".")[1];
    if (!payload) throw new Error("Missing signed answer");
    const answer = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(answer.payment).toEqual(original?.request.payment);
    expect(request).toEqual(original);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
  // Two runtimes (one loaded from source by the shared fixture) and a payment
  // fixture: about 7 s locally and 30 s on loaded CI runners, past the 30 s default.
}, 120_000);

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
    gate.runtime.recordObservation({
      type: "approval-requested",
      actionDigest: id,
      conversation,
      observedBy: sender.actor,
    });
    state.ledgerAuditHead = gate.ledger.head();
    gate.store.save(state);
    gate.runtime.close();

    gate = await f.open();
    await gate.adapter.pollApprovals();
    const original = await f.request(id);
    if (!original?.request.payment) throw new Error("Missing payment request");
    expect(original.request.payment).not.toHaveProperty("taskBudget");
    const sign = (request: requests.VerifiedRequest) =>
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
    expect(await f.request(id)).toEqual(original);
    gate.runtime.close();

    gate = await f.open();
    expect((await f.request(id))?.request).toMatchObject({
      id,
      payment: { ...original.request.payment, taskBudget },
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
      expect(queuedAnswer(approvals, id)).toBeUndefined();
    };
    const rejectStaleIssuance = async () => {
      expect(await gate.adapter.pollApprovals()).toContain(
        `${id}.answer.jws: removed an answer to another issuance of the request`,
      );
      expect(submit).not.toHaveBeenCalled();
      expect(gate.runtime.pendingApprovals()).toHaveLength(1);
      expect(queuedAnswer(approvals, id)).toBeUndefined();
    };
    await rejectStaleIssuance();
    const refreshed = await f.request(id);
    if (!refreshed) throw new Error("Missing refreshed request");
    for (const stale of [
      { ...refreshed.request, text: original.request.text },
      { ...refreshed.request, payment: original.request.payment },
    ]) {
      requests.writeRequest(
        approvals,
        id,
        await signCompact(f.gateKey, requests.REQUEST_TYP, stale),
        true,
      );
      await gate.adapter.pollApprovals();
      expect(await f.request(id)).toEqual(refreshed);
    }

    // A fresh signature on the old scope is refused as well.
    await sign(original);
    await rejectStaleIssuance();
    // Binding the answer to the new request still cannot override the runtime's payment scope.
    await sign({
      ...refreshed,
      request: { ...refreshed.request, payment: original.request.payment },
    });
    await rejectStaleScope();
    await sign(refreshed);
    await gate.adapter.pollApprovals();
    expect(gate.ledger.entries()).toContainEqual(
      expect.objectContaining({
        record: expect.objectContaining({ type: "approval", actionDigest: id }),
      }),
    );
    expect(gate.runtime.pendingApprovals()).toEqual([]);
    expect(await f.list()).toEqual([]);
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
    const before = await f.request(held.requestId);
    if (!before) throw new Error("Missing initial request");
    publish.mockClear();
    await f.answer(held.requestId, true);
    const oldAnswer = queuedAnswer(f.approvals, held.requestId);
    if (!oldAnswer) throw new Error("Missing initial answer");
    expect(await gate.adapter.status(held.id)).toEqual(held);
    expect(f.carry).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledOnce();
    const after = await f.request(held.requestId);
    expect(after?.request.text).toEqual(before.request.text);
    expect(after?.request.occurrence).toBeGreaterThan(before.request.occurrence);
    expect(after?.requestHash).not.toBe(before.requestHash);
    expect(queuedAnswer(f.approvals, held.requestId)).toBeUndefined();
    requests.writeAnswer(f.approvals, held.requestId, oldAnswer);
    expect(await gate.adapter.status(held.id)).toEqual(held);
    expect(f.carry).not.toHaveBeenCalled();
    await f.answer(held.requestId);
    const released = await gate.adapter.status(held.id);
    expect(released.outcome, JSON.stringify(released)).toBe("go");
    expect(f.carry).toHaveBeenCalledOnce();
    expect(await f.list()).toEqual([]);
  } finally {
    publish.mockRestore();
    gate.runtime.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("shows the owner the terms and the slot of a meeting", async () => {
  const { prompts, sink } = approvalPrompts();
  const { runtime, slot } = await meetingQuestion(sink as Parameters<typeof meetingQuestion>[0]);
  const [pending] = runtime.pendingApprovals();
  const question = prompts.get(pending!.actionDigest);
  expect(question).toContain("title = meeting");
  expect(question?.split("The choice:")[1]).toContain(slot);
  expect(question).toBe(runtime.approvalPrompt(pending!.actionDigest));
});
