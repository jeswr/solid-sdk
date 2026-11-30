// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80i)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import type { OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { Cast, mandateOf, permit } from "@jeswr/agent-reference/scenarios/common";
import { FileLedger } from "@jeswr/agent-reference/store/ledger";
import { FileStateStore } from "@jeswr/agent-reference/store/state";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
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
    async answer(id: string, expiresOnResume = false) {
      const request = requests.approvalRequest(approvals, id);
      if (!request) throw new Error("Missing approval request");
      await answerRequest(approvals, request, agent.ownerKey, "approve", now());
      expireAnswer = expiresOnResume;
    },
  };
}

test("submits an owner answer retained across a file-ledger restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-crash-tail-"));
  const f = await fixture(directory);
  let gate = await f.open();
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    await f.answer(held.requestId);
    const head = gate.store.load().ledgerAuditHead;
    const committed = gate.ledger.entries();
    gate.runtime.recordObservation({ type: "uncommitted", observedBy: sender.actor });
    expect(gate.ledger.head()).not.toEqual(head);
    gate.store.close();

    gate = await f.open();
    expect(ledgerStatus(directory)).toMatchObject({ head, ledgerHead: head, ledger: { ok: true } });
    expect(gate.ledger.entries()).toEqual(committed);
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

test("publishes the renewed request when an answer expires during resume", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-renewed-request-"));
  const f = await fixture(directory);
  const gate = await f.open();
  const publish = vi.spyOn(requests, "writeRequest");
  try {
    const held = await gate.adapter.propose("offer", {});
    if (held.outcome !== "ask-principal") throw new Error(JSON.stringify(held));
    publish.mockClear();
    await f.answer(held.requestId, true);
    expect(await gate.adapter.status(held.id)).toEqual(held);
    expect(f.carry).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledExactlyOnceWith(
      f.approvals,
      expect.objectContaining({ id: held.requestId }),
      true,
    );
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
