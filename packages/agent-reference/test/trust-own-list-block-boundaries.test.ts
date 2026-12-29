// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6 (Brief 60-80g, review round 3)
/**
 * CORE-K-3 at the boundaries that do not go through `resolveRecipient` or `resolveSource`:
 * the runtime's inbound sender admission (gate pins and register-accepted senders), the
 * inbound federation admission, the outbound release boundary (actor-only addresses, the
 * matching-intent shortcut and the registration check) and the handler source adapter. Each
 * blocked case has an unblocked control, and each refusal records the own-list resolution.
 */
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type {
  ActionIntent,
  AnyMessage,
  Message,
  SourceAuthorityAssessment,
} from "../src/core/types.js";
import { scenarioAcceptsRecipient } from "../src/engine/compare.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { alternativeWireId, CONFIG_ED25519, CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { presentFederation } from "../src/standins/federation.js";
import { PresentedFederationResolver } from "../src/suites/trust-federation.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import type { TraceEvent } from "../src/trace/types.js";
import {
  type OwnListEntry,
  type RegisterEntry,
  TrustResolver,
  type TrustRoot,
  unblockedEntries,
} from "../src/trust/resolver.js";
import { deferred } from "./helpers/deferred.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-catalogue";
const future = "2027-01-01T00:00:00.000Z";
const block: OwnListEntry = { party: sender.party, tasks: [operation.id], block: true };
const accepting: OwnListEntry = {
  party: sender.party,
  tasks: [operation.id],
  purposes: [purpose],
} as OwnListEntry;

/** The single own-list step a block records. */
function expectOwnListBlock(event: TraceEvent | undefined, reason: string) {
  expect(event).toMatchObject({ verdict: "fail", reason });
  expect(event?.resolution?.answer).toBe("Blocked.");
  expect(event?.resolution?.path).toHaveLength(1);
  expect(event?.resolution?.path[0]).toMatchObject({ kind: "own-list" });
  expect(event?.resolution?.path[0]?.says).toMatch(/ is blocked\.$/);
}

const resolverFor = (trust: TrustStore, ownList: readonly OwnListEntry[], root?: TrustRoot) =>
  new TrustResolver({
    principal: "Receiver",
    trust,
    ownList,
    name: (id) => id ?? "unknown",
    traceLinked: true,
    ...(root ? { root } : {}),
  });

describe("runtime sender admission", () => {
  async function receiveWithPin(ownList: readonly OwnListEntry[]) {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const runtime = await f.make({
      gates: {
        sink: f.trace.sink("receiver"),
        purposes: { [purpose]: [] },
        trust: { levels: ["own-list"], onUnknown: "ask-principal" },
        pins: [{ party: sender.party, purpose, kid: f.peer.actorKey.kid, expiresAt: future }],
        resolver: resolverFor(trust, ownList),
      },
    });
    const message = f.message(1);
    const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
    return { result: await runtime.receive(wire), events: f.trace.events() };
  }

  it("admits a sender through a current gate pin (control)", async () => {
    const { result, events } = await receiveWithPin([accepting]);
    expect(result.disposition).not.toBe("rejected");
    expect(result.disposition).not.toBe("pending-approval");
    expect(events.some((e) => e.check === "source" && e.verdict === "fail")).toBe(false);
  });

  it("refuses a blocked sender although a current pin admits it, with the own-list path", async () => {
    for (const ownList of [[block], [accepting, block]]) {
      const { result, events } = await receiveWithPin(ownList);
      expect(result).toMatchObject({ disposition: "rejected", reason: "not-authorised" });
      expectOwnListBlock(
        events.find((e) => e.check === "source"),
        "not-authorised",
      );
      expect(events.some((e) => e.kind === "decision" && e.reason === "not-authorised")).toBe(true);
    }
  });

  async function receiveRegistered(ownList: readonly OwnListEntry[]) {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const root: TrustRoot = {
      id: "urn:fictional:root",
      name: "Fictional root",
      delegates: [
        {
          id: "urn:fictional:register",
          name: "Fictional register",
          answersFor: "catalogue services",
          answerTtlMs: 3_600_000,
          entries: [
            {
              party: sender.party,
              authorizedFor: [operation.id],
              status: "authorized",
              id: "urn:fictional:register:sender",
            },
          ],
        },
      ],
    };
    const runtime = await f.make({
      gates: {
        sink: f.trace.sink("receiver"),
        purposes: { [purpose]: [] },
        trust: { levels: ["own-list", "register"], onUnknown: "ask-principal" },
        resolver: resolverFor(trust, ownList, root),
      },
    });
    const message = f.message(2);
    const wire = await craftSigned(f.peer, { ...message, body: { ...message.body, purpose } });
    return { result: await runtime.receive(wire), events: f.trace.events() };
  }

  it("admits a register-accepted sender without a pin (control)", async () => {
    const { result, events } = await receiveRegistered([]);
    expect(result.disposition).not.toBe("rejected");
    expect(result.disposition).not.toBe("pending-approval");
    expect(events.find((e) => e.check === "source")).toMatchObject({
      verdict: "pass",
      reason: "source-accepted",
    });
  });

  it("refuses a blocked sender with an otherwise valid registration, without a prompt", async () => {
    const { result, events } = await receiveRegistered([block]);
    expect(result).toMatchObject({ disposition: "rejected", reason: "not-authorised" });
    expectOwnListBlock(
      events.find((e) => e.check === "source"),
      "not-authorised",
    );
    expect(events.some((e) => e.verdict === "ask-principal")).toBe(false);
  });

  const registered = "urn:fictional:register";
  /** A receiver whose register and own list the test can change. */
  async function changing(options: object = {}, f?: Awaited<ReturnType<typeof controlsFixture>>) {
    f ??= await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const entries: RegisterEntry[] = [];
    const register = { id: registered, name: "Register", entries };
    const root: TrustRoot = {
      id: "urn:fictional:root",
      name: "Fictional root",
      delegates: [{ ...register, answersFor: "catalogue services", answerTtlMs: 3_600_000 }],
    };
    const ownList: OwnListEntry[] = [];
    const own = f;
    const make = () =>
      own.make({
        ...options,
        gates: {
          sink: own.trace.sink("receiver"),
          purposes: { [purpose]: [] },
          trust: { levels: ["own-list", "register"], onUnknown: "ask-principal" },
          resolver: resolverFor(trust, ownList, root),
        },
      });
    const list = () =>
      entries.push({
        party: sender.party,
        authorizedFor: [operation.id],
        status: "authorized",
        id: "urn:fictional:register:sender",
      });
    const signed = (more: object = {}, body: object = {}) => {
      const message = own.message(2);
      return craftSigned(own.peer, {
        ...message,
        ...more,
        body: { ...message.body, purpose, ...body },
      } as AnyMessage);
    };
    return { f, make, list, ownList, signed, runtime: await make() };
  }
  const refusedByRoute = { disposition: "rejected", reason: "source-not-authoritative" };

  it("refuses a new message by way of a blocked register, and asks nobody", async () => {
    const { f, list, ownList, signed, runtime } = await changing();
    list();
    ownList.push({ party: registered, tasks: [], block: true });
    expect(await runtime.receive(await signed())).toMatchObject(refusedByRoute);
    expect(runtime.pendingTrustRequests()).toEqual({});
    expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
  });

  it.each([
    ["its register", { party: registered, tasks: [], block: true }, refusedByRoute.reason],
    ["the sender", block, "not-authorised"],
  ])("refuses changed content under a held message's identifier before a block of %s (CORE-E-9)", async (_, blocked, reason) => {
    const { f, list, ownList, signed, runtime } = await changing();
    const wire = await signed();
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
    list();
    ownList.push(blocked);
    const from = f.ledger.entries().length;
    const changed = await signed({ expiresAt: "2026-11-13T09:04:00.000Z" });
    expect(await runtime.receive(changed)).toMatchObject({
      disposition: "rejected",
      reason: "replay-conflict",
    });
    const records = f.ledger
      .entries()
      .slice(from)
      .map(({ record }) => record);
    expect(records.filter(({ type }) => type.startsWith("gate-"))).toMatchObject([
      { type: "gate-check", check: "integrity", verdict: "fail", reason: "replay-conflict" },
      { type: "gate-decision", outcome: "refuse", reason: "replay-conflict" },
    ]);
    // The question about the first message stays, and only an identical copy meets the block.
    expect(Object.keys(runtime.pendingTrustRequests())).toHaveLength(1);
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "rejected", reason });
    expect(runtime.pendingTrustRequests()).toEqual({});
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("refuses a held message whose identifier an earlier, refused one had", async () => {
    const { f, list, ownList, signed, runtime } = await changing();
    ownList.push(block);
    const first = await signed({ expiresAt: "2026-11-13T09:04:00.000Z" });
    expect(await runtime.receive(first)).toMatchObject({ reason: "not-authorised" });
    ownList.pop();
    const wire = await signed();
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
    list();
    ownList.push({ party: registered, tasks: [], block: true });
    expect(await runtime.receive(wire)).toMatchObject(refusedByRoute);
    expect(runtime.pendingTrustRequests()).toEqual({});
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({
      type: "gate-decision",
      outcome: "refuse",
      reason: refusedByRoute.reason,
    });
  });

  it("refuses a message held for its configuration once its register is blocked", async () => {
    const own = await controlsFixture();
    const entry = alternativeWireId("entry-email");
    const permission = {
      type: "permission" as const,
      action: "use" as const,
      target: operation.id,
    };
    const receiver = await own.cast.add(
      principal,
      mandateOf(
        "weaker-configuration",
        [permission],
        [{ ...permission, target: "urn:awp:operation:accept-weaker-configuration" }],
      ),
      [operation.id],
      { ownerKey: own.receiver.ownerKey },
    );
    own.cast.pin(principal.name, sender.name);
    const { f, list, ownList, signed, runtime } = await changing(
      {
        actorKeys: [receiver.actorKey],
        mandateJws: receiver.mandateJws,
        representationJws: receiver.representationJws,
        accepted: [CONFIG_ED25519, entry],
      },
      own,
    );
    list();
    // The sender has used a stronger configuration before, so the weaker one needs an answer.
    const strong = own.message(1);
    const body = { ...strong.body, purpose };
    await runtime.receive(await craftSigned(own.peer, { ...strong, body }));
    f.onInvoke.mockClear();
    const wire = await signed({ configuration: entry });
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
    });
    expect(Object.keys(f.store.load().configurationHolds ?? {})).toHaveLength(1);
    ownList.push({ party: registered, tasks: [], block: true });
    expect(await runtime.receive(wire)).toMatchObject(refusedByRoute);
    expect(f.store.load().configurationHolds ?? {}).toEqual({});
    expect(runtime.pendingTrustRequests()).toEqual({});
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it.each([
    ["the sender", sender.party, "not-authorised"],
    ["the register it goes by", registered, "source-not-authoritative"],
  ])("refuses a held message that comes back after a block of %s", async (_, party, reason) => {
    const { f, make, list, ownList, signed, ...opened } = await changing();
    let { runtime } = opened;
    const message = f.message(2);
    const wire = await signed();
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "pending-approval" });
    const [[id, hold]] = Object.entries(runtime.pendingTrustRequests()) as [
      [string, ReturnType<typeof runtime.pendingTrustRequests>[string]],
    ];
    const before = f.ledger.entries().length;
    // The register lists the sender by now, so only the block decides.
    list();
    ownList.push({ party, tasks: [], block: true });
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "rejected", reason });
    expect(
      f.ledger
        .entries()
        .slice(before)
        .map(({ record }) => record),
    ).toMatchObject([
      { type: "verification" },
      { type: "gate-check", check: "integrity", verdict: "pass" },
      { type: "gate-check", check: "source", verdict: "fail", reason },
      { type: "gate-decision", outcome: "refuse", reason, messageId: message.id },
    ]);
    // The question is closed, also for an answer that comes after a restart.
    runtime.close();
    runtime = await make();
    expect(runtime.pendingTrustRequests()).toEqual({});
    const rows = f.ledger.entries().length;
    const approval = await f.cast.approval(principal.name, hold.digest, message.conversation);
    expect(await runtime.submitTrustDecision(id, approval)).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
    });
    const later = f.ledger.entries().slice(rows);
    expect(later.map(({ record }) => record.type)).toEqual(["approval-refused"]);
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("builds pins and retained registrations only from parties without a live block", () => {
    const other: OwnListEntry = { party: "urn:fictional:other", tasks: [operation.id] };
    const at = "2026-11-13T09:00:00.000Z";
    expect(unblockedEntries([accepting, other], at)).toEqual([accepting, other]);
    expect(unblockedEntries([accepting, block, other], at)).toEqual([other]);
    expect(unblockedEntries([block, accepting, other], at)).toEqual([other]);
    expect(unblockedEntries([accepting, { ...block, expiresAt: at }, other], at)).toEqual([
      accepting,
      other,
    ]);
    expect(unblockedEntries([accepting, { ...block, expiresAt: at }, other])).toEqual([other]);
  });
});

describe("handler source assessments", () => {
  const underwriter = "urn:fictional:underwriter";
  async function assess(ownList: readonly OwnListEntry[]) {
    const f = await controlsFixture();
    const data = f.cast.trust.get(principal.name);
    const trust = await TrustStore.load({
      ...data,
      sourceAuthority: [
        {
          id: "urn:fictional:rule:underwriter",
          version: "1",
          source: underwriter,
          claimTypes: ["underwriting.result"],
          subjects: "any",
        },
      ],
    });
    let assessment: SourceAuthorityAssessment | undefined;
    const intent = (ctx: HandlerContext): ActionIntent => ({
      action: "use",
      operation: operation.id,
      target: operation.id,
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      parameters: {},
    });
    const handler: OperationHandler = {
      ...f.handler,
      intentForInvoke: intent,
      onInvoke: (ctx: HandlerContext) => {
        assessment = ctx.assessSource({ source: underwriter, claimType: "underwriting.result" });
        return { type: "deliver" as const, output: {}, intent: intent(ctx) };
      },
    };
    const runtime = await f.make({
      trust,
      handlers: [handler],
      gates: { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, ownList) },
    });
    await runtime.receive(await f.signed(3));
    return { assessment, events: f.trace.events() };
  }

  it("accepts the underwriter through the store rule (control)", async () => {
    const { assessment, events } = await assess([]);
    expect(assessment).toMatchObject({ outcome: "accepted", source: underwriter });
    expect(
      events.find((e) => e.check === "source" && e.verdict !== "not-applicable"),
    ).toMatchObject({ verdict: "pass" });
  });

  it("returns a blocked underwriter as not accepted and records the own-list path", async () => {
    const { assessment, events } = await assess([{ party: underwriter, tasks: [], block: true }]);
    expect(assessment).toMatchObject({
      type: "source-authority",
      source: underwriter,
      claimType: "underwriting.result",
      outcome: "not-accepted",
      reason: "the principal blocked this source",
    });
    expect(assessment?.rule).toBeUndefined();
    expectOwnListBlock(
      events.find((e) => e.check === "source" && e.verdict === "fail"),
      "source-not-authoritative",
    );
  });
});

describe("inbound federation admission", () => {
  async function admit(ownList: readonly OwnListEntry[]) {
    const at = "2026-11-13T09:00:00.000Z";
    const anchorKey = await testKey("federation/admission/root");
    const superiorKey = await testKey("federation/admission/superior");
    const lenderKey = await testKey("federation/admission/lender");
    const actorKey = await testKey("federation/admission/actor");
    const subject = "https://lender.example/";
    const input = {
      anchor: { id: "https://federation.example/authority", key: anchorKey },
      superior: { id: "https://federation.example/superior", key: superiorKey },
      subject: { id: subject, key: lenderKey, actorKey },
      purpose: "urn:purpose:residential",
      claimTypes: ["mortgage.product"],
      at,
    };
    const resolver = new PresentedFederationResolver(
      {
        principal: "Sam",
        trust: TrustStore.empty("urn:fictional:sam"),
        ownList,
        name: (id) => id ?? "unknown",
        traceLinked: true,
      },
      {
        anchor: input.anchor.id,
        keys: [anchorKey],
        subject,
        purpose: input.purpose,
        claimTypes: input.claimTypes,
        expectedSubjectKey: lenderKey.kid,
      },
    );
    const recorder = new TraceRecorder();
    const records: { type: string }[] = [];
    const inbound = new InboundGate({
      identity: { actor: "urn:fictional:sam-agent" },
      trust: TrustStore.empty("urn:fictional:sam"),
      limits: DEFAULT_LIMITS,
      now: () => at,
      record: (entry) => records.push(entry as { type: string }),
      gate: { sink: recorder.sink("sam"), federation: resolver, resolver },
      memory: new GateMemory(),
      agreementTerms: () => undefined,
    });
    const message = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_PUBLIC,
      id: "urn:fictional:federation-message",
      conversation: "urn:fictional:federation-conversation",
      kind: "deliver",
      from: { actor: "https://lender.example/agent", onBehalfOf: subject },
      to: { actor: "urn:fictional:sam-agent", party: "urn:fictional:sam" },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00Z",
      evidence: await presentFederation(input),
      body: { operation: { id: operation.id, version: "0.1" }, output: {} },
    } as unknown as AnyMessage;
    await inbound.arrive(undefined, undefined, undefined).source(message);
    return {
      source: recorder.events().filter((e) => e.check === "source"),
      records,
      blockEntry: ownList.find((e) => e.block),
      resolver,
    };
  }

  it("accepts a verified chain from an unblocked lender (control)", async () => {
    const { source } = await admit([]);
    expect(source[0]).toMatchObject({ verdict: "pass", reason: "source-accepted" });
  });

  it.each([
    "authority",
    "superior",
  ])("refuses a valid inbound chain through a blocked %s", async (role) => {
    const party = `https://federation.example/${role}`;
    const { source, records } = await admit([{ party, tasks: [], block: true }]);
    expectOwnListBlock(source[0], "not-authorised");
    expect(source[0]?.resolution?.path[0]?.says).toContain(party);
    expect(source.some((event) => event.verdict === "pass")).toBe(false);
    expect(records).toContainEqual(
      expect.objectContaining({ type: "federation-chain-check", outcome: "refused" }),
    );
  });

  it("refuses a blocked lender before the chain counts, with the own-list path", async () => {
    const { source, records } = await admit([
      { party: "https://lender.example/", tasks: [], block: true },
    ]);
    expectOwnListBlock(source[0], "not-authorised");
    expect(source.some((e) => e.verdict === "pass")).toBe(false);
    expect(records.some((r) => r.type === "federation-chain-check")).toBe(false);
  });
});

describe("outbound release boundary", () => {
  const conversation = "urn:fictional:release-conversation";
  async function release(
    ownList: readonly OwnListEntry[],
    opts: {
      actorOnly?: boolean;
      intent?: boolean;
      pinned?: boolean;
    } = {},
  ) {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const recorder = new TraceRecorder();
    const at = f.now().toISOString();
    const gate = new OutboundGate({
      identity: { actor: principal.actor, party: principal.party },
      now: () => at,
      mandate: () =>
        mandateOf(
          "public",
          [],
        )({ owner: principal.party, actor: principal.actor, validFrom: at, validUntil: future }),
      gate: {
        sink: recorder.sink("receiver"),
        vocabulary: { "input.query": { type: "code" as const, values: ["catalogue"] } },
        identifiers: [operation.id, conversation, "urn:fictional:release-message"],
        resolver: resolverFor(trust, ownList),
        ...(opts.pinned === undefined
          ? {}
          : { trust: { levels: ["own-list", "register"], onUnknown: "refuse" } }),
      },
      memory: new GateMemory(),
      isReplyTo: () => false,
      offerTerms: () => undefined,
      recipientBound: (actor, party) =>
        trust.data.keys.some(
          (key) => key.role === "actor" && key.subject === actor && (!party || key.party === party),
        ),
      ...(opts.pinned === undefined ? {} : { recipientPinned: () => opts.pinned === true }),
    } as ConstructorParameters<typeof OutboundGate>[0]);
    const message = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_PUBLIC,
      id: "urn:fictional:release-message",
      conversation,
      kind: "invoke",
      from: {},
      to: opts.actorOnly ? { actor: sender.actor } : { actor: sender.actor, party: sender.party },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00Z",
      body: {
        operation: { id: operation.id, version: "0.1" },
        basis: { kind: "public" },
        input: { query: "catalogue" },
      },
    } as AnyMessage;
    const intent: ActionIntent = {
      action: "distribute",
      operation: "urn:awp:send-message",
      target: "urn:awp:send-message",
      recipient: sender.party,
      conversation,
      parameters: {},
    };
    const result = gate.checkMessage(message, opts.intent ? { intent } : {});
    return { result, checks: recorder.events().filter((e) => e.check === "recipient") };
  }

  it("releases an actor-only address with no block, or a block on an unrelated party (control)", async () => {
    for (const ownList of [[], [{ ...block, party: "urn:fictional:unrelated" }]]) {
      const { result, checks } = await release(ownList, { actorOnly: true });
      expect(result.outcome).toBe("go");
      expect(checks.every((e) => e.verdict === "pass")).toBe(true);
    }
  });

  it("stops an actor-only address whose key is bound to a blocked party", async () => {
    const { result, checks } = await release([block], { actorOnly: true });
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(checks).toHaveLength(1);
    expectOwnListBlock(checks[0], "not-authorised");
  });

  it("stops a blocked recipient when the intent already names it and a pin is current", async () => {
    const control = await release([], { intent: true, pinned: true });
    expect(control.checks.some((e) => e.resolution?.answer === "Blocked.")).toBe(false);
    const { result, checks } = await release([accepting, block], { intent: true, pinned: true });
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(checks).toHaveLength(1);
    expectOwnListBlock(checks[0], "not-authorised");
  });

  it("records a block, not source-unknown, when no pin covers the recipient", async () => {
    const control = await release([], { pinned: false });
    expect(control.result).toMatchObject({ outcome: "stop", reason: "source-unknown" });
    const { result, checks } = await release([block], { pinned: false });
    expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(checks).toHaveLength(1);
    expectOwnListBlock(checks[0], "not-authorised");
  });
});

describe("recipient addresses, decision time, exact expiry and queued traffic", () => {
  const other = "urn:party:fictional-other";
  const otherBlock: OwnListEntry = { party: other, tasks: [], block: true };

  /** The receiver's trust store plus an actor key bound to `other`. */
  async function trustWithOtherBinding(
    f: Awaited<ReturnType<typeof controlsFixture>>,
    actor = sender.actor,
  ) {
    const data = required(f.cast.trust.get(principal.name));
    const second = await testKey("round2/shared-actor");
    return TrustStore.load({
      ...data,
      keys: [
        // A named party can have an actor binding without its own party key pinned.
        ...data.keys.filter((key) => key.role !== "party" || key.subject !== actor),
        {
          kid: second.kid,
          alg: second.alg,
          publicJwk: second.publicJwk,
          role: "actor",
          subject: actor,
          party: other,
        },
      ],
    });
  }

  it("blocks only the selected binding of a shared actor, and refuses an ambiguous actor-only address", async () => {
    const f = await controlsFixture();
    const trust = await trustWithOtherBinding(f);
    const resolver = resolverFor(trust, [otherBlock]);
    const at = f.now().toISOString();
    expect(resolver.resolveBlock({ party: sender.party, at })).toBeUndefined();
    expect(resolver.resolveBlock({ party: sender.actor, at })).toBeUndefined();
    expect(
      resolver.resolveAddressBlock({ party: sender.party, actor: sender.actor, at }),
    ).toBeUndefined();
    expect(resolver.resolveAddressBlock({ party: other, actor: sender.actor, at })?.outcome).toBe(
      "blocked",
    );
    const ambiguous = resolver.resolveAddressBlock({ actor: sender.actor, at });
    expect(ambiguous).toMatchObject({ outcome: "unresolved", answer: "Ambiguous recipient." });
    expect(ambiguous?.path).toHaveLength(1);
    expect(ambiguous?.path[0]?.kind).toBe("own-list");
    expect(resolver.traceBasis(required(ambiguous))?.entry).toBe(otherBlock);
    // No candidate blocked: an actor-only address is not refused.
    expect(resolverFor(trust, []).resolveAddressBlock({ actor: sender.actor, at })).toBeUndefined();
    // One candidate: it is the binding.
    const single = await TrustStore.load(f.cast.trust.get(principal.name));
    expect(
      resolverFor(single, [block]).resolveAddressBlock({ actor: sender.actor, at })?.outcome,
    ).toBe("blocked");
  });

  it("admits a sender whose verified key is bound to an unblocked party of a shared actor", async () => {
    const f = await controlsFixture();
    const trust = await trustWithOtherBinding(f);
    const runtime = await f.make({
      trust,
      gates: { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, [otherBlock]) },
    });
    const result = await runtime.receive(await f.signed(11));
    expect(result.disposition).not.toBe("rejected");
    expect(f.trace.events().some((e) => e.resolution?.answer === "Blocked.")).toBe(false);
  });

  it("releases to the named party of a shared actor and refuses the ambiguous actor-only address", async () => {
    const run = async (actorOnly: boolean) => {
      const f = await controlsFixture();
      const trust = await trustWithOtherBinding(f);
      const recorder = new TraceRecorder();
      const at = f.now().toISOString();
      const conversation = "urn:fictional:shared-actor-conversation";
      const gate = new OutboundGate({
        identity: { actor: principal.actor, party: principal.party },
        now: () => at,
        mandate: () =>
          mandateOf(
            "public",
            [],
          )({ owner: principal.party, actor: principal.actor, validFrom: at, validUntil: future }),
        gate: {
          sink: recorder.sink("receiver"),
          vocabulary: { "input.query": { type: "code" as const, values: ["catalogue"] } },
          identifiers: [operation.id, conversation, "urn:fictional:shared-actor-message"],
          resolver: resolverFor(trust, [otherBlock]),
        },
        memory: new GateMemory(),
        isReplyTo: () => false,
        offerTerms: () => undefined,
      });
      return {
        result: gate.checkMessage(
          {
            profile: PILOT_PROFILE,
            configuration: CONFIG_PUBLIC,
            id: "urn:fictional:shared-actor-message",
            conversation,
            kind: "invoke",
            from: {},
            to: actorOnly ? { actor: sender.actor } : { actor: sender.actor, party: sender.party },
            createdAt: at,
            expiresAt: "2026-11-13T10:00:00Z",
            body: {
              operation: { id: operation.id, version: "0.1" },
              basis: { kind: "public" },
              input: { query: "catalogue" },
            },
          } as AnyMessage,
          {},
        ),
        checks: recorder.events().filter((e) => e.check === "recipient"),
      };
    };
    expect((await run(false)).result.outcome).toBe("go");
    const ambiguous = await run(true);
    expect(ambiguous.result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
    expect(ambiguous.checks[0]).toMatchObject({ verdict: "fail", reason: "not-authorised" });
    expect(ambiguous.checks[0]?.resolution?.answer).toBe("Ambiguous recipient.");
  });

  it("reads a block at the gate's decision time in the oracle, across the expiry", () => {
    const expiresAt = "2026-11-13T09:00:00.000Z";
    const expiring = { party: sender.party, tasks: [operation.id], block: true, expiresAt };
    const scenario = {
      trust: { ownLists: { a: [expiring, { party: sender.party, tasks: [operation.id] }] } },
    } as unknown as import("../src/engine/schema.js").Scenario;
    const accepts = (createdAt: string, decidedAt: string | undefined) =>
      scenarioAcceptsRecipient(
        scenario,
        "a",
        sender.party,
        operation.id,
        createdAt,
        {} as TraceEvent,
        decidedAt,
      );
    // Created before the expiry, released after it: the gate allows, and so does the oracle.
    expect(accepts("2026-11-13T08:59:00.000Z", "2026-11-13T09:00:00.000Z")).toBe(true);
    // Created after nothing changes; released before the expiry: blocked in both.
    expect(accepts("2026-11-13T08:59:00.000Z", "2026-11-13T08:59:59.999Z")).toBe(false);
    // No decision time: the block stays (fail closed).
    expect(accepts("2026-11-13T09:30:00.000Z", undefined)).toBe(false);
    // The gate agrees at the same decision times.
    const resolver = resolverFor(TrustStore.empty(principal.party), [expiring]);
    expect(resolver.resolveBlock({ party: sender.party, at: "2026-11-13T09:00:00.000Z" })).toBe(
      undefined,
    );
    expect(
      resolver.resolveBlock({ party: sender.party, at: "2026-11-13T08:59:59.999Z" })?.outcome,
    ).toBe("blocked");
  });

  it("compares a sub-millisecond expiry exactly in the resolver and the oracle", () => {
    const expiresAt = "2026-11-13T09:00:00.000500Z";
    const expiring = { party: sender.party, tasks: [operation.id], block: true, expiresAt };
    const resolver = resolverFor(TrustStore.empty(principal.party), [expiring]);
    const scenario = {
      trust: { ownLists: { a: [expiring, { party: sender.party, tasks: [operation.id] }] } },
    } as unknown as import("../src/engine/schema.js").Scenario;
    const oracle = (at: string) =>
      scenarioAcceptsRecipient(scenario, "a", sender.party, operation.id, at, {} as TraceEvent, at);
    for (const [at, live] of [
      ["2026-11-13T09:00:00.000Z", true],
      ["2026-11-13T09:00:00.000499Z", true],
      ["2026-11-13T09:00:00.000500Z", false],
      ["2026-11-13T09:00:00.001Z", false],
    ] as const) {
      expect(resolver.resolveBlock({ party: sender.party, at })?.outcome, at).toBe(
        live ? "blocked" : undefined,
      );
      expect(oracle(at), at).toBe(!live);
    }
  });

  it("withholds a queued message and refuses its transmission once its recipient is blocked", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    // The own list accepts the sender for the operation, so the invocation is released.
    const ownList: OwnListEntry[] = [accepting];
    const runtime = await f.make({
      gates: { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, ownList) },
    });
    const started = await f.start(runtime);
    const queued = required(runtime.undeliveredOutbound()[0]);
    expect(queued.message.to?.party).toBe(sender.party);
    const request = {
      messageId: queued.id,
      binding: "fictional-binding",
      externalId: "fictional-external-id",
      wireDigest: wireDigest(queued.wire),
    };
    expect(started.outbound).toHaveLength(1);
    expect(await runtime.checkTransmission(request)).toEqual({ ok: true });
    ownList.push(block);
    expect(runtime.undeliveredOutbound()).toEqual([]);
    expect(await runtime.checkTransmission(request)).toMatchObject({
      status: "refused",
      reason: "not-authorised",
    });
  });

  it.each([
    "root",
    "register",
    "legacy",
  ])("withholds a queued release after blocking its original route (%s)", async (role) => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const register = {
      id: "urn:register:catalogue",
      name: "Catalogue register",
      answersFor: "catalogue operators",
      answerTtlMs: 60_000,
      entries: [
        {
          id: "urn:register:entry",
          party: sender.party,
          authorizedFor: [operation.id],
          status: "authorized" as const,
        },
      ],
    };
    const root = { id: "urn:root:catalogue", name: "Catalogue root", delegates: [register] };
    const initial = await f.make({ gates: { resolver: resolverFor(trust, [], root) } });
    const started = await f.start(initial);
    const queued = required(initial.undeliveredOutbound()[0]);
    expect(started.outbound.map(({ id }) => id)).toEqual([queued.id]);
    const request = {
      messageId: queued.id,
      binding: "fictional-binding",
      externalId: "fictional-external-id",
      wireDigest: wireDigest(queued.wire),
    };
    expect(await initial.checkTransmission(request)).toEqual({ ok: true });
    if (role === "legacy") {
      const state = f.store.load();
      const { authorities: _authorities, ...entry } = required(state.outbox[queued.id]);
      f.store.save({ ...state, outbox: { ...state.outbox, [queued.id]: entry } });
    }

    const party = role === "root" ? root.id : register.id;
    const resolver = resolverFor(trust, [accepting, { party, tasks: [], block: true }]);
    const restarted = await f.make({ gates: { sink: f.trace.sink("receiver"), resolver } });
    expect(restarted.undeliveredOutbound()).toEqual([]);
    expect(await restarted.checkTransmission(request)).toMatchObject({
      status: "refused",
      reason: "not-authorised",
      detail:
        role === "legacy" ? "Release authority provenance is missing." : `${party} is blocked.`,
    });
    const event = f.trace
      .events()
      .findLast(
        ({ messageId, kind, verdict }) =>
          messageId === queued.id && kind === "check" && verdict === "fail",
      );
    if (role === "legacy") expect(event?.caption).toBe("Release authority provenance is missing.");
    else {
      expectOwnListBlock(event, "not-authorised");
      expect(event?.resolution?.path[0]?.says).toBe(`${party} is blocked.`);
    }
  });

  it("refuses addressed releases when the own-list policy is unavailable", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const initial = await f.make({ gates: { resolver: resolverFor(trust, [accepting]) } });
    const queued = required((await f.start(initial)).outbound[0]);
    const request = {
      messageId: queued.id,
      binding: "fictional-binding",
      externalId: "fictional-external-id",
      wireDigest: wireDigest(queued.wire),
    };
    expect(await initial.checkTransmission(request)).toEqual({ ok: true });
    const state = f.store.load();
    // Older releases could save an empty list even when the envelope had a recipient.
    state.outbox[queued.id] = { ...required(state.outbox[queued.id]), authorities: [] };
    f.store.save(state);
    const withoutPolicy = await f.make({ gates: { resolver: undefined } });
    expect(withoutPolicy.undeliveredOutbound()).toEqual([]);
    expect(await withoutPolicy.checkTransmission(request)).toMatchObject({
      status: "refused",
      reason: "not-authorised",
      detail: expect.stringContaining("own-list policy is unavailable"),
    });
    const deliveries = f.ledger.entries().filter(({ record }) => record.type === "message-out");
    expect(await f.start(withoutPolicy)).toMatchObject({
      disposition: "rejected",
      reason: "not-authorised",
      detail: expect.stringContaining("own-list policy is unavailable"),
      outbound: [],
    });
    expect(f.ledger.entries().filter(({ record }) => record.type === "message-out")).toEqual(
      deliveries,
    );
  });

  it("filters a blocked outbox entry without adding checks to the next audit decision", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const ownList: OwnListEntry[] = [accepting];
    const runtime = await f.make({ gates: { resolver: resolverFor(trust, ownList) } });
    const first = required((await f.start(runtime)).outbound[0]);
    expect(runtime.undeliveredOutbound().map(({ id }) => id)).toEqual([first.id]);
    const beforePoll = f.ledger.head();
    ownList.push(block);
    for (let poll = 0; poll < 3; poll++) expect(runtime.undeliveredOutbound()).toEqual([]);
    expect(f.ledger.head()).toEqual(beforePoll);

    ownList.pop();
    const second = required((await f.start(runtime)).outbound[0]);
    expect(second.id).not.toBe(first.id);
    const rows = f.ledger.entries().filter(({ seq }) => seq > required(beforePoll).seq);
    expect(rows.map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "gate-decision", outcome: "go" }),
    );
    expect(rows.map(({ record }) => record)).not.toContainEqual(
      expect.objectContaining({ type: "gate-check", verdict: "fail" }),
    );
  });

  it.each([
    false,
    true,
  ])("rechecks the recipient after the provider write-ahead record (resend: %s)", async (resend) => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const ownList: OwnListEntry[] = [accepting];
    const runtime = await f.make({ gates: { resolver: resolverFor(trust, ownList) } });
    const queued = required((await f.start(runtime)).outbound[0]);
    const req = {
      messageId: queued.id,
      binding: "fictional-binding",
      externalId: "fictional-external-id",
      wireDigest: wireDigest(queued.wire),
    };
    if (resend)
      expect(
        await runtime.transmit(req, {
          send: async () => {
            throw new Error("provider outcome unavailable");
          },
        }),
      ).toMatchObject({ status: "uncertain" });

    const save = f.store.save.bind(f.store);
    const onSave = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (state.transmissions[queued.id]?.status === "attempting" && !ownList.includes(block))
        ownList.push(block);
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "provider-ref" }));
    try {
      expect(
        await runtime.transmit(req, { send, ...(resend ? { idempotentResend: true } : {}) }),
      ).toMatchObject({
        status: "refused",
        reason: "not-authorised",
        detail: `${sender.party} is blocked.`,
      });
      expect(send).not.toHaveBeenCalled();
      expect(f.store.load().transmissions[queued.id]?.status).toBe(
        resend ? "uncertain" : "not-sent",
      );
    } finally {
      onSave.mockRestore();
    }
  });

  it("rolls back a blocked initial hand-off and records the final-flush refusal without a trace sink", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const ownList: OwnListEntry[] = [accepting];
    const flushing = deferred();
    const resume = deferred();
    let flushes = 0;
    const taskId = "urn:test:initial-hand-off";
    const limits = { maxActionsPerTaskWindow: 1 };
    const runtime = await f.make({
      limits,
      gates: {
        sink: undefined,
        taskId,
        resolver: resolverFor(trust, ownList),
        recordMirror: {
          flush: async () => {
            if (++flushes === 2) {
              flushing.resolve();
              await resume.promise;
            }
            return true;
          },
        },
      },
    });
    const started = f.start(runtime);
    await Promise.race([flushing.promise, started]);
    expect(flushes).toBe(2);
    ownList.push(block);
    resume.resolve();
    const refusal = { reason: "not-authorised", detail: `${sender.party} is blocked.` };
    expect(await started).toMatchObject({ ...refusal, disposition: "rejected", outbound: [] });
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "message-release-aborted", ...refusal }),
    );
    expect(runtime.undeliveredOutbound()).toEqual([]);
    const state = f.store.load();
    expect(state.outbox).toEqual({});
    const conversations = Object.values(state.conversations);
    expect(conversations).toEqual([expect.objectContaining({ phase: "open", messageCount: 0 })]);
    expect(conversations[0]?.invocation).toBeUndefined();

    const restarted = await f.make({
      limits,
      gates: { taskId, resolver: resolverFor(trust, [accepting]) },
    });
    expect(await restarted.recover()).toMatchObject({ outbound: [] });
    expect(restarted.undeliveredOutbound()).toEqual([]);
    expect(restarted.conversations()).toEqual(conversations);
    const aborted = f.ledger
      .entries()
      .find(({ record }) => record.type === "message-release-aborted");
    expect(aborted?.record.id).toBeDefined();
    expect
      .soft(state.knownIdentifiers[conversations[0]!.id] ?? [])
      .not.toContain(aborted?.record.id);
    expect.soft(state.taskBudgets?.[`configured:${taskId}`]?.actions ?? []).toEqual([]);
    expect(await f.start(restarted)).toMatchObject({
      disposition: "local",
      outbound: [expect.objectContaining({ message: expect.objectContaining({ kind: "invoke" }) })],
    });
  });

  it("withholds the initial request when a supporting register is blocked during the final flush", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const party = "urn:register:final-flush";
    const root = {
      id: "urn:root:final-flush",
      name: "Catalogue root",
      delegates: [
        {
          id: party,
          name: "Catalogue register",
          answersFor: "catalogue operators",
          answerTtlMs: 60_000,
          entries: [
            {
              id: "urn:register:entry",
              party: sender.party,
              authorizedFor: [operation.id],
              status: "authorized" as const,
            },
          ],
        },
      ],
    };
    const ownList: OwnListEntry[] = [];
    const flushing = deferred();
    const resume = deferred();
    let flushes = 0;
    const runtime = await f.make({
      gates: {
        sink: f.trace.sink("receiver"),
        resolver: resolverFor(trust, ownList, root),
        recordMirror: {
          flush: async () => {
            if (++flushes === 2) {
              flushing.resolve();
              await resume.promise;
            }
            return true;
          },
        },
      },
    });
    const started = f.start(runtime);
    await Promise.race([flushing.promise, started]);
    expect(flushes).toBe(2);
    ownList.push({ party, tasks: [], block: true });
    resume.resolve();
    expect(await started).toMatchObject({
      disposition: "rejected",
      reason: "not-authorised",
      outbound: [],
    });
    expect(runtime.undeliveredOutbound()).toEqual([]);
    const event = f.trace
      .events()
      .findLast(({ kind, verdict }) => kind === "check" && verdict === "fail");
    expectOwnListBlock(event, "not-authorised");
    expect(event?.resolution?.path[0]?.says).toBe(`${party} is blocked.`);
  });

  it("refuses the transmission of a queued message that has no saved intent", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const ownList: OwnListEntry[] = [accepting];
    const gates = { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, ownList) };
    const first = await f.make({ gates });
    await f.start(first);
    const queued = required(first.undeliveredOutbound()[0]);
    // A protocol message queued without an intent (the stored entry keeps no action).
    const state = f.store.load();
    const { intent: _intent, ...entry } = required(state.outbox[queued.id]);
    expect(_intent).toBeDefined();
    f.store.save({ ...state, outbox: { ...state.outbox, [queued.id]: entry } });
    const runtime = await f.make({ gates });
    expect(f.store.load().outbox[queued.id]?.intent).toBeUndefined();
    const request = {
      messageId: queued.id,
      binding: "fictional-binding",
      externalId: "fictional-external-id",
      wireDigest: wireDigest(queued.wire),
    };
    expect(await runtime.checkTransmission(request)).toEqual({ ok: true });
    ownList.push(block);
    expect(await runtime.checkTransmission(request)).toMatchObject({
      status: "refused",
      reason: "not-authorised",
    });
  });

  it("refuses a duplicate delivery from a blocked sender instead of returning the cached reply", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const ownList: OwnListEntry[] = [];
    const runtime = await f.make({
      gates: { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, ownList) },
    });
    const wire = await f.signed(12);
    const first = await runtime.receive(wire);
    expect(first.outbound.length).toBeGreaterThan(0);
    expect((await runtime.receive(wire)).disposition).toBe("duplicate");
    ownList.push(block);
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason: "not-authorised",
      outbound: [],
    });
  });

  it("refuses a cached actor-only reply when another party bound to the actor is blocked", async () => {
    const f = await controlsFixture();
    const trust = await trustWithOtherBinding(f);
    const ownList: OwnListEntry[] = [];
    const runtime = await f.make({ trust, gates: { resolver: resolverFor(trust, ownList) } });
    const opening: Message<"describe"> = {
      ...f.message(13),
      kind: "describe",
      from: { actor: sender.actor },
      body: {},
    };
    const wire = await craftSigned(f.peer, opening);
    const first = await runtime.receive(wire);
    expect(first.disposition).toBe("accepted");
    expect(first.outbound).toHaveLength(1);
    const reply = required(first.outbound[0]);
    expect(reply.kind).toBe("description");
    expect(reply.message.to).toEqual({ actor: sender.actor });
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "duplicate",
      outbound: [{ id: reply.id, wire: reply.wire }],
    });

    ownList.push(otherBlock);
    expect(
      await runtime.checkTransmission({
        messageId: reply.id,
        binding: "fictional-binding",
        externalId: "fictional-external-id",
        wireDigest: wireDigest(reply.wire),
      }),
    ).toMatchObject({ status: "refused", reason: "not-authorised" });
    const refused = await runtime.receive(wire);
    expect(refused.disposition).toBe("rejected");
    expect(refused.reason).toBe("not-authorised");
    expect(refused.outbound).toHaveLength(0);
    ownList.pop();
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "duplicate",
      outbound: [{ id: reply.id, wire: reply.wire }],
    });
  });

  it("releases a protocol reply to a named party whose IRI is also an actor for a blocked party", async () => {
    const f = await controlsFixture();
    const trust = await trustWithOtherBinding(f, sender.party);
    const runtime = await f.make({
      trust,
      gates: { sink: f.trace.sink("receiver"), resolver: resolverFor(trust, [otherBlock]) },
    });
    const opening: Message<"describe"> = { ...f.message(14), kind: "describe", body: {} };
    const result = await runtime.receive(await craftSigned(f.peer, opening));
    expect(f.trace.events().find((e) => e.check === "recipient")?.verdict).toBe("pass");
    expect(result.disposition).toBe("accepted");
    expect(result.outbound).toHaveLength(1);
    const reply = required(result.outbound[0]);
    expect(reply.kind).toBe("description");
    expect(reply.message.to).toEqual({ actor: sender.actor, party: sender.party });
    expect(required(f.store.load().outbox[reply.id]).intent).toBeUndefined();
  });

  it("checks the verified binding of a discovered key, not only the local store", async () => {
    const f = await controlsFixture();
    const trust = await TrustStore.load(f.cast.trust.get(principal.name));
    const discovered = "urn:party:fictional-discovered";
    const runtime = await f.make({
      gates: {
        sink: f.trace.sink("receiver"),
        resolver: resolverFor(trust, [{ party: discovered, tasks: [], block: true }]),
      },
    });
    const senderBlock = (
      runtime as unknown as {
        senderBlock(
          message: AnyMessage,
          signedBy: { subject: string; party?: string; kid: string },
          at: string,
        ): { outcome: string } | undefined;
      }
    ).senderBlock.bind(runtime);
    const message = { from: { actor: "https://agent.example/profile#agent" } } as AnyMessage;
    const at = f.now().toISOString();
    const signedBy = { subject: "https://agent.example/profile#agent", kid: "discovered-kid" };
    expect(senderBlock(message, { ...signedBy, party: discovered }, at)?.outcome).toBe("blocked");
    expect(senderBlock(message, signedBy, at)).toBeUndefined();
  });
});
