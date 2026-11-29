// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Message } from "../src/core/types.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { requireMessageNode } from "../src/model/message-nodes.js";
import {
  alternativeWireId,
  CONFIG_ED25519,
  CONFIG_TRANSPORT_EMAIL,
  CONFIGURATION_PREFERENCE,
  CONFIGURATIONS,
  configurationAtLeast,
} from "../src/profile/configurations.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { FileStateStore, MemoryStateStore, type StateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { isMessagePacket, verifyMessagePacket } from "../src/wire/message-packet.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const entry = alternativeWireId("entry-email");
const approvalTarget = "urn:awp:operation:accept-weaker-configuration";

const unorderedAlternatives = [
  "trust-pinned-list",
  "identity-email-endpoint",
  "meaning-plain-language-upgrade",
  "usage-control-human-approval",
  "identity-anonymous",
  "authenticity-origin-hosted",
];

it("declares only baseline over signed entry email and leaves other pairs unordered", () => {
  const executable = Object.values(CONFIGURATIONS)
    .filter(({ status }) => status === "executable")
    .map(({ id }) => id);
  expect([...CONFIGURATION_PREFERENCE].sort()).toEqual(executable.sort());
  for (const offered of executable)
    for (const previous of executable)
      expect(configurationAtLeast(offered, previous), `${offered} vs ${previous}`).toBe(
        offered === previous || (offered === CONFIG_ED25519 && previous === entry),
      );
  expect(configurationAtLeast("urn:unknown", "urn:unknown")).toBe(true);
  expect(configurationAtLeast("urn:unknown", entry)).toBe(false);
  expect(configurationAtLeast(entry, "urn:unknown")).toBe(false);
});

async function fixture(allowDecision = true) {
  const f = await controlsFixture();
  const { cast, peer } = f;
  const attacker = await cast.add(
    { name: "other", actor: "urn:agent:other", party: "urn:party:other" },
    mandateOf("other", []),
    [operation.id],
  );
  const receiver = await cast.add(
    principal,
    mandateOf(
      "step-down",
      [{ type: "permission", action: "use", target: operation.id }],
      allowDecision ? [{ type: "permission", action: "use", target: approvalTarget }] : [],
    ),
    [operation.id],
    { ownerKey: f.receiver.ownerKey },
  );
  cast.pin(principal.name, sender.name);
  cast.pin(principal.name, attacker.identity.name);
  const onInvoke = vi.fn(() => ({ type: "none" as const }));
  const make = async (
    accepted = [entry, CONFIG_ED25519, CONFIG_TRANSPORT_EMAIL],
    store: StateStore = f.store,
    extra: Pick<AgentRuntimeOptions, "limits"> = {},
    gates: AgentRuntimeOptions["gates"] = {},
    unboundKid?: string,
  ) =>
    AgentRuntime.create({
      identity: principal,
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      trust: await TrustStore.load({
        ...required(cast.trust.get(principal.name)),
        keys: required(cast.trust.get(principal.name)).keys.map((key) =>
          key.kid === unboundKid ? { ...key, party: undefined } : key,
        ),
      }),
      accepted,
      handlers: [
        {
          ...f.handler,
          description: { ...f.handler.description, access: "represented" },
          requiresRepresentation: true,
          onInvoke,
        },
      ],
      store,
      ledger: f.ledger,
      now: f.now,
      gates: { ...gates, sink: f.trace.sink("receiver") },
      ...extra,
    });
  const invoke = (i: number, configuration = CONFIG_ED25519): Message<"invoke"> => ({
    ...f.message(i),
    kind: "invoke",
    configuration,
    body: { operation, input: { note: "private fixture content" }, basis: { kind: "represented" } },
    evidence: [
      { role: "representation", format: "jws-compact", value: required(peer.representationJws) },
    ],
  });
  const send = (runtime: AgentRuntime, message: Parameters<typeof craftSigned>[1]) =>
    craftSigned(peer, message).then((wire) => runtime.receive(wire));
  return { ...f, receiver, attacker, make, invoke, send, onInvoke };
}

it("refuses a weaker message at integrity without retaining its content", async () => {
  const f = await fixture();
  const runtime = await f.make();
  const opening = f.invoke(1);
  expect(await f.send(runtime, opening)).toMatchObject({ admitted: true });
  const weaker: Message<"refuse"> = {
    ...opening,
    id: "urn:msg:weaker",
    kind: "refuse",
    configuration: entry,
    body: { ref: opening.id, reason: "not-authorised" },
    evidence: [],
  };
  const before = f.store.load();
  const refused = await f.send(runtime, weaker);
  expect(refused).toMatchObject({
    disposition: "rejected",
    reason: "configuration-mismatch",
    outbound: [],
  });
  expect(refused.detail).toBeUndefined();
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      part: "inbound-gate",
      check: "integrity",
      verdict: "fail",
      reason: "configuration-mismatch",
    }),
  );
  const after = f.store.load();
  for (const section of [
    "seen",
    "conversations",
    "recordMessages",
    "knownIdentifiers",
    "contextItems",
    "domain",
  ] as const)
    expect(after[section]).toEqual(before[section]);
});

it.each(
  unorderedAlternatives,
)("rejects %s in an established conversation and holds it in a new one", async (layer) => {
  const f = await fixture();
  const alternative = alternativeWireId(layer);
  const runtime = await f.make(
    [CONFIG_ED25519, alternative, entry],
    f.store,
    {},
    {
      configuration: {
        ...BASELINE,
        id: layer,
        pilotConfiguration: alternative,
        layers: { ...BASELINE.layers, "usage-control": "human-approval" },
      },
    },
  );
  const describe = (i: number, configuration = CONFIG_ED25519): Message<"describe"> => ({
    ...f.invoke(i, configuration),
    kind: "describe",
    body: {},
    evidence: [],
  });
  const opening = describe(1);
  expect(await f.send(runtime, opening)).toMatchObject({ admitted: true });
  const before = f.store.load();
  const switched = { ...describe(2, alternative), conversation: opening.conversation };
  expect(await f.send(runtime, switched)).toMatchObject({
    disposition: "rejected",
    reason: "configuration-mismatch",
  });
  const after = f.store.load();
  for (const section of [
    "seen",
    "recordMessages",
    "conversations",
    "strongestConfigurations",
  ] as const)
    expect(after[section]).toEqual(before[section]);
  expect(await f.send(runtime, describe(3))).toMatchObject({ admitted: true });
  const fresh = describe(4, alternative);
  const held = await f.send(runtime, fresh);
  expect(held).toMatchObject({ disposition: "pending-approval" });
  expect(
    await runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(held.pendingApproval).actionDigest,
        fresh.conversation,
      ),
    ),
  ).toMatchObject({ admitted: true });
  expect(f.store.load().strongestConfigurations).toEqual(before.strongestConfigurations);
});

it("applies the established floor to another verified signer before recording replay", async () => {
  const f = await fixture();
  const runtime = await f.make();
  const opening = f.invoke(1);
  expect(await f.send(runtime, opening)).toMatchObject({ admitted: true });
  const weaker = {
    ...f.invoke(2, entry),
    conversation: opening.conversation,
    from: { actor: f.attacker.identity.actor, onBehalfOf: f.attacker.identity.party },
  };
  expect(await runtime.receive(await craftSigned(f.attacker, weaker))).toMatchObject({
    disposition: "rejected",
    reason: "configuration-mismatch",
  });
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      check: "integrity",
      verdict: "fail",
      reason: "configuration-mismatch",
    }),
  );
  expect(f.store.load().seen[weaker.id]).toBeUndefined();
});

it("prunes expired strength entries before the capacity check after restart", async () => {
  const f = await fixture();
  const third = await f.cast.add(
    { name: "third", actor: "urn:agent:third", party: "urn:party:third" },
    mandateOf("third", []),
    [],
  );
  f.cast.pin(principal.name, third.identity.name);
  const directory = mkdtempSync(join(tmpdir(), "agent-configuration-expiry-"));
  const path = join(directory, "state.nq");
  let store = new FileStateStore(path);
  const limits = { maxSeenMessages: 2 };
  let runtime = await f.make(undefined, store, { limits });
  onTestFinished(() => {
    runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const describe = (i: number, identity = sender): Message<"describe"> => ({
    ...f.invoke(i),
    kind: "describe",
    from: { actor: identity.actor, onBehalfOf: identity.party },
    body: {},
    evidence: [],
  });
  expect(await f.send(runtime, describe(1))).toMatchObject({ admitted: true });
  expect(
    await runtime.receive(await craftSigned(f.attacker, describe(2, f.attacker.identity))),
  ).toMatchObject({ admitted: true });
  f.advance(23 * 3600_000);
  expect(await f.send(runtime, describe(3))).toMatchObject({ admitted: true });
  expect(
    await runtime.receive(await craftSigned(third, describe(4, third.identity))),
  ).toMatchObject({ disposition: "rejected", reason: "capacity" });
  f.advance(2 * 3600_000);
  runtime.close();
  store = new FileStateStore(path);
  runtime = await f.make(undefined, store, { limits });
  expect(
    await runtime.receive(await craftSigned(third, describe(5, third.identity))),
  ).toMatchObject({ admitted: true });
  const state = store.load();
  expect(Object.keys(state.strongestConfigurations ?? {}).sort()).toEqual(
    [sender.party, third.identity.party].sort(),
  );
  expect(Object.keys(state.seen)).toEqual([describe(5).id]);
});

it("holds entry email from a second agent whose verified key has no party binding", async () => {
  const f = await fixture();
  const second = await f.cast.add(
    { ...sender, name: "second", actor: "urn:agent:second" },
    mandateOf("second", []),
    [operation.id],
    { ownerKey: f.peer.ownerKey },
  );
  f.cast.pin(principal.name, second.identity.name);
  const runtime = await f.make([CONFIG_ED25519, entry], f.store, {}, {}, second.actorKey.kid);
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const invoke = (i: number, configuration: string) => ({
    ...f.invoke(i, configuration),
    from: { actor: second.identity.actor, onBehalfOf: sender.party },
    evidence: [
      {
        role: "representation" as const,
        format: "jws-compact" as const,
        value: required(second.representationJws),
      },
    ],
  });
  const weak = invoke(2, entry);
  const held = await runtime.receive(await craftSigned(second, weak));
  expect(held).toMatchObject({ disposition: "pending-approval" });
  expect(f.store.load().seen[weak.id]).toBeUndefined();
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  expect(
    await runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(held.pendingApproval).actionDigest,
        weak.conversation,
      ),
    ),
  ).toMatchObject({ admitted: true });
  f.advance(1_000);
  expect(await runtime.receive(await craftSigned(second, invoke(3, CONFIG_ED25519)))).toMatchObject(
    { admitted: true },
  );
  expect(f.store.load().strongestConfigurations).toEqual({
    [sender.party]: { configuration: CONFIG_ED25519, lastSeenAt: f.now().toISOString() },
  });
});

it.each([
  entry,
  CONFIG_ED25519,
])("accepts a same or stronger message after opening with %s", async (configuration) => {
  const f = await fixture();
  const runtime = await f.make();
  const opening: Message<"describe"> = {
    ...f.invoke(1, configuration),
    kind: "describe",
    body: {},
    evidence: [],
  };
  expect(await f.send(runtime, opening)).toMatchObject({ admitted: true });
  const next = { ...f.invoke(2), conversation: opening.conversation };
  expect(await f.send(runtime, next)).toMatchObject({ admitted: true });
  expect(runtime.conversation(opening.conversation)?.configuration).toBe(CONFIG_ED25519);
  expect(f.store.load().strongestConfigurations?.[sender.party]?.configuration).toBe(
    CONFIG_ED25519,
  );
});

it.each([
  "approve",
  "deny",
] as const)("holds a new weaker conversation until the principal says %s", async (decision) => {
  const f = await fixture();
  let runtime = await f.make();
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const weak = f.invoke(2, entry);
  const held = await f.send(runtime, weak);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  expect(runtime.conversation(weak.conversation)).toBeUndefined();
  expect(f.store.load().recordMessages[weak.id]).toBeUndefined();
  const request = required(held.pendingApproval);
  expect(request.intent.parameters).toMatchObject({
    party: sender.party,
    previous: CONFIG_ED25519,
    offered: entry,
    layers: expect.arrayContaining([expect.objectContaining({ layer: "identity" })]),
  });
  expect(JSON.stringify(request)).not.toContain("private fixture content");
  runtime.close();
  runtime = await f.make();
  const result = await runtime.submitApproval(
    await f.cast.approval(principal.name, request.actionDigest, weak.conversation, decision),
  );
  if (decision === "approve") {
    expect(result).toMatchObject({ admitted: true });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    expect(await f.send(runtime, f.invoke(3, entry))).toMatchObject({
      disposition: "pending-approval",
    });
  } else {
    expect(result).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
    const reply = required(result.outbound[0]);
    expect(reply.message.body).toEqual({
      ref: weak.id,
      reason: "unsupported-configuration",
      accepted: [CONFIG_ED25519],
    });
    if (!isMessagePacket(reply.wire)) throw new Error("Expected a signed native refusal");
    const verified = await verifyMessagePacket(reply.wire, {
      suite: "jws",
      resolve: (kid) => (kid === f.receiver.actorKey.kid ? f.receiver.actorKey : undefined),
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error("Could not verify the refusal");
    expect(requireMessageNode(verified.root, verified.dataset).live.body).toMatchObject({
      accepted: [CONFIG_ED25519],
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    expect(await f.send(runtime, weak)).not.toMatchObject({ disposition: "pending-approval" });
  }
});

it("refuses a downgrade when the mandate does not permit a principal decision", async () => {
  const f = await fixture(false);
  const runtime = await f.make();
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const weak = f.invoke(2, entry);
  const result = await f.send(runtime, weak);
  expect(result).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
  expect(result.outbound[0]?.message.body).toEqual({
    ref: weak.id,
    reason: "unsupported-configuration",
    accepted: [CONFIG_ED25519],
  });
  expect(runtime.pendingApprovals()).toHaveLength(0);
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
});

it("keys durable memory to the verified sender and requires authority before raising it", async () => {
  const f = await fixture();
  const directory = mkdtempSync(join(tmpdir(), "agent-configuration-"));
  const path = join(directory, "state.nq");
  let store = new FileStateStore(path);
  let runtime = await f.make(undefined, store);
  onTestFinished(() => {
    runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  for (const [i, config] of [
    [2, entry],
    [3, CONFIG_TRANSPORT_EMAIL],
  ] as const) {
    const forged = {
      ...f.invoke(i, config),
      from: { actor: f.attacker.identity.actor, onBehalfOf: sender.party },
    };
    expect(await runtime.receive(await craftSigned(f.attacker, forged))).not.toMatchObject({
      admitted: true,
    });
    expect(store.load().strongestConfigurations).toEqual({
      [sender.party]: { configuration: CONFIG_ED25519, lastSeenAt: f.now().toISOString() },
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  }
  runtime.close();
  store = new FileStateStore(path);
  expect(store.load().strongestConfigurations).toEqual({
    [sender.party]: { configuration: CONFIG_ED25519, lastSeenAt: f.now().toISOString() },
  });
  runtime = await f.make(undefined, store);
  expect(await f.send(runtime, f.invoke(4))).toMatchObject({ admitted: true });
  expect(await f.send(runtime, f.invoke(5, entry))).toMatchObject({
    disposition: "pending-approval",
  });
});

it.each([
  CONFIG_TRANSPORT_EMAIL,
  alternativeWireId("authority-authorization-server"),
])("lists accepted configurations in the signed refusal of %s", async (configuration) => {
  const f = await fixture();
  const runtime = await f.make([entry, CONFIG_ED25519]);
  const offered = f.invoke(1, configuration);
  const result = await f.send(runtime, offered);
  const reply = required(result.outbound[0]);
  expect(reply.message.body).toEqual({
    ref: offered.id,
    reason: "unsupported-configuration",
    accepted: [CONFIG_ED25519, entry],
  });
  if (!isMessagePacket(reply.wire)) throw new Error("Expected a signed native refusal");
  const verified = await verifyMessagePacket(reply.wire, {
    suite: "jws",
    resolve: (kid) => (kid === f.receiver.actorKey.kid ? f.receiver.actorKey : undefined),
  });
  expect(verified.ok).toBe(true);
});

it("lists accepted configurations when signed discovery has no configuration in common", async () => {
  const f = await fixture();
  const runtime = await f.make([CONFIG_ED25519]);
  const start = await runtime.startInvocation({
    peer: sender,
    operation,
    models: [],
    input: {},
    basis: { kind: "represented" },
    configuration: CONFIG_ED25519,
    discover: true,
  });
  const request = required(start.outbound[0]);
  const response: Message<"description"> = {
    ...f.invoke(1),
    kind: "description",
    conversation: request.conversation,
    inReplyTo: request.id,
    evidence: [],
    body: {
      description: {
        type: "ImplementationDescription",
        describes: sender.actor,
        profile: { id: request.message.profile, version: "0.1.0" },
        configurations: { accepted: [entry], implemented: [entry] },
        operations: [],
      },
    },
  };
  const result = await f.send(runtime, response);
  expect(result.reason).toBe("unsupported-configuration");
  expect(required(result.outbound[0]).message.body).toEqual({
    ref: response.id,
    reason: "unsupported-configuration",
    accepted: [CONFIG_ED25519],
  });
});

it("runs the mortgage step-down branch in memory and retains none of the refused message", async () => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  const email = required(scenario.configurations.find(({ id }) => id === "transport-email"));
  const branch = (email.world.branches as typeof scenario.branches).find(
    ({ id }) => id === "step-down-refused",
  );
  expect(branch).toBeDefined();
  email.world.branches = [required(branch)];
  const inboundRecords = new Set<string>();
  const outboundRecords = new Set<string>();
  const replayEntries = new Set<string>();
  const saveState = MemoryStateStore.prototype.save;
  const save = vi.spyOn(MemoryStateStore.prototype, "save").mockImplementation(function (
    this: MemoryStateStore,
    state,
  ) {
    for (const [id, record] of Object.entries(state.recordMessages)) {
      const ids = record.direction === "in" ? inboundRecords : outboundRecords;
      ids.add(id);
    }
    for (const id of Object.keys(state.seen)) replayEntries.add(id);
    saveState.call(this, state);
  });
  try {
    const result = required(
      (
        await runScenario(profile, scenario, {
          configuration: "transport-email",
          testOnly: true,
        })
      ).find(({ path }) => path === "step-down-refused"),
    );
    expect(result).toMatchObject({
      disagrees: false,
      actual: { outcome: "refuse", check: "integrity", reason: "configuration-mismatch" },
    });
    const events = required(result.trace).events;
    const failed = required(
      events.find(
        ({ check, reason }) => check === "integrity" && reason === "configuration-mismatch",
      ),
    );
    const arrival = required(
      events.find(({ kind, gateRun }) => kind === "message-in" && gateRun === failed.gateRun),
    );
    const header = required(arrival.packet?.layers.header.raw) as Message;
    const { id } = header;
    expect(header.configuration).toBe(entry);
    expect(arrival.packet?.carriage.suite).toBe("email");
    expect(
      events.some((event) => {
        const earlier = event.packet?.layers.header.raw as Message | undefined;
        return (
          event.seq < failed.seq &&
          event.kind === "message-in" &&
          earlier?.kind === "description" &&
          earlier.conversation === header.conversation &&
          earlier.configuration === CONFIG_ED25519 &&
          earlier.from.actor === header.from.actor
        );
      }),
    ).toBe(true);
    expect(outboundRecords.has(id)).toBe(true);
    expect(inboundRecords.has(id)).toBe(false);
    expect(replayEntries.has(id)).toBe(false);
  } finally {
    save.mockRestore();
  }
}, 180_000);
