// AUTHORED-BY Claude Opus 5.6
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
/**
 * Version 0.2 of the agreement rules (CM-17): while a replacement is pending, no step is taken
 * under either agreement. The engine keeps such a message, and the adapter sends it once the
 * peer's receipt settles the replacement.
 */
import { A2A_BINDING, a2aResponse } from "@jeswr/agent-reference/bindings/a2a";
import type { ActionIntent } from "@jeswr/agent-reference/core/types";
import type { OutboundGate } from "@jeswr/agent-reference/gates/outbound";
import { actionDigest } from "@jeswr/agent-reference/mechanisms/mandate";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import { CONFIG_TRANSPORT_A2A } from "@jeswr/agent-reference/profile/configurations";
import { AgentRuntime, type OutboundMessage } from "@jeswr/agent-reference/runtime/agent";
import type { HandlerContext, OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { Cast, craftSigned, mandateOf } from "@jeswr/agent-reference/scenarios/common";
import { MemoryLedger } from "@jeswr/agent-reference/store/ledger";
import { MemoryStateStore } from "@jeswr/agent-reference/store/state";
import { BASELINE } from "@jeswr/agent-reference/suites/baseline";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect, test, vi } from "vitest";
import { Adapter, trackCheckpoint } from "../src/adapter.js";
import { approvalRequest } from "../src/approvals.js";
import { answerRequest } from "../src/approve.js";
import { DIRECT_BINDING, peerCarriage } from "../src/carriage.js";

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const step = "urn:step:quote";
const supplier = { name: "supplier", actor: "urn:agent:supplier", party: "urn:party:supplier" };
const buyer = { name: "buyer", actor: "urn:agent:buyer", party: "urn:party:buyer" };
const endpoint = "https://supplier.example/a2a";
const quote = { price: 450, currency: "GBP" };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing fixture value");
  return value;
}

const request = (runtime: AgentRuntime, conversation: string) =>
  runtime.sendMessage(conversation, {
    kind: "invoke",
    body: {
      operation,
      input: {},
      basis: {
        kind: "agreement",
        agreement: required(runtime.conversation(conversation)?.agreementDigest),
      },
    },
    intent: {
      action: "use",
      operation: operation.id,
      target: step,
      recipient: supplier.party,
      conversation,
      parameters: {},
    },
  });

async function fixture({ ask = false }: { ask?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "gate-adapter-waits-"));
  const approvals = join(directory, "approvals");
  mkdirSync(approvals, { mode: 0o700 });
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const rule = (target: string) => ({
    id: `urn:rule:${target}`,
    type: "permission" as const,
    action: "use" as const,
    target,
  });
  await cast.add(supplier, mandateOf("supplier", [rule(operation.id), rule(step)]), [operation.id]);
  await cast.add(
    buyer,
    ask
      ? mandateOf("buyer", [rule(operation.id)], [rule(step)])
      : mandateOf("buyer", [rule(operation.id), rule(step)]),
    [operation.id],
  );
  cast.introduce("supplier", "buyer");
  const trust = required(cast.trust.get("buyer"));
  cast.trust.set("buyer", {
    ...trust,
    keys: trust.keys.map((key) =>
      key.role === "actor" && key.subject === supplier.actor
        ? { ...key, endpoints: [endpoint] }
        : key,
    ),
  });

  const intent = (target: string) => (ctx: HandlerContext) =>
    ({
      action: "use",
      operation: operation.id,
      target,
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      parameters: {},
    }) satisfies ActionIntent;
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Fictional quote",
      pattern: "negotiate",
      access: "public",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    contentProfile: {
      identifiers: ["urn:activity:quote"],
      vocabulary: {
        "terms.price": { type: "number", values: [450] },
        "terms.currency": { type: "code", values: ["GBP"] },
      },
    },
    agreementDelivery: "offeror",
    intentForProposal: intent(operation.id),
    intentForInvoke: intent(step),
    onProposal: (ctx) => ({ type: "accept", intent: intent(operation.id)(ctx) }),
    onInvoke: () => ({
      type: "receipt",
      activity: "urn:activity:quote",
      outcome: "completed",
      final: true,
    }),
  };
  const gates = {
    configuration: { ...BASELINE, versions: { commitments: "0.2" } },
  };
  const peer = (await cast.runtime("supplier", [handler], [], [CONFIG_TRANSPORT_A2A], { gates }))
    .runtime;

  const saved = new MemoryStateStore();
  const ledger = new MemoryLedger();
  /** What reached the peer, in order. */
  const arrived: string[] = [];
  const answers: OutboundMessage[] = [];
  let lose: OutboundMessage["kind"] | undefined;
  const agent = cast.get("buyer");
  async function open() {
    const tracked = trackCheckpoint(saved);
    const loaded = await TrustStore.load(cast.trust.get("buyer"));
    const runtime = await AgentRuntime.create({
      identity: { actor: buyer.actor, party: buyer.party },
      actorKeys: [agent.actorKey],
      mandateJws: agent.mandateJws,
      representationJws: agent.representationJws,
      accepted: [CONFIG_TRANSPORT_A2A],
      trust: loaded,
      handlers: [handler],
      store: tracked.store,
      ledger,
      now,
      retainApprovalPrompts: true,
      gates: { ...gates, resolver: cast.ownListResolver("buyer", loaded) },
    });
    const adapter = new Adapter({
      runtime,
      stateDir: directory,
      approvals,
      operations: new Map([
        ["step", ({ conversation }) => request(runtime, String(conversation))],
        [
          // A change is accepted after the step is released and before either is sent.
          "step-then-change",
          async ({ conversation }) => {
            const released = await request(runtime, String(conversation));
            const change = await offer({ ...quote, replaces: [digest] });
            const accepted = await runtime.receive(carriageBytes(change.wire), {
              binding: DIRECT_BINDING,
            });
            return { ...released, outbound: [...released.outbound, ...accepted.outbound] };
          },
        ],
      ]),
      carry: peerCarriage({ kind: "a2a", actor: supplier.actor, endpoint }, async (_url, frame) => {
        const result = await peer.receive(
          { carriage: "a2a-request", frame },
          { binding: A2A_BINDING },
        );
        arrived.push(result.kind ?? result.disposition);
        const reply = required(result.outbound[0]);
        answers.push(reply);
        if (result.kind === lose) {
          lose = undefined;
          throw new Error("the reply was lost");
        }
        return a2aResponse(carriageBytes(reply.wire), required(result.messageId), frame.path);
      }),
      requestKey: agent.actorKey,
      ledger,
      checkpoint: tracked.checkpoint,
      now,
    });
    await adapter.ready;
    return { runtime, adapter };
  }
  let digest: string;
  let current = await open();
  cleanups.push(() => current.runtime.close());

  const deliver = (out: OutboundMessage | Awaited<ReturnType<typeof craftSigned>>) =>
    current.adapter.receive({
      input: "wire" in out ? carriageBytes(out.wire) : carriageBytes(out),
      binding: DIRECT_BINDING,
    });
  const offer = async (terms: object) => {
    const started = await peer.startNegotiation({
      peer: buyer,
      operation,
      terms: { ...terms },
      models: [],
      discover: false,
      configuration: CONFIG_TRANSPORT_A2A,
    });
    return required(started.outbound[0]);
  };
  const first = await offer(quote);
  await deliver(first);
  digest = (first.message.body as { termsDigest: string }).termsDigest;
  expect(arrived).toEqual(["accept"]);
  /** Accept a replacement whose receipt is lost, so it stays pending for the buyer. */
  const replace = async () => {
    const change = await offer({ ...quote, replaces: [digest] });
    lose = "accept";
    await deliver(change);
    return { conversation: change.conversation, receipt: required(answers.at(-1)) };
  };
  return {
    cast,
    arrived,
    answers,
    first,
    approvals,
    ledger,
    deliver,
    offer,
    digest,
    replace,
    peer,
    get runtime() {
      return current.runtime;
    },
    get adapter() {
      return current.adapter;
    },
    lose: (kind: OutboundMessage["kind"]) => {
      lose = kind;
    },
    async restart() {
      current.runtime.close();
      current = await open();
    },
    advance: (ms: number) => {
      time += ms;
    },
    now,
    async answer(id: string, decision: "approve" | "deny" = "approve") {
      const request = required(await approvalRequest(approvals, id, agent.actorKey));
      await answerRequest(approvals, request, agent.ownerKey, decision, now());
    },
    /** The supplier's signed refusal of an acceptance, in place of its receipt. */
    refuse: async (receipt: OutboundMessage) =>
      craftSigned(cast.get("supplier"), {
        ...receipt.message,
        id: "urn:test:refuse",
        kind: "refuse",
        body: { ref: receipt.message.inReplyTo, reason: "approval-denied" },
      }),
  };
}

test.each([
  false,
  true,
])("sends a step once its agreement is in effect (restart while it waits: %s)", async (restart) => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  expect(proposed).toEqual({
    id: proposed.id,
    outcome: "waiting",
    reason: "pending-agreement",
  });
  for (let i = 0; i < 3; i++) await f.adapter.pollApprovals();
  if (restart) await f.restart();
  expect(await f.adapter.status(proposed.id)).toEqual(proposed);
  expect(f.arrived).toEqual(["accept", "accept"]);
  await f.deliver(receipt);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { conversation, delivery: "completed", messages: [expect.any(String)] },
  });
  expect(f.arrived).toEqual(["accept", "accept", "invoke"]);
  await f.restart();
  await f.adapter.pollApprovals();
  expect(f.arrived).toHaveLength(3);
  expect(f.runtime.agreementMessages()).toEqual([]);
});

test("a refused replacement stops the step that waited under it, and says why", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  await f.deliver(await f.refuse(receipt));
  expect(await f.adapter.status(proposed.id)).toEqual({
    id: proposed.id,
    outcome: "stop",
    reason: "conversation-closed",
  });
  expect(f.arrived).not.toContain("invoke");
});

test("a step that expires while it waits is stopped once and never sent", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  f.advance(366 * 86_400_000);
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "stop", reason: "expired" });
  const rows = f.ledger.entries().length;
  for (let i = 0; i < 3; i++) await f.adapter.pollApprovals();
  expect(f.ledger.entries()).toHaveLength(rows);
  await f.deliver(receipt).catch(() => undefined);
  expect(f.arrived).not.toContain("invoke");
});

test.each([
  "approve",
  "deny",
] as const)("a question about a step comes before its wait (%s, with a restart)", async (decision) => {
  const f = await fixture({ ask: true });
  const { conversation, receipt } = await f.replace();
  const asked = await f.adapter.propose("step", { conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId, decision);
  const answered = await f.adapter.status(asked.id);
  expect(answered).toEqual(
    decision === "approve"
      ? { id: asked.id, outcome: "waiting", reason: "pending-agreement" }
      : { id: asked.id, outcome: "stop", reason: "approval-denied" },
  );
  await f.restart();
  expect(await f.adapter.status(asked.id)).toEqual(answered);
  await f.deliver(receipt);
  expect(await f.adapter.status(asked.id)).toMatchObject(
    decision === "approve" ? { outcome: "go", receipt: { delivery: "completed" } } : answered,
  );
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(
    decision === "approve" ? 1 : 0,
  );
});

test("a step released just before a crash is sent after the restart", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  // The engine admits the receipt and releases the step, and the process stops there.
  const released = await f.runtime.receive(carriageBytes(receipt.wire), {
    binding: DIRECT_BINDING,
  });
  expect(released.outbound.map(({ kind }) => kind)).toEqual(["invoke"]);
  expect(f.arrived).not.toContain("invoke");
  await f.restart();
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed", messages: [released.outbound[0]?.id] },
  });
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
});

test("an uncertain send of a released step is reported as unresolved and not repeated", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  f.lose("invoke");
  await f.deliver(receipt);
  for (let i = 0; i < 3; i++) {
    f.advance(3_600_000);
    await f.adapter.pollApprovals();
  }
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
});

test("a failed lookup is tried again after a growing pause", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const engine = f.runtime as unknown as {
    actionRefusal(opts: object): { reason: string } | undefined;
  };
  const lookup = vi.spyOn(engine, "actionRefusal").mockReturnValue({ reason: "lookup-failed" });
  await f.deliver(receipt);
  const recover = vi.spyOn(f.runtime, "recover");
  for (let i = 0; i < 5; i++) await f.adapter.pollApprovals();
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "waiting" });
  expect(recover).not.toHaveBeenCalled();
  f.advance(30_000);
  for (let i = 0; i < 5; i++) await f.adapter.pollApprovals();
  expect(recover).toHaveBeenCalledTimes(1);
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(recover).toHaveBeenCalledTimes(1);
  lookup.mockRestore();
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(recover).toHaveBeenCalledTimes(2);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
});

test.each([
  "refused",
  "settled",
] as const)("a released step waits when a change overtakes it (change %s)", async (end) => {
  const f = await fixture();
  if (end === "refused") f.lose("accept");
  const proposed = await f.adapter.propose("step-then-change", {
    conversation: f.first.conversation,
  });
  if (end === "refused") {
    // The answer to the change was lost, and the step waits for it.
    expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
    expect(f.arrived).not.toContain("invoke");
    await f.restart();
    await f.deliver(await f.refuse(required(f.answers.at(-1))));
    expect(f.runtime.agreementMessages()).toEqual([]);
    // The step went out once. This supplier had settled the change, so it turns the step down.
    expect(f.arrived.slice(-2)).toEqual(["accept", "rejected"]);
    // The sending of both messages stays uncertain.
    expect(await f.adapter.status(proposed.id)).toMatchObject({
      outcome: "go",
      receipt: { delivery: "unresolved" },
    });
  } else {
    // The receipt ended the agreement that the step rested on, so the step never goes out.
    expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "unresolved" } });
    expect(f.runtime.agreementMessages()).toEqual([]);
    expect(f.arrived).not.toContain("invoke");
  }
});

test.each([
  "approve",
  "deny",
] as const)("a question that comes up when the step is released is asked (%s)", async (decision) => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const { outbound: gate, approvalQuestions } = f.runtime as unknown as {
    outbound: OutboundGate;
    approvalQuestions: Map<string, string>;
  };
  const check = gate.checkMessage.bind(gate);
  let held = false;
  vi.spyOn(gate, "checkMessage").mockImplementation((message, options) => {
    const result = check(message, options);
    if (message.kind !== "invoke" || held) return result;
    held = true;
    const intent: ActionIntent = {
      action: "distribute",
      operation: operation.id,
      target: operation.id,
      recipient: supplier.party,
      conversation: message.conversation,
      parameters: {
        messageDigest: required((options as { documentDigest?: string }).documentDigest),
      },
    };
    approvalQuestions.set(actionDigest(intent), "May I send this step?");
    return {
      ...result,
      outcome: "ask-principal",
      reason: "approval-required",
      undecidedUse: true,
      authorities: [],
      intent,
    };
  });
  await f.deliver(receipt);
  const asked = await f.adapter.status(proposed.id);
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId, decision);
  expect(await f.adapter.status(proposed.id)).toMatchObject(
    decision === "approve"
      ? { outcome: "go", receipt: { delivery: "completed" } }
      : { outcome: "stop", reason: "approval-denied" },
  );
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(
    decision === "approve" ? 1 : 0,
  );
});
