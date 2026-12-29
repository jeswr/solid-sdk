// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * CORE-K-4: one runtime serves one principal. Two runtimes for two principals share one process
 * and one transport, and nothing of one principal's reaches the other: no fact, no mandate,
 * no ledger entry, no saved state. Every party here is fictional.
 */
import { expect, it } from "vitest";
import { DirectBus } from "../src/bindings/direct.js";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, JsonObject } from "../src/core/types.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { AgentRuntime, type OutboundMessage } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore, type WireMessage } from "../src/store/state.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { signCompact } from "../src/wire/jws-compact.js";

const operation = { id: "urn:op:fictional-catalogue", version: "0.1" };
const provider = { name: "provider", actor: "urn:agent:provider", party: "urn:party:provider" };
const ash = { name: "ash", actor: "urn:agent:ash", party: "urn:party:ash" };
const bea = { name: "bea", actor: "urn:agent:bea", party: "urn:party:bea" };
type Who = typeof provider;

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing isolation fixture value");
  return value;
}

async function fixture() {
  const time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const permission = {
    id: "urn:rule:catalogue",
    type: "permission" as const,
    action: "use" as const,
    target: operation.id,
  };
  for (const who of [provider, ash, bea])
    await cast.add(who, mandateOf(who.name, [permission]), [operation.id]);
  cast.introduce(ash.name, provider.name);
  cast.introduce(bea.name, provider.name);
  // Ash and Bea know each other's keys, so a misdirected mandate is judged on its owner.
  cast.introduce(ash.name, bea.name);
  const intent = (ctx: HandlerContext): ActionIntent => ({
    action: "use",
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
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    intentForInvoke: intent,
    onInvoke: (ctx) => ({ type: "deliver" as const, output: {}, intent: intent(ctx) }),
  };
  const saved = new Map<string, { store: MemoryStateStore; ledger: MemoryLedger }>();
  for (const who of [provider, ash, bea])
    saved.set(who.name, { store: new MemoryStateStore(), ledger: new MemoryLedger() });
  const open = async (
    who: Omit<Who, "party"> & { party?: Who["party"] },
    over: {
      mandateOf?: Who;
      store?: MemoryStateStore;
      ledger?: MemoryLedger;
      trust?: (data: TrustStoreData) => TrustStoreData;
    } = {},
  ) => {
    const p = cast.get(who.name);
    const own = required(saved.get(who.name));
    const data = required(cast.trust.get(who.name));
    const trust = await TrustStore.load(over.trust?.(data) ?? data);
    return AgentRuntime.create({
      identity: { actor: who.actor, party: who.party },
      actorKeys: [p.actorKey],
      mandateJws: cast.get((over.mandateOf ?? who).name).mandateJws,
      representationJws: p.representationJws,
      accepted: [CONFIG_ED25519],
      trust,
      gates: { resolver: cast.ownListResolver(who.name, trust) },
      handlers: [handler],
      core: { id: "urn:test:isolation", version: "1", kind: "scripted" },
      store: over.store ?? own.store,
      ledger: over.ledger ?? own.ledger,
      now,
    });
  };
  return { open, saved, cast };
}

it("keeps two principals apart in one process over one transport", async () => {
  const f = await fixture();
  const p = await f.open(provider);
  const a = await f.open(ash);
  const b = await f.open(bea);
  const bus = new DirectBus().register(p, a, b);
  const wires: { from: string; to: string; kind: string; id: string; wire: WireMessage }[] = [];
  const watch = (item: { from: AgentRuntime; to: AgentRuntime; out: OutboundMessage }) => {
    wires.push({
      from: item.from.identity.actor,
      to: item.to.identity.actor,
      kind: item.out.message.kind,
      id: item.out.id,
      wire: item.out.wire,
    });
    return undefined;
  };
  const invoke = (rt: AgentRuntime) =>
    rt.startInvocation({
      peer: { actor: provider.actor, party: provider.party },
      operation,
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    });
  try {
    const ashStart = await invoke(a);
    bus.send(a, ashStart);
    await bus.run(watch);
    const beaStart = await invoke(b);
    bus.send(b, beaStart);
    await bus.run(watch);
    const ashConversation = required(ashStart.outbound[0]).conversation;
    const beaConversation = required(beaStart.outbound[0]).conversation;
    expect(a.conversation(ashConversation)?.phase).toBe("completed");
    expect(b.conversation(beaConversation)?.phase).toBe("completed");

    // Facts admitted for Ash (the delivery and its conversation) never reach Bea's runtime,
    // its saved state, its record or anything Bea's agent sends; and the reverse.
    const delivered = (to: string) =>
      wires.filter((w) => w.to === to && w.kind === "deliver").map((w) => w.wire);
    const ashDelivery = required(delivered(ash.actor)[0]);
    const ashFacts = [
      ashConversation,
      ...wires.filter((w) => w.to === ash.actor || w.from === ash.actor).map((w) => w.id),
    ];
    const beaFacts = [
      beaConversation,
      ...wires.filter((w) => w.to === bea.actor || w.from === bea.actor).map((w) => w.id),
    ];
    const beaHolds = [
      JSON.stringify(required(f.saved.get(bea.name)).store.load()),
      JSON.stringify(required(f.saved.get(bea.name)).ledger.entries()),
      ...wires.filter((w) => w.from === bea.actor).map((w) => JSON.stringify(w.wire)),
    ].join("\n");
    const ashHolds = [
      JSON.stringify(required(f.saved.get(ash.name)).store.load()),
      JSON.stringify(required(f.saved.get(ash.name)).ledger.entries()),
      ...wires.filter((w) => w.from === ash.actor).map((w) => JSON.stringify(w.wire)),
    ].join("\n");
    for (const fact of ashFacts) expect(beaHolds).not.toContain(fact);
    for (const fact of beaFacts) expect(ashHolds).not.toContain(fact);
    expect(b.conversation(ashConversation)).toBeUndefined();

    // The same transport carrying Ash's delivery to Bea's runtime binds nothing there.
    const misdirected = await b.receive(carriageBytes(ashDelivery), {
      binding: "direct-local/0.1",
    });
    expect(misdirected.disposition).toBe("rejected");
    expect(misdirected.reason).toBe("wrong-audience");
    expect(b.conversation(ashConversation)).toBeUndefined();

    // The two ledgers share no entry.
    const entries = (name: string) => required(f.saved.get(name)).ledger.entries();
    const ashEntries = new Set(entries(ash.name).map((e) => e.hash));
    expect(entries(bea.name).some((e) => ashEntries.has(e.hash))).toBe(false);
    const ashRecords = new Set(entries(ash.name).map((e) => JSON.stringify(e.record)));
    expect(entries(bea.name).filter((e) => ashRecords.has(JSON.stringify(e.record)))).toEqual([]);
  } finally {
    p.close();
    a.close();
    b.close();
  }
});

it("refuses another principal's mandate", async () => {
  const f = await fixture();
  const b = await f.open(bea, {
    mandateOf: ash,
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
  });
  try {
    expect(b.mandateStatus()).toEqual({
      loaded: false,
      revoked: false,
      failure: "mandate not issued by the local owner",
    });
  } finally {
    b.close();
  }
});

it("refuses to open a saved state or ledger written for another principal", async () => {
  const f = await fixture();
  const a = await f.open(ash);
  a.close();
  const ashSaved = required(f.saved.get(ash.name));
  expect(ashSaved.store.load().domain._principal).toEqual({ actor: ash.actor, party: ash.party });
  await expect(f.open(bea, { store: ashSaved.store, ledger: new MemoryLedger() })).rejects.toThrow(
    /saved state belongs to another principal/,
  );
  await expect(
    f.open(bea, { store: new MemoryStateStore(), ledger: ashSaved.ledger }),
  ).rejects.toThrow(/saved ledger belongs to another principal/);
  const otherParty = { ...ash, party: bea.party };
  await expect(
    f.open(otherParty, { store: ashSaved.store, ledger: ashSaved.ledger }),
  ).rejects.toThrow(/saved state belongs to another principal/);
  await expect(
    f.open(otherParty, { store: new MemoryStateStore(), ledger: ashSaved.ledger }),
  ).rejects.toThrow(/saved ledger belongs to another principal/);
  const legacy = ashSaved.store.load();
  delete legacy.domain._principal;
  delete legacy.ledgerAuditHead;
  for (const who of [ash, bea])
    await expect(
      f.open(who, { store: MemoryStateStore.from(legacy), ledger: new MemoryLedger() }),
    ).rejects.toThrow(/saved state has no proof of its principal/);
  const actorOnly = await f.open({ name: ash.name, actor: ash.actor });
  actorOnly.close();
  expect(ashSaved.store.load().domain._principal).toEqual({ actor: ash.actor, party: ash.party });
  // The same principal reopens its own state and ledger.
  const again = await f.open(ash);
  expect(again.mandateStatus().loaded).toBe(true);
  again.close();
});

it("requires a valid local signature to adopt a paired legacy snapshot", async () => {
  const f = await fixture();
  const first = await f.open(ash);
  first.close();
  const saved = required(f.saved.get(ash.name));
  const activation = required(
    saved.ledger.entries().find(({ record }) => record.type === "implementation-statement"),
  );
  const state = saved.store.load();
  delete state.domain._principal;
  const forged = new MemoryLedger();
  const jws = String(activation.record.jws);
  const [header, payload, signature] = jws.split(".");
  const changed = signature?.startsWith("A") ? "B" : "A";
  forged.append(
    {
      ...activation.record,
      jws: `${header}.${payload}.${changed}${signature?.slice(1)}`,
    },
    activation.at,
    activation.statement,
  );
  state.ledgerAuditHead = forged.head();
  const reloaded = MemoryLedger.from(forged.entries(), { expectedHead: forged.head() });
  await expect(
    f.open(ash, { store: MemoryStateStore.from(state), ledger: reloaded }),
  ).rejects.toThrow(/saved state has no proof of its principal/);
  state.ledgerAuditHead = saved.ledger.head();
  const legitimate = MemoryLedger.from(saved.ledger.entries(), {
    expectedHead: state.ledgerAuditHead,
  });
  const adopted = await f.open(ash, { store: MemoryStateStore.from(state), ledger: legitimate });
  adopted.close();
});

it.each([
  "a blocked key",
  "a key outside its window",
  "a description of another agent",
  "no issuer or description",
] as const)("takes no proof of its principal from an activation row with %s (sst-ans.186)", async (fault) => {
  const f = await fixture();
  (await f.open(ash)).close();
  const saved = required(f.saved.get(ash.name));
  const activation = required(
    saved.ledger.entries().find(({ record }) => record.type === "implementation-statement"),
  );
  const key = f.cast.get(ash.name).actorKey;
  const ledger = new MemoryLedger();
  if (fault === "a blocked key" || fault === "a key outside its window")
    ledger.append(activation.record, activation.at, activation.statement);
  else {
    const { issuer, description, ...rest } = decodeCompactPayload(
      String(activation.record.jws),
    ) as JsonObject;
    const statement = {
      ...rest,
      ...(fault === "a description of another agent"
        ? { issuer, description: { ...(description as JsonObject), describes: provider.actor } }
        : {}),
    } as JsonObject;
    ledger.append(
      {
        ...activation.record,
        digest: digestOf(statement),
        jws: await signCompact(key, TYP.implementation, statement),
      },
      activation.at,
      digestOf(statement),
    );
  }
  const state = saved.store.load();
  delete state.domain._principal;
  state.ledgerAuditHead = ledger.head();
  const trust = (data: TrustStoreData): TrustStoreData => {
    if (fault === "a blocked key")
      return { ...data, blockedKeys: [{ kid: key.kid, from: "2026-11-13T08:00:00.000Z" }] };
    if (fault === "a key outside its window")
      return {
        ...data,
        keys: [
          ...data.keys.filter(({ kid }) => kid !== key.kid),
          {
            kid: key.kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor",
            subject: ash.actor,
            party: ash.party,
            validUntil: "2026-11-13T08:30:00.000Z",
          },
        ],
      };
    return data;
  };
  await expect(
    f.open(ash, {
      store: MemoryStateStore.from(state),
      ledger: MemoryLedger.from(ledger.entries(), { expectedHead: ledger.head() }),
      trust,
    }),
  ).rejects.toThrow(/saved state has no proof of its principal/);
});

it("refuses a signed activation that names neither its issuer nor the agent it describes", async () => {
  const f = await fixture();
  const first = await f.open(ash);
  first.close();
  const saved = required(f.saved.get(ash.name));
  const activation = required(
    saved.ledger.entries().find(({ record }) => record.type === "implementation-statement"),
  );
  const { key } = await generateSigningKey();
  const payload = { id: String(activation.record.id), key: key.kid };
  const digest = digestOf(payload);
  const ledger = new MemoryLedger();
  ledger.append(
    {
      ...activation.record,
      digest,
      kid: key.kid,
      publicJwk: key.publicJwk,
      jws: await signStatement(key, TYP.implementation, payload),
    },
    activation.at,
    digest,
  );
  await expect(f.open(ash, { store: new MemoryStateStore(), ledger })).rejects.toThrow(
    /saved state has no proof of its principal/,
  );
});

it("requires independent party proof when a paired legacy description names only the actor", async () => {
  const f = await fixture();
  const first = await f.open({ ...ash, party: undefined });
  first.close();
  const saved = required(f.saved.get(ash.name));
  const state = saved.store.load();
  delete state.domain._principal;
  const expectedHead = required(state.ledgerAuditHead);
  const open = (who: Who) =>
    f.open(who, {
      store: MemoryStateStore.from(state),
      ledger: MemoryLedger.from(saved.ledger.entries(), { expectedHead }),
    });

  await expect(open(ash)).rejects.toThrow(/saved ledger belongs to another principal/);
  const actorAsParty = await open({ ...ash, party: ash.actor });
  actorAsParty.close();

  const partyStore = new MemoryStateStore();
  const partyRuntime = await f.open(ash, { store: partyStore, ledger: new MemoryLedger() });
  try {
    const invocation = await partyRuntime.startInvocation({
      peer: provider,
      operation,
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    });
    expect(invocation.outbound).toHaveLength(1);
  } finally {
    partyRuntime.close();
  }
  state.outbox = partyStore.load().outbox;
  const partyProven = await open(ash);
  partyProven.close();
  await expect(open({ ...ash, party: bea.party })).rejects.toThrow(
    /saved state belongs to another principal/,
  );
});
