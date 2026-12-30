// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-34b)
// AUTHORED-BY Claude Opus 5.5 (lead fix after the 60-34b re-review)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, onTestFinished, vi } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { Message } from "../src/core/types.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode, requireMessageNode } from "../src/model/message-nodes.js";
import {
  alternativeWireId,
  CONFIG_ED25519,
  CONFIG_P256,
  CONFIG_PUBLIC,
  CONFIG_TRANSPORT_EMAIL,
  CONFIGURATION_PREFERENCE,
  CONFIGURATIONS,
  configurationAtLeast,
  UNKNOWN_EVICTED_CONFIGURATION,
} from "../src/profile/configurations.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { FileLedger } from "../src/store/ledger.js";
import { FileStateStore, MemoryStateStore, type StateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { decodeJws } from "../src/wire/inspect.js";
import {
  isMessagePacket,
  verifyMessagePacket,
  writeMessagePacket,
} from "../src/wire/message-packet.js";
import { fixingChecks } from "./helpers/checks-version.js";
import { stateForPrincipal } from "./helpers/principal-state.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const entry = alternativeWireId("entry-email");
const approvalTarget = "urn:awp:operation:accept-weaker-configuration";

const day = 24 * 3600_000;
const replayWindow = DEFAULT_LIMITS.maxMessageLifetimeMs + 2 * DEFAULT_LIMITS.maxClockSkewMs;
const evictionType = "configuration-memory-evicted";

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

async function fixture(allowDecision = true, askForAction = false, publicBasis = false) {
  const f = await controlsFixture();
  const { cast, peer } = f;
  const attacker = await cast.add(
    { name: "other", actor: "urn:agent:other", party: "urn:party:other" },
    mandateOf("other", []),
    [operation.id],
  );
  const permission = { type: "permission" as const, action: "use" as const, target: operation.id };
  const receiver = await cast.add(
    principal,
    mandateOf("step-down", askForAction ? [] : [permission], [
      ...(askForAction ? [permission] : []),
      ...(allowDecision ? [{ ...permission, target: approvalTarget }] : []),
    ]),
    [operation.id],
    { ownerKey: f.receiver.ownerKey },
  );
  cast.pin(principal.name, sender.name);
  cast.pin(principal.name, attacker.identity.name);
  const onInvoke = vi.fn(() => ({ type: "none" as const }));
  const make = async (
    accepted = [entry, CONFIG_ED25519, CONFIG_TRANSPORT_EMAIL],
    store: StateStore = f.store,
    extra: Partial<
      Pick<AgentRuntimeOptions, "limits" | "ledger" | "retainApprovalPrompts" | "recordPolicy">
    > = {},
    gates: AgentRuntimeOptions["gates"] = {},
    unboundKid?: string,
  ) => {
    const storedTrust = required(cast.trust.get(principal.name));
    const trust = await TrustStore.load({
      ...storedTrust,
      keys: storedTrust.keys.map((key) =>
        key.kid === unboundKid ? { ...key, party: undefined } : key,
      ),
    });
    return AgentRuntime.create({
      identity: principal,
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      trust,
      accepted,
      effects: askForAction
        ? [
            {
              id: "urn:adapter:local",
              execute: async () => ({ conclusion: "completed", observed: {} }),
              reconcile: async () => ({ conclusion: "completed", observed: {} }),
            },
          ]
        : [],
      handlers: [
        {
          ...f.handler,
          description: {
            ...f.handler.description,
            access: publicBasis ? "public" : "represented",
          },
          requiresRepresentation: true,
          onInvoke,
        },
      ],
      store,
      ledger: f.ledger,
      now: f.now,
      gates: {
        resolver: cast.ownListResolver(principal.name, trust),
        ...gates,
        sink: f.trace.sink("receiver"),
      },
      ...extra,
    });
  };
  const invoke = (i: number, configuration = CONFIG_ED25519): Message<"invoke"> => ({
    ...f.message(i),
    kind: "invoke",
    configuration,
    body: {
      operation,
      input: { note: "private fixture content" },
      basis: { kind: publicBasis ? "public" : "represented" },
    },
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

it.each([
  undefined,
  { period: "P30D" },
])("leaves no configuration question for a message that no longer fits (policy: %o)", async (recordPolicy) => {
  const f = await fixture();
  const configuration = fixingChecks("0.2", { ...BASELINE, pilotConfiguration: entry });
  const runtime = await f.make(
    undefined,
    f.store,
    { recordPolicy },
    { configurations: { [entry]: configuration } },
  );
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const held = f.invoke(2, entry);
  const { pendingApproval } = await f.send(runtime, held);
  const { actionDigest } = required(pendingApproval);
  expect(f.store.load().configurationHolds?.[actionDigest]).toBeDefined();
  runtime["handlers"].clear();
  const yes = await f.cast.approval(principal.name, actionDigest, held.conversation);
  expect(await runtime.submitApproval(yes)).toMatchObject({ reason: "unsupported-operation" });
  expect(f.store.load().configurationHolds).toEqual({});
  expect(runtime.pendingApprovals()).toEqual([]);
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  // The record has the answer, its use for the question, and what became of the message.
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter((row) => row.type === "approval")).toMatchObject([
    { actionDigest, decision: "approve", issuer: principal.party },
  ]);
  expect(rows.filter((row) => row.type === "approval-consumed")).toHaveLength(1);
  expect(
    rows.filter((row) => row.type === "gate-decision" && row.messageId === held.id).at(-1),
  ).toMatchObject({ outcome: "refuse", reason: "unsupported-operation" });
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

it("reclaims a slot from an old strength entry only when a new party needs it", async () => {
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

it("R2-H keeps the remembered floor past the replay window and a 30-day restart", async () => {
  const f = await fixture();
  let runtime = await f.make();
  onTestFinished(() => runtime.close());
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const remembered = f.store.load().strongestConfigurations;
  f.advance(replayWindow + 1);
  const afterReplayWindow = f.invoke(2, entry);
  expect(await f.send(runtime, afterReplayWindow)).toMatchObject({
    disposition: "pending-approval",
  });
  expect(f.store.load().seen[afterReplayWindow.id]).toBeUndefined();
  f.advance(30 * day);
  runtime.close();
  runtime = await f.make();
  const afterRestart = f.invoke(3, entry);
  expect(await f.send(runtime, afterRestart)).toMatchObject({ disposition: "pending-approval" });
  expect(f.store.load().seen[afterRestart.id]).toBeUndefined();
  expect(f.store.load().strongestConfigurations).toEqual(remembered);
  expect(f.ledger.entries().filter(({ record }) => record.type === evictionType)).toEqual([]);
});

it("holds a quiet party's weaker offer after a trusted-party flood and restart", async () => {
  const f = await fixture();
  const addParty = async (name: string) => {
    const party = await f.cast.add(
      { name, actor: `urn:agent:${name}`, party: `urn:party:${name}` },
      mandateOf(name, []),
      [],
    );
    f.cast.pin(principal.name, name);
    return party;
  };
  const third = await addParty("third");
  const fourth = await addParty("fourth");
  const directory = mkdtempSync(join(tmpdir(), "agent-configuration-eviction-"));
  const path = join(directory, "state.nq");
  let store = new FileStateStore(path);
  const limits = { maxSeenMessages: 3 };
  const gates = { maxConfigurationEvictionsPerReplayWindow: 2 };
  let runtime = await f.make(undefined, store, { limits }, gates);
  onTestFinished(() => {
    runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const describe = async (i: number, peer: typeof f.peer, configuration = CONFIG_ED25519) =>
    runtime.receive(
      await craftSigned(peer, {
        ...f.invoke(i, configuration),
        kind: "describe",
        from: { actor: peer.identity.actor, onBehalfOf: peer.identity.party },
        body: {},
        evidence: [],
      }),
    );
  const lastSeenAt = f.now().toISOString();
  expect(await describe(1, f.peer)).toMatchObject({ admitted: true });
  f.advance(1_000);
  expect(await describe(2, f.attacker)).toMatchObject({ admitted: true });
  f.advance(1_000);
  expect(await describe(3, third)).toMatchObject({ admitted: true });
  const before = required(store.load().strongestConfigurations);
  f.advance(replayWindow - 2_000);
  expect(await describe(4, fourth)).toMatchObject({ disposition: "rejected", reason: "capacity" });
  expect(store.load().strongestConfigurations).toEqual(before);
  f.advance(30 * day);
  runtime.close();
  store = new FileStateStore(path);
  runtime = await f.make(undefined, store, { limits }, gates);
  const unrepresented = {
    ...f.invoke(5),
    from: { actor: fourth.identity.actor, onBehalfOf: fourth.identity.party },
    evidence: [],
  };
  expect(await runtime.receive(await craftSigned(fourth, unrepresented))).not.toMatchObject({
    admitted: true,
  });
  expect(store.load().strongestConfigurations).toEqual(before);
  expect(f.ledger.entries().some(({ record }) => record.type === evictionType)).toBe(false);

  const at = f.now().toISOString();
  expect(await describe(6, fourth)).toMatchObject({ admitted: true });
  expect(store.load().strongestConfigurations).toEqual({
    [f.attacker.identity.party]: before[f.attacker.identity.party],
    [third.identity.party]: before[third.identity.party],
    [fourth.identity.party]: { configuration: CONFIG_ED25519, lastSeenAt: at },
  });
  expect(
    f.ledger
      .entries()
      .filter(({ record }) => record.type === evictionType)
      .map(({ record }) => record),
  ).toEqual([
    { type: evictionType, party: sender.party, configuration: CONFIG_ED25519, lastSeenAt, at },
  ]);
  expect(await describe(7, f.attacker, entry)).toMatchObject({ disposition: "pending-approval" });
  expect(await describe(8, third, entry)).toMatchObject({ disposition: "pending-approval" });
  runtime.close();
  store = new FileStateStore(path);
  runtime = await f.make(undefined, store, { limits }, gates);
  const held = await describe(9, f.peer, entry);
  expect(held.disposition).toBe("pending-approval");
  expect(held.outbound).toHaveLength(0);
  const request = required(held.pendingApproval);
  expect(request.intent.parameters).toMatchObject({
    party: sender.party,
    previous: CONFIG_ED25519,
    offered: entry,
  });
  expect(store.load().seen[f.invoke(9).id]).toBeUndefined();
  expect(store.load().configurationEvictions).toEqual([
    { party: sender.party, configuration: CONFIG_ED25519, lastSeenAt, at },
  ]);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "configuration-approval-requested",
      party: sender.party,
      evicted: true,
    }),
  );
  expect(
    await runtime.submitApproval(
      await f.cast.approval(principal.name, request.actionDigest, f.invoke(9).conversation),
    ),
  ).toMatchObject({ admitted: true });
  expect(store.load().strongestConfigurations?.[sender.party]?.configuration).toBe(CONFIG_ED25519);
  f.advance(replayWindow + 1);
  expect(await describe(11, f.peer, entry)).toMatchObject({ disposition: "pending-approval" });
  expect(store.load().configurationEvictions?.map(({ party }) => party)).toEqual([
    f.attacker.identity.party,
  ]);
});

it("bounds a configuration hold by the local record period", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    configurationEvictions: [
      { party: sender.party, configuration: CONFIG_ED25519, lastSeenAt: at, at },
    ],
  });
  const runtime = await f.make(undefined, f.store, {
    recordPolicy: { period: "P30D" },
    limits: { maxMessageLifetimeMs: 40 * day },
  });
  const message = {
    ...f.invoke(1, CONFIG_TRANSPORT_EMAIL),
    expiresAt: new Date(+f.now() + 40 * day).toISOString(),
  };
  const held = await f.send(runtime, message);
  expect(held.disposition).toBe("pending-approval");
  expect(runtime.workHoldingRecord()).toContainEqual(
    expect.objectContaining({
      end: new Date(+f.now() + 30 * day).toISOString(),
    }),
  );
  f.advance(30 * day);
  expect(
    await runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(held.pendingApproval).actionDigest,
        message.conversation,
      ),
    ),
  ).toMatchObject({ disposition: "rejected" });
  expect(runtime.pendingApprovals()).toEqual([]);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("keeps a named role question after a completed configuration answer and restart", async () => {
  const f = await fixture();
  const extra = { recordPolicy: { period: "P30D" } };
  const runtime = await f.make(undefined, f.store, extra);
  await f.send(runtime, f.invoke(1));
  const offer = f.invoke(2, entry);
  const held = required((await f.send(runtime, offer)).pendingApproval);
  vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValueOnce({
    type: "representation-assessment",
    evaluator: principal.actor,
    actor: sender.actor,
    party: sender.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "not-accepted",
    reason: "approval-required",
    deciderRole: "urn:role:trustee",
  });
  const yes = await f.cast.approval(principal.name, held.actionDigest, offer.conversation);
  expect((await runtime.submitApproval(yes)).disposition).toBe("pending-approval");
  const work = runtime.workHoldingRecord();
  expect(work).toEqual([
    expect.objectContaining({ kind: "question", conversation: offer.conversation }),
  ]);
  const before = f.ledger.entries().length;
  runtime.close();
  const next = await f.make(undefined, f.store, extra);
  expect(next.workHoldingRecord()).toEqual(work);
  expect(
    f.ledger
      .entries()
      .slice(before)
      .filter(({ record }) => record.type === "gate-decision"),
  ).toEqual([]);
  await next.closeConversation(offer.conversation, "withdrawn");
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it.each([
  { scenario: "alone", second: false, ordinaryAction: false },
  { scenario: "with another hold", second: true, ordinaryAction: false },
  {
    scenario: "after answering the second hold first",
    second: true,
    ordinaryAction: false,
    answerSecond: true,
  },
  { scenario: "with another hold and an intervening action", second: true, ordinaryAction: true },
])("finishes an interrupted configuration answer on restart $scenario", async ({
  second,
  ordinaryAction,
  answerSecond,
}) => {
  const f = await fixture(true, ordinaryAction);
  const extra = { recordPolicy: { period: "P30D" } };
  const runtime = await f.make(undefined, f.store, extra, { configuration: BASELINE });
  await f.send(runtime, f.invoke(1));
  const offer = f.invoke(2, entry);
  const wire = await craftSigned(f.peer, offer);
  const digest = required((await runtime.receive(wire)).pendingApproval).actionDigest;
  const yes = await f.cast.approval(principal.name, digest, offer.conversation);
  const other = second
    ? required((await f.send(runtime, f.invoke(3, entry))).pendingApproval)
    : undefined;
  const answerOther = async (on: AgentRuntime) => {
    const { actionDigest, intent } = required(other);
    const approval = await f.cast.approval(principal.name, actionDigest, intent.conversation);
    expect((await on.submitApproval(approval)).disposition).toBe("accepted");
  };
  if (answerSecond) await answerOther(runtime);
  if (ordinaryAction) {
    const taskId = "urn:task:other";
    const action = await runtime.runTask({
      taskId,
      kind: "local",
      plan: {
        adapter: "urn:adapter:local",
        key: "urn:effect:local",
        activityType: "urn:activity:local",
        params: {},
        intent: {
          action: "use",
          operation: operation.id,
          target: operation.id,
          recipient: sender.party,
          conversation: taskId,
          parameters: {},
        },
      },
    });
    const approval = await f.cast.approval(
      principal.name,
      required(action.pendingApproval),
      taskId,
    );
    expect((await runtime.submitApproval(approval)).disposition).toBe("accepted");
  }
  // Stop at the first lookup and reopen only the last durable state and ledger.
  const lookup = vi
    .spyOn(runtime["inbound"], "verifyIntegrity")
    .mockRejectedValueOnce(new Error("interrupted"));
  await expect(runtime.submitApproval(yes)).rejects.toThrow("interrupted");
  lookup.mockRestore();
  runtime.close();
  const next = await f.make(undefined, f.store, extra);
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(next.pendingApprovals().map((p) => p.actionDigest)).toEqual(
    other && !answerSecond ? [other.actionDigest] : [],
  );
  expect(rows.filter((r) => r.type === "approval" && r.actionDigest === digest)).toHaveLength(1);
  expect(
    rows
      .filter((r) => r.type === "gate-decision" && r.messageId === offer.id)
      .map((r) => r.outcome),
  ).toEqual(["ask-principal", "refuse"]);
  if (other && !answerSecond) {
    const pending = required(
      f.ledger
        .entries()
        .find(
          ({ record }) =>
            record.type === "gate-decision" &&
            record.messageId === f.invoke(3).id &&
            record.outcome === "ask-principal",
        ),
    );
    expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([
      expect.objectContaining({ seq: pending.seq, problem: "hold-open", detail: "no answer" }),
    ]);
    await answerOther(next);
  }
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
  expect((await next.submitApproval(yes)).disposition).toBe("rejected");
  expect((await next.receive(wire)).pendingApproval?.actionDigest).toBe(digest);
  expect(
    f.ledger
      .entries()
      .filter(
        ({ record }) =>
          record.type === "configuration-approval-requested" && record.actionDigest === digest,
      ),
  ).toHaveLength(2);
  const fresh = await f.cast.approval(principal.name, digest, offer.conversation);
  expect((await next.submitApproval(fresh)).disposition).toBe("accepted");
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("holds an unordered offer against an evicted floor and signs only floor-compatible alternatives", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    configurationEvictions: [
      { party: sender.party, configuration: CONFIG_ED25519, lastSeenAt: at, at },
    ],
  });
  const runtime = await f.make();
  const unordered = f.invoke(1, CONFIG_TRANSPORT_EMAIL);
  const held = await f.send(runtime, unordered);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(f.store.load().seen[unordered.id]).toBeUndefined();
  const denied = await runtime.submitApproval(
    await f.cast.approval(
      principal.name,
      required(held.pendingApproval).actionDigest,
      unordered.conversation,
      "deny",
    ),
  );
  const reply = required(denied.outbound[0]);
  if (!isMessagePacket(reply.wire)) throw new Error("Expected a signed native refusal");
  const verified = await verifyMessagePacket(reply.wire, {
    suite: "jws",
    resolve: (kid) => (kid === f.receiver.actorKey.kid ? f.receiver.actorKey : undefined),
  });
  if (!verified.ok) throw new Error("Could not verify the refusal");
  expect(requireMessageNode(verified.root, verified.dataset).toObject().body).toEqual({
    ref: unordered.id,
    reason: "unsupported-configuration",
    accepted: [CONFIG_ED25519],
  });
});

it("keeps only the newest floor evictions across startup and a further eviction", async () => {
  const f = await fixture();
  const state = stateForPrincipal(f.store, principal);
  const at = f.now().toISOString();
  const lastSeenAt = new Date(f.now().getTime() - replayWindow - 1_000).toISOString();
  const previousEvictionAt = lastSeenAt;
  const oldestParty = f.attacker.identity.party;
  state.strongestConfigurations = {
    [oldestParty]: { configuration: CONFIG_ED25519, lastSeenAt },
    [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt: at },
  };
  const entries = ["oldest", "middle", "newest"].map((name) => ({
    party: `urn:party:${name}`,
    lastSeenAt: new Date(Date.parse(previousEvictionAt) - replayWindow - 1).toISOString(),
    at: previousEvictionAt,
  }));
  f.store.save({ ...state, configurationEvictions: entries });
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 2 } });
  expect(f.store.load().configurationEvictions).toEqual(entries.slice(1));
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  expect(f.store.load().configurationEvictions).toEqual([
    entries[2],
    { party: oldestParty, configuration: CONFIG_ED25519, lastSeenAt, at },
  ]);
  f.advance(replayWindow + 1);
  const returning: Message<"describe"> = {
    ...f.invoke(2, entry),
    kind: "describe",
    from: { actor: f.attacker.identity.actor, onBehalfOf: oldestParty },
    body: {},
    evidence: [],
  };
  expect(await runtime.receive(await craftSigned(f.attacker, returning))).toMatchObject({
    disposition: "pending-approval",
  });
});

it("restores the newest distinct legacy evictions and resolves an unknown floor on approval", async () => {
  const f = await fixture();
  const at = new Date(f.now().getTime() - replayWindow - 1_000).toISOString();
  const lastSeenAt = new Date(Date.parse(at) - replayWindow - 1_000).toISOString();
  const state = stateForPrincipal(f.store, principal);
  state.strongestConfigurations = {
    [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt: f.now().toISOString() },
  };
  const older = "urn:party:older";
  const newer = "urn:party:newer";
  for (const party of [older, sender.party, newer, sender.party, principal.party]) {
    f.ledger.append({ type: evictionType, party, lastSeenAt, at }, at);
  }
  f.store.save({ ...state, ledgerAuditHead: f.ledger.head() });
  f.ledger.append({ type: evictionType, party: "urn:party:uncommitted", lastSeenAt, at }, at);

  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 2 } });
  expect(f.store.load().configurationEvictions).toEqual([
    { party: newer, lastSeenAt, at },
    { party: sender.party, lastSeenAt, at },
  ]);
  const offer = f.invoke(1);
  expect(await f.send(runtime, offer)).toMatchObject({ disposition: "pending-approval" });
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "configuration-approval-requested",
      party: sender.party,
      evicted: true,
    }),
  );
  // One approval sets the floor for later conversations, so the question has to say so.
  expect(f.trace.events().findLast(({ kind }) => kind === "ask-principal")?.chat?.text).toContain(
    `later conversations with ${sender.party} at ${CONFIG_ED25519} will not ask you again`,
  );
  const held = required(runtime.pendingApprovals()[0]);
  expect(
    await runtime.submitApproval(
      await f.cast.approval(principal.name, held.actionDigest, offer.conversation),
    ),
  ).toMatchObject({ admitted: true });
  expect(f.store.load().strongestConfigurations?.[sender.party]?.configuration).toBe(
    CONFIG_ED25519,
  );
  expect(f.store.load().configurationEvictions).toEqual([{ party: newer, lastSeenAt, at }]);
  expect(await f.send(runtime, f.invoke(2))).toMatchObject({ admitted: true });
  f.advance(replayWindow + 1);
  const weak = f.invoke(3, entry);
  const result = await f.send(runtime, weak);
  expect(result).toMatchObject({ disposition: "pending-approval" });
  const request = required(result.pendingApproval);
  expect(request.intent.parameters.previous).toBe(CONFIG_ED25519);
  const denied = await runtime.submitApproval(
    await f.cast.approval(principal.name, request.actionDigest, weak.conversation, "deny"),
  );
  expect(denied).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
  expect(denied.outbound[0]?.message.body).toMatchObject({ accepted: [CONFIG_ED25519] });
});

it("omits the unknown floor from new evictions of an older active sentinel", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  const lastSeenAt = new Date(f.now().getTime() - replayWindow - 1).toISOString();
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    strongestConfigurations: {
      [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt: at },
      [f.attacker.identity.party]: { configuration: UNKNOWN_EVICTED_CONFIGURATION, lastSeenAt },
    },
  });
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 2 } });
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const eviction = { party: f.attacker.identity.party, lastSeenAt, at };
  expect(f.store.load().configurationEvictions).toEqual([eviction]);
  expect(f.ledger.entries().filter(({ record }) => record.type === evictionType)).toMatchObject([
    { record: { type: evictionType, ...eviction } },
  ]);
  expect(
    f.ledger.entries().find(({ record }) => record.type === evictionType)?.record,
  ).not.toHaveProperty("configuration");
});

it("preserves an unknown floor when an unbound key acts for the evicted party", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  const lastSeenAt = new Date(f.now().getTime() - replayWindow - 1).toISOString();
  const evictions = [{ party: sender.party, lastSeenAt, at }];
  f.store.save({ ...stateForPrincipal(f.store, principal), configurationEvictions: evictions });
  const unbound = await f.make(undefined, f.store, {}, {}, f.peer.actorKey.kid);
  expect(await f.send(unbound, f.invoke(1))).toMatchObject({ admitted: true });
  expect(f.store.load().configurationEvictions).toEqual(evictions);
  expect(f.store.load().strongestConfigurations?.[sender.party]).toBeUndefined();
  unbound.close();

  const bound = await f.make();
  expect((await f.send(bound, f.invoke(2))).pendingApproval?.intent.parameters.previous).toBe(
    UNKNOWN_EVICTED_CONFIGURATION,
  );
});

it("warns once and preserves unknown floors when the ledger cannot be verified", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  f.ledger.append(
    { type: evictionType, party: sender.party, configuration: CONFIG_ED25519, lastSeenAt: at, at },
    at,
  );
  f.ledger.append({ type: evictionType, party: principal.party, lastSeenAt: at, at }, at);
  const active = { [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt: at } };
  f.store.save({ ...stateForPrincipal(f.store, principal), strongestConfigurations: active });
  const entries = f.ledger.entries.bind(f.ledger);
  const corrupted = vi
    .spyOn(f.ledger, "entries")
    .mockImplementation(() =>
      entries().map((row) =>
        row.seq === 1 ? { ...row, record: { ...row.record, configuration: entry } } : row,
      ),
    );
  onTestFinished(() => {
    corrupted.mockRestore();
  });
  await f.make();
  expect(f.store.load().configurationEvictions).toEqual([
    { party: sender.party, lastSeenAt: at, at },
  ]);
  expect(f.store.load().configurationEvictionTimes).toEqual([]);
  expect(f.store.load().strongestConfigurations).toEqual(active);
  const warnings = () =>
    entries().filter(({ record }) => record.type === "configuration-eviction-seed-warning");
  expect(warnings()).toMatchObject([{ record: { detail: "hash mismatch" } }]);
  const runtime = await f.make();
  expect(warnings()).toHaveLength(1);
  expect((await f.send(runtime, f.invoke(1))).pendingApproval?.intent.parameters.previous).toBe(
    UNKNOWN_EVICTED_CONFIGURATION,
  );
});

it("trusts no row before a failure under a checkpoint, and fabricated rows take only spare slots", async () => {
  const f = await fixture();
  const directory = mkdtempSync(join(tmpdir(), "agent-eviction-seed-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const ledger = new FileLedger(join(directory, "ledger.nq"));
  const at = f.now().toISOString();
  const genuineAt = new Date(f.now().getTime() - 1).toISOString();
  const genuine = {
    party: sender.party,
    configuration: CONFIG_ED25519,
    lastSeenAt: genuineAt,
    at: genuineAt,
  };
  ledger.append({ type: evictionType, ...genuine }, genuineAt);
  for (let i = 0; i < 3; i++)
    ledger.append({ type: evictionType, party: `urn:party:original:${i}`, lastSeenAt: at, at }, at);
  const checkpoint = ledger.head();
  f.store.save({ ...stateForPrincipal(f.store, principal), ledgerAuditHead: checkpoint });
  const entries = ledger.entries.bind(ledger);
  const substitutions = [sender.party, "urn:party:fabricated:1", "urn:party:fabricated:2"];
  const corrupted = vi
    .spyOn(ledger, "entries")
    .mockImplementation(() =>
      entries().map((row) =>
        row.seq === 1
          ? row
          : { ...row, record: { ...row.record, party: substitutions[row.seq - 2] } },
      ),
    );
  onTestFinished(() => {
    corrupted.mockRestore();
  });
  const warnings = () =>
    f.trace.events().filter(({ reason }) => reason === "configuration-eviction-seed-warning");
  const save = f.store.save.bind(f.store);
  const warningsAtSave: number[] = [];
  const saveSpy = vi.spyOn(f.store, "save").mockImplementation((snapshot) => {
    warningsAtSave.push(warnings().length);
    save(snapshot);
  });
  onTestFinished(() => saveSpy.mockRestore());
  const load = vi.fn(() => {
    throw new Error("startup interrupted");
  });
  const options = { ledger, limits: { maxSeenMessages: 2 } };
  await expect(
    f.make(undefined, f.store, options, {
      authorizationGrant: { load, check: async () => undefined },
    }),
  ).rejects.toThrow("startup interrupted");
  expect(warningsAtSave).toEqual([1]);
  expect(warnings()).toMatchObject([
    { kind: "record", caption: expect.stringContaining("hash mismatch") },
  ]);
  // The checkpoint does not authenticate the intact first row once a later row fails, so it
  // gives only an unknown floor and no eviction budget; the overflow takes the one spare slot.
  expect(f.store.load()).toMatchObject({
    configurationEvictions: [
      { party: sender.party, lastSeenAt: genuineAt, at: genuineAt },
      { party: substitutions[1], lastSeenAt: at, at },
    ],
    configurationEvictionTimes: [],
    ledgerAuditHead: checkpoint,
  });
  expect(f.store.load().configurationEvictions?.[0]).not.toHaveProperty("configuration");
  expect(ledger.head()).toEqual(checkpoint);
  await f.make(undefined, f.store, options);
  expect(warnings()).toHaveLength(1);
});

it("alerts once at the burst threshold and refuses both weak and strong offers when the cap binds", async () => {
  const f = await fixture();
  const limits = { maxSeenMessages: 4 };
  const gates = {
    maxConfigurationEvictionsPerReplayWindow: 2,
    configurationEvictionAlertThreshold: 1,
  };
  const state = stateForPrincipal(f.store, principal);
  const lastSeenAt = new Date(f.now().getTime() - replayWindow - 1).toISOString();
  state.strongestConfigurations = Object.fromEntries(
    [sender.party, "urn:party:second", "urn:party:third", "urn:party:fourth"].map((party) => [
      party,
      { configuration: CONFIG_ED25519, lastSeenAt },
    ]),
  );
  f.store.save(state);
  let runtime = await f.make(undefined, f.store, { limits }, gates);
  const describe = (i: number, peer: typeof f.peer, configuration = CONFIG_ED25519) =>
    craftSigned(peer, {
      ...f.invoke(i, configuration),
      kind: "describe",
      from: { actor: peer.identity.actor, onBehalfOf: peer.identity.party },
      body: {},
      evidence: [],
    }).then((wire) => runtime.receive(wire));
  expect(await describe(1, f.attacker)).toMatchObject({ admitted: true });
  f.advance(1);
  expect(await describe(2, f.peer)).toMatchObject({ admitted: true });
  expect(f.store.load().configurationEvictions?.map(({ party }) => party)).toEqual([
    "urn:party:second",
  ]);
  const newcomer = await f.cast.add(
    { name: "newcomer", actor: "urn:agent:newcomer", party: "urn:party:newcomer" },
    mandateOf("newcomer", []),
    [],
  );
  f.cast.pin(principal.name, newcomer.identity.name);
  runtime.close();
  runtime = await f.make(undefined, f.store, { limits }, gates);
  const before = f.store.load();
  const weak = await describe(3, newcomer, entry);
  expect(weak).toMatchObject({ disposition: "rejected", reason: "capacity", outbound: [] });
  expect(runtime.pendingApprovals()).toHaveLength(0);
  expect(f.trace.events()).not.toContainEqual(expect.objectContaining({ kind: "ask-principal" }));
  expect(await describe(4, newcomer)).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
  });
  expect(f.store.load().strongestConfigurations).toEqual(before.strongestConfigurations);
  expect(f.store.load().configurationEvictions).toEqual(before.configurationEvictions);
  expect(f.store.load().seen[f.invoke(3).id]).toBeUndefined();
  expect(f.store.load().seen[f.invoke(4).id]).toBeUndefined();
  expect(f.store.load().recordMessages[f.invoke(4).id]).toBeUndefined();
  expect(
    f.ledger.entries().filter(({ record }) => record.type === "configuration-eviction-burst"),
  ).toMatchObject([{ record: { count: 1 } }]);
  // The first eviction is now exactly one replay window old, the second is still in the window.
  f.advance(replayWindow - 1);
  expect(await describe(5, newcomer)).toMatchObject({ admitted: true });
  expect(f.store.load().configurationEvictions?.map(({ party }) => party)).toEqual([
    "urn:party:second",
    "urn:party:third",
  ]);
});

it("does not refill an initialized empty eviction list from the ledger on restart", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  f.ledger.append({ type: evictionType, party: sender.party, lastSeenAt: at, at }, at);
  f.store.save({ ...stateForPrincipal(f.store, principal), configurationEvictions: [] });

  const runtime = await f.make();
  expect(f.store.load().configurationEvictions).toEqual([]);
  expect(await f.send(runtime, f.invoke(1, entry))).toMatchObject({ admitted: true });
});

it.each([
  0,
  -1,
  1.5,
  NaN,
  Infinity,
  4,
  Number.MAX_SAFE_INTEGER,
])("rejects a configured eviction cap of %s for replay capacity 4", async (cap) => {
  const f = await fixture();
  const expected =
    Number.isSafeInteger(cap) && cap >= 4
      ? "maxConfigurationEvictionsPerReplayWindow must be less than maxSeenMessages"
      : "maxConfigurationEvictionsPerReplayWindow must be a positive safe integer";
  await expect(
    f.make(
      undefined,
      f.store,
      { limits: { maxSeenMessages: 4 } },
      { maxConfigurationEvictionsPerReplayWindow: cap },
    ),
  ).rejects.toThrow(new RangeError(expected));
});

it.each([
  0,
  -1,
  1.5,
  NaN,
  Infinity,
])("rejects an invalid burst alert threshold of %s", async (threshold) => {
  const f = await fixture();
  await expect(
    f.make(undefined, f.store, {}, { configurationEvictionAlertThreshold: threshold }),
  ).rejects.toThrow(
    new RangeError("configurationEvictionAlertThreshold must be a positive safe integer"),
  );
});

it.each([
  { capacity: 2, cap: 1 },
  { capacity: 8, cap: 2 },
  { capacity: 256, cap: 32 },
])("allows exactly $cap evictions by default for replay capacity $capacity", async ({
  capacity,
  cap,
}) => {
  const f = await fixture();
  const now = f.now().getTime();
  const lastSeenAt = new Date(now - replayWindow - 1).toISOString();
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    strongestConfigurations: Object.fromEntries(
      Array.from({ length: capacity }, (_, i) => [
        `urn:party:existing:${i}`,
        { configuration: CONFIG_ED25519, lastSeenAt },
      ]),
    ),
    configurationEvictionTimes: Array<number>(cap - 1).fill(now),
  });
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: capacity } });
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  const offer = {
    ...f.invoke(2),
    kind: "describe" as const,
    from: { actor: f.attacker.identity.actor, onBehalfOf: f.attacker.identity.party },
    body: {},
    evidence: [],
  };
  expect(await runtime.receive(await craftSigned(f.attacker, offer))).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
  });
  expect(f.store.load().configurationEvictionTimes).toHaveLength(cap);
  expect(f.store.load().configurationEvictions).toHaveLength(1);
});

it("disables evictions by default when replay capacity is one", async () => {
  const f = await fixture();
  const lastSeenAt = new Date(f.now().getTime() - replayWindow - 1).toISOString();
  const memory = { [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt } };
  f.store.save({ ...stateForPrincipal(f.store, principal), strongestConfigurations: memory });
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 1 } });
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
  });
  expect(f.store.load().strongestConfigurations).toEqual(memory);
  expect(f.store.load().configurationEvictions).toEqual([]);
});

it("rejects a fractional replay capacity of 1.5", async () => {
  const f = await fixture();
  await expect(
    f.make(
      undefined,
      f.store,
      { limits: { maxSeenMessages: 1.5 } },
      { maxConfigurationEvictionsPerReplayWindow: 1 },
    ),
  ).rejects.toThrow(new RangeError("limit maxSeenMessages must be a positive safe integer"));
});

it.each([
  CONFIG_ED25519,
  entry,
])("enforces the eviction cap for an unbound representative offering %s", async (configuration) => {
  const f = await fixture();
  const now = f.now().getTime();
  const lastSeenAt = new Date(now - replayWindow - 1).toISOString();
  const state = stateForPrincipal(f.store, principal);
  state.strongestConfigurations = {
    [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt },
    [f.attacker.identity.party]: { configuration: CONFIG_ED25519, lastSeenAt },
  };
  state.configurationEvictions = [];
  state.configurationEvictionTimes = [now];
  f.store.save(state);
  const runtime = await f.make(
    undefined,
    f.store,
    { limits: { maxSeenMessages: 2 } },
    {},
    f.peer.actorKey.kid,
  );
  const offer = f.invoke(1, configuration);
  const result = await f.send(runtime, offer);
  expect(result).toMatchObject({ disposition: "rejected", reason: "capacity", outbound: [] });
  expect(result.admitted).toBeUndefined();
  expect(f.store.load().strongestConfigurations).toEqual(state.strongestConfigurations);
  expect(f.store.load().configurationEvictions).toEqual([]);
  expect(runtime.pendingApprovals()).toHaveLength(0);
  expect(f.trace.events()).not.toContainEqual(expect.objectContaining({ kind: "ask-principal" }));
  if (configuration === entry) {
    expect(f.store.load().seen[offer.id]).toBeUndefined();
    expect(f.store.load().recordMessages[offer.id]).toBeUndefined();
  }
  expect(f.onInvoke).not.toHaveBeenCalled();
});

it("seeds recent eviction times when upgrading a snapshot that only has a list", async () => {
  const f = await fixture();
  const now = f.now().getTime();
  const lastSeenAt = new Date(now - 2 * replayWindow - 1).toISOString();
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    strongestConfigurations: {
      [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt },
      [f.attacker.identity.party]: { configuration: CONFIG_ED25519, lastSeenAt },
    },
    configurationEvictions: [
      { party: "urn:party:expired", lastSeenAt, at: new Date(now - replayWindow).toISOString() },
      { party: "urn:party:recent", lastSeenAt, at: new Date(now - replayWindow + 1).toISOString() },
    ],
  });
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 2 } });
  expect(f.store.load().configurationEvictionTimes).toEqual([now - replayWindow + 1]);
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
  });
  expect(f.store.load().seen[f.invoke(1).id]).toBeUndefined();
  f.advance(1);
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
});

it.each(
  [false, true].flatMap((unbound) =>
    [undefined, { period: "P30D" }].flatMap((recordPolicy) =>
      [false, true].map((publicBasis) => ({ unbound, recordPolicy, publicBasis })),
    ),
  ),
)("handles a capacity-blocked approval (unbound signer: $unbound, policy: $recordPolicy, public basis: $publicBasis)", async ({
  unbound,
  recordPolicy,
  publicBasis,
}) => {
  const f = await fixture(true, false, publicBasis);
  const now = f.now().getTime();
  const lastSeenAt = new Date(now - 2 * replayWindow - 1).toISOString();
  const evictionTime = now - replayWindow + 1;
  f.store.save({
    ...stateForPrincipal(f.store, principal),
    strongestConfigurations: Object.fromEntries(
      [principal.party, f.attacker.identity.party, "urn:party:existing"].map((party) => [
        party,
        { configuration: CONFIG_ED25519, lastSeenAt },
      ]),
    ),
    configurationEvictions: [
      {
        party: sender.party,
        configuration: CONFIG_ED25519,
        lastSeenAt,
        at: new Date(evictionTime).toISOString(),
      },
    ],
    configurationEvictionTimes: [evictionTime],
  });
  const limits = { maxSeenMessages: 3 };
  const unboundKid = unbound ? f.peer.actorKey.kid : undefined;
  const runtime = await f.make(
    undefined,
    f.store,
    { limits, recordPolicy },
    {
      maxConfigurationEvictionsPerReplayWindow: 2,
    },
    unboundKid,
  );
  const offer = f.invoke(1, entry);
  const { pendingApproval } = await f.send(runtime, offer);
  const request = required(pendingApproval);
  const approval = await f.cast.approval(principal.name, request.actionDigest, offer.conversation);
  runtime.close();

  const restarted = await f.make(undefined, f.store, { limits, recordPolicy }, {}, unboundKid);
  const before = f.store.load();
  expect(await restarted.submitApproval(approval)).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
    outbound: [],
  });
  const approvalId = String(required(decodeJws(approval).payload?.id));
  if (recordPolicy) {
    expect(f.store.load().usedApprovals[approvalId]).toBe(true);
    expect(restarted.pendingApprovals()).toEqual([]);
  } else {
    expect(f.store.load().usedApprovals).toEqual(before.usedApprovals);
    expect(restarted.pendingApprovals()).toEqual([
      { ...request, conversation: offer.conversation },
    ]);
  }
  expect(f.store.load().seen[offer.id]).toBeUndefined();
  expect(f.onInvoke).not.toHaveBeenCalled();
  f.advance(1);
  let answer = approval;
  if (recordPolicy) {
    expect(await restarted.preflightApproval(approval)).toEqual({
      ok: false,
      reason: "approval-denied",
    });
    expect((await restarted.submitApproval(approval)).disposition).toBe("rejected");
    expect((await f.send(restarted, offer)).pendingApproval).toEqual(request);
    expect((await restarted.submitApproval(approval)).disposition).toBe("rejected");
    expect(f.onInvoke).not.toHaveBeenCalled();
    answer = await f.cast.approval(principal.name, request.actionDigest, offer.conversation);
  }
  const append = f.ledger.append.bind(f.ledger);
  const savedAtIngress = vi.fn(() => f.store.load());
  const ledgerSpy = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (record.type === "message-in" && "id" in record && record.id === offer.id) savedAtIngress();
    return append(record, ...args);
  });
  onTestFinished(() => ledgerSpy.mockRestore());
  const [first, second] = await Promise.all([
    restarted.submitApproval(answer),
    restarted.submitApproval(answer),
  ]);
  expect(first).toMatchObject({ admitted: true });
  expect(savedAtIngress).toHaveBeenCalledTimes(1);
  const saved = required(savedAtIngress.mock.results[0]?.value);
  expect(saved.usedApprovals[approvalId]).toBe(true);
  expect(saved.usedApprovals[String(required(decodeJws(answer).payload?.id))]).toBe(true);
  expect(saved.configurationHolds?.[request.actionDigest]).toBeUndefined();
  expect(saved.seen[offer.id]).toBeUndefined();
  expect(second).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    detail: "approval already used",
  });
  expect(restarted.pendingApprovals()).toHaveLength(0);
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  if (recordPolicy) {
    const rows = f.ledger.entries().map(({ record }) => record);
    expect(rows.filter((r) => r.type === "configuration-approval-requested")).toHaveLength(2);
    expect(rows.filter((r) => r.type === "approval")).toHaveLength(2);
    expect(rows.filter((r) => r.type === "approval-refused" && r.id === approvalId)).toHaveLength(
      1,
    );
    expect(
      rows
        .filter((r) => r.type === "gate-decision" && r.messageId === offer.id)
        .map((r) => r.outcome),
    ).toEqual(["ask-principal", "refuse", "ask-principal", "admit"]);
    expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
  }
});

it("refuses an evicted party at capacity without asking or consuming an approval", async () => {
  const f = await fixture();
  const at = f.now().toISOString();
  const state = stateForPrincipal(f.store, principal);
  state.strongestConfigurations = {
    [principal.party]: { configuration: CONFIG_ED25519, lastSeenAt: at },
    [f.attacker.identity.party]: { configuration: CONFIG_ED25519, lastSeenAt: at },
  };
  state.configurationEvictions = [
    {
      party: sender.party,
      lastSeenAt: new Date(f.now().getTime() - replayWindow - 1_000).toISOString(),
      at,
    },
  ];
  f.store.save(state);
  const runtime = await f.make(undefined, f.store, { limits: { maxSeenMessages: 2 } });
  const weak = f.invoke(1, entry);
  expect(await f.send(runtime, weak)).toMatchObject({
    disposition: "rejected",
    reason: "capacity",
    outbound: [],
  });
  expect(runtime.pendingApprovals()).toHaveLength(0);
  expect(f.trace.events()).not.toContainEqual(expect.objectContaining({ kind: "ask-principal" }));
  expect(f.store.load().usedApprovals).toEqual(state.usedApprovals);
  expect(f.store.load().seen[weak.id]).toBeUndefined();
  expect(f.ledger.entries().map(({ record }) => record.type)).not.toContain(
    "configuration-approval-requested",
  );
  expect(f.onInvoke).not.toHaveBeenCalled();
});

it.each(
  [
    [entry, CONFIG_ED25519],
    [entry, CONFIG_ED25519, CONFIG_TRANSPORT_EMAIL],
    [CONFIG_ED25519, CONFIG_PUBLIC],
    [CONFIG_ED25519, CONFIG_P256],
  ].map((accepted) => ({ accepted })),
)("R2-K admits an unbound baseline first contact with accepted $accepted", async ({ accepted }) => {
  const f = await fixture();
  const runtime = await f.make(accepted, f.store, {}, {}, f.peer.actorKey.kid);
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  expect(runtime.pendingApprovals()).toHaveLength(0);
});

it("R2-L admits unbound baseline first contact without a mandate to ask", async () => {
  const f = await fixture(false);
  const runtime = await f.make(undefined, f.store, {}, {}, f.peer.actorKey.kid);
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  expect(runtime.pendingApprovals()).toHaveLength(0);
});

it("R2-O admits both unordered offers without a mandate to ask", async () => {
  const f = await fixture(false);
  const runtime = await f.make(
    [CONFIG_ED25519, CONFIG_TRANSPORT_EMAIL],
    f.store,
    {},
    {},
    f.peer.actorKey.kid,
  );
  expect(await f.send(runtime, f.invoke(1))).toMatchObject({ admitted: true });
  expect(await f.send(runtime, f.invoke(2, CONFIG_TRANSPORT_EMAIL))).toMatchObject({
    admitted: true,
  });
  expect(runtime.pendingApprovals()).toHaveLength(0);
});

it("shows no prior use for a weaker unbound first contact and signs all other accepted configurations on denial", async () => {
  const f = await fixture();
  const runtime = await f.make(undefined, f.store, {}, {}, f.peer.actorKey.kid);
  const weak = f.invoke(1, entry);
  const held = await f.send(runtime, weak);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(f.store.load().seen[weak.id]).toBeUndefined();
  const request = required(held.pendingApproval);
  expect(request.intent.parameters).not.toHaveProperty("previous");
  expect(request.intent.parameters).toMatchObject({ stronger: CONFIG_ED25519, offered: entry });
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      actionDigest: request.actionDigest,
      part: "principal",
      kind: "ask-principal",
      chat: expect.objectContaining({ text: expect.stringContaining("Allow") }),
    }),
  );
  const prompt = required(
    f.trace
      .events()
      .find(
        ({ part, actionDigest }) => part === "principal" && actionDigest === request.actionDigest,
      ),
  ).chat?.text;
  expect(prompt).toContain(`The host accepts the stronger ${CONFIG_ED25519}.`);
  expect(prompt).not.toContain(`after ${CONFIG_ED25519}`);
  const result = await runtime.submitApproval(
    await f.cast.approval(principal.name, request.actionDigest, weak.conversation, "deny"),
  );
  expect(result).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
  const wire = required(result.outbound[0]).wire;
  if (!isMessagePacket(wire)) throw new Error("Expected a signed native refusal");
  const verified = await verifyMessagePacket(wire, {
    suite: "jws",
    resolve: (kid) => (kid === f.receiver.actorKey.kid ? f.receiver.actorKey : undefined),
  });
  if (!verified.ok) throw new Error("Could not verify the refusal");
  expect(requireMessageNode(verified.root, verified.dataset).toObject().body).toEqual({
    ref: weak.id,
    reason: "unsupported-configuration",
    accepted: [CONFIG_TRANSPORT_EMAIL, CONFIG_ED25519],
  });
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
  const runtime = await f.make(
    [CONFIG_ED25519, entry, CONFIG_TRANSPORT_EMAIL],
    f.store,
    {},
    {},
    second.actorKey.kid,
  );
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
  expect(
    await runtime.receive(await craftSigned(second, invoke(4, CONFIG_TRANSPORT_EMAIL))),
  ).toMatchObject({ admitted: true });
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
  const open = () => f.make(undefined, f.store, { retainApprovalPrompts: true });
  let runtime = await open();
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
  const prompt = runtime.approvalPrompt(request.actionDigest);
  expect(prompt).toContain(`Allow ${sender.party} to use ${entry} after ${CONFIG_ED25519}?`);
  runtime.close();
  runtime = await open();
  expect(runtime.approvalPrompt(request.actionDigest)).toBe(prompt);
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
    // The refusal is this message's answer: it is not decided or answered a second time.
    const again = { disposition: "duplicate", outbound: [{ id: reply.id }] };
    const inbound = () =>
      f.trace.events().filter(({ part, agent }) => part === "inbound-gate" && agent === "receiver");
    const judged = inbound().length;
    expect(judged).toBeGreaterThan(0);
    expect(await f.send(runtime, weak)).toMatchObject(again);
    runtime.close();
    runtime = await open();
    expect(await f.send(runtime, weak)).toMatchObject(again);
    expect(inbound()).toHaveLength(judged);
    expect(Object.values(f.store.load().outbox)).toHaveLength(1);
    await expect(
      f.send(runtime, { ...weak, expiresAt: new Date(f.now().getTime() + 60_000).toISOString() }),
    ).resolves.toMatchObject({ disposition: "rejected", reason: "replay-conflict" });
    // Another sender's message with that id is a first delivery (CORE-IN-2a).
    const { identity, representationJws } = f.attacker;
    const other = {
      ...f.invoke(3),
      id: weak.id,
      from: { actor: identity.actor, onBehalfOf: required(identity.party) },
      evidence: [
        {
          role: "representation" as const,
          format: "jws-compact" as const,
          value: required(representationJws),
        },
      ],
    };
    expect(await runtime.receive(await craftSigned(f.attacker, other))).toMatchObject({
      admitted: true,
    });
    // The first sender's retry still gets the answer it had.
    expect(await f.send(runtime, weak)).toMatchObject(again);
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

it.each([
  { known: [CONFIG_ED25519, CONFIG_PUBLIC] },
  { known: [] },
])("closes on a signed acceptance list with unknown IDs and known=$known", async ({ known }) => {
  const f = await controlsFixture();
  const onClosed = vi.fn();
  const runtime = await f.make({ handlers: [{ ...f.handler, onClosed }] });
  const request = required((await f.start(runtime)).outbound[0]);
  const unknown = "urn:configuration:peer-only";
  const accepted = [unknown, ...known];
  const notice: Message<"unsupported"> = {
    ...f.message(1),
    kind: "unsupported",
    conversation: request.conversation,
    inReplyTo: request.id,
    body: { ref: request.id, reason: "unsupported-configuration", accepted },
  };
  const wire = await writeMessagePacket(MessageNode.toNode(notice), {
    suite: "jws",
    key: f.peer.actorKey,
    verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
    created: notice.createdAt,
  });
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "accepted", admitted: true });
  expect(runtime.conversation(request.conversation)?.phase).toBe("unsupported");
  const arrival = required(
    f.trace
      .events()
      .find(({ kind, messageId }) => kind === "message-in" && messageId === notice.id),
  );
  expect(arrival.packet?.layers.content.raw).toMatchObject({
    accepted: expect.arrayContaining(accepted),
  });
  expect(f.store.load().knownIdentifiers[notice.conversation]).not.toContain(unknown);
  expect(arrival.packet?.layers.content.untrusted).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ text: unknown })]),
  );
  expect(onClosed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      message: expect.objectContaining({
        body: expect.objectContaining({ accepted: known }),
      }),
    }),
    "unsupported",
    "unsupported-configuration",
  );
});

it.each([
  "compact JWS",
  "JSON-LD",
] as const)("rejects a signed %s notice with a malformed accepted configuration", async (format) => {
  const f = await controlsFixture();
  const onClosed = vi.fn();
  const runtime = await f.make({ handlers: [{ ...f.handler, onClosed }] });
  const request = required((await f.start(runtime)).outbound[0]);
  const before = required(runtime.conversation(request.conversation));
  const notice: Message<"unsupported"> = {
    ...f.message(1),
    kind: "unsupported",
    conversation: request.conversation,
    inReplyTo: request.id,
    body: {
      ref: request.id,
      reason: "unsupported-configuration",
      accepted: [CONFIG_ED25519, "not an IRI"],
    },
  };
  const wire =
    format === "compact JWS"
      ? await craftSigned(f.peer, notice)
      : await writeMessagePacket(MessageNode.toNode(notice), {
          suite: "jws",
          key: f.peer.actorKey,
          verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
          created: notice.createdAt,
        });
  expect(await runtime.receive(wire)).toMatchObject({
    disposition: "rejected",
    reason: "malformed",
  });
  expect(runtime.conversation(request.conversation)).toEqual(before);
  expect(onClosed).not.toHaveBeenCalled();
});

it("closes the initiating conversation on a signed refusal with no floor-compatible alternatives", async () => {
  const f = await fixture();
  const state = stateForPrincipal(f.store, principal);
  state.strongestConfigurations = {
    [sender.party]: { configuration: CONFIG_TRANSPORT_EMAIL, lastSeenAt: f.now().toISOString() },
  };
  f.store.save(state);
  const responder = await f.make([entry, CONFIG_ED25519]);
  f.cast.pin(sender.name, principal.name);
  const onClosed = vi.fn();
  const { runtime: initiator } = await f.cast.runtime(sender.name, [{ ...f.handler, onClosed }]);
  const opening = required(
    (
      await initiator.startInvocation({
        peer: principal,
        operation,
        input: {},
        basis: { kind: "represented" },
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      })
    ).outbound[0],
  );
  const held = await responder.receive(opening.wire);
  expect(held.disposition).toBe("pending-approval");
  const refusal = required(
    (
      await responder.submitApproval(
        await f.cast.approval(
          principal.name,
          required(held.pendingApproval).actionDigest,
          opening.conversation,
          "deny",
        ),
      )
    ).outbound[0],
  );
  expect(refusal.message.body).toEqual({
    ref: opening.id,
    reason: "unsupported-configuration",
    accepted: [],
  });
  expect(await initiator.receive(refusal.wire)).toMatchObject({
    disposition: "accepted",
    admitted: true,
  });
  expect(initiator.conversation(opening.conversation)?.phase).toBe("unsupported");
  expect(onClosed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      message: expect.objectContaining({ body: expect.objectContaining(refusal.message.body) }),
    }),
    "unsupported",
    "unsupported-configuration",
  );
});

it.each([
  { kind: "refuse", accepted: [], reason: "unsupported-configuration", phase: "refused" },
  {
    kind: "refuse",
    accepted: ["urn:configuration:peer-only"],
    reason: "unsupported-configuration",
    phase: "refused",
  },
  { kind: "unsupported", accepted: [], reason: "unsupported-configuration", phase: "unsupported" },
  {
    kind: "indeterminate",
    accepted: ["urn:configuration:peer-only"],
    reason: "execution-failed",
    phase: "indeterminate",
  },
] as const)("closes on a signed $kind with no recognized alternatives", async (test) => {
  const f = await controlsFixture();
  const onClosed = vi.fn();
  const runtime = await f.make({ handlers: [{ ...f.handler, onClosed }] });
  const request = required((await f.start(runtime)).outbound[0]);
  const notice = {
    ...f.message(1),
    kind: test.kind,
    conversation: request.conversation,
    inReplyTo: request.id,
    body: { ref: request.id, reason: test.reason, accepted: [...test.accepted] },
  } satisfies Message<"refuse" | "unsupported" | "indeterminate">;
  const wire = await writeMessagePacket(MessageNode.toNode(notice), {
    suite: "jws",
    key: f.peer.actorKey,
    verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
    created: notice.createdAt,
  });
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "accepted", admitted: true });
  expect(runtime.conversation(request.conversation)?.phase).toBe(test.phase);
  expect(onClosed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      message: expect.objectContaining({
        body: expect.objectContaining({ ...notice.body, accepted: [] }),
      }),
    }),
    test.kind,
    test.reason,
  );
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
