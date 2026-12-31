// AUTHORED-BY Claude Opus 5.6
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */
/**
 * Version 0.2 of the agreement rules (CM-17): while a replacement is pending, no step is taken
 * under either agreement. The engine keeps such a message, and the adapter sends it once the
 * peer's receipt settles the replacement.
 */

import { A2A_BINDING, a2aResponse } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeBytes, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import {
  FictionalAuthorizationServer,
  mcpDiscovery,
  mcpResponse,
  mcpToolList,
  readMcpRequest,
} from "@jeswr/agent-reference/bindings/mcp";
import { digestOf } from "@jeswr/agent-reference/core/canonical";
import type { ActionIntent } from "@jeswr/agent-reference/core/types";
import { ORGANISATION_APPROVAL_TYP } from "@jeswr/agent-reference/gates/approvals";
import type { OutboundGate } from "@jeswr/agent-reference/gates/outbound";
import { generateSigningKey } from "@jeswr/agent-reference/mechanisms/jws";
import { actionDigest } from "@jeswr/agent-reference/mechanisms/mandate";
import {
  signPrincipalInstruction,
  signStatement,
} from "@jeswr/agent-reference/mechanisms/statements";
import { TrustStore } from "@jeswr/agent-reference/mechanisms/trust";
import {
  CONFIG_ED25519,
  CONFIG_TRANSPORT_A2A,
} from "@jeswr/agent-reference/profile/configurations";
import {
  AgentRuntime,
  type OutboundMessage,
  type StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import type { HandlerContext, OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { wireDigest } from "@jeswr/agent-reference/runtime/transmission";
import { Cast, craftSigned, mandateOf, signClaim } from "@jeswr/agent-reference/scenarios/common";
import { MemoryLedger } from "@jeswr/agent-reference/store/ledger";
import { MemoryStateStore } from "@jeswr/agent-reference/store/state";
import { BASELINE } from "@jeswr/agent-reference/suites/baseline";
import type { OwnListEntry } from "@jeswr/agent-reference/trust/resolver";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { AsyncResource } from "async_hooks";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect, test, vi } from "vitest";
import {
  Adapter,
  type Carriage,
  type InboxReceipt,
  type Operation,
  trackCheckpoint,
} from "../src/adapter.js";
import { approvalRequest } from "../src/approvals.js";
import { answerRequest } from "../src/approve.js";
import { DIRECT_BINDING, directCarriage, peerCarriage } from "../src/carriage.js";

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const step = "urn:step:quote";
const supplier = { name: "supplier", actor: "urn:agent:supplier", party: "urn:party:supplier" };
const buyer = { name: "buyer", actor: "urn:agent:buyer", party: "urn:party:buyer" };
const endpoint = "https://supplier.example/a2a";
const counterStep = "urn:step:fictional-counteroffer";
const model = { id: "urn:model:fictional-quote", version: "0.1" };
const quote = { price: 450, currency: "GBP" };
const directory = "urn:directory:buyer";
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing fixture value");
  return value;
}

const request = (runtime: AgentRuntime, conversation: string) => {
  const held = runtime.conversation(conversation);
  return runtime.sendMessage(conversation, {
    kind: "invoke",
    body: {
      operation,
      input: {},
      basis: {
        kind: "agreement",
        agreement: required(held?.agreementDigest ?? held?.agreement),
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
};

/** A message that waits for nothing: a step under 0.2, an offer under 0.1. */
const ordinary = (runtime: AgentRuntime, version: string, conversation: string) =>
  version === "0.2"
    ? request(runtime, conversation)
    : runtime.startNegotiation({
        peer: supplier,
        operation,
        terms: quote,
        models: [],
        discover: false,
        configuration: CONFIG_TRANSPORT_A2A,
      });

async function fixture({
  ask = false,
  version = "0.2",
  counter = false,
  direct01 = false,
  askCounter = false,
  controllers = 0,
  asksToTell = false,
}: {
  ask?: boolean;
  version?: string;
  counter?: boolean;
  /** The supplier asks before it makes a counteroffer. */
  askCounter?: boolean;
  /** Both sides also accept a direct configuration under version 0.1. */
  direct01?: boolean;
  /** How many controllers of the buyer's organisation have to approve a step. */
  controllers?: number;
  /** Whether the buyer's agent may ask its principal about free text for the supplier. */
  asksToTell?: boolean;
} = {}) {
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
  await cast.add(
    supplier,
    mandateOf("supplier", [rule(operation.id), rule(step)], askCounter ? [rule(counterStep)] : []),
    [operation.id],
  );
  await cast.add(
    buyer,
    ask
      ? mandateOf(
          "buyer",
          [rule(operation.id)],
          [
            {
              ...rule(step),
              ...(controllers && {
                approvals: {
                  count: controllers,
                  roles: ["controller"],
                  distinctFromRequester: true,
                },
              }),
            },
          ],
        )
      : mandateOf(
          "buyer",
          [rule(operation.id), rule(step)],
          asksToTell ? [{ ...rule(operation.id), id: "urn:rule:tell", action: "distribute" }] : [],
        ),
    [operation.id],
  );
  cast.introduce("supplier", "buyer");
  const directoryKey = (await generateSigningKey()).key;
  cast.pinIssuer("buyer", directory, directoryKey);
  cast.rule("buyer", {
    id: "urn:rule:directory",
    version: "1",
    source: directory,
    claimTypes: ["organization.role"],
    subjects: "any",
  });
  const holders = await Promise.all(
    Array.from({ length: controllers }, async (_, index) => {
      const holder = { party: `urn:controller:${index}`, key: (await generateSigningKey()).key };
      cast.pinIssuer("buyer", holder.party, holder.key);
      return holder;
    }),
  );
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
      models: [model],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    contentProfile: {
      identifiers: ["urn:activity:quote"],
      vocabulary: {
        "terms.price": { type: "number", values: [450] },
        "terms.currency": { type: "code", values: ["GBP"] },
        "terms.end": { type: "date" },
      },
    },
    agreementDelivery: "offeror",
    agreementEnd: (terms) => terms.toObject().end as string | undefined,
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
    configuration: { ...BASELINE, versions: { commitments: version } },
    ...(direct01 && { configurations: { [CONFIG_ED25519]: BASELINE } }),
    ...(controllers && {
      reliance: {
        id: "urn:reliance:roles",
        rules: [
          {
            id: "urn:reliance:roles:role",
            claimType: "organization.role",
            methods: ["recorded-by-authority"],
            maxAgeDays: 1,
            text: "Use current role statements.",
          },
        ],
      },
    }),
  };
  const countering: OperationHandler = {
    ...handler,
    onProposal: (ctx) => ({
      type: "counter",
      terms: { ...quote, end: "2027-02-01T00:00:00Z" },
      intent: intent(askCounter ? counterStep : operation.id)(ctx),
    }),
  };
  // Counteroffers go directly. A2A is for the rest.
  const configuration = counter ? CONFIG_ED25519 : CONFIG_TRANSPORT_A2A;
  const accepted = [configuration, ...(direct01 ? [CONFIG_ED25519] : [])];
  const { runtime: peer } = await cast.runtime(
    "supplier",
    [counter ? countering : handler],
    [],
    accepted,
    { gates },
  );

  const saved = new MemoryStateStore();
  const ledger = new MemoryLedger();
  /** What reached the peer, in order. */
  const arrived: string[] = [];
  const answers: OutboundMessage[] = [];
  let lose: OutboundMessage["kind"] | undefined;
  /** Whether the answers to repeated messages are lost too. */
  let loseRepeats = false;
  /** Runs when a request leaves, before it reaches the peer. */
  let leaving: ((frame: HttpExchange) => Promise<unknown> | unknown) | undefined;
  let custom: ((runtime: AgentRuntime) => Promise<StepResult>) | undefined;
  let ownList: OwnListEntry[] = [];
  const agent = cast.get("buyer");
  async function open() {
    const tracked = trackCheckpoint(saved);
    const loaded = await TrustStore.load(cast.trust.get("buyer"));
    const resolver = cast.ownListResolver("buyer", loaded);
    const receipts = new Map<string, InboxReceipt>();
    ownList = required((resolver as unknown as { opts: { ownList: OwnListEntry[] } }).opts.ownList);
    const runtime = await AgentRuntime.create({
      identity: { actor: buyer.actor, party: buyer.party },
      actorKeys: [agent.actorKey],
      mandateJws: agent.mandateJws,
      representationJws: agent.representationJws,
      accepted,
      core: { id: "urn:test:scripted-core", version: "1", kind: "scripted" },
      trust: loaded,
      handlers: [
        {
          ...handler,
          // The host notes each offer that was admitted.
          onProposal: (ctx, body) => {
            const { id, createdAt } = required(ctx.message);
            receipts.set(id, {
              id,
              claimType: "message:receipt",
              source: supplier.actor,
              terms: { agreement: null },
              quality: { method: "reported-by-peer", asOf: createdAt },
              content: {},
            });
            return required(handler.onProposal)(ctx, body);
          },
        },
      ],
      store: tracked.store,
      ledger,
      now,
      retainApprovalPrompts: true,
      gates: { ...gates, resolver },
    });
    const adapter = new Adapter({
      runtime,
      stateDir: directory,
      approvals,
      operations: new Map<string, Operation>([
        ["custom", (_input) => required(custom)(runtime)],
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
      carry: counter
        ? directCarriage(peer)
        : peerCarriage({ kind: "a2a", actor: supplier.actor, endpoint }, async (_url, frame) => {
            await leaving?.(frame);
            const result = await peer.receive(
              { carriage: "a2a-request", frame },
              { binding: A2A_BINDING },
            );
            arrived.push(result.kind ?? result.disposition);
            // A peer that has nothing to say, for example to a receipt, gives an empty result.
            if (result.kind === "receipt" && result.outbound.length === 0) {
              const { id } = JSON.parse(Buffer.from(frame.body).toString());
              return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, result: {} }) };
            }
            const reply = required(result.outbound[0]);
            answers.push(reply);
            const repeated = result.disposition === "duplicate";
            if (repeated ? loseRepeats : lose !== undefined && result.kind === lose) {
              if (!repeated) lose = undefined;
              throw new Error("the reply was lost");
            }
            // The answer to a repeated acceptance names no message, so take the id of the request.
            const { id } = JSON.parse(Buffer.from(frame.body).toString()) as { id: string };
            return a2aResponse(carriageBytes(reply.wire), id, frame.path);
          }),
      requestKey: agent.actorKey,
      ledger,
      receipts,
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
      configuration,
    });
    return required(started.outbound[0]);
  };
  const first = await offer(quote);
  await deliver(first);
  digest = (first.message.body as { termsDigest: string }).termsDigest;
  expect(arrived).toEqual(counter ? [] : ["accept"]);
  /** Accept a replacement whose receipt is lost, so it stays pending for the buyer. */
  const replace = async () => {
    const change = await offer({ ...quote, replaces: [digest] });
    lose = "accept";
    loseRepeats = true;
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
    /** The supplier's MCP authorization, and a token for it. */
    channel: async () => {
      const key = cast.get("supplier").actorKey;
      const peerServer = new FictionalAuthorizationServer("https://channel.example", endpoint, key);
      return {
        peerServer,
        token: await peerServer.token(peerServer.authorize({ resource: endpoint })),
      };
    },
    saved,
    directory,
    pin: (gate: { leaving?: typeof leaving; custom?: typeof custom }) => {
      if (gate.leaving) leaving = gate.leaving;
      if (gate.custom) custom = gate.custom;
    },
    get runtime() {
      return current.runtime;
    },
    get adapter() {
      return current.adapter;
    },
    lose: (kind: OutboundMessage["kind"]) => {
      lose = kind;
      loseRepeats = kind === "accept";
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
    /** The next controller approves the action that waits. */
    async controllerApproves() {
      const { party, key } = required(holders.shift());
      const { conversation, actionDigest } = required(current.runtime.pendingApprovals()[0]);
      const issuedAt = now().toISOString();
      const validUntil = new Date(time + 3_600_000).toISOString();
      const role = await signClaim(directoryKey, {
        id: `${party}:role`,
        issuer: directory,
        subject: party,
        claimType: "organization.role",
        method: "recorded-by-authority",
        asOf: issuedAt,
        organization: buyer.party,
        role: "controller",
        subjectKey: key.kid,
        status: "active",
        validFrom: issuedAt,
        validUntil,
      });
      await current.runtime.admitStatements([{ jws: role }], {
        task: conversation,
        taskId: conversation,
        operation: operation.id,
      });
      return current.runtime.submitOrganisationApproval(
        await signStatement(key, ORGANISATION_APPROVAL_TYP, {
          type: "OrganisationApproval",
          id: `${party}:approval`,
          signer: party,
          actor: buyer.actor,
          actionDigest,
          conversation,
          issuedAt,
          validUntil,
        }),
      );
    },
    /** From now on the answers to repeated messages arrive. */
    answerRepeats: () => {
      loseRepeats = false;
    },
    /** The principal blocks the supplier, or ends the block. */
    block: (on: boolean) => {
      if (on) ownList.push({ party: supplier.party, tasks: [], block: true });
      else ownList.pop();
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
  // After a restart the adapter asks again for the receipt that it is missing.
  expect(f.arrived).toEqual(["accept", "accept", ...(restart ? ["duplicate"] : [])]);
  await f.deliver(receipt);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { conversation, delivery: "completed", messages: [expect.any(String)] },
  });
  const asked = ["accept", "accept", ...(restart ? ["duplicate"] : [])];
  expect(f.arrived).toEqual([...asked, "invoke"]);
  await f.restart();
  await f.adapter.pollApprovals();
  expect(f.arrived).toHaveLength(asked.length + 1);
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

test.each(
  ["0.1", "0.2"].flatMap((version) => [[version, false] as const, [version, true] as const]),
)("under version %s, a step goes when enough controllers approve (restart: %s)", async (version, restart) => {
  const f = await fixture({ ask: true, controllers: 2, version });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  expect(asked).toMatchObject({ outcome: "ask-principal" });
  expect(await f.controllerApproves()).toMatchObject({ disposition: "pending-approval" });
  if (restart) await f.restart();
  // The second controller still has to answer, and that takes longer than one poll.
  for (let i = 0; i < 2; i++) expect(await f.adapter.status(asked.id)).toEqual(asked);
  const { outbound } = await f.controllerApproves();
  if (restart) await f.restart();
  expect(outbound).toHaveLength(1);
  expect(await f.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [required(outbound[0]).id] },
  });
});

test.each(
  ["0.1", "0.2"].flatMap((version) => [[version, false] as const, [version, true] as const]),
)("under version %s, an approved receipt is reported as sent (restart: %s)", async (version, restart) => {
  const f = await fixture({ version, asksToTell: true });
  f.pin({
    custom: (runtime) =>
      runtime.sendReceipt(f.first.conversation, {
        activity: "urn:activity:quote",
        outcome: "completed",
        observed: { note: "The private balance is 31400." },
        final: false,
      }),
  });
  const asked = await f.adapter.propose("custom", {});
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId);
  if (restart) {
    // The engine takes the answer, and the process stops before the adapter saves the outcome.
    const step = vi
      .spyOn(f.adapter as unknown as { evidence(): unknown }, "evidence")
      .mockReturnValue({ kind: "unsettled" });
    await f.adapter.status(asked.id);
    step.mockRestore();
    await f.restart();
  }
  expect(await f.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    // After the restart the adapter can't tell whether it arrived.
    receipt: {
      messages: [expect.any(String)],
      delivery: restart ? "unresolved" : "completed",
    },
  });
  expect(f.arrived).toEqual(["accept", "receipt"]);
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

test.each([
  "while the adapter runs",
  "after a restart",
])("an offer that could not leave is sent later, %s", async (when) => {
  const f = await fixture();
  const seen = f.arrived.length;
  let down = true;
  f.pin({
    custom: (runtime) =>
      runtime.startNegotiation({
        peer: supplier,
        operation,
        terms: { ...quote, replaces: [f.digest] },
        models: [],
        discover: false,
        configuration: CONFIG_TRANSPORT_A2A,
      }),
  });
  const { options } = f.adapter as unknown as { options: { carry: Carriage } };
  const { carry } = options;
  // The discovery of the peer's tools fails, before the message is sent.
  const { peerServer, token } = await f.channel();
  const unreachable = peerCarriage(
    { kind: "mcp", actor: supplier.actor, endpoint, token },
    async (_url, frame) => {
      methods.push(readMcpRequest(frame, peerServer).method);
      throw new Error("connection refused");
    },
  );
  const methods: string[] = [];
  options.carry = transmitting((...args) => (down ? unreachable : carry)(...args));
  const proposed = await f.adapter.propose("custom", {});
  await f.adapter.pollApprovals();
  const waiting = { outcome: "go", receipt: { delivery: "waiting" } };
  expect(await f.adapter.status(proposed.id)).toMatchObject(waiting);
  expect(f.arrived).toHaveLength(seen);
  expect(new Set(methods)).toEqual(new Set(["server/discover"]));
  down = false;
  if (when === "after a restart") await f.restart();
  else {
    f.advance(30_000);
    await f.adapter.pollApprovals();
  }
  expect(f.arrived.slice(seen)).toEqual(["propose", "receipt"]);
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(f.arrived.filter((kind) => kind === "propose")).toHaveLength(1);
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
  const release = vi.spyOn(f.runtime, "releaseAgreementMessages");
  for (let i = 0; i < 5; i++) await f.adapter.pollApprovals();
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "waiting" });
  expect(release).not.toHaveBeenCalled();
  f.advance(30_000);
  for (let i = 0; i < 5; i++) await f.adapter.pollApprovals();
  expect(release).toHaveBeenCalledTimes(1);
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(release).toHaveBeenCalledTimes(1);
  lookup.mockRestore();
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(release).toHaveBeenCalledTimes(2);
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
    expect(f.arrived.slice(-2)).toEqual(["duplicate", "rejected"]);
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

/** The gate asks the principal once before it releases a message of this kind. */
function askOnRelease(
  runtime: AgentRuntime,
  kind: OutboundMessage["kind"] = "invoke",
  recipient = supplier.party,
) {
  const { outbound: gate, approvalQuestions } = runtime as unknown as {
    outbound: OutboundGate;
    approvalQuestions: Map<string, string>;
  };
  const check = gate.checkMessage.bind(gate);
  let held = false;
  vi.spyOn(gate, "checkMessage").mockImplementation((message, options) => {
    const result = check(message, options);
    if (message.kind !== kind || held) return result;
    held = true;
    const intent: ActionIntent = {
      action: "distribute",
      operation: operation.id,
      target: operation.id,
      recipient,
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
}

test.each([
  "approve",
  "deny",
] as const)("a question that comes up when the step is released is asked (%s)", async (decision) => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  askOnRelease(f.runtime);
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

test("an in-process peer gets no step while its agreement is pending", async () => {
  const f = await fixture();
  const step = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  const second = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  const receive = vi.spyOn(f.peer, "receive");
  const carry = directCarriage(f.peer);
  expect(await carry(f.runtime, step)).toHaveLength(1);
  expect(f.runtime.messageProgress(step.id)).toEqual({ state: "sent" });
  // A second copy of a message that was sent does not go out.
  expect(await carry(f.runtime, step)).toBe("duplicate");
  expect(receive).toHaveBeenCalledTimes(1);
  await f.replace();
  receive.mockClear();
  expect(await carry(f.runtime, second)).toBe("waiting");
  expect(receive).not.toHaveBeenCalled();
  expect(f.runtime.messageProgress(second.id)).toEqual({ state: "kept", released: true });
});

test.each([
  "a change",
  "a failure",
  "a stop that ends at once",
] as const)("no tool is called when %s comes up while the peer's tools are read", async (event) => {
  const f = await fixture();
  const step = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  const server = new FictionalAuthorizationServer(
    "https://channel.example",
    endpoint,
    f.cast.get("supplier").actorKey,
  );
  const token = await server.token(server.authorize({ resource: endpoint }));
  const methods: string[] = [];
  let failing = event === "a failure";
  const carry = peerCarriage(
    { kind: "mcp", actor: supplier.actor, endpoint, token },
    async (_url, frame) => {
      const { id, method } = readMcpRequest(frame, server);
      methods.push(method);
      if (failing) throw new Error("connection refused");
      if (method === "server/discover") {
        await f.replace();
        return { ...frame, body: envelopeBytes(mcpDiscovery(id)) };
      }
      return { ...frame, body: envelopeBytes(mcpToolList(id, "Fictional quotes")) };
    },
  );
  if (event === "a stop that ends at once") {
    const running = f.runtime.principalControl();
    vi.spyOn(f.runtime, "principalControl").mockReturnValueOnce({ ...running, stopped: true });
    await expect(carry(f.runtime, step)).rejects.toThrow("did not complete");
    expect(methods).toEqual([]);
  } else if (failing) await expect(carry(f.runtime, step)).rejects.toThrow("did not complete");
  else expect(await carry(f.runtime, step)).toBe("waiting");
  failing = false;
  expect(methods).not.toContain("tools/call");
  // Nothing was sent, so the engine still keeps the step.
  expect(f.runtime.messageProgress(step.id)).toEqual({ state: "kept", released: true });
});

test.each([
  "0.1",
  "0.2",
])("no tool is called when the mandate is withdrawn while the peer's tools are read (version %s)", async (version) => {
  const f = await fixture({ version });
  const started =
    version === "0.2"
      ? await request(f.runtime, f.first.conversation)
      : await f.runtime.startNegotiation({
          peer: supplier,
          operation,
          terms: quote,
          models: [],
          discover: false,
          configuration: CONFIG_TRANSPORT_A2A,
        });
  const out = required(started.outbound[0]);
  const server = new FictionalAuthorizationServer(
    "https://channel.example",
    endpoint,
    f.cast.get("supplier").actorKey,
  );
  const token = await server.token(server.authorize({ resource: endpoint }));
  const methods: string[] = [];
  const carry = peerCarriage(
    { kind: "mcp", actor: supplier.actor, endpoint, token },
    async (_url, frame) => {
      const { id, method } = readMcpRequest(frame, server);
      methods.push(method);
      if (method === "server/discover") return { ...frame, body: envelopeBytes(mcpDiscovery(id)) };
      expect(await f.runtime.revokeMandate()).toMatchObject({ revoked: true });
      return { ...frame, body: envelopeBytes(mcpToolList(id, "Fictional quotes")) };
    },
  );
  await expect(carry(f.runtime, out)).rejects.toThrow("did not complete");
  expect(methods).toEqual(["server/discover", "tools/list"]);
  expect(f.runtime.transmissions().find(({ messageId }) => messageId === out.id)).toBeUndefined();
});

test("a crash in the middle of a send repeats the same signed step", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const sent: string[] = [];
  let crash = true;
  f.pin({
    leaving: (frame) => {
      sent.push(Buffer.from(frame.body).toString());
      if (!crash) return;
      // The attempt is saved, and the process stops before the peer gets anything.
      crash = false;
      f.runtime.close();
      throw new Error("the process stopped");
    },
  });
  await f.deliver(receipt).catch(() => undefined);
  await f.restart();
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
  const steps = sent.filter((body) => body.includes("urn:op:fictional-quote"));
  expect(steps.at(-1)).toBe(steps[0]);
});

test.each([
  "waits",
  "waits after an approval",
  "was released",
  "is an offer",
] as const)("after a crash before the adapter saves, the status is unknown for a step that %s", async (kind) => {
  const f = await fixture({ ask: kind === "waits after an approval" });
  if (kind === "waits after an approval") {
    const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
    if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
    const { receipt } = await f.replace();
    const statuses = join(f.directory, "proposals");
    const copy = join(f.directory, "copy");
    cpSync(statuses, copy, { recursive: true });
    await f.answer(asked.requestId);
    expect(await f.adapter.status(asked.id)).toMatchObject({ outcome: "waiting" });
    cpSync(copy, statuses, { recursive: true });
    await f.restart();
    // Nothing on record says which message the approval was for, so the host does not guess.
    const unknown = { id: asked.id, outcome: "unknown", reason: "interrupted" };
    expect(await f.adapter.status(asked.id)).toEqual(unknown);
    // The change was made, so the approved step rests on an agreement that has ended.
    await f.deliver(receipt);
    expect(await f.adapter.status(asked.id)).toEqual(unknown);
    expect(f.arrived).not.toContain("invoke");
    return;
  }
  let restarted = false;
  const change = kind === "waits" ? await f.replace() : undefined;
  const conversation = change?.conversation ?? f.first.conversation;
  const statuses = join(f.directory, "proposals");
  const copy = join(f.directory, "copy");
  f.pin({
    custom: async (runtime) => {
      const result = await (kind === "is an offer"
        ? runtime.startNegotiation({
            peer: supplier,
            operation,
            terms: { ...quote, replaces: [f.digest] },
            models: [],
            discover: false,
            configuration: CONFIG_TRANSPORT_A2A,
          })
        : request(runtime, conversation));
      cpSync(statuses, copy, { recursive: true });
      runtime.close();
      return { ...result, outbound: [] };
    },
    leaving: () => {
      if (!restarted) throw new Error("the process stopped");
    },
  });
  const { id } = await f.adapter.propose("custom", {});
  restarted = true;
  rmSync(statuses, { recursive: true });
  cpSync(copy, statuses, { recursive: true });
  await f.restart();
  // Nothing saved says which messages the operation made, so the host does not guess.
  const unknown = { id, outcome: "unknown", reason: "interrupted" };
  expect(await f.adapter.status(id)).toEqual(unknown);
  if (change) await f.deliver(change.receipt);
  expect(await f.adapter.status(id)).toEqual(unknown);
  // The message still went out, once.
  const sent = kind === "is an offer" ? "propose" : "invoke";
  expect(f.arrived.filter((arrival) => arrival === sent)).toHaveLength(1);
});

test("each waiting step keeps its own pause", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const first = await f.adapter.propose("step", { conversation });
  const second = await f.adapter.propose("step", { conversation });
  const [a, b] = f.runtime.agreementMessages().map(({ id }) => id);
  const engine = f.runtime as unknown as {
    actionRefusal(opts: object): { reason: string } | undefined;
  };
  const lookup = vi.spyOn(engine, "actionRefusal").mockReturnValue({ reason: "lookup-failed" });
  const release = vi.spyOn(f.runtime, "releaseAgreementMessages");
  await f.deliver(receipt);
  expect(release.mock.calls).toEqual([[[a, b]]]);
  const { tries } = (f.adapter as unknown as { retries: { tries: Map<string, { next: number }> } })
    .retries;
  required(tries.get(required(a))).next += 3_600_000;
  release.mockClear();
  lookup.mockRestore();
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(release.mock.calls).toEqual([[[b]]]);
  expect(await f.adapter.status(first.id)).toMatchObject({ outcome: "waiting" });
  expect(await f.adapter.status(second.id)).toMatchObject({ outcome: "go" });
});

test("what a reply leads to is sent, and is not part of the proposal", async () => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const receive = f.runtime.receive.bind(f.runtime);
  let followed = false;
  vi.spyOn(f.runtime, "receive").mockImplementation(async (...args) => {
    const result = await receive(...args);
    if (result.kind !== "receipt" || followed || !f.arrived.includes("invoke")) return result;
    // The reply to the step leads to one more message, and its own reply is lost.
    followed = true;
    const more = required((await request(f.runtime, conversation)).outbound[0]);
    f.lose("invoke");
    return { ...result, outbound: [more] };
  });
  await f.deliver(receipt);
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(2);
  const outcome = await f.adapter.status(proposed.id);
  expect(outcome).toMatchObject({ outcome: "go", receipt: { delivery: "completed" } });
  if (outcome.outcome === "go") expect(outcome.receipt.messages).toHaveLength(1);
});

test("an acceptance that was sent goes again when the process stopped before its reply was read", async () => {
  const f = await fixture();
  const change = await f.offer({ ...quote, replaces: [f.digest] });
  const receive = f.runtime.receive.bind(f.runtime);
  let calls = 0;
  vi.spyOn(f.runtime, "receive").mockImplementation(async (...args) => {
    if (++calls > 1) throw new Error("the process stopped");
    return receive(...args);
  });
  await f.deliver(change).catch(() => undefined);
  const { conversation } = change;
  expect(f.runtime.transmissions().at(-1)).toMatchObject({ status: "sent" });
  const proposed = await f.adapter.propose("step", { conversation });
  expect(proposed).toMatchObject({ outcome: "waiting" });
  await f.restart();
  expect(f.arrived).toEqual(["accept", "accept", "duplicate", "invoke"]);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
});

test("an acceptance without its final answer goes again while the adapter runs", async () => {
  const f = await fixture();
  const { conversation } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const repeats = () => f.arrived.filter((kind) => kind === "duplicate").length;
  await f.adapter.pollApprovals();
  expect(repeats()).toBe(0);
  f.advance(30_000);
  for (let i = 0; i < 3; i++) await f.adapter.pollApprovals();
  expect(repeats()).toBe(1);
  // The pause has doubled.
  f.advance(30_000);
  await f.adapter.pollApprovals();
  expect(repeats()).toBe(1);
  f.answerRepeats();
  f.advance(30_000);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
  expect(repeats()).toBe(2);
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(repeats()).toBe(2);
});

/** A carriage of the test that stands for one that uses the engine's `transmit`. */
const transmitting = (carry: Carriage): Carriage =>
  Object.assign(carry, { transmits: true as const });

type Internals = {
  options: { carry: Carriage };
  dispatch(out: OutboundMessage[]): Promise<unknown>;
  answered(...args: unknown[]): unknown;
};

test("a due step ends at its expiry even when its carriage always fails first", async () => {
  const f = await fixture();
  const { options } = f.adapter as unknown as Internals;
  options.carry = transmitting(async () => {
    throw new Error("the peer's tools could not be read");
  });
  const proposed = await f.adapter.propose("step", { conversation: f.first.conversation });
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
  f.advance(366 * 86_400_000);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
  expect(f.runtime.agreementMessages()).toEqual([]);
});

test("an answered question takes no message of another hold of the same action", async () => {
  const f = await fixture();
  const { conversation } = await f.replace();
  const { id } = await f.adapter.propose("step", { conversation });
  const [kept] = f.runtime.agreementMessages();
  const other = { ...required(kept), id: "urn:uuid:other", approval: "sha-256:other" };
  vi.spyOn(f.runtime, "agreementMessages").mockReturnValue([other]);
  vi.spyOn(f.runtime, "messageProgress").mockReturnValue({ state: "kept", released: false });
  const adapter = f.adapter as unknown as Internals;
  const file = join(f.directory, "proposals", id);
  const members = () =>
    JSON.parse(readFileSync(file, "utf8")).members.map((member: { id: string }) => member.id);
  for (const kind of ["declined", "unreleased"])
    adapter.answered(id, other.approval, { kind }, [], "not-authorised", true);
  expect(members()).not.toContain(other.id);
});

test.each([
  "a2a",
  "mcp",
] as const)("an error in place of a result leaves the send uncertain (%s)", async (kind) => {
  const f = await fixture();
  const step = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  const server = new FictionalAuthorizationServer(
    "https://channel.example",
    endpoint,
    f.cast.get("supplier").actorKey,
  );
  const token = await server.token(server.authorize({ resource: endpoint }));
  const route = { actor: supplier.actor, endpoint };
  const carry = peerCarriage(
    kind === "mcp" ? { ...route, kind, token } : { ...route, kind },
    async (_url, frame) => {
      const { id, method } = JSON.parse(Buffer.from(frame.body).toString());
      if (method === "server/discover") return { ...frame, body: envelopeBytes(mcpDiscovery(id)) };
      if (method === "tools/list")
        return { ...frame, body: envelopeBytes(mcpToolList(id, "Fictional quotes")) };
      const error = { code: -32603, message: "Internal error" };
      return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, error }) };
    },
  );
  expect(await carry(f.runtime, step)).toBe("uncertain");
  expect(f.runtime.transmissions().at(-1)).toMatchObject({
    messageId: step.id,
    status: "uncertain",
  });
});

test("an error for one message does not hold back the others of its batch", async () => {
  const f = await fixture();
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  const failing = peerCarriage(
    { kind: "a2a", actor: supplier.actor, endpoint },
    async (_url, frame) => {
      const { id } = JSON.parse(Buffer.from(frame.body).toString());
      const error = { code: -32603, message: "Internal error" };
      return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, error }) };
    },
  );
  let first = true;
  options.carry = transmitting((runtime, out) => {
    const chosen = first ? failing : carry;
    first = false;
    return chosen(runtime, out);
  });
  f.pin({
    custom: async (runtime) => {
      const one = await request(runtime, f.first.conversation);
      const two = await request(runtime, f.first.conversation);
      return { ...one, outbound: [...one.outbound, ...two.outbound] };
    },
  });
  const proposed = await f.adapter.propose("custom", {});
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "unresolved" } });
  if (proposed.outcome === "go") expect(proposed.receipt.messages).toHaveLength(2);
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
});

test("a stop between the two discovery requests holds back the second", async () => {
  const f = await fixture();
  const step = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  const server = new FictionalAuthorizationServer(
    "https://channel.example",
    endpoint,
    f.cast.get("supplier").actorKey,
  );
  const token = await server.token(server.authorize({ resource: endpoint }));
  const methods: string[] = [];
  const running = f.runtime.principalControl();
  const carry = peerCarriage(
    { kind: "mcp", actor: supplier.actor, endpoint, token },
    async (_url, frame) => {
      const { id, method } = readMcpRequest(frame, server);
      methods.push(method);
      vi.spyOn(f.runtime, "principalControl").mockReturnValue({ ...running, stopped: true });
      return { ...frame, body: envelopeBytes(mcpDiscovery(id)) };
    },
  );
  await expect(carry(f.runtime, step)).rejects.toThrow("did not complete");
  expect(methods).toEqual(["server/discover"]);
  expect(f.runtime.messageProgress(step.id)).toEqual({ state: "kept", released: true });
});

test.each([
  "due",
  "owed",
] as const)("a stop during a send holds back the next message (%s)", async (list) => {
  const f = await fixture();
  const messages = [
    required((await request(f.runtime, f.first.conversation)).outbound[0]),
    required((await request(f.runtime, f.first.conversation)).outbound[0]),
  ];
  const running = f.runtime.principalControl();
  const adapter = f.adapter as unknown as Internals & {
    retries: { tries: Map<string, unknown> };
    advanceAgreements(): Promise<void>;
  };
  if (list === "owed") {
    vi.spyOn(f.runtime, "agreementMessages").mockReturnValue([]);
    vi.spyOn(f.runtime, "owedCommitments").mockReturnValue(messages);
  }
  const sent: string[] = [];
  adapter.options.carry = transmitting(async (_runtime, { id }) => {
    sent.push(id);
    vi.spyOn(f.runtime, "principalControl").mockReturnValue({ ...running, stopped: true });
    return "waiting";
  });
  await adapter.advanceAgreements();
  expect(sent).toHaveLength(1);
  expect(adapter.retries.tries.has(required(messages.find(({ id }) => id !== sent[0])).id)).toBe(
    false,
  );
});

test("a new question that names no message keeps an approved proposal from being completed", async () => {
  const f = await fixture({ ask: true });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId);
  const [question] = f.runtime.pendingApprovals();
  const submit = f.runtime.submitApproval.bind(f.runtime);
  vi.spyOn(f.runtime, "submitApproval").mockImplementation(async (jws) => {
    const result = await submit(jws);
    const { message: _, ...next } = required(question);
    const pending = f.runtime.pendingApprovals();
    vi.spyOn(f.runtime, "pendingApprovals").mockReturnValue([
      ...pending,
      { ...next, actionDigest: digestOf("another question") },
    ]);
    return result;
  });
  expect(await f.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
});

test("a refused reply does not complete the step that it names", async () => {
  const f = await fixture();
  f.lose("invoke");
  const proposed = await f.adapter.propose("step", { conversation: f.first.conversation });
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "unresolved" } });
  if (proposed.outcome !== "go") throw new Error("not released");
  const id = required(proposed.receipt.messages[0]);
  const file = join(f.directory, "proposals", proposed.id);
  const open = () => JSON.parse(readFileSync(file, "utf8")).exchanging ?? [];
  expect(open()).toEqual([id]);
  const own = required(f.answers.find(({ message }) => message.inReplyTo === id));
  const receive = vi.spyOn(f.runtime, "receive").mockResolvedValueOnce({
    decisions: [],
    disposition: "rejected",
    messageId: own.id,
    reason: "not-authorised",
    outbound: [],
  });
  vi.spyOn(f.runtime, "answeredMessage").mockReturnValueOnce(id);
  await f.deliver(own);
  expect(open()).toEqual([id]);
  receive.mockRestore();
  vi.mocked(f.runtime.answeredMessage).mockRestore();
  await f.deliver(own);
  expect(open()).toEqual([]);
});

test.each([
  "0.1",
  "0.2",
])("a reply that is refused on its way back leaves the delivery unresolved (version %s)", async (version) => {
  const f = await fixture({ version });
  f.pin({ custom: (runtime) => ordinary(runtime, version, f.first.conversation) });
  vi.spyOn(f.runtime, "receive").mockResolvedValueOnce({
    decisions: [],
    disposition: "rejected",
    messageId: "urn:uuid:refused-reply",
    reason: "not-authorised",
    outbound: [],
  });
  expect(await f.adapter.propose("custom", {})).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
});

test.each([
  "0.1",
  "0.2",
])("a result without a message is no reply, and completes the delivery (version %s)", async (version) => {
  const f = await fixture({ version });
  const { options } = f.adapter as unknown as Internals;
  options.carry = peerCarriage(
    { kind: "a2a", actor: supplier.actor, endpoint },
    async (_url, frame) => {
      const { id } = JSON.parse(Buffer.from(frame.body).toString());
      return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, result: {} }) };
    },
  );
  const receive = vi.spyOn(f.runtime, "receive");
  f.pin({ custom: (runtime) => ordinary(runtime, version, f.first.conversation) });
  expect(await f.adapter.propose("custom", {})).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
  expect(await receive.mock.results[0]?.value).toMatchObject({ reason: "no-structured-content" });
});

const internalError = { code: -32603, message: "Internal error" };
/** Under 0.2 these answers were already read this way. */
const control = { "0.1": "", "0.2": " (control)" } as const;
const unknownMethod = { code: -32601, message: "Method not found" };
test.each(
  (["0.1", "0.2"] as const).flatMap(
    (version) =>
      [
        [
          version,
          `an error in place of a result${control[version]}`,
          { error: internalError },
          "uncertain",
        ],
        [
          version,
          `an error beside a result${control[version]}`,
          { error: internalError, result: {} },
          "uncertain",
        ],
        [version, "an unknown method", { error: unknownMethod }, "uncertain"],
        [
          version,
          "an unknown method and a result",
          { error: unknownMethod, result: {} },
          "uncertain",
        ],
        [version, `no result and no error${control[version]}`, {}, "uncertain"],
        [version, "a null error beside a result (control)", { error: null, result: {} }, "sent"],
      ] as const,
  ),
)("under version %s, %s is recorded as it was", async (version, _name, answer, status) => {
  const f = await fixture({ version });
  const { options } = f.adapter as unknown as Internals;
  options.carry = peerCarriage(
    { kind: "a2a", actor: supplier.actor, endpoint },
    async (_url, frame) => {
      const { id } = JSON.parse(Buffer.from(frame.body).toString());
      return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, ...answer }) };
    },
  );
  f.pin({ custom: (runtime) => ordinary(runtime, version, f.first.conversation) });
  expect(await f.adapter.propose("custom", {})).toMatchObject({
    outcome: "go",
    receipt: { delivery: status === "sent" ? "completed" : "unresolved" },
  });
  expect(f.runtime.transmissions().at(-1)).toMatchObject({ status });
});

test("another caller's question that names no message does not make an approval unknown", async () => {
  const f = await fixture({ ask: true });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  const file = join(f.directory, "proposals", asked.id);
  const { members: _, ...unnamed } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify(unnamed));
  await f.answer(asked.requestId);
  let submitted = false;
  const [hold] = f.runtime.pendingApprovals();
  const { message: _message, ...question } = required(hold);
  vi.spyOn(f.runtime, "pendingApprovals").mockImplementation(() => [
    submitted ? { ...question, actionDigest: digestOf("another caller") } : question,
  ]);
  vi.spyOn(f.runtime, "submitApproval").mockImplementation(async () => {
    submitted = true;
    const adapter = f.adapter as unknown as { evidence(): unknown };
    vi.spyOn(adapter, "evidence").mockReturnValue({ kind: "unreleased" });
    return { decisions: [], disposition: "rejected", reason: "not-authorised", outbound: [] };
  });
  expect(await f.adapter.status(asked.id)).toMatchObject({ outcome: "stop" });
});

test("a proposal with an acceptance is completed only with the final answer", async () => {
  const f = await fixture();
  const change = await f.offer({ ...quote, replaces: [f.digest] });
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  // The peer gives a result, and its final answer is not in it.
  options.carry = transmitting(async (runtime, out) => {
    await carry(runtime, out);
    return [];
  });
  f.pin({
    custom: (runtime) => runtime.receive(carriageBytes(change.wire), { binding: DIRECT_BINDING }),
  });
  const proposed = await f.adapter.propose("custom", {});
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "unresolved" } });
  options.carry = carry;
  await f.deliver(required(f.answers.at(-1)));
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
});

test("a refused approval takes no message that another caller parks", async () => {
  const f = await fixture({ ask: true });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  // The question names no message.
  const file = join(f.directory, "proposals", asked.id);
  const { members: _, ...unnamed } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify(unnamed));
  await f.answer(asked.requestId);
  let parked = false;
  const holds = f.runtime.pendingApprovals.bind(f.runtime);
  vi.spyOn(f.runtime, "pendingApprovals").mockImplementation(() =>
    parked ? [] : holds().map(({ message: _message, ...hold }) => hold),
  );
  const messages = f.runtime.agreementMessages.bind(f.runtime);
  vi.spyOn(f.runtime, "agreementMessages").mockImplementation(
    () =>
      [
        ...messages(),
        ...(parked
          ? [{ id: "urn:uuid:parked", conversation: f.first.conversation, state: "waiting" }]
          : []),
      ] as ReturnType<typeof messages>,
  );
  vi.spyOn(f.runtime, "submitApproval").mockImplementation(async () => {
    // The mandate no longer allows the action, and another caller's step comes to wait.
    parked = true;
    const adapter = f.adapter as unknown as { evidence(): unknown };
    vi.spyOn(adapter, "evidence").mockReturnValue({ kind: "refused", reason: "not-authorised" });
    return { decisions: [], disposition: "rejected", reason: "not-authorised", outbound: [] };
  });
  const outcome = await f.adapter.status(asked.id);
  expect(outcome).toMatchObject({ outcome: "stop", reason: "not-authorised" });
  expect(readFileSync(file, "utf8")).not.toContain("urn:uuid:parked");
});

test.each([
  "operation",
  "approval",
])("what another caller saves during an %s belongs to no proposal", async (when) => {
  const f = await fixture({ ask: true });
  const others: string[] = [];
  /** Another part of the program makes an offer that does not leave. */
  const other = async () => {
    const { outbound } = await f.runtime.startNegotiation({
      peer: supplier,
      operation,
      terms: { ...quote, replaces: [f.digest] },
      models: [],
      discover: false,
      configuration: CONFIG_TRANSPORT_A2A,
    });
    others.push(required(outbound[0]).id);
  };
  const caller = new AsyncResource("another caller");
  f.pin({
    custom: async (runtime) => {
      if (when === "operation") await caller.runInAsyncScope(other);
      return request(runtime, f.first.conversation);
    },
  });
  const asked = await f.adapter.propose("custom", {});
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  if (when === "approval") {
    await f.answer(asked.requestId);
    const submit = f.runtime.submitApproval.bind(f.runtime);
    vi.spyOn(f.runtime, "submitApproval").mockImplementation(async (jws) => {
      const result = submit(jws);
      await caller.runInAsyncScope(other);
      return result;
    });
    expect(await f.adapter.status(asked.id)).toMatchObject({
      outcome: "go",
      receipt: { messages: [expect.any(String)] },
    });
  }
  const file = readFileSync(join(f.directory, "proposals", asked.id), "utf8");
  expect(others).toHaveLength(1);
  expect(file).not.toContain(others[0]);
});

const offerAgain = (runtime: AgentRuntime, digest: string, configuration: string) =>
  runtime.startNegotiation({
    peer: supplier,
    operation,
    terms: { ...quote, replaces: [digest] },
    models: [],
    discover: false,
    configuration,
  });

type Fixture = Awaited<ReturnType<typeof fixture>>;
/** Look for messages that are still due, until every pause is over. */
const pollLater = async (f: Fixture) => {
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
};
const statusOf = (f: Fixture, message: string) =>
  f.runtime.transmissions().find(({ messageId }) => messageId === message)?.status;
/** What the record says about each attempt to send this message. */
const attemptsOf = (f: Fixture, sent: string) =>
  f.ledger
    .entries()
    .map(({ record }) => record as Record<string, unknown>)
    .filter(({ type, message }) => type === "transmission" && message === sent)
    .map(({ status }) => status);
/** What the engine's saved state says about this message. */
const savedStatus = (f: Fixture, message: string) => f.saved.load().transmissions[message]?.status;

test("a counteroffer goes back as the reply, and nothing sends it on its own", async () => {
  const f = await fixture({ counter: true });
  const mine = required((await offerAgain(f.runtime, f.digest, CONFIG_ED25519)).outbound[0]);
  const { outbound } = await f.peer.receive(carriageBytes(mine.wire), { binding: DIRECT_BINDING });
  const counter = required(outbound[0]);
  expect(f.peer.conversation(counter.conversation)?.openProposal).toMatchObject({
    id: counter.id,
    by: "self",
  });
  expect(f.peer.agreementMessages()).toEqual([]);
  // The peer that asks again with the same message still gets it.
  const repeated = await f.peer.receive(carriageBytes(mine.wire), { binding: DIRECT_BINDING });
  expect(repeated.outbound.map(({ id }) => id)).toEqual([counter.id]);
});

test("a counteroffer that a question held is listed once the answer lets it go", async () => {
  const f = await fixture({ counter: true });
  const mine = required((await offerAgain(f.runtime, f.digest, CONFIG_ED25519)).outbound[0]);
  askOnRelease(f.peer, "propose", buyer.party);
  const held = await f.peer.receive(carriageBytes(mine.wire), { binding: DIRECT_BINDING });
  const digest = required(held.pendingApproval).actionDigest;
  const { outbound } = await f.peer.submitApproval(
    await f.cast.approval("supplier", digest, mine.conversation),
  );
  expect(outbound.map(({ kind }) => kind)).toEqual(["propose"]);
  // Its call is over, so the host has to find it.
  expect(f.peer.agreementMessages()).toMatchObject([
    { id: required(outbound[0]).id, state: "due" },
  ]);
});

test("a counteroffer that the principal allowed has no independent retry", async () => {
  const f = await fixture({ counter: true, askCounter: true });
  const mine = required((await offerAgain(f.runtime, f.digest, CONFIG_ED25519)).outbound[0]);
  const held = await f.peer.receive(carriageBytes(mine.wire), { binding: DIRECT_BINDING });
  const digest = required(held.pendingApproval).actionDigest;
  const { outbound } = await f.peer.submitApproval(
    await f.cast.approval("supplier", digest, mine.conversation),
  );
  expect(outbound.map(({ kind }) => kind)).toEqual(["propose"]);
  expect(f.peer.agreementMessages()).toEqual([]);
});

test("an offer that follows the peer's description goes at once, and is not listed", async () => {
  const f = await fixture();
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  const listed: unknown[] = [];
  options.carry = transmitting(async (runtime, out) => {
    if (out.kind === "propose") listed.push(...runtime.agreementMessages());
    return carry(runtime, out);
  });
  const seen = f.arrived.length;
  f.pin({
    custom: (runtime) =>
      runtime.startNegotiation({
        peer: supplier,
        operation,
        terms: { ...quote, replaces: [f.digest] },
        models: [model],
      }),
  });
  await f.adapter.propose("custom", {});
  expect(f.arrived.slice(seen)).toEqual(["describe", "propose", "receipt"]);
  expect(listed).toEqual([]);
  await pollLater(f);
  expect(f.arrived.filter((kind) => kind === "propose")).toHaveLength(1);
});

test("an offer after discovery is listed once the answer to a question lets it go", async () => {
  const f = await fixture({ counter: true });
  askOnRelease(f.runtime, "propose");
  const bytes = (out: OutboundMessage | undefined) => carriageBytes(required(out).wire);
  const asked = await f.runtime.startNegotiation({
    peer: supplier,
    operation,
    terms: { ...quote, replaces: [f.digest] },
    models: [model],
  });
  const described = await f.peer.receive(bytes(asked.outbound[0]), { binding: DIRECT_BINDING });
  const held = await f.runtime.receive(bytes(described.outbound[0]), { binding: DIRECT_BINDING });
  const digest = required(held.pendingApproval).actionDigest;
  const { outbound } = await f.runtime.submitApproval(
    await f.cast.approval("buyer", digest, required(asked.conversation)),
  );
  expect(f.runtime.agreementMessages()).toMatchObject([
    { id: required(outbound[0]).id, state: "due" },
  ]);
});

test("an offer that a question held is sent later when it could not leave", async () => {
  const f = await fixture();
  const seen = f.arrived.length;
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  f.pin({ custom: (runtime) => offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A) });
  askOnRelease(f.runtime, "propose");
  const asked = await f.adapter.propose("custom", {});
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  options.carry = transmitting(async () => "not-sent");
  await f.answer(asked.requestId);
  expect(await f.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "waiting" },
  });
  options.carry = carry;
  await f.restart();
  await pollLater(f);
  expect(f.arrived.slice(seen)).toEqual(["propose", "receipt"]);
  expect(await f.adapter.status(asked.id)).toMatchObject({ receipt: { delivery: "completed" } });
});

test("an offer that the poll sends first goes once", async () => {
  const f = await fixture({ counter: true });
  const { outbound } = await offerAgain(f.runtime, f.digest, CONFIG_ED25519);
  const offered = required(outbound[0]).id;
  await pollLater(f);
  expect(savedStatus(f, offered)).toBe("sent");
  // The program that made the offer comes later with its own copy.
  const adapter = f.adapter as unknown as { dispatch(out: unknown[]): Promise<unknown> };
  const receive = vi.spyOn(f.peer, "receive");
  await adapter.dispatch([...outbound]);
  await pollLater(f);
  expect(receive).not.toHaveBeenCalled();
  expect(attemptsOf(f, offered)).toEqual(["attempting", "sent"]);
  expect(f.runtime.agreementMessages()).toEqual([]);
});

test.each([
  "fails",
  "hides it",
])("an offer that could not be saved leaves the status unknown when its operation %s", async (way) => {
  const f = await fixture();
  const seen = f.arrived.length;
  const save = f.saved.save.bind(f.saved);
  const disk = vi.spyOn(f.saved, "save");
  f.pin({
    custom: async (runtime) => {
      disk.mockImplementation((state) => {
        if (Object.keys(state.domain).some((key) => key.startsWith("_agreementDue:")))
          throw new Error("the disk is full");
        save(state);
      });
      try {
        return await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
      } catch (error) {
        if (way === "fails") throw error;
        return { disposition: "accepted", decisions: [], outbound: [] };
      }
    },
  });
  const { id } = await f.adapter.propose("custom", {});
  const unknown = { id, outcome: "unknown", reason: "interrupted" };
  expect(await f.adapter.status(id)).toEqual(unknown);
  disk.mockRestore();
  await f.restart();
  await f.adapter.pollApprovals();
  expect(await f.adapter.status(id)).toEqual({ ...unknown, reason: "outcome-not-recorded" });
  expect(f.runtime.agreementMessages()).toEqual([]);
  expect(f.arrived).toHaveLength(seen);
});

test("an offer whose save failed is named once another caller's save takes it along", async () => {
  const f = await fixture();
  const save = f.saved.save.bind(f.saved);
  const disk = vi.spyOn(f.saved, "save");
  let offered = "";
  f.pin({
    custom: async (runtime) => {
      disk.mockImplementation((state) => {
        const due = Object.keys(state.domain).find((key) => key.startsWith("_agreementDue:"));
        if (!due) return save(state);
        offered = due.slice("_agreementDue:".length);
        throw new Error("the disk is full");
      });
      return offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
    },
  });
  const { id } = await f.adapter.propose("custom", {});
  disk.mockRestore();
  expect(offered).not.toBe("");
  await request(f.runtime, f.first.conversation);
  await f.adapter.pollApprovals();
  expect(await f.adapter.status(id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [offered] },
  });
});

/** Let the saves fail that the condition picks. */
const failSaves = (
  store: MemoryStateStore,
  when: (state: Parameters<MemoryStateStore["save"]>[0]) => boolean,
) => {
  const save = store.save.bind(store);
  return vi.spyOn(store, "save").mockImplementation((state) => {
    if (when(state)) throw new Error("the disk is full");
    save(state);
  });
};

test.each([
  false,
  true,
])("a send that could not be recorded does not count as sent (restart: %s)", async (restart) => {
  const f = await fixture();
  let offered = "";
  f.pin({
    custom: async (runtime) => {
      const made = await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
      offered = required(made.outbound[0]).id;
      return made;
    },
  });
  const disk = failSaves(f.saved, ({ transmissions }) => transmissions[offered]?.status === "sent");
  const file = () => {
    const { members } = JSON.parse(readFileSync(join(f.directory, "proposals", id), "utf8"));
    return members.map(({ state }: { state: string }) => state);
  };
  const { id } = await f.adapter.propose("custom", {});
  const unresolved = { outcome: "go", receipt: { messages: [offered], delivery: "unresolved" } };
  // The saves still fail, and the engine knows more than it could save.
  expect(statusOf(f, offered)).toBe("sent");
  expect(savedStatus(f, offered)).toBe("attempting");
  expect(f.runtime.messageProgress(offered)).toEqual({ state: "unconfirmed" });
  expect(await f.adapter.status(id)).toMatchObject(unresolved);
  expect(file()).toEqual(["unconfirmed"]);
  if (restart) {
    // The process ends without another save.
    vi.spyOn(f.runtime, "close").mockImplementation(() => {});
    f.pin({
      leaving: () => {
        throw new Error("the peer cannot be reached");
      },
    });
    await f.restart();
    disk.mockRestore();
    expect(statusOf(f, offered)).toBe("uncertain");
    expect(await f.adapter.status(id)).toMatchObject(unresolved);
    expect(file()).toEqual(["unconfirmed"]);
  } else {
    disk.mockRestore();
    await f.runtime.checkpoint();
    expect(f.runtime.messageProgress(offered)).toEqual({ state: "sent" });
    await f.adapter.status(id);
    expect(file()).toEqual(["sent"]);
  }
});

test("an offer goes later when the start of its send could not be saved", async () => {
  const f = await fixture({ counter: true });
  f.pin({ custom: (runtime) => offerAgain(runtime, f.digest, CONFIG_ED25519) });
  const receive = vi.spyOn(f.peer, "receive");
  const known = new Set(f.runtime.transmissions().map(({ messageId }) => messageId));
  const disk = failSaves(f.saved, ({ transmissions }) =>
    Object.entries(transmissions).some(
      ([id, { status }]) => !known.has(id) && status === "attempting",
    ),
  );
  const proposed = await f.adapter.propose("custom", {});
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
  disk.mockRestore();
  const offered = required(f.runtime.agreementMessages()[0]).id;
  // Another caller's save takes nothing along of an attempt that never began.
  const before = f.ledger.entries().length;
  await f.runtime.checkpoint();
  expect(f.ledger.entries().length).toBeGreaterThanOrEqual(before);
  expect(attemptsOf(f, offered)).toEqual([]);
  expect(savedStatus(f, offered)).toBeUndefined();
  expect(receive).not.toHaveBeenCalled();
  // The same process sends it, without a restart.
  await pollLater(f);
  expect(attemptsOf(f, offered)).toEqual(["attempting", "sent"]);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    receipt: { delivery: "completed" },
  });
});

test.each(
  ["fails", "hides it"].flatMap((way) => [false, true].map((sent) => [way, sent] as const)),
)("an offer that another turn saved is followed when its operation %s (sent: %s)", async (way, sent) => {
  const f = await fixture();
  let offered = "";
  f.pin({
    custom: async (runtime) => {
      const disk = failSaves(f.saved, ({ domain }) => {
        const due = Object.keys(domain).find((key) => key.startsWith("_agreementDue:"));
        if (due) offered = due.slice("_agreementDue:".length);
        return due !== undefined;
      });
      const made = await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A).catch(
        (error) => error,
      );
      disk.mockRestore();
      expect(made).toBeInstanceOf(Error);
      // A turn of another caller saves it before this operation returns.
      await runtime.checkpoint();
      if (sent) await runtime.markHandedOff([offered]);
      if (way === "fails") throw made;
      return { disposition: "accepted", decisions: [], outbound: [] };
    },
  });
  const { id } = await f.adapter.propose("custom", {});
  expect(offered).not.toBe("");
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(await f.adapter.status(id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [offered], delivery: "completed" },
  });
  const file = JSON.parse(readFileSync(join(f.directory, "proposals", id), "utf8"));
  expect(file.conversation).toBe(
    f.runtime
      .conversations()
      .find(({ id }) => f.runtime.outboxMessages(id).some((out) => out.id === offered))?.id,
  );
});

/** What a carriage that does not call `transmit` can say, and what the delivery is then. */
const unseen: [string, Carriage, "completed" | "unresolved"][] = [
  ["took it", async () => [], "completed"],
  ["did not send it", async () => "not-sent", "unresolved"],
  ["had to wait", async () => "waiting", "unresolved"],
  ["cannot tell", async () => "uncertain", "unresolved"],
  [
    "failed",
    async () => {
      throw new Error("the connection was lost");
    },
    "unresolved",
  ],
];

test.each(
  unseen.flatMap(([way, answer, delivery]) =>
    (["", "a restart", "a lost save", "a lost save and a restart"] as const).map((then) => ({
      way,
      answer,
      delivery,
      then,
    })),
  ),
)("an offer goes once when its carriage $way without the engine ($then)", async (given) => {
  const { answer, then } = given;
  const f = await fixture();
  f.pin({ custom: (runtime) => offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A) });
  const { options } = f.adapter as unknown as Internals;
  let disk: ReturnType<typeof failSaves> | undefined;
  const carry = vi.fn<Carriage>(async (runtime, out) => {
    // Before the carriage gets the message, the saved state no longer lists it to be sent.
    expect(savedStatus(f, out.id)).toBe("uncertain");
    expect(f.saved.load().domain[`_agreementDue:${out.id}`]).toBeUndefined();
    if (then.startsWith("a lost save")) disk = failSaves(f.saved, () => true);
    return answer(runtime, out);
  });
  options.carry = carry;
  const { id } = await f.adapter.propose("custom", {});
  const delivery = disk ? "unresolved" : given.delivery;
  const status = await f.adapter.status(id);
  if (status.outcome !== "go") throw new Error(JSON.stringify(status));
  expect(status.receipt.delivery).toBe(delivery);
  const offered = required(status.receipt.messages[0]);
  expect(f.runtime.messageProgress(offered).state).toBe(
    delivery === "completed" ? "sent" : "unconfirmed",
  );
  const seen = f.arrived.length;
  // After a lost save the process ends without another one.
  if (disk && then.endsWith("a restart")) vi.spyOn(f.runtime, "close").mockImplementation(() => {});
  disk?.mockRestore();
  if (then.endsWith("a restart")) {
    await f.restart();
    (f.adapter as unknown as Internals).options.carry = carry;
  }
  await pollLater(f);
  expect(carry).toHaveBeenCalledOnce();
  expect(f.arrived).toHaveLength(seen);
  expect(f.runtime.agreementMessages()).toEqual([]);
  expect(await f.adapter.status(id)).toMatchObject({ receipt: { delivery } });
});

test("a carriage without the engine gets no message whose hand-off cannot be saved first", async () => {
  const f = await fixture();
  let offered = "";
  f.pin({
    custom: async (runtime) => {
      const made = await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
      offered = required(made.outbound[0]).id;
      return made;
    },
  });
  const { options } = f.adapter as unknown as Internals;
  const carry = vi.fn<Carriage>(async () => []);
  options.carry = carry;
  const disk = failSaves(f.saved, ({ transmissions }) => transmissions[offered] !== undefined);
  const { id } = await f.adapter.propose("custom", {});
  expect(carry).not.toHaveBeenCalled();
  expect(await f.adapter.status(id)).toMatchObject({ receipt: { delivery: "waiting" } });
  // Another caller's save takes nothing along of a hand-off that never began.
  await f.runtime.checkpoint();
  expect(attemptsOf(f, offered)).toEqual([]);
  disk.mockRestore();
  await pollLater(f);
  await pollLater(f);
  expect(carry).toHaveBeenCalledOnce();
  expect(attemptsOf(f, offered)).toEqual(["uncertain", "sent"]);
  expect(await f.adapter.status(id)).toMatchObject({ receipt: { delivery: "completed" } });
});

test.each([
  "a stop",
  "a withdrawal",
])("a carriage without the engine gets no later message of a batch after %s", async (event) => {
  const f = await fixture();
  const made: OutboundMessage[] = [];
  f.pin({
    custom: async (runtime) => {
      const one = await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
      const two = await offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A);
      made.push(...one.outbound, ...two.outbound);
      return { ...one, outbound: [...made] };
    },
  });
  const { options } = f.adapter as unknown as Internals;
  const sent: string[] = [];
  options.carry = async (runtime, { id }) => {
    sent.push(id);
    if (event === "a stop")
      vi.spyOn(runtime, "principalControl").mockReturnValue({
        ...runtime.principalControl(),
        stopped: true,
      });
    else await runtime.withdrawOffer(required(made[1]).conversation);
    return [];
  };
  await f.adapter.propose("custom", {});
  expect(made).toHaveLength(2);
  expect(sent).toEqual([required(made[0]).id]);
});

test("replies are read also when the hand-off could not be saved", async () => {
  const f = await fixture();
  f.pin({ custom: (runtime) => offerAgain(runtime, f.digest, CONFIG_TRANSPORT_A2A) });
  const { options } = f.adapter as unknown as Internals;
  options.carry = async (_runtime, out) => {
    const { outbound } = await f.peer.receive(carriageBytes(out.wire), { binding: DIRECT_BINDING });
    return outbound.map(({ wire }) => ({ input: carriageBytes(wire), binding: DIRECT_BINDING }));
  };
  const disk = failSaves(f.saved, ({ outbox }) =>
    Object.values(outbox).some(({ kind, handedOff }) => kind === "propose" && handedOff),
  );
  const receive = vi.spyOn(f.runtime, "receive");
  const { id } = await f.adapter.propose("custom", {});
  expect(receive).toHaveBeenCalled();
  expect(await f.adapter.status(id)).toMatchObject({ receipt: { delivery: "unresolved" } });
  disk.mockRestore();
});

test("an offer that another binding took does not go again after a try that did not send it", async () => {
  const f = await fixture({ counter: true });
  const mine = required((await offerAgain(f.runtime, f.digest, CONFIG_ED25519)).outbound[0]);
  const receive = vi.spyOn(f.peer, "receive");
  const agent = f.cast.get("buyer");
  const instruct = async (action: "stop" | "resume", sequence: number) =>
    f.runtime[action](
      await signPrincipalInstruction(agent.ownerKey, {
        type: "PrincipalInstruction",
        actor: buyer.actor,
        issuer: buyer.party,
        action,
        sequence,
        issuedAt: f.now().toISOString(),
        validUntil: "2026-12-13T10:00:00Z",
      }),
    );
  let stopping: Promise<unknown> | undefined;
  const refused = await f.runtime.transmit(
    {
      messageId: mine.id,
      binding: DIRECT_BINDING,
      externalId: supplier.actor,
      wireDigest: wireDigest(mine.wire),
    },
    {
      idempotentResend: true,
      send: async (_out, lastCheck) => {
        stopping = instruct("stop", 1);
        await stopping;
        lastCheck();
        return { outcome: "accepted", providerRef: "test" };
      },
    },
  );
  expect(refused.status).not.toBe("sent");
  expect(statusOf(f, mine.id)).toBe("not-sent");
  expect(f.runtime.messageProgress(mine.id)).toEqual({ state: "kept", released: true });
  await instruct("resume", 2);
  await f.runtime.markHandedOff([mine.id]);
  expect(f.runtime.messageProgress(mine.id)).toEqual({ state: "sent" });
  expect(await directCarriage(f.peer)(f.runtime, mine)).toBe("duplicate");
  await f.restart();
  expect(f.runtime.messageProgress(mine.id)).toEqual({ state: "sent" });
  expect(receive).not.toHaveBeenCalled();
  expect(statusOf(f, mine.id)).toBe("not-sent");
});

test.each(["withdrawn", "expired"])("a counteroffer that is %s is not given again", async (end) => {
  const f = await fixture({ counter: true });
  const { outbound } = await offerAgain(f.runtime, f.digest, CONFIG_ED25519);
  const mine = required(outbound[0]);
  const { outbound: replies } = await f.peer.receive(carriageBytes(mine.wire), {
    binding: DIRECT_BINDING,
  });
  const counter = required(replies[0]);
  expect(f.peer.mayRepeatReply(counter.id)).toBe(true);
  if (end === "withdrawn") await f.peer.withdrawOffer(counter.conversation);
  else {
    const engine = f.peer as unknown as { limits: { conversationTtlMs: number } };
    engine.limits = { ...engine.limits, conversationTtlMs: 500 };
    f.advance(1000);
  }
  expect(f.peer.mayRepeatReply(counter.id)).toBe(false);
  const repeated = await f.peer.receive(carriageBytes(mine.wire), { binding: DIRECT_BINDING });
  expect(repeated.outbound).toEqual([]);
  expect(f.peer.agreementMessages().map(({ id }) => id)).not.toContain(counter.id);
});

test("a proposal that is asked again after a crash names its real conversation", async () => {
  const f = await fixture({ ask: true });
  const statuses = join(f.directory, "proposals");
  const copy = join(f.directory, "copy");
  f.pin({
    custom: async (runtime) => {
      const result = await request(runtime, f.first.conversation);
      cpSync(statuses, copy, { recursive: true });
      return result;
    },
  });
  const { id } = await f.adapter.propose("custom", {});
  rmSync(statuses, { recursive: true });
  cpSync(copy, statuses, { recursive: true });
  await f.restart();
  const asked = await f.adapter.status(id);
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  expect(JSON.parse(readFileSync(join(statuses, id), "utf8")).conversation).toBe(
    f.first.conversation,
  );
  await f.answer(asked.requestId);
  expect(await f.adapter.status(id)).toMatchObject({
    receipt: { conversation: f.first.conversation },
  });
});

test("an approved message counts as kept, and one that only its agreement releases does not", async () => {
  const f = await fixture();
  askOnRelease(f.runtime);
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  const message = required(f.runtime.pendingApprovals()[0]?.message);
  const { receipt } = await f.replace();
  await f.answer(asked.requestId);
  const collect = vi.spyOn(f.runtime, "collectKept");
  expect(await f.adapter.status(asked.id)).toMatchObject({ outcome: "waiting" });
  expect(collect.mock.calls.map(([kept]) => [...kept])).toEqual([[message]]);
  expect(f.runtime.agreementMessages()).toMatchObject([{ id: message, state: "waiting" }]);
  const kept = new Set<string>();
  await f.runtime.collectKept(kept, () => f.runtime.receive(carriageBytes(receipt.wire)));
  expect([...kept]).toEqual([]);
});

test("what an approval leads to in the same plan belongs to the proposal", async () => {
  const f = await fixture({ ask: true });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId);
  const submit = f.runtime.submitApproval.bind(f.runtime);
  vi.spyOn(f.runtime, "submitApproval").mockImplementation(async (jws) => {
    const result = await submit(jws);
    const change = await f.offer({ ...quote, replaces: [f.digest] });
    const more = await f.runtime.receive(carriageBytes(change.wire), { binding: DIRECT_BINDING });
    f.lose("accept");
    return { ...result, outbound: [...result.outbound, ...more.outbound] };
  });
  // The change overtakes the approved step, and both messages count.
  const outcome = await f.adapter.status(asked.id);
  expect(outcome).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
  if (outcome.outcome === "go") expect(outcome.receipt.messages).toHaveLength(2);
});

test.each([
  "delivered",
  "as the reply to another message",
] as const)("a step is completed only once its own answer was read (%s)", async (way) => {
  const f = await fixture();
  const receive = vi
    .spyOn(f.runtime, "receive")
    .mockRejectedValue(new Error("the process stopped"));
  const proposed = await f.adapter.propose("step", { conversation: f.first.conversation });
  receive.mockRestore();
  if (proposed.outcome !== "go") throw new Error(JSON.stringify(proposed));
  await f.restart();
  const id = required(proposed.receipt.messages[0]);
  expect(f.runtime.messageProgress(id)).toEqual({ state: "sent" });
  const entry = (f.runtime as unknown as { state: { outbox: Record<string, object> } }).state
    .outbox[id];
  const again = (
    f.runtime as unknown as { outboundFromEntry(entry?: object): OutboundMessage }
  ).outboundFromEntry(entry);
  await (f.adapter as unknown as { dispatch(out: OutboundMessage[]): Promise<unknown> }).dispatch([
    again,
  ]);
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
  // A repeat that the peer answers with nothing does not show that no reply was lost.
  const adapter = f.adapter as unknown as Internals;
  const reply = (out: OutboundMessage) => ({
    input: carriageBytes(out.wire),
    binding: DIRECT_BINDING,
  });
  adapter.options.carry = async () => [];
  await adapter.dispatch([again]);
  // Neither does an answer to another message.
  adapter.options.carry = async () => [reply(required(f.answers[0]))];
  await adapter.dispatch([again]);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
  // Its own answer counts, however it comes in.
  const own = required(f.answers.find(({ message }) => message.inReplyTo === id));
  if (way === "delivered") await f.deliver(own);
  else {
    const other = required((await request(f.runtime, f.first.conversation)).outbound[0]);
    adapter.options.carry = async () => [reply(own)];
    await adapter.dispatch([other]);
  }
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
});

test("an answered question is not lost when the process stops before its outcome is saved", async () => {
  const f = await fixture({ ask: true });
  const asked = await f.adapter.propose("step", { conversation: f.first.conversation });
  if (asked.outcome !== "ask-principal") throw new Error(JSON.stringify(asked));
  await f.answer(asked.requestId, "deny");
  const adapter = f.adapter as unknown as { settle(...args: unknown[]): unknown };
  vi.spyOn(adapter, "settle").mockImplementation(() => {
    throw new Error("the process stopped");
  });
  await expect(f.adapter.status(asked.id)).rejects.toThrow("the process stopped");
  await f.restart();
  expect(await f.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "approval-denied",
  });
});

test("a message under version 0.1 keeps its carriage and status on a host that also takes 0.2", async () => {
  const f = await fixture();
  vi.spyOn(f.runtime, "holdsForAgreementUnder").mockReturnValue(false);
  vi.spyOn(f.runtime, "agreementMessages").mockReturnValue([]);
  vi.spyOn(f.runtime, "collectKept").mockImplementation((_kept, work) => work());
  const transmit = vi.spyOn(f.runtime, "transmit");
  const proposed = await f.adapter.propose("step", { conversation: f.first.conversation });
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "completed" } });
  expect(transmit.mock.calls[0]?.[1]).not.toHaveProperty("idempotentResend");
  const saved = readFileSync(join(f.directory, "proposals", proposed.id), "utf8");
  expect(JSON.parse(saved)).not.toHaveProperty("members");
  transmit.mockClear();
  const step = required((await request(f.runtime, f.first.conversation)).outbound[0]);
  await directCarriage(f.peer)(f.runtime, step);
  expect(transmit).not.toHaveBeenCalled();
});

test("a host with configurations under both versions keeps each to its own rules", async () => {
  const f = await fixture({ direct01: true });
  expect(f.runtime.holdsForAgreementUnder(CONFIG_TRANSPORT_A2A)).toBe(true);
  expect(f.runtime.holdsForAgreementUnder(CONFIG_ED25519)).toBe(false);
  const transmit = vi.spyOn(f.runtime, "transmit");
  const answer = vi.spyOn(f.peer, "transmit");
  const old = required(
    (
      await f.runtime.startNegotiation({
        peer: supplier,
        operation,
        terms: quote,
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      })
    ).outbound[0],
  );
  expect(f.runtime.agreementMessages()).toEqual([]);
  const carried = await directCarriage(f.peer)(f.runtime, old);
  expect(carried).toEqual([{ input: expect.anything(), binding: DIRECT_BINDING }]);
  expect(transmit).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();
  const proposed = await f.adapter.propose("step", { conversation: f.first.conversation });
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "completed" } });
  expect(transmit.mock.calls[0]?.[1]).toMatchObject({ idempotentResend: true });
});

test("a stop at start-up does not delay the end of a step that has expired", async () => {
  const f = await fixture();
  const { conversation } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const agent = f.cast.get("buyer");
  await f.runtime.stop(
    await signPrincipalInstruction(agent.ownerKey, {
      type: "PrincipalInstruction",
      actor: buyer.actor,
      issuer: buyer.party,
      action: "stop",
      sequence: 1,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-12-13T10:00:00Z",
    }),
  );
  f.advance(20 * 24 * 3_600_000);
  await f.restart();
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "stop", reason: "expired" });
});

test("a proposal with several messages reports on all of them", async () => {
  const f = await fixture();
  let conversation = f.first.conversation;
  f.pin({
    custom: async (runtime) => {
      const sent = await request(runtime, conversation);
      const change = await f.offer({ ...quote, replaces: [f.digest] });
      const accepted = await runtime.receive(carriageBytes(change.wire), {
        binding: DIRECT_BINDING,
      });
      conversation = change.conversation;
      const waits = await request(runtime, conversation);
      expect(waits.disposition).toBe("pending-agreement");
      f.lose("accept");
      return { ...sent, outbound: [...accepted.outbound, ...sent.outbound] };
    },
  });
  const proposed = await f.adapter.propose("custom", {});
  // One is uncertain, one was released and is overtaken, and one was never released.
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
  if (proposed.outcome !== "go") throw new Error("not released");
  expect(proposed.receipt.messages).toHaveLength(2);
  await f.deliver(required(f.answers.at(-1)));
  expect(f.arrived.filter((kind) => kind === "invoke")).toHaveLength(1);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "unresolved" },
  });
});

test.each([
  ["sent", { outcome: "go", receipt: { delivery: "completed" } }],
  ["nothing", { outcome: "unknown", reason: "outcome-not-recorded" }],
  ["no verified rows", { outcome: "unknown", reason: "outcome-not-recorded" }],
] as const)("a pruned record that shows %s never becomes a stop", async (shows, expected) => {
  const f = await fixture();
  const { conversation, receipt } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const statuses = join(f.directory, "proposals");
  const copy = join(f.directory, "copy");
  cpSync(statuses, copy, { recursive: true });
  const [waiting] = f.runtime.agreementMessages();
  await f.deliver(receipt);
  cpSync(copy, statuses, { recursive: true });
  if (shows !== "sent") {
    // The proposal had seen the release, and nothing shows any more what followed.
    const file = join(statuses, proposed.id);
    const status = JSON.parse(readFileSync(file, "utf8"));
    status.members[0].released = true;
    writeFileSync(file, JSON.stringify(status));
  }
  const id = required(waiting).id;
  const adapter = f.adapter as unknown as {
    following: Set<string>;
    committed(): { rows: { record: Record<string, unknown> }[]; settled: boolean } | undefined;
  };
  adapter.following.add(proposed.id);
  const { rows } = required(adapter.committed());
  const left = rows.filter(({ record }) =>
    shows === "sent" ? record.type === "transmission" : ![record.message, record.id].includes(id),
  );
  vi.spyOn(adapter, "committed").mockReturnValue(
    shows === "no verified rows" ? undefined : { settled: true, rows: left },
  );
  vi.spyOn(f.runtime, "messageProgress").mockReturnValue({ state: "absent" });
  expect(await f.adapter.status(proposed.id)).toMatchObject(expected);
});

test("an answer that its recipient's block held back goes once when the block ends", async () => {
  const f = await fixture();
  const { runtime } = f;
  const offered = await runtime.startNegotiation({
    peer: supplier,
    operation,
    terms: { ...quote, replaces: [f.digest] },
    models: [],
    discover: false,
    configuration: CONFIG_TRANSPORT_A2A,
  });
  const seal = vi
    .spyOn((runtime as unknown as { outbound: OutboundGate }).outbound, "seal")
    .mockImplementationOnce(() => {
      f.block(true);
      throw new Error("signing store down");
    });
  const accepted = await f.peer.receive(carriageBytes(required(offered.outbound[0]).wire), {
    binding: DIRECT_BINDING,
  });
  await runtime.markHandedOff(offered.outbound.map(({ id }) => id));
  await f.deliver(required(accepted.outbound[0]));
  seal.mockRestore();
  expect(runtime.waitingAnswers()).toHaveLength(1);
  const before = f.arrived.length;
  const rows = () => f.ledger.entries().length;
  // The first try came with the acceptance. Each try leaves a trace, and each pause is longer.
  for (const pause of [30_000, 60_000, 120_000]) {
    const tried = rows();
    f.advance(pause - 1);
    await f.adapter.pollApprovals();
    expect(rows()).toBe(tried);
    f.advance(1);
    await f.adapter.pollApprovals();
    expect(rows()).toBeGreaterThan(tried);
  }
  expect(f.arrived).toHaveLength(before);
  f.block(false);
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(f.arrived.slice(before)).toEqual(["receipt"]);
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(f.arrived).toHaveLength(before + 1);
  expect(runtime.waitingAnswers()).toEqual([]);
});

/** Our own offer is accepted, and no message reaches the peer until `reach` is called. */
async function unreachable(carry?: Carriage) {
  const f = await fixture();
  const { runtime } = f;
  const offered = await runtime.startNegotiation({
    peer: supplier,
    operation,
    terms: { ...quote, replaces: [f.digest] },
    models: [],
    discover: false,
    configuration: CONFIG_TRANSPORT_A2A,
  });
  const offer = required(offered.outbound[0]);
  const accepted = await f.peer.receive(carriageBytes(offer.wire), { binding: DIRECT_BINDING });
  await runtime.markHandedOff([offer.id]);
  let route = false;
  let tried = 0;
  f.pin({
    leaving: () => {
      tried++;
      if (!route) throw new Error("no route to the peer");
    },
  });
  if (carry) (f.adapter as unknown as Internals).options.carry = carry;
  await f.deliver(required(accepted.outbound[0]));
  expect(runtime.owedCommitments().map(({ kind }) => kind)).toEqual(["receipt"]);
  return {
    f,
    runtime,
    conversation: offer.conversation,
    receipt: required(runtime.owedCommitments()[0]),
    /** How often a message left since the last call. */
    tries: () => {
      const count = tried;
      tried = 0;
      return count;
    },
    reach: () => {
      route = true;
    },
  };
}

test("a receipt that failed to go is sent before the work of its agreement", async () => {
  const { f, runtime, conversation, tries, reach } = await unreachable();
  const before = f.arrived.length;
  // Released, and not yet given to a binding: a poll sends it.
  await request(runtime, conversation);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
  // The receipt fails again, so its work does not go in front of it.
  f.advance(3_600_000);
  tries();
  await f.adapter.pollApprovals();
  expect(tries()).toBe(1);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
  reach();
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(f.arrived.slice(before)).toEqual(["receipt", "invoke"]);
  expect(runtime.agreementMessages()).toEqual([]);
});

test("a receipt goes before the work also after its own expiry", async () => {
  const { f, runtime, conversation, receipt, tries, reach } = await unreachable();
  const before = f.arrived.length;
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() - 1);
  await request(runtime, conversation);
  await f.adapter.pollApprovals();
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
  // The receipt has expired and is in its pause. The work still waits for it.
  reach();
  tries();
  f.advance(1);
  await f.adapter.pollApprovals();
  expect(tries()).toBe(0);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
  f.advance(120_000);
  await f.adapter.pollApprovals();
  expect(f.arrived.slice(before)).toEqual(["receipt", "invoke"]);
  expect(runtime.agreementMessages()).toEqual([]);
});

test("a receipt that is owed goes also when other messages cannot be released", async () => {
  const { f, runtime, reach } = await unreachable();
  const before = f.arrived.length;
  reach();
  f.advance(3_600_000);
  vi.spyOn(runtime, "releaseAnswers").mockRejectedValueOnce(new Error("release failed"));
  await expect(f.adapter.pollApprovals()).rejects.toThrow("release failed");
  expect(f.arrived.slice(before)).toEqual(["receipt"]);
});

test("a poll reports why its release failed, also when what is owed cannot go", async () => {
  const { f, runtime } = await unreachable();
  f.advance(3_600_000);
  vi.spyOn(runtime, "releaseAnswers").mockRejectedValueOnce(new Error("release failed"));
  vi.spyOn(runtime, "owedCommitments").mockImplementation(() => {
    throw new Error("a second fault");
  });
  await expect(f.adapter.pollApprovals()).rejects.toThrow("release failed");
});

test("work whose receipt never gets through ends at its own expiry", async () => {
  const { f, runtime, conversation, tries } = await unreachable();
  const before = f.arrived.length;
  await request(runtime, conversation);
  const [work] = runtime.agreementMessages();
  if (work?.state !== "due") throw new Error("The work is not listed as due");
  for (let poll = 0; poll < 4; poll++) {
    f.advance(3_600_000);
    tries();
    await f.adapter.pollApprovals();
    // Only the receipt, however often it failed before.
    expect(tries()).toBe(1);
    expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
  }
  f.advance(Date.parse(work.message.message.expiresAt) - f.now().getTime());
  await f.adapter.pollApprovals();
  expect(runtime.agreementMessages()).toEqual([]);
  expect(f.arrived.slice(before)).toEqual([]);
});

test("the receipt of an earlier agreement holds no work of the present one back", async () => {
  const { f, runtime, conversation, receipt, tries } = await unreachable();
  await request(runtime, conversation);
  const earlier = {
    ...receipt,
    message: {
      ...receipt.message,
      body: { ...receipt.message.body, activity: "urn:test:earlier-agreement" },
    },
  } as OutboundMessage;
  vi.spyOn(runtime, "owedCommitments").mockReturnValue([earlier]);
  // The receipt is in its pause, so only the work is tried.
  tries();
  await f.adapter.pollApprovals();
  expect(tries()).toBe(1);
  expect(runtime.agreementMessages()).toEqual([]);
});

test("a stop by the principal holds a step back, and its expiry ends it", async () => {
  const f = await fixture();
  const { conversation } = await f.replace();
  const proposed = await f.adapter.propose("step", { conversation });
  const agent = f.cast.get("buyer");
  await f.runtime.stop(
    await signPrincipalInstruction(agent.ownerKey, {
      type: "PrincipalInstruction",
      actor: buyer.actor,
      issuer: buyer.party,
      action: "stop",
      sequence: 1,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-12-13T10:00:00Z",
    }),
  );
  await f.adapter.pollApprovals();
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "waiting" });
  f.advance(40 * 24 * 3_600_000);
  await f.adapter.pollApprovals();
  expect(await f.adapter.status(proposed.id)).toMatchObject({ outcome: "stop", reason: "expired" });
  expect(f.runtime.agreementMessages()).toEqual([]);
});

/** An A2A answer without a message, to any request. */
const emptyResult = (frame: HttpExchange): HttpExchange => {
  const { id } = JSON.parse(Buffer.from(frame.body).toString());
  return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, result: {} }) };
};
const a2a = { kind: "a2a", actor: supplier.actor, endpoint } as const;
const exchangeOf = (f: Awaited<ReturnType<typeof fixture>>, id: string): string[] =>
  JSON.parse(readFileSync(join(f.directory, "proposals", id), "utf8")).exchanging ?? [];

test.each([
  true,
  false,
])("a receipt and its work in one batch go in that order (receipt first in the list: %s)", async (receiptFirst) => {
  const { f, runtime, conversation, receipt, reach } = await unreachable();
  const before = f.arrived.length;
  const work = required((await request(runtime, conversation)).outbound[0]);
  const { options, dispatch } = f.adapter as unknown as Internals;
  const { carry } = options;
  // The peer's answer to the receipt is an error, so it may not have it.
  options.carry = peerCarriage(a2a, async (_url, frame) => {
    const { id } = JSON.parse(Buffer.from(frame.body).toString());
    if (id === work.id) f.arrived.push("early work");
    const error = { code: -32603, message: "Internal error" };
    return { ...frame, body: envelopeBytes({ jsonrpc: "2.0", id, error }) };
  });
  await dispatch.call(f.adapter, receiptFirst ? [receipt, work] : [work, receipt]);
  expect(f.arrived.slice(before)).toEqual([]);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due", id: work.id }]);
  options.carry = carry;
  reach();
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(f.arrived.slice(before)).toEqual(["receipt", "invoke"]);
  expect(runtime.agreementMessages()).toEqual([]);
});

test("a step that is made while its receipt is owed waits for it", async () => {
  const { f, conversation, reach } = await unreachable();
  const before = f.arrived.length;
  const proposed = await f.adapter.propose("step", { conversation });
  expect(proposed).toMatchObject({ outcome: "go", receipt: { delivery: "waiting" } });
  reach();
  f.advance(3_600_000);
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed" },
  });
  expect(f.arrived.slice(before)).toEqual(["receipt", "invoke"]);
});

test.each([
  ["a2a", "refuse"],
  ["a2a", "indeterminate"],
  ["a2a", "unsupported"],
  ["a2a", "challenge"],
  ["mcp", "refuse"],
] as const)("over %s, a receipt that is answered with %s stays owed, and its work waits", async (kind, answer) => {
  const { f, runtime, conversation, receipt } = await unreachable(async () => "not-sent");
  const work = required((await request(runtime, conversation)).outbound[0]);
  const { peerServer, token } = await f.channel();
  const sent: string[] = [];
  let declines = true;
  const exchange = async (_url: URL, frame: HttpExchange) => {
    if (kind === "mcp") {
      const { id, method } = readMcpRequest(frame, peerServer);
      if (method === "server/discover") return { ...frame, body: envelopeBytes(mcpDiscovery(id)) };
      if (method === "tools/list") return { ...frame, body: envelopeBytes(mcpToolList(id)) };
    }
    const { id } = JSON.parse(Buffer.from(frame.body).toString()) as { id: string };
    sent.push(id);
    if (!declines || id !== receipt.id) return emptyResult(frame);
    const message = carriageBytes(
      await craftSigned(f.cast.get("supplier"), {
        ...required(f.answers.at(-1)).message,
        id: "urn:test:answer",
        conversation,
        createdAt: f.now().toISOString(),
        expiresAt: new Date(f.now().getTime() + 600_000).toISOString(),
        inReplyTo: receipt.id,
        kind: answer,
        body: { ref: receipt.id, reason: "not-authorised" },
      } as never),
    );
    if (kind === "a2a") return a2aResponse(message, id, frame.path);
    return mcpResponse(message, id);
  };
  (f.adapter as unknown as Internals).options.carry = peerCarriage(
    kind === "mcp" ? { ...a2a, kind, token } : a2a,
    exchange,
  );
  const receive = vi.spyOn(runtime, "receive");
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(sent).toEqual([receipt.id]);
  // The engine reads the peer's answer, whatever it means for the receipt.
  expect(receive).toHaveBeenCalledOnce();
  expect(runtime.owedCommitments().map(({ id }) => id)).toEqual([receipt.id]);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due", id: work.id }]);
  // It goes again after its pause, and the work follows once the peer takes it.
  declines = false;
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(sent.slice(0, 3)).toEqual([receipt.id, receipt.id, work.id]);
});

test("a host's own carriage that returns replies has delivered a receipt", async () => {
  const { f, runtime, conversation, receipt } = await unreachable();
  const work = required((await request(runtime, conversation)).outbound[0]);
  const sent: string[] = [];
  (f.adapter as unknown as Internals).options.carry = async (_runtime, out) => {
    sent.push(out.id);
    return [];
  };
  for (let poll = 0; poll < 3; poll++) {
    f.advance(3_600_000);
    await f.adapter.pollApprovals();
  }
  expect(sent).toEqual([receipt.id, work.id]);
  expect(runtime.owedCommitments()).toEqual([]);
});

test("a host's own carriage that brings a refusal back has not delivered a receipt", async () => {
  const { f, runtime, conversation, receipt } = await unreachable();
  await request(runtime, conversation);
  const refusal = await craftSigned(f.cast.get("supplier"), {
    ...required(f.answers.at(-1)).message,
    id: "urn:test:answer",
    conversation,
    inReplyTo: receipt.id,
    kind: "refuse",
    body: { ref: receipt.id, reason: "not-authorised" },
  } as never);
  (f.adapter as unknown as Internals).options.carry = async () => [
    { input: carriageBytes(refusal), binding: DIRECT_BINDING },
  ];
  f.advance(3_600_000);
  await f.adapter.pollApprovals();
  expect(runtime.owedCommitments().map(({ id }) => id)).toEqual([receipt.id]);
  expect(runtime.agreementMessages()).toMatchObject([{ state: "due" }]);
});

test("a reply to another message leaves the exchange of this one open", async () => {
  const f = await fixture();
  const { conversation } = f.first;
  f.lose("invoke");
  const one = await f.adapter.propose("step", { conversation });
  if (one.outcome !== "go") throw new Error("not released");
  const first = required(one.receipt.messages[0]);
  const reply = required(f.answers.find(({ message }) => message.inReplyTo === first));
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  // The reply to the first step comes back for the second one, whose own reply is lost.
  options.carry = peerCarriage(a2a, async (_url, frame) => {
    const { id } = JSON.parse(Buffer.from(frame.body).toString());
    return a2aResponse(carriageBytes(reply.wire), id, frame.path);
  });
  const two = await f.adapter.propose("step", { conversation });
  options.carry = carry;
  if (two.outcome !== "go") throw new Error("not released");
  expect(two.receipt.delivery).toBe("unresolved");
  expect(exchangeOf(f, two.id)).toEqual(two.receipt.messages);
  expect(exchangeOf(f, one.id)).toEqual([]);
});

test.each([
  "nothing",
  "indeterminate",
  "receipt",
] as const)("an acceptance whose agreement ended meanwhile is completed only by its final answer (%s)", async (answer) => {
  const f = await fixture();
  const end = new Date(f.now().getTime() + 60_000).toISOString();
  const change = await f.offer({ ...quote, replaces: [f.digest], end });
  const { options } = f.adapter as unknown as Internals;
  const { carry } = options;
  options.carry = peerCarriage(a2a, async (_url, frame) => {
    const { id } = JSON.parse(Buffer.from(frame.body).toString()) as { id: string };
    const taken = await f.peer.receive(
      { carriage: "a2a-request", frame },
      { binding: A2A_BINDING },
    );
    const receipt = required(taken.outbound[0]);
    f.answers.push(receipt);
    f.advance(60_000);
    if (answer === "nothing") return emptyResult(frame);
    if (answer === "receipt") return a2aResponse(carriageBytes(receipt.wire), id, frame.path);
    const provisional = await craftSigned(f.cast.get("supplier"), {
      ...receipt.message,
      id: "urn:test:answer",
      kind: "indeterminate",
      body: { ref: id, reason: "missing-context" },
    } as never);
    return a2aResponse(carriageBytes(provisional), id, frame.path);
  });
  f.pin({
    custom: (runtime) => runtime.receive(carriageBytes(change.wire), { binding: DIRECT_BINDING }),
  });
  const proposed = await f.adapter.propose("custom", {});
  options.carry = carry;
  expect(f.runtime.owedCommitments()).toEqual([]);
  expect(proposed).toMatchObject({
    outcome: "go",
    receipt: { delivery: answer === "receipt" ? "completed" : "unresolved" },
  });
  if (answer === "receipt") return;
  await f.deliver(required(f.answers.at(-1)));
  expect(await f.adapter.status(proposed.id)).toMatchObject({
    receipt: { delivery: "completed" },
  });
});
