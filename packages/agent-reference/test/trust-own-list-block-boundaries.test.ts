// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
/**
 * CORE-K-3 at the boundaries that do not go through `resolveRecipient` or `resolveSource`:
 * the runtime's inbound sender admission (gate pins and register-accepted senders), the
 * inbound federation admission, the outbound release boundary (actor-only addresses, the
 * matching-intent shortcut and the registration check) and the handler source adapter. Each
 * blocked case has an unblocked control, and each refusal records the own-list resolution.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { ActionIntent, AnyMessage, SourceAuthorityAssessment } from "../src/core/types.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { presentFederation } from "../src/standins/federation.js";
import { PresentedFederationResolver } from "../src/suites/trust-federation.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import type { TraceEvent } from "../src/trace/types.js";
import {
  type OwnListEntry,
  TrustResolver,
  type TrustRoot,
  unblockedEntries,
} from "../src/trust/resolver.js";
import { controlsFixture, operation, principal, sender } from "./helpers/runtime-controls.js";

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
