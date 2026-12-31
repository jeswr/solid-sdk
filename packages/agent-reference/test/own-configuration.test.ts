// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { MessageKind } from "../src/core/types.js";
import { alternativeInstalled, type GateContext } from "../src/gates/common.js";
import type { OutboundMessage } from "../src/index.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { configurationDefinition } from "../src/profile/local-configurations.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { Configuration } from "../src/suites/registry.js";

/** A host may register a configuration under an id of its own, which no list in the engine has. */
const wireId = "urn:test:configuration:own";
const own: Configuration = {
  ...BASELINE,
  id: "own-configuration",
  pilotConfiguration: wireId,
};
const operation = { id: "urn:op:fictional-catalogue", version: "0.1" };
const asker = { name: "asker", actor: "urn:agent:asker", party: "urn:party:asker" };
const shop = { name: "shop", actor: "urn:agent:shop", party: "urn:party:shop" };

type Side = { accepted?: string[]; registered?: Configuration | null };

async function agents(withApproval = false) {
  const cast = new Cast(() => new Date("2026-11-13T09:00:00.000Z"));
  const rule = {
    id: "urn:rule:catalogue",
    type: "permission" as const,
    action: "use" as const,
    target: operation.id,
  };
  for (const agent of [asker, shop])
    await cast.add(
      agent,
      mandateOf(agent.name, withApproval ? [] : [rule], withApproval ? [rule] : []),
      [operation.id],
    );
  cast.introduce(asker.name, shop.name);
  const intent = (ctx: HandlerContext) => ({
    action: "use" as const,
    operation: operation.id,
    target: operation.id,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
  });
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Fictional catalogue",
      pattern: "invoke",
      access: "public",
      roles: ["initiator", "responder"],
      models: [{ id: "urn:model:catalogue", version: "0.1" }],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    intentForInvoke: intent,
    onInvoke: (ctx) => ({ type: "deliver", output: {}, intent: intent(ctx) }),
  };
  const make = async (
    name: string,
    ids: string[],
    one: Configuration | null,
    saved: { store?: MemoryStateStore; ledger?: MemoryLedger } = {},
  ) => {
    const gates: GateContext = {
      configuration: BASELINE,
      ...(one && { configurations: { [wireId]: one } }),
    };
    return (await cast.runtime(name, [handler], [], ids, { gates, ...saved })).runtime;
  };
  const start = (from: AgentRuntime, discover = false) =>
    from.startInvocation({
      peer: shop,
      operation,
      input: {},
      basis: { kind: "public" },
      models: [{ id: "urn:model:catalogue", version: "0.1" }],
      configuration: wireId,
      discover,
    });
  return { cast, make, start };
}

async function exchange(
  { accepted: asks = [wireId], registered: known = own }: Side,
  { accepted = [wireId], registered = own }: Side,
  discover = true,
) {
  const { make, start } = await agents();
  const from = await make(asker.name, asks, known);
  const to = await make(shop.name, accepted, registered);
  const sent: { from: string; kind: MessageKind; configuration: string; wire: unknown }[] = [];
  const deliver = async (runtime: AgentRuntime, out: readonly OutboundMessage[]) => {
    for (const { kind, message, wire } of out) {
      const name = runtime === from ? asker.name : shop.name;
      sent.push({ from: name, kind, configuration: message.configuration, wire });
      const other = runtime === from ? to : from;
      await deliver(other, (await other.receive(wire)).outbound);
    }
  };
  const step = await start(from, discover);
  await deliver(from, step.outbound);
  return { step, sent, from, to };
}

it("holds a whole exchange under a configuration that both hosts registered themselves", async () => {
  const { sent } = await exchange({}, {});
  expect(sent.map((one) => `${one.from} ${one.kind}`)).toEqual([
    "asker describe",
    "shop description",
    "asker invoke",
    "shop deliver",
  ]);
  expect(new Set(sent.map(({ configuration }) => configuration))).toEqual(new Set([wireId]));
});

it("signs under such a configuration as its authenticity suite says", async () => {
  const signed = { ...own, layers: { ...own.layers, authenticity: "data-integrity" } };
  const { sent } = await exchange({ registered: signed }, { registered: signed });
  const proofs = sent.map(({ wire }) => JSON.stringify(wire).includes("DataIntegrityProof"));
  expect(proofs).toEqual([true, true, true, true]);
  expect(sent.at(-1)).toMatchObject({ kind: "deliver", configuration: wireId });
});

it.each([
  "asker",
  "shop",
] as const)("does not start an agent that accepts an id which nobody registered (%s)", async (side) => {
  const unknown = { registered: null };
  await expect(side === "asker" ? exchange(unknown, {}) : exchange({}, unknown)).rejects.toThrow(
    `accepted configuration ${wireId} is not implemented`,
  );
});

it.each([
  ["accepts only a listed one", { accepted: [CONFIG_ED25519] }],
  ["has not registered it", { accepted: [CONFIG_ED25519], registered: null }],
])("admits nothing under it at an agent that %s", async (_, shopSide) => {
  for (const discover of [true, false]) {
    const { sent, to, step } = await exchange({}, shopSide, discover);
    expect(sent.map(({ kind }) => kind)).not.toContain("deliver");
    expect(
      sent.filter(({ from }) => from === "shop").map(({ configuration }) => configuration),
    ).not.toContain(wireId);
    expect(to.conversation(step.conversation ?? "")?.agreement).toBeUndefined();
  }
});

it("knows an id only through a configuration that names it, and only with known ways to sign", () => {
  const gates = (one: Configuration, id = wireId) => ({ configurations: { [id]: one } });
  expect(configurationDefinition(wireId, gates(own))).toMatchObject({
    id: wireId,
    integrity: { alg: "EdDSA" },
    requesterAuthentication: "selected",
  });
  expect(configurationDefinition(wireId, { configuration: own })?.id).toBe(wireId);
  expect(configurationDefinition(wireId, undefined)).toBeUndefined();
  expect(configurationDefinition("urn:test:other", gates(own, "urn:test:other"))).toBeUndefined();
  for (const [layer, suite] of [
    ["identity", "anonymous"],
    ["transport", "email"],
    ["authenticity", "origin-hosted"],
  ])
    expect(
      configurationDefinition(
        wireId,
        gates({ ...own, layers: { ...own.layers, [layer!]: suite } }),
      ),
    ).toBeUndefined();
  // A listed id keeps its listed meaning, whatever is registered under it.
  const changed = { ...own, pilotConfiguration: CONFIG_ED25519 };
  expect(configurationDefinition(CONFIG_ED25519, gates(changed, CONFIG_ED25519))?.label).not.toBe(
    own.id,
  );
});

it("needs the adapters of the suites that such a configuration selects", () => {
  const model = { ...own, layers: { ...own.layers, "usage-control": "odrl-model-tighten" } };
  const gates = { configurations: { [wireId]: model } } as GateContext;
  expect(alternativeInstalled(gates, wireId)).toBe(false);
  expect(alternativeInstalled({ ...gates, usageModel: {} } as GateContext, wireId)).toBe(true);
});

it("needs the version of each suite that such a configuration names", async () => {
  const later: Configuration = { ...own, versions: { authority: "0.2" } };
  const gates = { configurations: { [wireId]: later } } as GateContext;
  expect(alternativeInstalled(gates, wireId)).toBe(false);
  expect(alternativeInstalled({ ...gates, mandateStatusAnswers: {} } as GateContext, wireId)).toBe(
    true,
  );
  const unknown: Configuration = { ...own, versions: { "usage-control": "0.9" } };
  expect(alternativeInstalled({ configurations: { [wireId]: unknown } }, wireId)).toBe(false);
  await expect(exchange({ registered: later }, {})).rejects.toThrow("is not implemented");
});

it("starts nothing under a configuration that the agent registered and does not accept", async () => {
  const { step, sent, from } = await exchange({ accepted: [CONFIG_ED25519] }, {});
  expect(step).toMatchObject({
    disposition: "rejected",
    reason: "unsupported-configuration",
    outbound: [],
  });
  expect(sent).toEqual([]);
  expect(from.conversations()).toEqual([]);
});

it("sends a saved opening only while the agent accepts its configuration", async () => {
  const { make, start } = await agents();
  const saved = { store: new MemoryStateStore(), ledger: new MemoryLedger() };
  const from = await make(asker.name, [wireId], own, saved);
  const [entry] = (await start(from)).outbound;
  from.close();
  for (const [accepted, status] of [
    [[CONFIG_ED25519], "refused"],
    [[CONFIG_ED25519, wireId], "sent"],
  ] as const) {
    const again = await make(asker.name, [...accepted], own, saved);
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "sent" }));
    expect(
      await again.transmit(
        {
          messageId: entry!.id,
          wireDigest: wireDigest(entry!.wire),
          binding: "direct",
          externalId: entry!.id,
        },
        { send },
      ),
    ).toMatchObject({
      status,
      ...(status === "refused" && { reason: "unsupported-configuration" }),
    });
    expect(send).toHaveBeenCalledTimes(status === "sent" ? 1 : 0);
    again.close();
  }
});

it("releases a held opening only while the agent accepts its configuration", async () => {
  const { cast, make, start } = await agents(true);
  const saved = { store: new MemoryStateStore(), ledger: new MemoryLedger() };
  const from = await make(asker.name, [wireId], own, saved);
  expect((await start(from)).pendingApproval).toBeDefined();
  from.close();
  const again = await make(asker.name, [CONFIG_ED25519], own, saved);
  const [question] = again.pendingApprovals();
  const answer = await signApproval(cast.get(asker.name).ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:opening",
    issuer: asker.party,
    actor: asker.actor,
    conversation: question!.conversation,
    actionDigest: question!.actionDigest,
    decision: "approve",
    issuedAt: "2026-11-13T09:00:00.000Z",
    validUntil: "2026-11-13T10:00:00.000Z",
  });
  expect(await again.submitApproval(answer)).toMatchObject({
    reason: "unsupported-configuration",
    outbound: [],
  });
  expect(saved.store.load()).toMatchObject({ outbox: {}, usedApprovals: {} });
});
