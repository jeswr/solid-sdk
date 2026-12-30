// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it, vi } from "vitest";
import { digestContent } from "../src/core/canonical.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { mandateOf, permit } from "../src/fixtures/credentials.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction, TYP } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { idSource } from "../src/reference/keys.js";
import type { HandlerContext, HandlerReply } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { reissue } from "../src/setup.js";
import {
  acceptedRoot,
  CLAIM,
  later,
  PURPOSE,
  robinRoot,
  START,
  TrustWorld,
  WEB,
} from "../src/standins/trust-roots-world.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { FileStateStore, normaliseState } from "../src/store/state.js";
import type { OutboundRoots } from "../src/trust/roots/outbound.js";
import { deferred } from "./helpers/deferred.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

const root = acceptedRoot({ actions: [operation.id] });
const direct = robinRoot({ actions: [operation.id] });
const bank = { actor: WEB.bankAgent, party: WEB.bank };
const robin = { actor: WEB.robin, party: WEB.robin };

type Followup = {
  number?: number;
  conversation?: string;
  challenge?: { id: string; nonce: string };
  input?: object;
  inReplyTo?: string;
  expiresAt?: string;
};

async function fixture(
  hold = false,
  maxEvidenceItems = 16,
  flush?: () => Promise<boolean>,
  bounded = false,
  messageOnly = false,
  prose = false,
) {
  const world = await TrustWorld.create();
  world.accept(root, direct);
  await world.web.publish(WEB.robin, [
    { key: world.key("robin"), for: "assertionMethod" },
    { key: world.key("robinAgent"), for: "authentication" },
  ]);
  const f = await controlsFixture(hold, !hold);
  const receiver =
    messageOnly || prose
      ? await reissue(f.receiver, {
          now: f.now(),
          mandate: mandateOf(
            "receiver",
            [{ type: "permission", action: "use", target: operation.id }],
            [
              {
                type: "permission",
                action: "distribute",
                target: prose ? operation.id : "urn:claim:registration",
              },
            ],
          ),
          representationOperations: [operation.id],
          validityDays: 60,
        })
      : f.receiver;
  const onInvoke = vi.fn<(ctx: HandlerContext) => HandlerReply | Promise<HandlerReply>>(f.onInvoke);
  const make = (extra: Parameters<typeof f.make>[0] = {}) =>
    f.make({
      mandateJws: receiver.mandateJws,
      ...extra,
      handlers: [
        {
          ...f.handler,
          onInvoke,
          ...(prose && { contentProfile: { vocabulary: {}, proseReply: { maxBytes: 1024 } } }),
        },
      ],
      limits: { maxEvidenceItems, ...extra.limits },
      now: () => new Date(world.at),
      gates: {
        sink: f.trace.sink("receiver"),
        ...(flush && { recordMirror: { flush } }),
        taskId: "urn:task:registration",
        vocabulary: {
          "input.score": { type: "number", claimType: CLAIM },
          "output.score": { type: "number", claimType: CLAIM },
        },
        ...(bounded && {
          principalLimits: {
            id: "urn:limit:catalogue",
            commitments: { [operation.id]: { maxAmount: 10, currency: "GBP" } },
          },
        }),
        purposes: { [PURPOSE]: [CLAIM] },
        reliance: {
          id: "urn:reliance:bank",
          rules: [
            {
              id: "urn:rule:bank",
              claimType: CLAIM,
              methods: ["observed"],
              maxAgeDays: 1,
              text: "A current registration.",
            },
          ],
        },
        trustRoots: {
          principal: principal.party,
          settings: () => ({
            ...world.settings,
            store: { ...world.settings.store, principal: principal.party },
          }),
          configuration: CONFIG_ED25519,
          dereferencer: world.web,
          saveContinuity: (continuity) => world.set({ continuity }),
        },
        ...extra.gates,
      },
    });
  const runtime = await make();
  const start = (peer: { actor: string; party: string } = bank, input = {}, discover = false) =>
    runtime.startInvocation({
      peer,
      operation,
      input,
      basis: { kind: "public" },
      purpose: PURPOSE,
      models: [],
      configuration: CONFIG_ED25519,
      discover,
    });
  const wire = async (
    evidence: { role: string; format: string; value: string }[] = [],
    signer = world.key("robinAgent"),
    from: { actor: string; onBehalfOf?: string } = { actor: WEB.robin, onBehalfOf: WEB.robin },
    { number = 1, conversation, inReplyTo, expiresAt, ...body }: Followup = {},
  ) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(signer, TYP.message, {
      ...f.message(number),
      ...(conversation && { conversation }),
      ...(inReplyTo && { inReplyTo }),
      from,
      createdAt: START,
      expiresAt: expiresAt ?? later(START, 3600),
      body: { ...f.message(number).body, purpose: PURPOSE, ...body },
      evidence,
    }),
  });
  const approve = async (
    agent = runtime,
    decision: "approve" | "deny" = "approve",
    conversation?: string,
  ) => {
    const pending = required(
      agent
        .pendingApprovals()
        .find((approval) => !conversation || approval.conversation === conversation),
    );
    return agent.submitApproval(
      await signApproval(f.receiver.ownerKey, {
        type: "OwnerApproval",
        id: `urn:approval:${pending.actionDigest}`,
        issuer: principal.party,
        actor: principal.actor,
        conversation: pending.conversation,
        actionDigest: pending.actionDigest,
        decision,
        issuedAt: world.at,
        validUntil: later(world.at, 300),
      }),
    );
  };
  const check = (verdict: string, reason?: string) => {
    expect(f.trace.events()).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        check: "recipient",
        verdict,
        ...(reason && { reason }),
        resolution: expect.objectContaining({ verdict, ...(reason && { reason }) }),
      }),
    );
  };
  return { ...f, onInvoke, make, runtime, world, start, wire, approve, check };
}

describe("outbound trust roots", () => {
  it("resolves the first invocation before releasing it, even with a fixture resolver installed", async () => {
    const f = await fixture();
    const result = await f.start();
    expect(result.outbound).toHaveLength(1);
    f.check("pass");
    expect(f.trace.events().find((e) => e.check === "recipient")?.resolution).toMatchObject({
      authority: { question: { party: WEB.bank, actions: [operation.id], purpose: PURPOSE } },
      identity: {
        method: { identifier: WEB.bankAgent, role: "actor", kid: f.world.key("bankAgent").kid },
      },
    });
    expect(f.world.settings.continuity).toContainEqual(
      expect.objectContaining({ identifier: WEB.bankAgent }),
    );
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("asks for the claims in the input even without evidence", async () => {
    const f = await fixture();
    f.world.accept({ ...root, claimTypes: [] });
    expect(await f.start(bank, { score: 7 })).toMatchObject({
      reason: "source-unknown",
      outbound: [],
    });
    f.check("fail", "source-unknown");
    expect(f.trace.events().find((e) => e.check === "recipient")?.resolution).toMatchObject({
      authority: { question: { claimTypes: [CLAIM] } },
    });
    f.world.accept(root);
    expect((await f.start(bank, { score: 7 })).outbound).toHaveLength(1);
  });

  it("stops a built payload with a claim outside the checked scope", async () => {
    const f = await fixture();
    const roots = required(f.runtime["outboundRoots"]);
    const prepare = roots.prepare.bind(roots);
    const output: Record<string, number> = {};
    f.onInvoke.mockReturnValueOnce({ type: "deliver", output });
    vi.spyOn(roots, "prepare").mockImplementationOnce(async (...args) => {
      const reason = await prepare(...args);
      output.score = 7;
      return reason;
    });
    expect(await f.runtime.receive(await f.wire())).toMatchObject({
      admitted: true,
      reason: "source-unknown",
      outbound: [],
    });
    expect(f.store.load().outbox).toEqual({});
  });

  it("asks for a reply's output claims before authorising the action", async () => {
    const f = await fixture();
    f.world.accept(root, { ...direct, claimTypes: [] });
    f.onInvoke.mockImplementationOnce((ctx) => ({
      type: "deliver",
      output: { score: 7 },
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    expect(await f.runtime.receive(await f.wire())).toMatchObject({
      admitted: true,
      reason: "source-unknown",
      outbound: [],
    });
    f.check("fail", "source-unknown");
  });

  it.each([
    ["source-unknown", "fail"],
    ["source-unknown", "fail", true],
    ["lookup-failed", "indeterminate"],
    ["unknown-key", "fail"],
    ["sender-key-mismatch", "fail"],
    ["evidence-invalid", "fail"],
    ["source-not-authoritative", "fail"],
    ["status-withdrawn", "fail"],
    ["prohibited", "fail"],
    ["indeterminate-policy", "indeterminate"],
  ])("keeps %s and %s on the recipient check", async (reason, verdict, principalDecides = false) => {
    const f = await fixture();
    const w = f.world;
    if (reason === "source-unknown") {
      w.accept();
      w.set({ domain: { principalDecides } });
    }
    if (reason === "lookup-failed") w.web.outage(WEB.register, "down");
    if (reason === "unknown-key") w.web.withdrawDocument(WEB.bankAgent);
    if (reason === "sender-key-mismatch")
      await w.web.publish(WEB.bankAgent, [{ key: w.key("bankAgent"), for: "assertionMethod" }]);
    if (reason === "evidence-invalid") w.web.present(WEB.root, WEB.bank, ["invalid"]);
    if (reason === "source-not-authoritative")
      await w.says("register", "bank", { status: "suspended" });
    if (reason === "status-withdrawn") await w.says("root", "register", { status: "withdrawn" });
    if (reason === "prohibited")
      w.set({
        policy: {
          ...w.settings.policy,
          blockedKeys: [{ kid: w.key("bankAgent").kid, from: START }],
        },
      });
    if (reason === "indeterminate-policy")
      await w.web.reply(
        WEB.bank,
        w.reply("register", "bank"),
        w.reply("register", "bank", { keys: [w.key("new")] }),
      );
    expect(await f.start()).toMatchObject({ reason, outbound: [] });
    expect(f.runtime.pendingApprovals()).toEqual([]);
    f.check(verdict, reason);
    expect(f.store.load().outbox).toEqual({});
    expect(w.settings.continuity).toEqual([]);
  });

  it("checks a reply against the party that admitted the request", async () => {
    const f = await fixture();
    f.onInvoke.mockImplementationOnce((ctx) => ({
      type: "deliver",
      output: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: WEB.bank,
        conversation: ctx.conversation.id,
        parameters: {},
      },
    }));
    expect(await f.runtime.receive(await f.wire())).toMatchObject({ admitted: true, outbound: [] });
    expect(f.store.load().outbox).toEqual({});
  });

  it.each([
    "none",
    "pending",
    "ended",
  ])("only records the arrival of a retry with %s reply", async (mode) => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    f.onInvoke.mockReturnValueOnce(
      mode !== "pending" ? { type: "none" } : { type: "deliver", output: {}, evidence: [item] },
    );
    const wire = await f.wire([item]);
    const first = await f.runtime.receive(wire);
    expect(first.disposition).toBe(mode !== "pending" ? "accepted" : "pending-approval");
    if (mode === "ended") {
      f.world.accept();
      f.world.set({ domain: { principalDecides: true } });
    }
    const before = f.trace.events().length;
    const state = f.store.load();
    expect(await f.runtime.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
    expect(
      f.trace
        .events()
        .slice(before)
        .map((e) => e.kind),
    ).toEqual(["message-in"]);
    expect(f.onInvoke).toHaveBeenCalledOnce();
    expect(f.store.load().pending).toEqual(state.pending);
    expect(f.store.load().seen).toEqual(state.seen);
    expect(f.store.load().outbox).toEqual({});
  });

  it("stops an opening message without a route even when the principal can decide", async () => {
    const f = await fixture();
    f.world.accept();
    f.world.set({ domain: { principalDecides: true } });
    expect(await f.start(bank, {}, true)).toMatchObject({
      disposition: "rejected",
      reason: "source-unknown",
      outbound: [],
    });
    f.check("fail", "source-unknown");
    expect(f.runtime.pendingApprovals()).toEqual([]);
    expect(f.trace.events().some((e) => e.kind === "ask-principal")).toBe(false);
  });

  it("stops a verified duplicate's saved reply at the outbound gate", async () => {
    const f = await fixture();
    const wire = await f.wire();
    expect((await f.runtime.receive(wire)).outbound).toHaveLength(1);
    f.world.set({ domain: { principalDecides: true } });
    f.world.accept();
    const before = f.trace.events().length;
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "source-unknown", outbound: [] });
    const events = f.trace.events().slice(before);
    expect(events[0]?.kind).toBe("message-in");
    expect(events.filter((e) => e.part === "inbound-gate")).toEqual([]);
    f.check("fail", "source-unknown");
    expect(events).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        outcome: "stop",
        reason: "source-unknown",
      }),
    );
    expect(f.onInvoke).toHaveBeenCalledOnce();
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("rechecks a saved reply on duplicate delivery and after restart", async () => {
    const f = await fixture();
    const wire = await f.wire();
    const first = await f.runtime.receive(wire);
    expect(first.outbound).toHaveLength(1);
    const reopened = await f.make();
    const before = f.trace.events().length;
    expect((await reopened.receive(wire)).outbound).toEqual(first.outbound);
    const retry = f.trace.events().slice(before);
    expect(retry[0]?.kind).toBe("message-in");
    expect(retry.filter((e) => e.part === "inbound-gate")).toEqual([]);
    expect(retry.some((e) => e.part === "outbound-gate" && e.check === "recipient")).toBe(true);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    expect(f.onInvoke).toHaveBeenCalledOnce();
    f.world.accept();
    expect((await reopened.recover()).outbound).toEqual([]);
    expect((await reopened.receive(wire)).outbound).toEqual([]);
    expect(f.store.load().outbox).toHaveProperty([first.outbound[0]!.id]);
  });

  it.each([
    "kid",
    "actor",
    "party",
    "message",
    "conversation",
    "record",
  ])("drops a saved sender with a bad %s", async (field) => {
    const f = await fixture();
    const wire = await f.wire();
    expect((await f.runtime.receive(wire)).outbound).toHaveLength(1);
    const state = f.store.load();
    const id = f.message(1).conversation;
    const senders = state.rootEvidence!.senders!;
    const sender = required(senders[id]);
    if (field === "conversation") {
      delete senders[id];
      senders["urn:other"] = sender;
    } else if (field === "record") {
      state.recordMessages[sender.message]!.conversation = "urn:other";
    } else if (field === "kid") Reflect.deleteProperty(sender, field);
    else Reflect.set(sender, field, "urn:other");
    expect(normaliseState(state).rootEvidence?.senders).toEqual({});
    f.store.save(state);
    const reopened = await f.make();
    expect((await reopened.receive(wire)).outbound).toEqual([]);
    expect((await reopened.recover()).outbound).toEqual([]);
  });

  it.each(["expired", "blocked", "changed"])("checks a %s path after a hold", async (change) => {
    const f = await fixture(true);
    const w = f.world;
    w.accept({ ...root, expiresAt: later(START, 10) });
    expect(await f.start()).toMatchObject({ disposition: "pending-approval", outbound: [] });
    if (change === "expired") w.pass(10);
    if (change === "blocked")
      w.set({
        policy: {
          ...w.settings.policy,
          blockedKeys: [{ kid: w.key("bankAgent").kid, from: START }],
        },
      });
    if (change === "changed")
      await w.web.publish(WEB.bankAgent, [{ key: w.key("new"), for: "authentication" }]);
    const reason = {
      expired: "source-unknown",
      blocked: "prohibited",
      changed: "approval-mismatch",
    };
    expect(await f.approve()).toMatchObject({
      reason: reason[change as keyof typeof reason],
      outbound: [],
    });
    expect(f.store.load().outbox).toEqual({});
    expect(f.store.load().usedApprovals).toEqual({});
  });

  it("refreshes an ended path once after the record wait", async () => {
    let waiting = false;
    const f = await fixture(false, 16, async () => {
      if (waiting) {
        waiting = false;
        f.world.pass(10);
        f.world.accept(root);
      }
      return true;
    });
    f.world.accept({ ...root, expiresAt: later(START, 10) });
    waiting = true;
    expect((await f.start()).outbound).toHaveLength(1);
    expect(f.world.web.requests.filter((r) => r.at === WEB.register)).toHaveLength(2);
  });

  it("retries an unavailable lookup without spending the approval", async () => {
    const f = await fixture(true);
    expect((await f.start()).pendingApproval).toBeDefined();
    f.world.web.outage(WEB.register, "down");
    expect(await f.approve()).toMatchObject({ reason: "lookup-failed", outbound: [] });
    f.world.web.outage(WEB.register, undefined);
    expect((await f.approve()).outbound).toHaveLength(1);
  });

  const statement = async (w: TrustWorld, subject: string = WEB.bank) => ({
    role: "credential" as const,
    format: "jws-compact",
    value: await signCompact(w.key("bank"), TYP.statement, {
      id: "urn:claim:registration",
      issuer: WEB.bank,
      claimType: CLAIM,
      subject,
      method: "observed",
      asOf: START,
      terms: {
        policy: {
          id: "urn:terms:registration",
          permissions: [
            permit("use", "urn:claim:registration", [PURPOSE]),
            permit("distribute", "urn:claim:registration", [PURPOSE], [WEB.robin]),
          ],
        },
      },
    }),
  });

  describe("a request that lacks a statement", () => {
    type Fixture = Awaited<ReturnType<typeof fixture>>;
    type Agent = Fixture["runtime"];
    const make = (f: Fixture) =>
      f.make({ gates: { actionClaims: [{ action: operation.id, claims: [CLAIM] }] } });
    const asked = async (f: Fixture, agent: Agent, wire: Parameters<Agent["receive"]>[0]) => {
      const result = await agent.receive(wire);
      expect(result).toMatchObject({ disposition: "accepted", reason: "evidence-missing" });
      expect(result.admitted).toBeFalsy();
      expect(f.onInvoke).not.toHaveBeenCalled();
      const message = required(f.store.load().outbox[required(result.outbound[0]).id]).message;
      if (message?.kind !== "challenge") throw new Error("Expected a challenge");
      const { id, nonce } = message.body.needs;
      return { result, message, conversation: message.conversation, challenge: { id, nonce } };
    };

    it("gets a challenge, again on each delivery, and is taken in with the answer", async () => {
      const f = await fixture();
      const agent = await make(f);
      const wire = await f.wire();
      const { result, conversation, challenge } = await asked(f, agent, wire);
      expect(agent.conversation(conversation)?.phase).toBe("challenged");
      expect(await agent.receive(wire)).toMatchObject({
        disposition: "duplicate",
        outbound: result.outbound,
      });
      const reopened = await make(f);
      f.onInvoke.mockReturnValue({ type: "none" });
      const item = await statement(f.world, WEB.robin);
      const answer = (number: number, body: Followup) =>
        f.wire([item], undefined, undefined, { number, conversation, challenge, ...body });
      for (const [number, body] of [
        [2, { challenge: { ...challenge, nonce: "urn:nonce:other" } }],
        [3, { input: { other: true } }],
      ] as const)
        expect((await reopened.receive(await answer(number, body))).admitted).toBeFalsy();
      expect(f.onInvoke).not.toHaveBeenCalled();
      const taken = await reopened.receive(await answer(4, {}));
      expect(taken).toMatchObject({ disposition: "accepted", admitted: true });
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("takes the answer only from the sender that was asked", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { conversation, challenge } = await asked(f, agent, await f.wire());
      await f.world.web.publish(WEB.bank, [
        { key: f.world.key("bank"), for: "assertionMethod" },
        { key: f.world.key("bankAgent"), for: "authentication" },
      ]);
      const other = await f.wire(
        [await statement(f.world, WEB.robin)],
        f.world.key("bankAgent"),
        { actor: WEB.bank, onBehalfOf: WEB.bank },
        { number: 2, conversation, challenge },
      );
      expect(await agent.receive(other)).toMatchObject({
        disposition: "rejected",
        reason: "sender-key-mismatch",
      });
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(agent.conversation(conversation)?.phase).toBe("challenged");
    });

    it("refuses an answer after the challenge has expired", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { message, conversation, challenge } = await asked(f, agent, await f.wire());
      f.world.at = later(message.body.needs.expiresAt, 1);
      const late = await f.wire([await statement(f.world, WEB.robin)], undefined, undefined, {
        number: 2,
        conversation,
        challenge,
      });
      expect((await agent.receive(late)).admitted).toBeFalsy();
      expect(f.onInvoke).not.toHaveBeenCalled();
    });

    const instruct = (f: Fixture, action: "stop" | "resume", sequence: number) =>
      signPrincipalInstruction(f.receiver.ownerKey, {
        type: "PrincipalInstruction",
        action,
        sequence,
        issuer: principal.party,
        actor: principal.actor,
        issuedAt: f.world.at,
        validUntil: later(f.world.at, 300),
      });
    const cut = (agent: Agent, result: Awaited<ReturnType<OutboundRoots["prepare"]>>) =>
      vi.spyOn(required(agent["outboundRoots"]), "prepare").mockResolvedValue(result);

    it.each([
      "redelivery",
      "recovery",
    ] as const)("owes the challenge until the %s that can send it", async (way) => {
      const f = await fixture();
      const agent = await make(f);
      cut(agent, "lookup-failed");
      const wire = await f.wire();
      const first = await agent.receive(wire);
      expect(first).toMatchObject({
        disposition: "rejected",
        reason: "lookup-failed",
        outbound: [],
      });
      const conversation = required(first.conversation);
      const state = f.store.load();
      expect(Object.keys(state.conversations)).toEqual([conversation]);
      expect(state.conversations[conversation]?.phase).toBe("invoked");
      expect(Object.keys(state.rootEvidence?.senders ?? {})).toEqual([conversation]);
      expect(Object.values(state.seen)).toMatchObject([
        { disposition: "accepted", conversation, responses: [] },
      ]);
      expect(state.outbox).toEqual({});
      const rows = f.ledger.entries().map(({ record }) => record);
      expect(rows.filter(({ type }) => type === "message-in")).toHaveLength(1);
      expect(rows).toContainEqual(
        expect.objectContaining({ type: "rejection", reason: "lookup-failed" }),
      );
      vi.restoreAllMocks();
      const reopened = await make(f);
      if (way === "recovery") expect((await reopened.recover()).outbound).toHaveLength(1);
      else await asked(f, reopened, wire);
      expect(reopened.conversation(conversation)?.phase).toBe("challenged");
      expect((await reopened.recover()).outbound).toHaveLength(1);
      expect(Object.keys(f.store.load().outbox)).toHaveLength(1);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("uses a nonce once, whether or not the next challenge leaves", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { conversation, challenge } = await asked(f, agent, await f.wire());
      const still = await f.wire([], undefined, undefined, { number: 2, conversation, challenge });
      cut(agent, "lookup-failed");
      expect(await agent.receive(still)).toMatchObject({ reason: "lookup-failed", outbound: [] });
      vi.restoreAllMocks();
      const reopened = await make(f);
      const item = await statement(f.world, WEB.robin);
      const answer = (number: number, binding: typeof challenge) =>
        f.wire([item], undefined, undefined, { number, conversation, challenge: binding });
      expect((await reopened.receive(await answer(3, challenge))).admitted).toBeFalsy();
      expect(f.onInvoke).not.toHaveBeenCalled();
      const second = await asked(f, reopened, still);
      expect(second.challenge.nonce).not.toBe(challenge.nonce);
      expect((await reopened.receive(await answer(4, challenge))).admitted).toBeFalsy();
      f.onInvoke.mockReturnValue({ type: "none" });
      expect(await reopened.receive(await answer(5, second.challenge))).toMatchObject({
        admitted: true,
      });
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
    });

    it("ends the exchange when the challenge can never leave", async () => {
      const f = await fixture();
      const agent = await make(f);
      cut(agent, "prohibited");
      const wire = await f.wire();
      const first = await agent.receive(wire);
      expect(first).toMatchObject({ disposition: "rejected", reason: "prohibited", outbound: [] });
      vi.restoreAllMocks();
      const reopened = await make(f);
      expect(reopened.conversation(required(first.conversation))).toMatchObject({
        phase: "refused",
        closedReason: "prohibited",
      });
      expect(await reopened.receive(wire)).toMatchObject({
        disposition: "duplicate",
        outbound: [],
      });
    });

    it("stops for the principal while the recipient is looked up", async () => {
      const f = await fixture();
      const agent = await make(f);
      const roots = required(agent["outboundRoots"]);
      const prepare = roots.prepare.bind(roots);
      const reached = deferred();
      const go = deferred();
      vi.spyOn(roots, "prepare").mockImplementationOnce(async (...args) => {
        reached.resolve();
        await go.promise;
        return prepare(...args);
      });
      const receiving = agent.receive(await f.wire());
      await reached.promise;
      const stopping = agent.stop(await instruct(f, "stop", 1));
      await vi.waitFor(() => expect(agent["stopped"]).toBe(true));
      go.resolve();
      expect((await receiving).outbound).toEqual([]);
      expect(await stopping).toMatchObject({ disposition: "local" });
      expect(Object.values(f.store.load().conversations)).toMatchObject([
        { phase: "refused", closedReason: "stopped-by-principal" },
      ]);
      expect(await agent.resume(await instruct(f, "resume", 2))).toMatchObject({
        disposition: "local",
      });
      expect(await agent.recover()).toMatchObject({ outbound: [] });
      expect(f.store.load().outbox).toEqual({});
    });

    it("goes on from the save when what follows it fails", async () => {
      const f = await fixture();
      const agent = await make(f);
      const set = vi.spyOn(f.world, "set").mockImplementationOnce(() => {
        throw new Error("the host's store is away");
      });
      const wire = await f.wire();
      await expect(agent.receive(wire)).rejects.toThrow("the host's store is away");
      set.mockRestore();
      expect(Object.values(f.store.load().conversations)).toMatchObject([{ phase: "invoked" }]);
      const { conversation } = await asked(f, agent, wire);
      expect(agent.conversation(conversation)?.phase).toBe("challenged");
    });

    it("keeps the key that signed the request, also when it changes during the lookup", async () => {
      const f = await fixture();
      const agent = await make(f);
      const roots = required(agent["outboundRoots"]);
      const prepare = roots.prepare.bind(roots);
      vi.spyOn(roots, "prepare").mockImplementationOnce(async (...args) => {
        await f.world.web.publish(WEB.robin, [
          { key: f.world.key("robin"), for: "assertionMethod" },
          { key: f.world.key("new"), for: "authentication" },
        ]);
        f.world.at = later(f.world.at, 120);
        return prepare(...args);
      });
      const result = await agent.receive(await f.wire());
      expect(result.outbound).toEqual([]);
      expect(f.world.settings.continuity).toMatchObject([
        { identifier: WEB.robin, kid: f.world.key("robinAgent").kid },
      ]);
    });

    it("checks the conversation, and the deadline again at the end", async () => {
      const f = await fixture();
      const agent = await f.make({
        gates: {
          actionClaims: [{ action: operation.id, claims: [CLAIM] }],
          conversationCheck: true,
        },
      });
      const { message, conversation, challenge } = await asked(f, agent, await f.wire());
      const item = await statement(f.world, WEB.robin);
      const answer = (number: number, body: Followup) =>
        f.wire([item], undefined, undefined, { number, conversation, challenge, ...body });
      expect(await agent.receive(await answer(2, { inReplyTo: "urn:msg:none" }))).toMatchObject({
        disposition: "rejected",
        reason: "protocol-violation",
      });
      const roots = required(agent["inbound"].roots);
      const admission = roots.admission.bind(roots);
      vi.spyOn(roots, "admission").mockImplementation((answers) => {
        f.world.at = later(message.body.needs.expiresAt, 1);
        return admission(answers);
      });
      expect(await agent.receive(await answer(3, {}))).toMatchObject({
        disposition: "rejected",
        reason: "expired",
      });
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(agent.conversation(conversation)).toMatchObject({ phase: "refused" });
    });

    it("knows the sender until the challenge ends, also when the request itself has expired", async () => {
      const f = await fixture();
      const open = () =>
        f.make({
          limits: { maxClockSkewMs: 1000 },
          gates: { actionClaims: [{ action: operation.id, claims: [CLAIM] }] },
        });
      const agent = await open();
      const { conversation, challenge } = await asked(
        f,
        agent,
        await f.wire([], undefined, undefined, { expiresAt: later(START, 60) }),
      );
      f.world.at = later(START, 280);
      await agent.receive(
        await f.wire([], undefined, undefined, { number: 2, conversation: "urn:conversation:b" }),
      );
      const reopened = await open();
      f.onInvoke.mockReturnValue({ type: "none" });
      const answer = await f.wire([await statement(f.world, WEB.robin)], undefined, undefined, {
        number: 3,
        conversation,
        challenge,
      });
      expect(await reopened.receive(answer)).toMatchObject({ admitted: true });
    });

    const failSave = (f: Fixture) => {
      const save = f.store.save.bind(f.store);
      return vi.spyOn(f.store, "save").mockImplementation((state) => {
        if (Object.values(state.conversations).some(({ phase }) => phase === "refused"))
          throw new Error("the disk is full");
        save(state);
      });
    };
    const closures = (f: Fixture) =>
      f.ledger.entries().filter(({ record }) => record.type === "closed-locally");

    it("uses an answer's nonce with its final refusal, and keeps the nonces it has seen", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { conversation, challenge } = await asked(f, agent, await f.wire());
      const item = await statement(f.world, WEB.robin);
      const answer = (number: number) =>
        f.wire([item], undefined, undefined, { number, conversation, challenge });
      const { policy } = f.world.settings;
      f.world.set({
        policy: { ...policy, blockedKeys: [{ kid: f.world.key("bank").kid, from: START }] },
      });
      expect(await agent.receive(await answer(2))).toMatchObject({
        disposition: "rejected",
        reason: "prohibited",
      });
      expect(closures(f)).toHaveLength(1);
      f.world.set({ policy });
      const reopened = await make(f);
      expect(reopened.conversation(conversation)).toMatchObject({
        phase: "refused",
        closedReason: "prohibited",
      });
      expect(await reopened.receive(await answer(3))).toMatchObject({ reason: "replay-conflict" });
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      ["taken in", true],
      ["asked again", false],
      ["asked about", undefined],
    ] as const)("applies a stop before an answer is %s", async (_, complete) => {
      const f = await fixture();
      const agent = await make(f);
      const { conversation, challenge } = await asked(f, agent, await f.wire());
      if (complete === undefined) {
        f.world.accept(direct);
        f.world.set({ domain: { principalDecides: true } });
      }
      const roots = required(agent["inbound"].roots);
      const reached = deferred();
      const go = deferred();
      const evidence = complete === false ? [] : [await statement(f.world, WEB.robin)];
      const issuer = roots.issuer.bind(roots);
      if (complete === false)
        vi.spyOn(
          agent as never as { checkInboundConfiguration(): Promise<void> },
          "checkInboundConfiguration",
        ).mockImplementationOnce(async () => {
          reached.resolve();
          await go.promise;
        });
      else
        vi.spyOn(roots, "issuer").mockImplementationOnce(async (...args) => {
          reached.resolve();
          await go.promise;
          return issuer(...args);
        });
      const receiving = agent.receive(
        await f.wire(evidence, undefined, undefined, { number: 2, conversation, challenge }),
      );
      await reached.promise;
      const stopping = agent.stop(await instruct(f, "stop", 1));
      await vi.waitFor(() => expect(agent["stopped"]).toBe(true));
      const sent = Object.keys(f.store.load().outbox);
      go.resolve();
      expect(await receiving).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
      expect(await stopping).toMatchObject({ disposition: "local" });
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(Object.keys(f.store.load().outbox)).toEqual(sent);
      expect(f.store.load().trustHolds).toEqual({});
      expect(agent.conversation(conversation)).toMatchObject({
        phase: "refused",
        closedReason: "stopped-by-principal",
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "a refused release",
      "an expiry",
      "a stop",
    ] as const)("shows the end of an exchange only once it is saved: %s", async (cause) => {
      const f = await fixture();
      const agent = await make(f);
      const wire = await f.wire();
      cut(agent, "lookup-failed");
      const conversation = required((await agent.receive(wire)).conversation);
      cut(agent, "prohibited");
      if (cause === "an expiry") f.world.at = later(START, 301);
      const stop = await instruct(f, "stop", 1);
      const end = (): Promise<unknown> => (cause === "a stop" ? agent.stop(stop) : agent.recover());
      const failing = failSave(f);
      await expect(end()).rejects.toThrow("the disk is full");
      expect(agent.conversation(conversation)?.phase).toBe("invoked");
      expect(f.store.load().conversations[conversation]?.phase).toBe("invoked");
      failing.mockRestore();
      await end();
      const closed = { phase: "refused" };
      expect(agent.conversation(conversation)).toMatchObject(closed);
      expect((await make(f)).conversation(conversation)).toMatchObject(closed);
      expect(closures(f)).toHaveLength(1);
    });

    it("asks about an answer only when it fits, and until its challenge ends", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { message, conversation, challenge } = await asked(f, agent, await f.wire());
      f.world.accept(direct);
      f.world.set({ domain: { principalDecides: true } });
      const item = await statement(f.world, WEB.robin);
      const answer = (number: number, nonce = challenge.nonce) =>
        f.wire([item], undefined, undefined, {
          number,
          conversation,
          challenge: { ...challenge, nonce },
        });
      expect(await agent.receive(await answer(2, "urn:nonce:other"))).toMatchObject({
        disposition: "rejected",
        reason: "protocol-violation",
      });
      expect(agent.pendingTrustRequests()).toEqual({});
      expect(await agent.receive(await answer(3))).toMatchObject({
        disposition: "pending-approval",
      });
      const [id, hold] = required(Object.entries(agent.pendingTrustRequests())[0]);
      expect(hold.expiresAt).toBe(message.body.needs.expiresAt);
      f.world.at = later(START, 301);
      const yes = await signApproval(f.receiver.ownerKey, {
        type: "OwnerApproval",
        id: "urn:approval:late",
        issuer: principal.party,
        actor: principal.actor,
        conversation,
        actionDigest: hold.digest,
        decision: "approve",
        issuedAt: f.world.at,
        validUntil: later(f.world.at, 300),
      });
      expect(await agent.submitTrustDecision(id, yes)).toMatchObject({ disposition: "rejected" });
      expect((await agent.recover()).outbound).toEqual([]);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(f.store.load().trustHolds).toEqual({});
      expect(agent.conversation(conversation)).toMatchObject({ closedReason: "expired" });
    });

    it.each([
      "expiry",
      "a later challenge",
      "a stop and a resume",
    ] as const)("gives a saved challenge only while it is open: %s", async (change) => {
      const f = await fixture();
      const open = () =>
        f.make({
          trackHandOff: true,
          gates: { actionClaims: [{ action: operation.id, claims: [CLAIM] }] },
        });
      const agent = await open();
      const wire = await f.wire();
      const { message, conversation, challenge } = await asked(f, agent, wire);
      let later2: string | undefined;
      if (change === "expiry") f.world.at = later(START, 301);
      else if (change === "a later challenge")
        later2 = (
          await asked(
            f,
            agent,
            await f.wire([], undefined, undefined, { number: 2, conversation, challenge }),
          )
        ).message.id;
      else {
        await agent.stop(await instruct(f, "stop", 1));
        await agent.resume(await instruct(f, "resume", 2));
      }
      const reopened = await open();
      const again = await reopened.receive(wire);
      expect(again.outbound).toEqual([]);
      const recovered = await reopened.recover();
      expect(recovered.outbound.map(({ id }) => id)).toEqual(later2 ? [later2] : []);
      const send = vi.fn();
      expect(
        await reopened.transmit(
          { messageId: message.id, binding: "http", externalId: "send:1" } as never,
          { send },
        ),
      ).toMatchObject({ status: "refused" });
      expect(send).not.toHaveBeenCalled();
    });

    it("closes when the peer says that no answer comes", async () => {
      const f = await fixture();
      const agent = await make(f);
      const { message, conversation, challenge } = await asked(f, agent, await f.wire());
      const notice = async (
        number: number,
        ref: string,
        key: "robinAgent" | "bankAgent" = "robinAgent",
        party: string = WEB.robin,
      ) => ({
        format: "awp-jws-compact/0.1",
        jws: await signCompact(f.world.key(key), TYP.message, {
          ...f.message(number),
          conversation,
          kind: "refuse",
          inReplyTo: ref,
          from: { actor: party, onBehalfOf: party },
          createdAt: START,
          expiresAt: later(START, 3600),
          body: { ref, reason: "not-authorised" },
        }),
      });
      await f.world.web.publish(WEB.bank, [
        { key: f.world.key("bank"), for: "assertionMethod" },
        { key: f.world.key("bankAgent"), for: "authentication" },
      ]);
      for (const wrong of [
        await notice(2, "urn:msg:none"),
        await notice(3, message.id, "bankAgent", WEB.bank),
      ])
        expect(await agent.receive(wrong)).toMatchObject({ disposition: "rejected" });
      expect(agent.conversation(conversation)?.phase).toBe("challenged");
      const right = await notice(4, message.id);
      expect(await agent.receive(right)).toMatchObject({
        disposition: "accepted",
        phase: "refused",
        outbound: [],
      });
      const reopened = await make(f);
      expect(reopened.conversation(conversation)).toMatchObject({ phase: "refused" });
      expect(await reopened.receive(right)).toMatchObject({ disposition: "duplicate" });
      const late = await f.wire([await statement(f.world, WEB.robin)], undefined, undefined, {
        number: 5,
        conversation,
        challenge,
      });
      expect((await reopened.receive(late)).admitted).toBeFalsy();
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      false,
      true,
    ])("makes room in what is kept, with a send under way: %s", async (sending) => {
      const f = await fixture();
      const agent = await f.make({
        trackHandOff: true,
        limits: { maxClockSkewMs: 1000 },
        retention: { maxRetainedConversations: 1 },
        gates: { actionClaims: [{ action: operation.id, claims: [CLAIM] }] },
      });
      const open = async (number: number) =>
        agent.receive(
          await f.wire([], undefined, undefined, {
            number,
            conversation: `urn:conversation:${number}`,
            expiresAt: later(f.world.at, 60),
          }),
        );
      const first = await open(1);
      expect(first).toMatchObject({ disposition: "accepted" });
      if (sending) {
        const messageId = required(first.outbound[0]).id;
        const at = f.world.at;
        agent["state"].transmissions[messageId] = {
          messageId,
          binding: "http",
          status: "uncertain",
          updatedAt: at,
        } as never;
      }
      expect(await open(2)).toMatchObject({ reason: "capacity" });
      f.world.at = later(START, 400);
      expect(await open(3)).toMatchObject(
        sending ? { reason: "capacity" } : { disposition: "accepted" },
      );
      expect(Object.keys(f.store.load().conversations)).toEqual([
        sending ? "urn:conversation:1" : "urn:conversation:3",
      ]);
    });

    it("ends a request whose challenge would need the principal's approval", async () => {
      const f = await fixture(false, 16, undefined, false, false, true);
      const before = await f.make({ gates: { purposes: {} } });
      f.onInvoke.mockReturnValue({ type: "none" });
      const known = await f.wire([await statement(f.world)], undefined, undefined, {
        number: 9,
        conversation: "urn:conversation:known",
      });
      expect(await before.receive(known)).toMatchObject({ admitted: true });
      const agent = await f.make({
        gates: { purposes: {}, actionClaims: [{ action: operation.id, claims: [CLAIM] }] },
      });
      const wire = await f.wire();
      const result = await agent.receive(wire);
      expect(result).toMatchObject({
        disposition: "rejected",
        reason: "context-not-clear",
        outbound: [],
      });
      expect(agent.pendingApprovals()).toEqual([]);
      const reopened = await f.make();
      expect(reopened.conversation(required(result.conversation))?.phase).toBe("refused");
      expect(await reopened.receive(wire)).toMatchObject({
        disposition: "duplicate",
        outbound: [],
      });
      const asked = [...f.trace.events(), ...f.ledger.entries().map(({ record }) => record)].filter(
        (row) => "outcome" in row && row.outcome === "ask-principal",
      );
      expect(asked).toEqual([]);
      expect(f.trace.events().some(({ verdict }) => verdict === "ask-principal")).toBe(false);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("makes room by closing the exchanges whose challenge has expired", async () => {
      const f = await fixture();
      const limited = (maxOpenConversations: number) =>
        f.make({
          limits: { maxOpenConversations },
          gates: { actionClaims: [{ action: operation.id, claims: [CLAIM] }] },
        });
      let agent = await limited(2);
      const open = async (number: number) =>
        agent.receive(
          await f.wire([], undefined, undefined, {
            number,
            conversation: `urn:conversation:${number}`,
          }),
        );
      await open(1);
      f.world.at = later(START, 200);
      expect(await open(2)).toMatchObject({ disposition: "accepted" });
      expect(await open(3)).toMatchObject({ reason: "capacity" });
      f.world.at = later(START, 301);
      expect(await open(4)).toMatchObject({ disposition: "accepted" });
      const closed = { phase: "refused", closedReason: "expired" };
      expect(f.store.load().conversations["urn:conversation:1"]).toMatchObject(closed);
      f.world.at = later(START, 502);
      agent = await limited(1);
      expect(await open(5)).toMatchObject({ reason: "capacity" });
      expect(f.store.load().conversations["urn:conversation:2"]).toMatchObject(closed);
      expect(f.store.load().conversations["urn:conversation:4"]).toMatchObject({
        phase: "challenged",
      });
    });
  });

  it("redelivers a saved reply under its narrower recipient scope", async () => {
    const f = await fixture();
    const narrow = { ...direct, claimTypes: ["lender.balance"] };
    f.world.accept(root, direct, narrow);
    f.world.set({ domain: { principalDecides: true } });
    const wire = await f.wire([await statement(f.world)]);
    const first = await f.runtime.receive(wire);
    expect(first).toMatchObject({ admitted: true });
    expect(first.outbound).toHaveLength(1);

    f.world.accept(root, narrow);
    const before = f.trace.events().length;
    expect((await f.runtime.receive(wire)).outbound).toEqual(first.outbound);
    expect(f.trace.events().slice(before)).toContainEqual(
      expect.objectContaining({ part: "outbound-gate", check: "recipient", verdict: "pass" }),
    );

    f.world.accept(root);
    const stopped = f.trace.events().length;
    expect(await f.runtime.receive(wire)).toMatchObject({ reason: "source-unknown", outbound: [] });
    expect(f.trace.events().slice(stopped)).toContainEqual(
      expect.objectContaining({ part: "outbound-gate", outcome: "stop", reason: "source-unknown" }),
    );
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it("ends a saved issuer path when the register publishes only a blocked key", async () => {
    const f = await fixture();
    const w = f.world;
    w.accept({ ...root, root: WEB.register, kind: "register" }, direct);
    w.set({
      policy: { ...w.settings.policy, blockedKeys: [{ kid: w.key("new").kid, from: START }] },
    });
    expect((await f.runtime.receive(await f.wire([await statement(w)]))).admitted).toBe(true);
    const fact = required([...f.runtime["gateMemory"].facts.values()][0]);
    const roots = required(f.runtime["inbound"].roots);
    expect(roots.current(required(fact.issuerAnswer)).verdict).toBe("pass");
    await w.web.publish(WEB.register, [{ key: w.key("new"), for: "assertionMethod" }]);
    expect(await f.start()).toMatchObject({ reason: "prohibited", outbound: [] });
    expect(roots.current(required(fact.issuerAnswer)).ended).toBe("method-changed");
    await w.web.publish(WEB.register, [{ key: w.key("register"), for: "assertionMethod" }]);
    const reopened = await f.make();
    const saved = required(reopened["gateMemory"].facts.get(fact.id));
    expect(required(reopened["outboundRoots"]).factRefusal(saved, PURPOSE)).toMatchObject({
      reason: "lookup-failed",
      path: { ended: "method-changed" },
    });
  });

  it("saves a path end without saving an opening whose ledger append failed", async () => {
    const f = await fixture();
    const w = f.world;
    w.accept({ ...direct, root: WEB.bank }, direct);
    expect((await f.runtime.receive(await f.wire([await statement(w)]))).admitted).toBe(true);
    const input = {
      conversation: "urn:conversation:retry-start",
      peer: bank,
      operation,
      input: {},
      basis: { kind: "public" },
      purpose: PURPOSE,
      models: [],
      configuration: CONFIG_ED25519,
      discover: true,
    };
    await w.web.publish(WEB.bank, [{ key: w.key("new"), for: "assertionMethod" }]);
    const append = f.ledger.append.bind(f.ledger);
    const failed = vi.spyOn(f.ledger, "append").mockImplementation((record, at, seal) => {
      if (record.type === "message-out") throw new Error("ledger append failed");
      return append(record, at, seal);
    });
    await expect(f.runtime.startInvocation(input)).rejects.toThrow("ledger append failed");
    failed.mockRestore();
    expect(f.runtime["state"].conversations[input.conversation]).toBeDefined();
    expect(f.store.load().conversations[input.conversation]).toBeUndefined();
    const reopened = await f.make();
    expect([...reopened["gateMemory"].facts.values()][0]?.issuerPathEnd).toBe("method-changed");
    expect((await reopened.startInvocation(input)).outbound).toHaveLength(1);
  });

  it("saves a reply before its trace, and leaves the host's keys alone after a close from there", async () => {
    const f = await fixture();
    f.onInvoke.mockReturnValueOnce({ type: "deliver", output: {} });
    let atGo: ReturnType<typeof f.store.load> | undefined;
    let continuity: unknown;
    const events = f.trace.events.bind(f.trace);
    const sink = f.trace.sink("receiver");
    const emit = sink.emit.bind(sink);
    vi.spyOn(f.trace, "sink").mockReturnValue(
      Object.assign(Object.create(sink), {
        emit: (...event: Parameters<typeof emit>) => {
          emit(...event);
          const [row] = event;
          if (atGo || row.part !== "outbound-gate" || row.kind !== "decision") return;
          atGo = f.store.load();
          continuity = f.world.settings.continuity;
          runtime.close();
        },
      }),
    );
    const runtime = await f.make();
    const wire = await f.wire();
    await expect(runtime.receive(wire)).rejects.toThrow("runtime is closed");
    expect(events().findLast((e) => e.part === "outbound-gate" && e.outcome)?.outcome).toBe("go");
    const reply = required(Object.keys(required(atGo).outbox)[0]);
    expect(Object.values(required(atGo).seen).flatMap(({ responses }) => responses)).toEqual([
      reply,
    ]);
    expect(f.world.settings.continuity).toEqual(continuity);
    vi.restoreAllMocks();
    // The next owner has the reply that the record says may go.
    const next = await f.make();
    expect((await next.receive(wire)).outbound.map(({ id }) => id)).toEqual([reply]);
  });

  it("sends a prose reply to a request that trust roots admitted", async () => {
    const f = await fixture(false, 16, undefined, false, false, true);
    f.onInvoke.mockReturnValueOnce({ type: "none" });
    const incoming = await f.runtime.receive(await f.wire());
    expect(incoming).toMatchObject({ admitted: true });
    const text = "Thank you. We have your registration.";
    const id = required(incoming.messageId);
    const reply = () => ({
      kind: "reply" as const,
      inReplyTo: id,
      digest: required(incoming.messageDigest),
      text,
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: WEB.robin,
        purpose: PURPOSE,
        conversation: required(incoming.conversation),
        parameters: { inReplyTo: id, contentDigest: digestContent(text) },
      },
    });
    // A reply that names another request than the admitted one stays refused.
    expect(
      await f.runtime.sendMessage(required(incoming.conversation), {
        ...reply(),
        digest: digestContent("another request"),
      }),
    ).toMatchObject({ reason: "protocol-violation", outbound: [] });
    // The principal sees the exact text first, as without trust roots.
    expect(await f.runtime.sendMessage(required(incoming.conversation), reply())).toMatchObject({
      disposition: "pending-approval",
      reason: "context-not-clear",
    });
    const sent = await f.approve(f.runtime, "approve", required(incoming.conversation));
    expect(sent.outbound, JSON.stringify([sent.reason, sent.detail])).toMatchObject([
      { kind: "deliver", message: { inReplyTo: id, content: [{ bytes: text }] } },
    ]);
  });

  it("drops an approval still looking up its recipient when the runtime closes", async () => {
    const f = await fixture(true);
    const w = f.world;
    w.accept({ ...direct, root: WEB.bank }, direct);
    const dir = mkdtempSync(join(tmpdir(), "roots-close-"));
    const path = join(dir, "state");
    try {
      const store = new FileStateStore(path);
      const ledger = new MemoryLedger();
      const runtime = await f.make({ store, ledger });
      expect((await runtime.receive(await f.wire([await statement(w)]))).admitted).toBe(true);
      const input = {
        peer: bank,
        operation,
        input: {},
        basis: { kind: "public" },
        purpose: PURPOSE,
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      };
      const opened = await runtime.startInvocation(input);
      expect(opened.pendingApproval).toBeDefined();
      const conversation = required(opened.conversation);
      const saved = store.load();
      const head = ledger.head();
      const before = f.trace.events().length;
      const continuity = w.settings.continuity;
      await w.web.publish(WEB.bank, [{ key: w.key("new"), for: "assertionMethod" }]);
      const lookup = w.web.begin(WEB.bank);
      const read = deferred();
      const resume = deferred();
      vi.spyOn(w.web, "begin").mockReturnValueOnce({
        ...lookup,
        async document(address) {
          const result = await lookup.document(address);
          if (address === "https://northbank.example/") {
            read.resolve();
            await resume.promise;
          }
          return result;
        },
      });
      const pending = f.approve(runtime, "approve", conversation);
      await read.promise;
      const requests = w.web.requests.length;
      runtime.close();
      resume.resolve();
      await expect(pending).rejects.toThrow("closed");
      expect(w.web.requests).toHaveLength(requests);
      expect(
        f.trace
          .events()
          .slice(before)
          .some(({ kind }) => kind === "message-out"),
      ).toBe(false);
      expect(w.settings.continuity).toEqual(continuity);
      expect(ledger.head()).toEqual(head);
      const reopenedStore = new FileStateStore(path);
      try {
        expect(reopenedStore.load()).toEqual(saved);
        const reopened = await f.make({ store: reopenedStore, ledger });
        const fact = required(reopened["gateMemory"].facts.get("urn:claim:registration"));
        const answer = required(fact.issuerAnswer);
        expect(fact.issuerPathEnd).toBeUndefined();
        expect((await f.approve(reopened, "approve", conversation)).outbound).toHaveLength(1);
        expect(required(reopened["inbound"].roots).current(answer).ended).toBe("method-changed");
        expect(Object.values(reopenedStore.load().contextItems).flat()).toContainEqual(
          expect.objectContaining({ id: fact.id, issuerPathEnd: "method-changed" }),
        );
        reopened.close();
      } finally {
        reopenedStore.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    "source-unknown",
    "approval-mismatch",
  ])("saves the issuer end on effect approval: %s", async (reason) => {
    const f = await fixture(true);
    const w = f.world;
    w.accept({ ...direct, root: WEB.bank }, direct);
    const execute = vi.fn();
    const adapter = { id: "urn:adapter:catalogue", execute, reconcile: vi.fn() };
    const agent = await f.make({ effects: [adapter] });
    const id = "urn:task:effect";
    const task = await agent.runTask({
      taskId: id,
      kind: "catalogue",
      plan: {
        key: id,
        adapter: adapter.id,
        activityType: "catalogue",
        params: {},
        intent: {
          action: "use",
          target: operation.id,
          operation: operation.id,
          purpose: PURPOSE,
          recipient: WEB.bank,
          conversation: id,
          parameters: {},
        },
      },
    });
    expect(task.pendingApproval).toBeDefined();
    const item = await statement(w);
    expect((await agent.receive(await f.wire([item]))).admitted).toBe(true);
    w.set({
      continuity:
        reason === "approval-mismatch"
          ? []
          : [
              {
                ...w.key("bank"),
                identifier: WEB.bank,
                role: "party",
                lastVerified: START,
              },
            ],
    });
    await w.web.publish(WEB.bank, [{ key: w.key("new"), for: "assertionMethod" }]);
    const before = f.trace.events().length;
    expect(await f.approve(agent)).toMatchObject({ disposition: "rejected", reason, outbound: [] });
    expect(f.trace.events().slice(before)).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        outcome: "stop",
        reason,
      }),
    );
    expect(execute).not.toHaveBeenCalled();
    await w.web.publish(WEB.bank, [{ key: w.key("bank"), for: "assertionMethod" }]);
    const reopened = await f.make();
    expect([...reopened["gateMemory"].facts.values()][0]?.issuerPathEnd).toBe("method-changed");
  });

  it.each([
    "method-changed",
    "route-changed",
  ])("checks the retained identifier on a shared document: %s", async (ended) => {
    const f = await fixture();
    const w = f.world;
    w.accept({ ...direct, root: WEB.bank }, direct);
    const actor = "https://northbank.example/#agent";
    const address = "https://northbank.example/";
    const read = async () => required(await w.web.begin(WEB.sam).document(address)).body;
    const publish = async (changed: boolean) => {
      await w.web.publish(WEB.bank, [
        { key: w.key(changed ? "new" : "bank"), for: "assertionMethod" },
      ]);
      const issuer = await read();
      await w.web.publish(actor, [
        { key: w.key("other"), for: "assertionMethod" },
        { key: w.key("bankAgent"), for: "authentication" },
      ]);
      w.web.serve(address, issuer + "\n" + (await read()).replaceAll("#key-1", "#other"));
    };
    expect((await f.runtime.receive(await f.wire([await statement(w)]))).admitted).toBe(true);
    await publish(ended === "method-changed");
    expect((await f.start({ actor, party: WEB.robin })).outbound).toHaveLength(1);
    expect([...f.runtime["gateMemory"].facts.values()][0]?.issuerPathEnd).toBe(ended);
  });

  it("rechecks the scoped acceptance even with an expired entry for that root first", async () => {
    const f = await fixture();
    f.world.accept({ ...root, purposes: ["urn:other"], expiresAt: START }, root, direct);
    const item = await statement(f.world);
    f.onInvoke.mockImplementationOnce((ctx) => ({
      type: "deliver",
      output: {},
      evidence: [item],
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    const result = await f.runtime.receive(await f.wire([item]));
    expect(result.outbound).toHaveLength(1);
    expect((await (await f.make()).recover()).outbound).toEqual(result.outbound);
  });

  it.each([
    "sent",
    "refused",
  ])("saves the end observed during a %s transmission", async (status) => {
    const f = await fixture();
    const w = f.world;
    const peer = { actor: WEB.bank, party: WEB.bank };
    w.accept({ ...direct, root: WEB.bank }, direct);
    const publish = (changed: boolean) =>
      w.web.publish(WEB.bank, [
        { key: w.key(changed ? "new" : "bank"), for: "assertionMethod" },
        {
          key: w.key(changed && status === "refused" ? "other" : "bankAgent"),
          for: "authentication",
        },
      ]);
    await publish(false);
    const first = required((await f.start(peer)).outbound[0]);
    const item = await statement(w);
    f.onInvoke.mockImplementationOnce((ctx) => ({
      type: "deliver",
      output: {},
      evidence: [item],
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    const second = required((await f.runtime.receive(await f.wire([item]))).outbound[0]);
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "sent" }));
    const transmit = (agent: typeof f.runtime, entry: typeof first) =>
      agent.transmit(
        {
          messageId: entry.id,
          wireDigest: wireDigest(entry.wire),
          binding: "direct",
          externalId: entry.id,
        },
        { send },
      );
    await publish(true);
    expect(await transmit(f.runtime, first)).toMatchObject({ status });
    await publish(false);
    send.mockClear();
    const reopened = await f.make();
    expect(await transmit(reopened, second)).toMatchObject({
      status: "refused",
      reason: "lookup-failed",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    "root-removed",
    "expired",
    "blocked",
    "method-changed",
    "route-changed",
  ])("shows where a retained issuer path ended at release and dispatch: %s", async (ended) => {
    for (const dispatch of [false, true]) {
      const f = await fixture();
      const w = f.world;
      const item = await statement(w);
      if (ended === "expired") w.accept({ ...root, expiresAt: later(START, 10) }, direct);
      if (ended === "method-changed" || ended === "route-changed")
        w.accept({ ...direct, root: WEB.bank }, direct);
      const end = async () => {
        if (ended === "method-changed" || ended === "route-changed") {
          await w.web.publish(WEB.bank, [
            { key: w.key(ended === "method-changed" ? "new" : "bank"), for: "assertionMethod" },
            { key: w.key("bankAgent"), for: "authentication" },
          ]);
          await f.runtime["inbound"].roots!.issuer(
            w.ask("bank", { role: "issuer", askAgain: true }),
            WEB.bank,
          );
          if (dispatch) expect((await f.runtime.recover()).outbound).toEqual([]);
        }
        if (ended === "root-removed") w.accept(direct);
        if (ended === "expired") w.pass(10);
        if (ended === "blocked")
          w.set({
            policy: {
              ...w.settings.policy,
              blockedKeys: [{ kid: w.key("bank").kid, from: START }],
            },
          });
        w.web.requests.length = 0;
      };
      f.onInvoke.mockImplementationOnce(async (ctx) => {
        if (!dispatch) await end();
        return {
          type: "deliver",
          output: {},
          evidence: [item],
          intent: f.handler.intentForInvoke!(ctx, {}),
        };
      });
      const outcome = await f.runtime.receive(await f.wire([item]));
      expect(f.runtime["gateMemory"].facts.size).toBe(1);
      const reason = ended === "blocked" ? "prohibited" : "lookup-failed";
      let before = 0;
      if (dispatch) {
        const entry = required(outcome.outbound[0]);
        await end();
        before = f.trace.events().length;
        const agent = ended === "method-changed" ? await f.make() : f.runtime;
        const send = vi.fn();
        expect(
          await agent.transmit(
            {
              messageId: entry.id,
              wireDigest: wireDigest(entry.wire),
              binding: "direct",
              externalId: entry.id,
            },
            { send },
          ),
        ).toMatchObject({ status: "refused", reason });
        expect(send).not.toHaveBeenCalled();
      } else expect(outcome).toMatchObject({ admitted: true, outbound: [], reason });
      const saved = [...f.runtime["gateMemory"].facts.values()][0]!.issuerAnswer!.result;
      expect(f.trace.events().slice(before)).toContainEqual(
        expect.objectContaining({
          part: "outbound-gate",
          check: "evidence",
          verdict: ended === "blocked" ? "fail" : "indeterminate",
          reason,
          resolution: expect.objectContaining({
            reason,
            ended,
            attempted: expect.objectContaining({
              identity: {
                ...saved.identity,
                method: expect.objectContaining({
                  kid: saved.identity!.method!.kid,
                  alg: saved.identity!.method!.alg,
                }),
              },
              authority: saved.authority,
              checkedAt: saved.checkedAt,
              expires: saved.expires,
              reuseUntil: saved.reuseUntil,
            }),
            authority: expect.objectContaining({
              question: expect.objectContaining({ party: WEB.bank }),
            }),
          }),
        }),
      );
      expect(w.web.requests.every((r) => r.at.startsWith("https://robin.example/"))).toBe(true);
    }
  });

  it("bounds lookups per send and starts a new budget on the next send", async () => {
    const f = await fixture(false, 1);
    const limited = await fixture(false, 1);
    const item = { role: "credential" as const, format: "jws-compact" as const, value: "unused" };
    expect(
      await limited.runtime.startInvocation({
        peer: bank,
        operation,
        input: {},
        basis: { kind: "public" },
        purpose: PURPOSE,
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
        evidence: [item, item],
      }),
    ).toMatchObject({ reason: "bounds-exceeded", outbound: [] });
    expect(limited.world.web.requests).toEqual([]);
    expect((await f.start()).outbound).toHaveLength(1);
    expect((await f.start(robin)).outbound).toHaveLength(1);
    expect(f.world.web.requests.filter((r) => r.kind === "replies")).toHaveLength(2);
  });

  it("does not send a reply after a key changes during dispatch", async () => {
    const f = await fixture();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("new"), for: "authentication" },
      ]);
      return { type: "deliver", output: {}, intent: f.handler.intentForInvoke!(ctx, {}) };
    });
    expect(await f.runtime.receive(await f.wire())).toMatchObject({
      admitted: true,
      reason: "source-unknown",
      outbound: [],
    });
    f.check("fail", "source-unknown");
  });

  it("rechecks a provider send after the recipient is blocked", async () => {
    const f = await fixture();
    const entry = required((await f.start()).outbound[0]);
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "sent" }));
    const req = {
      messageId: entry.id,
      wireDigest: wireDigest(entry.wire),
      binding: "direct",
      externalId: entry.id,
    };
    f.world.accept();
    expect(await f.runtime.transmit(req, { send })).toMatchObject({ status: "refused" });
    expect(send).not.toHaveBeenCalled();
    f.world.accept(root);
    await f.runtime.transmit(req, { send });
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    "changed",
    "expired",
    "current",
  ])("checks a message-only approval after restart when %s", async (change) => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    f.onInvoke.mockReturnValueOnce({ type: "deliver", output: {}, evidence: [item] });
    const wire = await f.wire([item]);
    const held = await f.runtime.receive(wire);
    expect(held).toMatchObject({ disposition: "pending-approval", reason: "approval-required" });
    const approved = await f.approve();
    expect(approved.outbound).toHaveLength(1);
    const entry = required(approved.outbound[0]);
    expect(entry.kind).toBe("deliver");
    const saved = f.store.load().outbox[entry.id];
    expect(saved?.intent).toBeUndefined();
    expect(saved?.approvedIntent?.recipientKey).toEqual({
      identifier: WEB.robin,
      party: WEB.robin,
      role: "actor",
      kid: f.world.key("robinAgent").kid,
    });
    if (change === "expired") f.world.pass(300);
    if (change === "changed") {
      // A current path can pass independently of the earlier approval.
      const { kid, alg, publicJwk } = f.world.key("new");
      f.world.set({
        continuity: [
          ...f.world.settings.continuity,
          { identifier: WEB.robin, role: "actor", kid, alg, publicJwk, lastVerified: START },
        ],
      });
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("new"), for: "authentication" },
      ]);
    }
    const reopened = await f.make();
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "sent" }));
    const result = await reopened.transmit(
      {
        messageId: entry.id,
        wireDigest: wireDigest(entry.wire),
        binding: "direct",
        externalId: entry.id,
      },
      { send },
    );
    if (change === "changed") expect(result).toMatchObject({ reason: "approval-mismatch" });
    if (change === "current") {
      expect(result.status).toBe("sent");
      expect(send).toHaveBeenCalledOnce();
      return;
    }
    expect(result.status).toBe("refused");
    expect(send).not.toHaveBeenCalled();
    expect((await reopened.recover()).outbound).toEqual([]);
    expect((await reopened.receive(wire)).outbound).toEqual([]);
  });

  async function changeRobin(f: Awaited<ReturnType<typeof fixture>>) {
    const w = f.world;
    w.set({ domain: { principalDecides: true } });
    await w.web.publish(WEB.robin, [
      { key: w.key("robin"), for: "assertionMethod" },
      { key: w.key("new"), for: "authentication" },
    ]);
  }

  function refusedChange(
    f: Awaited<ReturnType<typeof fixture>>,
    identifier: string = WEB.robin,
    before = 0,
  ) {
    const events = f.trace.events().slice(before);
    expect(events.some((e) => e.kind === "ask-principal")).toBe(false);
    expect(f.runtime.pendingApprovals()).toEqual([]);
    expect(events.findLast((e) => e.check === "recipient")?.resolution).toMatchObject({
      verdict: "fail",
      reason: "source-unknown",
      change: {
        identifier,
        found: f.world.key("new").kid,
        known: [
          {
            kid: f.world.key(identifier === WEB.bank ? "bank" : "robinAgent").kid,
            lastVerified: START,
          },
        ],
      },
    });
  }

  it.each([
    true,
    false,
  ])("refuses a changed key on an opening message (discover %s)", async (discover) => {
    const f = await fixture();
    expect((await f.start(robin)).outbound).toHaveLength(1);
    await changeRobin(f);
    expect(await f.start(robin, {}, discover)).toMatchObject({
      disposition: "rejected",
      reason: "source-unknown",
      outbound: [],
    });
    refusedChange(f);
  });

  it.each([true, false])("refuses a changed key on a reply (action %s)", async (action) => {
    const f = await fixture();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      await changeRobin(f);
      return {
        type: "deliver",
        output: {},
        ...(action && { intent: f.handler.intentForInvoke!(ctx, {}) }),
      };
    });
    expect(await f.runtime.receive(await f.wire())).toMatchObject({
      admitted: true,
      reason: "source-unknown",
      outbound: [],
    });
    refusedChange(f);
  });

  it("refuses a resend to a changed key", async () => {
    const f = await fixture();
    const entry = required((await f.start(robin)).outbound[0]);
    await changeRobin(f);
    expect((await f.runtime.recover()).outbound).toEqual([]);
    const send = vi.fn();
    expect(
      await f.runtime.transmit(
        {
          messageId: entry.id,
          wireDigest: wireDigest(entry.wire),
          binding: "direct",
          externalId: entry.id,
        },
        { send },
      ),
    ).toMatchObject({ status: "refused", reason: "source-unknown" });
    expect(send).not.toHaveBeenCalled();
    refusedChange(f);
  });

  it("keeps a changed sender's hold when an answer is submitted", async () => {
    const f = await fixture();
    await f.start(robin);
    await changeRobin(f);
    const next = f.world.key("new");
    expect((await f.start(robin)).outbound).toEqual([]);
    expect(await f.runtime.receive(await f.wire([], next))).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
      outbound: [],
    });
    const [id, hold] = required(Object.entries(f.runtime.pendingTrustRequests())[0]);
    const signed = await signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:changed",
      issuer: principal.party,
      actor: principal.actor,
      conversation: hold.message.conversation,
      actionDigest: hold.digest,
      decision: "approve",
      issuedAt: START,
      validUntil: later(START, 300),
    });
    const agent = await f.make();
    const before = f.world.settings.continuity;
    expect(await agent.submitTrustDecision(id, signed)).toMatchObject({
      disposition: "rejected",
      reason: "unsupported-configuration",
      outbound: [],
    });
    expect(agent.pendingTrustRequests()[id]).toEqual(hold);
    expect((await f.make()).pendingTrustRequests()[id]).toEqual(hold);
    expect(f.store.load().usedApprovals).toEqual({});
    expect(f.world.settings.continuity).toEqual(before);
    expect(f.onInvoke).not.toHaveBeenCalled();
  });

  it("binds the recipient outside application parameters on an ordinary approval", async () => {
    const f = await fixture(true);
    const parameters = { recipientKey: "application key", recipientReview: "application review" };
    f.onInvoke.mockImplementationOnce((ctx) => ({
      type: "deliver",
      output: {},
      intent: { ...required(f.handler.intentForInvoke!(ctx, {})), parameters },
    }));
    const held = await f.runtime.receive(await f.wire());
    expect(held.pendingApproval?.intent).toMatchObject({
      parameters,
      recipientKey: { kid: f.world.key("robinAgent").kid },
    });
    expect(held.pendingApproval?.intent.parameters).toEqual(parameters);
    const entry = required((await f.approve(await f.make())).outbound[0]);
    expect(f.store.load().outbox[entry.id]?.intent).toEqual(held.pendingApproval?.intent);
    const before = f.trace.events().length;
    await changeRobin(f);
    const send = vi.fn();
    const agent = await f.make();
    expect(
      await agent.transmit(
        {
          messageId: entry.id,
          wireDigest: wireDigest(entry.wire),
          binding: "direct",
          externalId: entry.id,
        },
        { send },
      ),
    ).toMatchObject({ status: "refused", reason: "source-unknown" });
    expect(send).not.toHaveBeenCalled();
    refusedChange({ ...f, runtime: agent }, WEB.robin, before);
  });

  it.each([
    "bounded",
    "blocked",
    "changed",
  ])("checks a %s task effect for the party before the adapter sees anything", async (mode) => {
    const f = await fixture(false, 16, undefined, true);
    const execute = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
    const adapter = { id: "urn:adapter:catalogue", execute, reconcile: vi.fn() };
    const runtime = await f.make({ effects: [adapter] });
    const params = { amount: 1, currency: "GBP" };
    const task = (id: string) =>
      runtime.runTask({
        taskId: id,
        kind: "catalogue",
        plan: {
          key: id,
          adapter: adapter.id,
          activityType: "catalogue",
          params,
          intent: {
            action: "use",
            target: operation.id,
            operation: operation.id,
            purpose: PURPOSE,
            recipient: WEB.bank,
            conversation: id,
            parameters: params,
          },
        },
      });
    if (mode === "blocked") {
      f.world.set({
        policy: {
          ...f.world.settings.policy,
          blockedKeys: [{ kid: f.world.key("bank").kid, from: START }],
        },
      });
      await task("urn:task:blocked");
      expect(execute).not.toHaveBeenCalled();
      f.check("fail", "prohibited");
      expect(
        f.trace.events().find((e) => e.check === "recipient" && e.reason === "prohibited")
          ?.resolution,
      ).toMatchObject({
        identity: { path: expect.arrayContaining([expect.objectContaining({ says: "blocked" })]) },
      });
      return;
    }
    await task("urn:task:one");
    expect(execute).toHaveBeenCalledOnce();
    expect(f.trace.events().find((e) => e.check === "recipient")?.resolution).toMatchObject({
      identity: { method: { identifier: WEB.bank, role: "party", kid: f.world.key("bank").kid } },
    });
    if (mode === "changed") {
      f.world.set({ domain: { principalDecides: true } });
      f.world.accept({ ...direct, root: WEB.bank });
      await f.world.web.publish(WEB.bank, [{ key: f.world.key("new"), for: "assertionMethod" }]);
    } else f.world.accept();
    await task("urn:task:two");
    expect(execute).toHaveBeenCalledOnce();
    f.check("fail", "source-unknown");
    if (mode === "changed") refusedChange(f, WEB.bank);
  });

  it("sends only a plain refusal to a verified sender", async () => {
    const f = await fixture();
    f.onInvoke.mockReturnValueOnce({ type: "refuse", reason: "not-authorised", detail: "private" });
    const result = await f.runtime.receive(await f.wire());
    expect(result.outbound).toHaveLength(1);
    expect(result.outbound[0]?.message.body).toEqual({
      ref: f.message(1).id,
      reason: "not-authorised",
    });
    expect(result.outbound[0]?.message.evidence).toBeUndefined();
    f.check("pass");
  });

  it("leaves the old configuration on the pinned path", async () => {
    const f = await controlsFixture();
    const runtime = await f.make({ newId: idSource("legacy")("receiver") });
    expect((await f.start(runtime)).outbound).toHaveLength(1);
    expect(f.store.load().rootEvidence).toBeUndefined();
    expect(
      f.trace
        .events()
        .filter((e) => e.check === "recipient")
        .every((e) => !e.resolution?.identity),
    ).toBe(true);
  });
});
