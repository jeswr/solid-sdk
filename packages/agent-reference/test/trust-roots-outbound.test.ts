// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { types } from "util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { derivedUrn, digestContent, digestOf } from "../src/core/canonical.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { mandateOf, permit } from "../src/fixtures/credentials.js";
import type { GateContext } from "../src/gates/common.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction, TYP } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { idSource } from "../src/reference/keys.js";
import { RejectError } from "../src/runtime/agent.js";
import type { HandlerContext, HandlerReply, OperationHandler } from "../src/runtime/operations.js";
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
import { FileLedger, MemoryLedger } from "../src/store/ledger.js";
import { FileStateStore, normaliseState } from "../src/store/state.js";
import { deferred } from "./helpers/deferred.js";
import {
  controlsFixture,
  operation,
  pausePoint,
  principal,
  required,
} from "./helpers/runtime-controls.js";

const root = acceptedRoot({ actions: [operation.id] });
const direct = robinRoot({ actions: [operation.id] });
const bank = { actor: WEB.bankAgent, party: WEB.bank };
type Peer = { actor: string; party: string };
const robin: Peer = { actor: WEB.robin, party: WEB.robin };
/** The bank itself, whom the register vouches for. */
const itself: Peer = { actor: WEB.bank, party: WEB.bank };

// What an agent saves is also written and read as the file store does.
beforeAll(() => vi.stubEnv("AWP_STORE_RDF", "1"));
afterAll(() => vi.unstubAllEnvs());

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
  const make = (
    extra: Parameters<typeof f.make>[0] = {},
    gates: Pick<GateContext, "actionClaims" | "vocabulary"> = {},
    handler: Partial<OperationHandler> = {},
  ) =>
    f.make({
      mandateJws: receiver.mandateJws,
      ...extra,
      handlers: [
        {
          ...f.handler,
          onInvoke,
          ...handler,
          ...(handler.requiresRepresentation && {
            description: { ...f.handler.description, access: "represented" as const },
          }),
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
        ...gates,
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
    from = robin,
    { number = 1, ...body }: { number?: number; basis?: object } = {},
  ) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(signer, TYP.message, {
      ...f.message(number),
      from: { actor: from.actor, onBehalfOf: from.party },
      createdAt: START,
      expiresAt: later(START, 3600),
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

  const statement = async (w: TrustWorld) => ({
    role: "credential" as const,
    format: "jws-compact",
    value: await signCompact(w.key("bank"), TYP.statement, {
      id: "urn:claim:registration",
      issuer: WEB.bank,
      claimType: CLAIM,
      subject: WEB.bank,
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

  it.each([
    "before",
    "after",
    "between",
  ] as const)("sends a prose reply to a request that trust roots admitted: %s a restart", async (when) => {
    const f = await fixture(false, 16, undefined, false, false, true);
    f.onInvoke.mockReturnValueOnce({ type: "none" });
    const incoming = await f.runtime.receive(await f.wire());
    expect(incoming).toMatchObject({ admitted: true });
    const requests = f.world.web.requests.length;
    const runtime = when === "after" ? await f.make() : f.runtime;
    expect(f.world.web.requests).toHaveLength(requests);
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
      await runtime.sendMessage(required(incoming.conversation), {
        ...reply(),
        digest: digestContent("another request"),
      }),
    ).toMatchObject({ reason: "protocol-violation", outbound: [] });
    // The principal sees the exact text first, as without trust roots.
    expect(await runtime.sendMessage(required(incoming.conversation), reply())).toMatchObject({
      disposition: "pending-approval",
      reason: "context-not-clear",
    });
    const owner = when === "between" ? await f.make() : runtime;
    const sent = await f.approve(owner, "approve", required(incoming.conversation));
    expect(sent.outbound, JSON.stringify([sent.reason, sent.detail])).toMatchObject([
      { kind: "deliver", message: { inReplyTo: id, content: [{ bytes: text }] } },
    ]);
  });

  it.each([
    "erased",
    "changed",
  ])("sends no prose reply after a restart when the saved proof was %s", async (what) => {
    const f = await fixture(false, 16, undefined, false, false, true);
    f.onInvoke.mockReturnValueOnce({ type: "none" });
    const incoming = await f.runtime.receive(await f.wire());
    const id = required(incoming.messageId);
    const conversation = required(incoming.conversation);
    const saved = f.store.load();
    const record = required(saved.recordMessages[id]);
    if (what === "erased") delete record.jws;
    else record.digest = digestContent("another request");
    f.store.save(saved);
    const runtime = await f.make();
    const text = "Thank you.";
    expect(
      await runtime.sendMessage(conversation, {
        kind: "reply",
        inReplyTo: id,
        digest: required(incoming.messageDigest),
        text,
        intent: {
          action: "use",
          operation: operation.id,
          target: operation.id,
          recipient: WEB.robin,
          purpose: PURPOSE,
          conversation,
          parameters: { inReplyTo: id, contentDigest: digestContent(text) },
        },
      }),
    ).toMatchObject({ reason: "protocol-violation", outbound: [] });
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

  const instruct = (
    f: Pick<Awaited<ReturnType<typeof fixture>>, "receiver" | "world">,
    action: "stop" | "resume",
    sequence: number,
  ) =>
    signPrincipalInstruction(f.receiver.ownerKey, {
      type: "PrincipalInstruction",
      action,
      sequence,
      issuer: principal.party,
      actor: principal.actor,
      issuedAt: f.world.at,
      validUntil: later(f.world.at, 300),
    });

  describe("the principal's answer about a sender's changed key", () => {
    type Fixture = Awaited<ReturnType<typeof fixture>>;

    /** Robin was verified once. Then a new key signs a message, and the principal is asked. */
    async function held(
      peer = robin,
      gates: Parameters<Fixture["make"]>[1] = {},
      handler: Partial<OperationHandler> = {},
      withMandate = true,
    ) {
      const f = await fixture();
      const publish = (key: "bankAgent" | "new") =>
        f.world.web.publish(peer.actor, [
          ...(peer === itself
            ? [{ key: f.world.key("bank"), for: "assertionMethod" as const }]
            : []),
          { key: f.world.key(key), for: "authentication" },
        ]);
      if (peer !== robin) await publish("bankAgent");
      await f.start(peer);
      await (peer !== robin ? publish("new") : changeRobin(f));
      f.world.set({ domain: { principalDecides: true } });
      const represented = peer.actor !== peer.party;
      if (represented)
        f.world.accept(root, direct, robinRoot({ root: WEB.bank, actions: [operation.id] }));
      const mandate = async () => ({
        role: "representation",
        format: "jws-compact",
        value: await signCompact(f.world.key("bank"), TYP.representation, {
          type: "RepresentationStatement",
          id: "urn:representation:bank",
          party: peer.party,
          actor: peer.actor,
          actorKid: f.world.key("new").kid,
          operations: [operation.id],
          issuedAt: START,
          validFrom: START,
          validUntil: later(START, 3600),
        }),
      });
      const wire = represented
        ? await f.wire(withMandate ? [await mandate()] : [], f.world.key("new"), peer, {
            basis: { kind: "represented" },
          })
        : await f.wire([], f.world.key("new"), peer);
      const agent = await f.make({}, gates, {
        ...handler,
        ...(represented && { requiresRepresentation: true }),
      });
      const before = f.world.settings.continuity;
      expect(await agent.receive(wire)).toMatchObject({
        disposition: "pending-approval",
        reason: "source-unknown",
      });
      const [id, hold] = required(Object.entries(agent.pendingTrustRequests())[0]);
      const answer = (decision: "approve" | "deny", extra = {}) =>
        signApproval(f.receiver.ownerKey, {
          type: "OwnerApproval",
          id: `urn:approval:${decision}`,
          issuer: principal.party,
          actor: principal.actor,
          conversation: hold.message.conversation,
          actionDigest: hold.digest,
          decision,
          issuedAt: f.world.at,
          validUntil: later(f.world.at, 7200),
          ...extra,
        });
      const rows = (type: string) =>
        f.ledger
          .entries()
          .map(({ record }) => record)
          .filter((row) => row.type === type);
      const decisions = () =>
        rows("gate-decision")
          .filter(({ messageId }) => messageId === hold.message.id)
          .map(({ outcome, reason }) => [outcome, reason]);
      const known = () => f.world.settings.continuity.map(({ kid }) => kid);
      return { ...f, agent, wire, sign: f.wire, before, id, hold, answer, rows, decisions, known };
    }
    const asked = ["ask-principal", "source-unknown"];

    it("admits the held message after a yes, and only then knows the key", async () => {
      const f = await held();
      expect(f.known()).not.toContain(f.world.key("new").kid);
      expect(f.rows("trust-requested")).toMatchObject([
        { requestId: f.id, digest: f.hold.digest, messageId: f.hold.message.id },
      ]);
      const agent = await f.make();
      const yes = await f.answer("approve");
      const result = await agent.submitTrustDecision(f.id, yes);
      expect(result).toMatchObject({ disposition: "accepted", admitted: true });
      expect(result.outbound).toHaveLength(1);
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
      expect(f.known()).toContain(f.world.key("new").kid);
      expect(f.decisions()).toEqual([asked, ["admit", "fit-for-use"]]);
      expect(f.rows("approval")).toMatchObject([
        { id: "urn:approval:approve", decision: "approve", actionDigest: f.hold.digest },
      ]);
      expect(f.rows("approval-refused")).toEqual([]);
      expect(f.store.load()).toMatchObject({
        trustHolds: {},
        usedApprovals: { "urn:approval:approve": true },
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);

      expect(await agent.submitTrustDecision(f.id, yes)).toMatchObject({
        disposition: "rejected",
        reason: "approval-denied",
      });
      expect(await agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
    });

    it("refuses the held message once after a no, and every copy of it", async () => {
      const f = await held();
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("deny"))).toMatchObject({
        disposition: "rejected",
        reason: "approval-denied",
        outbound: [],
      });
      expect(f.decisions()).toEqual([asked, ["refuse", "approval-denied"]]);
      expect(f.rows("approval")).toMatchObject([{ decision: "deny" }]);
      expect(f.world.settings.continuity).toEqual(f.before);
      const agent = await f.make();
      expect(agent.pendingTrustRequests()).toEqual({});
      expect(await agent.receive(f.wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
      expect(agent.pendingTrustRequests()).toEqual({});
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "message",
      "answer",
    ])("ends the question once when a late %s arrives", async (late) => {
      const f = await held();
      f.world.pass(3601);
      if (late === "message") await f.agent.receive(f.wire);
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        disposition: "rejected",
      });
      expect(f.decisions().filter(([, reason]) => reason === "approval-denied")).toEqual([
        ["refuse", "approval-denied"],
      ]);
      expect(f.rows("approval")).toMatchObject([{ decision: "timeout" }]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "expired" }]);
      expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
      expect(f.world.settings.continuity).toEqual(f.before);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("keeps the question and the yes when the sender can't be looked up again", async () => {
      const f = await held();
      f.world.set({ domain: { principalDecides: true, reuseInOutage: true } });
      f.world.web.outage(WEB.robin, "down");
      const yes = await f.answer("approve");
      for (let i = 0; i < 2; i++)
        expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({
          disposition: "rejected",
          reason: "lookup-failed",
          outbound: [],
        });
      expect(f.rows("approval")).toEqual([]);
      expect(f.rows("approval-refused")).toMatchObject([
        { id: "urn:approval:approve", reason: "lookup-failed" },
      ]);
      expect(f.store.load().usedApprovals).toEqual({});
      expect(f.world.settings.continuity).toEqual(f.before);
      expect(f.onInvoke).not.toHaveBeenCalled();
      f.world.web.outage(WEB.robin, undefined);
      expect(await (await f.make()).submitTrustDecision(f.id, yes)).toMatchObject({
        admitted: true,
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("does not remember the key when the message needs more evidence", async () => {
      const f = await held(robin, { actionClaims: [{ action: operation.id, claims: [CLAIM] }] });
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        disposition: "rejected",
        reason: "evidence-missing",
      });
      expect(f.decisions()).toEqual([asked, ["ask-more", "evidence-missing"]]);
      expect(f.known()).not.toContain(f.world.key("new").kid);
      expect(f.rows("approval")).toEqual([]);
      expect(f.rows("approval-refused")).toHaveLength(1);
      expect(f.rows("question-dropped")).toHaveLength(1);
      expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("asks again when the sender's key changed once more", async () => {
      const f = await held();
      f.world.set({
        continuity: f.before.map((key) => ({ ...key, lastVerified: later(START, 1) })),
      });
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        disposition: "pending-approval",
      });
      const hold = required(Object.values(f.agent.pendingTrustRequests())[0]);
      expect(hold.digest).not.toBe(f.hold.digest);
      expect(f.rows("trust-requested")).toHaveLength(2);
      expect(f.rows("question-dropped")).toMatchObject([
        { actionDigest: f.hold.digest, reason: "superseded" },
      ]);
      expect(f.store.load().usedApprovals).toEqual({});
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("does not let the yes explain another change on the same path", async () => {
      const f = await held(itself);
      const other = f.world.key("robin");
      f.world.set({
        continuity: f.before.map((key) =>
          key.role === "actor" ? key : { ...key, kid: other.kid, publicJwk: other.publicJwk },
        ),
      });
      const before = f.known();
      await f.agent.submitTrustDecision(f.id, await f.answer("approve"));
      expect(f.known()).toEqual(before);
      expect(f.store.load().usedApprovals).toEqual({});
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("closes the first question when the sender's key changes to a third one", async () => {
      const f = await held();
      const third = f.world.key("other");
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: third, for: "authentication" },
      ]);
      expect(await f.agent.receive(await f.sign([], third))).toMatchObject({
        disposition: "pending-approval",
      });
      expect(Object.values(f.agent.pendingTrustRequests())).toMatchObject([{ kid: third.kid }]);
      expect(f.rows("question-dropped")).toMatchObject([
        { actionDigest: f.hold.digest, reason: "superseded" },
      ]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("closes the question when the held key is no longer the sender's", async () => {
      const f = await held();
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("other"), for: "authentication" },
      ]);
      const rows = vi.spyOn(f.store, "save");
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        disposition: "rejected",
        outbound: [],
      });
      // The refusal, the unused yes and the end of the question are one write.
      expect(rows).toHaveBeenCalledTimes(1);
      // This delivery was not verified, so the held message is not a retry of it.
      expect(f.store.load().seen).toEqual({});
      expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
      expect(f.rows("approval-refused")).toHaveLength(1);
      expect(f.rows("question-dropped")).toHaveLength(1);
      expect(f.known()).not.toContain(f.world.key("new").kid);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("closes the question when the message itself is refused after a yes", async () => {
      const f = await held(robin, {}, { inputSchema: z.object({ missing: z.string() }) });
      const yes = await f.answer("approve");
      for (let i = 0; i < 2; i++)
        expect((await f.agent.submitTrustDecision(f.id, yes)).disposition).toBe("rejected");
      expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
      expect(f.rows("approval-refused")).toMatchObject([{ reason: "invalid-terms" }]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "invalid-terms" }]);
      expect(f.known()).not.toContain(f.world.key("new").kid);
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
      expect(f.rows("trust-requested")).toHaveLength(1);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "timeout",
      "stop",
    ])("ends a question that an outage left open on a %s", async (end) => {
      const f = await held();
      f.world.set({ domain: { principalDecides: true, reuseInOutage: true } });
      f.world.web.outage(WEB.robin, "down");
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        reason: "lookup-failed",
      });
      f.world.pass(end === "stop" ? 1 : 3601);
      if (end === "stop") await f.agent.stop(await instruct(f, "stop", 1));
      else await f.agent.receive(f.wire);
      expect(f.store.load().trustHolds).toEqual({});
      expect(f.decisions()).toContainEqual([
        "refuse",
        end === "stop" ? "stopped-by-principal" : "approval-denied",
      ]);
      expect(f.rows("question-dropped")).toMatchObject([
        { reason: end === "stop" ? "stopped-by-principal" : "expired" },
      ]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each(["no", "timeout"])("does not evaluate the message again after a %s", async (end) => {
      const f = await held();
      if (end === "no") await f.agent.submitTrustDecision(f.id, await f.answer("deny"));
      else {
        f.world.pass(3601);
        await f.agent.receive(f.wire);
      }
      expect(f.store.load().trustHolds).toEqual({});
      f.world.set({ continuity: [] });
      expect(await (await f.make()).receive(f.wire)).toMatchObject({ outbound: [] });
      expect(Object.values(f.store.load().seen)).toMatchObject([
        { digest: digestOf(f.hold.message), disposition: "rejected" },
      ]);
      expect(f.onInvoke).not.toHaveBeenCalled();
    });

    it("does not take an answer to an earlier opening of the same question", async () => {
      const f = await held();
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      f.world.pass(1);
      await f.agent.resume(await instruct(f, "resume", 2));
      f.world.pass(1);
      // Signed after the stop, for the question that the stop ended.
      const old = await f.answer("approve");
      f.world.pass(1);
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      expect(await f.agent.submitTrustDecision(f.id, old)).toMatchObject({
        disposition: "rejected",
        reason: "approval-denied",
      });
      expect(Object.keys(f.agent.pendingTrustRequests())).toEqual([f.id]);
      expect(f.onInvoke).not.toHaveBeenCalled();
    });

    it("refuses an instruction signed with a key that the principal blocked", async () => {
      const f = await held();
      const stop = await instruct(f, "stop", 1);
      expect(await f.agent.stop(stop)).toMatchObject({ disposition: "local" });
      f.world.set({
        policy: {
          ...f.world.settings.policy,
          blockedKeys: [{ kid: f.receiver.ownerKey.kid, from: START }],
        },
      });
      expect(await f.agent.resume(await instruct(f, "resume", 2))).toMatchObject({
        disposition: "rejected",
        reason: "not-authorised",
      });
      expect(f.agent.principalControl()).toMatchObject({ stopped: true, sequence: 1 });
    });

    it("asks once about a message that arrives twice", async () => {
      const f = await held();
      const events = f.trace.events().length;
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      expect(
        f.trace
          .events()
          .slice(events)
          .map(({ kind }) => kind),
      ).toEqual(["message-in"]);
      expect(f.rows("trust-requested")).toHaveLength(1);
      expect(f.rows("duplicate")).toHaveLength(1);
    });

    it("closes the question when the sender is established without an answer", async () => {
      const f = await held();
      f.world.set({ continuity: [] });
      expect(await f.agent.receive(f.wire)).toMatchObject({ admitted: true });
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "sender-established" }]);
      expect(f.store.load().trustHolds).toEqual({});
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("closes the question when its message is refused with a sender established since", async () => {
      const f = await held(robin, {}, { inputSchema: z.object({ missing: z.string() }) });
      const { continuity } = f.world.settings;
      f.world.set({ continuity: [] });
      expect(await f.agent.receive(f.wire)).toMatchObject({ reason: "invalid-terms" });
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "invalid-terms" }]);
      f.world.set({ continuity });
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
      expect(f.store.load().trustHolds).toEqual({});
    });

    it("records a yes that nothing rested on, in the admission's own write", async () => {
      const f = await held();
      f.world.set({ continuity: [] });
      const saves = vi.spyOn(f.store, "save");
      let atAdmission: unknown[] = [];
      f.onInvoke.mockImplementationOnce(() => {
        atAdmission = f.rows("approval-refused");
        return { type: "deliver", output: { score: 1 } };
      });
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        admitted: true,
      });
      expect(atAdmission).toHaveLength(1);
      expect(f.rows("approval-refused")).toMatchObject([{ reason: "approval-denied" }]);
      expect(f.rows("approval")).toEqual([]);
      expect(f.store.load().usedApprovals).toEqual({});
      expect(saves).toHaveBeenCalled();
    });

    it("doesn't call a yes refused when the handler rejects after the admission", async () => {
      const f = await held();
      f.onInvoke.mockImplementationOnce(() => {
        throw new RejectError("not-authorised", "The handler refuses this.");
      });
      expect((await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).disposition).toBe(
        "rejected",
      );
      expect(f.store.load().usedApprovals).toEqual({ "urn:approval:approve": true });
      expect(f.rows("approval-refused")).toEqual([]);
    });

    it("records one refusal for a yes that an outage and then a stop made useless", async () => {
      const f = await held();
      f.world.web.outage(WEB.robin, "down");
      const yes = await f.answer("approve");
      await f.agent.submitTrustDecision(f.id, yes);
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      for (let i = 0; i < 2; i++) await f.agent.submitTrustDecision(f.id, yes);
      expect(f.rows("approval-refused")).toMatchObject([{ reason: "lookup-failed" }]);
    });

    it("ends a question whose time was over before the stop as a timeout", async () => {
      const f = await held();
      f.world.pass(3601);
      await f.agent.stop(await instruct(f, "stop", 1));
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "expired" }]);
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
    });

    it("keeps the question after a yes when the mandate can't be checked now", async () => {
      const f = await held(bank);
      await f.world.web.publish(WEB.bank, [{ key: f.world.key("other"), for: "assertionMethod" }]);
      const yes = await f.answer("approve");
      const refused = await f.agent.submitTrustDecision(f.id, yes);
      expect(refused).toMatchObject({ disposition: "rejected", outbound: [] });
      expect(refused.reason).toBe("unknown-key");
      expect(Object.keys(f.store.load().trustHolds)).toEqual([f.id]);
      expect(f.store.load().seen).toEqual({});
      await f.world.web.publish(WEB.bank, [{ key: f.world.key("bank"), for: "assertionMethod" }]);
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({ admitted: true });
    });

    it("writes the row about a late yes again when its first write was not saved", async () => {
      const f = await held();
      const directory = mkdtempSync(join(tmpdir(), "agent-late-yes-"));
      try {
        const open = () => new FileLedger(join(directory, "record.jsonl"));
        const first = open();
        for (const { record, at, statement } of f.ledger.entries())
          first.append(record, at, statement);
        expect(first.head()).toEqual(f.ledger.head());
        const agent = await f.make({ ledger: first });
        const yes = await f.answer("approve");
        f.world.pass(1);
        await agent.stop(await instruct(f, "stop", 1));
        const spy = vi.spyOn(f.store, "save").mockImplementation(() => {
          throw new Error("disk full");
        });
        // The row stays in the file when the process ends before it can be taken back.
        const back = vi.spyOn(first, "takeBack").mockImplementation(() => {});
        await expect(agent.submitTrustDecision(f.id, yes)).rejects.toThrow("disk full");
        spy.mockRestore();
        back.mockRestore();
        const refusals = (ledger: FileLedger) =>
          ledger.entries().filter(({ record }) => record.type === "approval-refused");
        expect(refusals(open())).toHaveLength(1);
        const second = open();
        const again = await f.make({ ledger: second });
        for (let i = 0; i < 2; i++) await again.submitTrustDecision(f.id, yes);
        expect(refusals(second)).toHaveLength(1);
        expect(refusals(second)[0]?.seq).toBeLessThanOrEqual(again.recordHead().seq);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });

    it("closes the question after a yes when its message can never come in", async () => {
      const f = await held(bank, {}, {}, false);
      const yes = await f.answer("approve");
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({
        disposition: "rejected",
        reason: "representation-missing",
      });
      expect(f.store.load().trustHolds).toEqual({});
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "representation-missing" }]);
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
    });

    it("replaces a question also when there is no room for another", async () => {
      const f = await held();
      await f.agent.receive(await f.sign([], f.world.key("new"), robin, { number: 2 }));
      expect(Object.keys(f.agent.pendingTrustRequests())).toHaveLength(2);
      const agent = await f.make({ limits: { maxOpenConversations: 1 } });
      const third = f.world.key("other");
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: third, for: "authentication" },
      ]);
      expect(await agent.receive(await f.sign([], third))).toMatchObject({
        disposition: "pending-approval",
      });
      const kids = Object.values(agent.pendingTrustRequests()).map(({ kid }) => kid);
      expect(kids.sort()).toEqual([f.world.key("new").kid, third.kid].sort());
    });

    it("leaves the yes unused when the admission can't be saved", async () => {
      const f = await held();
      const save = f.store.save.bind(f.store);
      const rows = f.ledger.entries().length;
      const spy = vi.spyOn(f.store, "save").mockImplementation((state) => {
        if (Object.keys(state.usedApprovals).length) throw new Error("disk full");
        save(state);
      });
      const yes = await f.answer("approve");
      await expect(f.agent.submitTrustDecision(f.id, yes)).rejects.toThrow("disk full");
      expect(f.ledger.entries()).toHaveLength(rows);
      expect(f.onInvoke).not.toHaveBeenCalled();
      spy.mockRestore();
      const agent = await f.make();
      expect(await agent.submitTrustDecision(f.id, yes)).toMatchObject({ admitted: true });
    });

    it("refuses a yes from a key that the principal blocked", async () => {
      const f = await held();
      f.world.set({
        policy: {
          ...f.world.settings.policy,
          blockedKeys: [{ kid: f.receiver.ownerKey.kid, from: START }],
        },
      });
      expect(await f.agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
        disposition: "rejected",
        reason: "prohibited",
      });
      expect(f.agent.pendingTrustRequests()[f.id]).toEqual(f.hold);
      expect(f.onInvoke).not.toHaveBeenCalled();
    });

    it("obeys a signed stop and a signed resume", async () => {
      const f = await held();
      const yes = await f.answer("approve");
      f.world.pass(1);
      expect(await f.agent.stop(await instruct(f, "stop", 1))).toMatchObject({
        disposition: "local",
      });
      expect(f.agent.pendingTrustRequests()).toEqual({});
      expect(f.decisions()).toEqual([asked, ["refuse", "stopped-by-principal"]]);
      const agent = await f.make();
      expect(agent.principalControl()).toMatchObject({ stopped: true });
      expect((await agent.submitTrustDecision(f.id, yes)).disposition).toBe("rejected");
      f.world.pass(1);
      expect(await agent.resume(await instruct(f, "resume", 2))).toMatchObject({
        disposition: "local",
      });
      expect(agent.principalControl()).toMatchObject({ stopped: false });
      expect((await agent.submitTrustDecision(f.id, yes)).disposition).toBe("rejected");
      expect(f.onInvoke).not.toHaveBeenCalled();
      // Once the agent runs again, the same message brings a new question.
      expect(await agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "nothing else",
      "more evidence",
    ])("lets a stop during the lookup win over the yes, with %s to ask for", async (more) => {
      const claims = more === "more evidence" ? [CLAIM] : [];
      const f = await held(robin, { actionClaims: [{ action: operation.id, claims }] });
      const yes = await f.answer("approve");
      f.world.pass(1);
      const stop = await instruct(f, "stop", 1);
      const begin = f.world.web.begin.bind(f.world.web);
      const lookup = pausePoint();
      vi.spyOn(f.world.web, "begin").mockImplementation((sender) => {
        const made = begin(sender);
        return {
          ...made,
          async document(address) {
            await lookup.here();
            return made.document(address);
          },
        };
      });
      const answered = f.agent.submitTrustDecision(f.id, yes);
      const stopped = await lookup.during(() => f.agent.stop(stop));
      expect(await answered).toMatchObject({
        disposition: "rejected",
        reason: "stopped-by-principal",
      });
      expect(await stopped()).toMatchObject({ disposition: "local" });
      expect(f.store.load()).toMatchObject({ trustHolds: {}, usedApprovals: {} });
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "stopped-by-principal" }]);
      expect(f.known()).not.toContain(f.world.key("new").kid);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });
  });

  describe("a message in an exchange that this agent has", () => {
    /** This agent asked `peer` for something, and `answer` signs what comes back. */
    async function exchange(
      peer: Peer = robin,
      prepare?: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>,
    ) {
      const f = await fixture();
      await prepare?.(f);
      if (peer === itself)
        await f.world.web.publish(WEB.bank, [
          { key: f.world.key("bank"), for: "assertionMethod" },
          { key: f.world.key("bankAgent"), for: "authentication" },
        ]);
      const onDeliver = vi.fn<NonNullable<OperationHandler["onDeliver"]>>(async () => ({
        type: "none",
      }));
      const onClosed = vi.fn();
      const intentForInvoke: OperationHandler["intentForInvoke"] = (ctx, input) => ({
        ...required(f.handler.intentForInvoke?.(ctx, input)),
        recipient: required(ctx.peer.party ?? ctx.peer.actor),
      });
      const agent = await f.make({}, {}, { onDeliver, onClosed, intentForInvoke });
      const [sent] = (
        await agent.startInvocation({
          peer,
          operation,
          input: {},
          basis: { kind: "public" },
          purpose: PURPOSE,
          models: [],
          configuration: CONFIG_ED25519,
          discover: false,
        })
      ).outbound;
      const request = required(sent).message;
      let number = 0;
      const answer = async (
        kind: string,
        { ref = request.id, ...body }: { ref?: string } & Record<string, unknown>,
        {
          key = "robinAgent",
          from = peer,
          ...extra
        }: { key?: Parameters<typeof f.world.key>[0]; from?: Peer; [field: string]: unknown } = {},
      ) => ({
        format: "awp-jws-compact/0.1",
        jws: await signCompact(f.world.key(peer === itself ? "bankAgent" : key), TYP.message, {
          profile: request.profile,
          configuration: request.configuration,
          id: `urn:msg:answer:${++number}`,
          conversation: request.conversation,
          kind,
          from: { actor: from.actor, onBehalfOf: from.party },
          to: { actor: principal.actor, party: principal.party },
          createdAt: f.world.at,
          expiresAt: later(f.world.at, 3600),
          inReplyTo: request.id,
          body: kind === "description" ? body : { ref, ...body },
          evidence: [],
          ...extra,
        }),
      });
      const delivery = (options: Parameters<typeof answer>[2] = {}) =>
        answer(
          "deliver",
          { basis: { kind: "invocation", invocation: request.id }, operation, output: { ok: 1 } },
          options,
        );
      const mandate = async (key: "bank" | "robin") => ({
        role: "representation",
        format: "jws-compact",
        value: await signCompact(f.world.key(key), TYP.representation, {
          type: "RepresentationStatement",
          id: "urn:representation:bank",
          party: WEB.bank,
          actor: WEB.bankAgent,
          actorKid: f.world.key("bankAgent").kid,
          operations: [operation.id],
          issuedAt: START,
          validFrom: START,
          validUntil: later(START, 3600),
        }),
      });
      const phase = () => f.store.load().conversations[request.conversation]?.phase;
      return { ...f, agent, request, answer, mandate, delivery, onDeliver, onClosed, phase };
    }

    it("takes in the delivery that it asked for, once", async () => {
      const f = await exchange();
      const wire = await f.delivery();
      expect(await f.agent.receive(wire)).toMatchObject({
        disposition: "accepted",
        admitted: true,
        kind: "deliver",
      });
      expect(f.onDeliver).toHaveBeenCalledTimes(1);
      expect(f.phase()).toBe("completed");
      const agent = await f.make({}, {}, { onDeliver: f.onDeliver });
      expect(await agent.receive(wire)).toMatchObject({ disposition: "duplicate" });
      expect(f.onDeliver).toHaveBeenCalledTimes(1);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "refuse",
      "unsupported",
      "indeterminate",
    ])("lets the peer end the exchange with %s", async (kind) => {
      const f = await exchange();
      const reason = kind === "unsupported" ? "unsupported-operation" : "not-authorised";
      expect(await f.agent.receive(await f.answer(kind, { reason }))).toMatchObject({
        disposition: "accepted",
        admitted: true,
        outbound: [],
      });
      expect(f.phase()).toBe(kind === "refuse" ? "refused" : kind);
      expect(f.onClosed).toHaveBeenCalledTimes(1);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "deliver",
      "refuse",
    ])("leaves the exchange as it was while a %s can't be checked", async (kind) => {
      const f = await exchange();
      const wire =
        kind === "deliver"
          ? await f.delivery()
          : await f.answer("refuse", { reason: "not-authorised" });
      f.world.web.outage(WEB.robin, "down");
      const { seen, conversations } = f.store.load();
      const agent = await f.make({}, {}, { onDeliver: f.onDeliver });
      expect(await agent.receive(wire)).toMatchObject({
        disposition: "rejected",
        reason: "lookup-failed",
        outbound: [],
      });
      expect(f.store.load()).toMatchObject({ seen, conversations });
      f.world.web.outage(WEB.robin, undefined);
      expect(await agent.receive(wire)).toMatchObject({ admitted: true });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("looks nobody up for a message from anyone but the peer", async () => {
      const f = await exchange();
      const before = f.world.web.requests.length;
      const saved = f.store.load();
      const from = { actor: WEB.bank, party: WEB.bank };
      expect(await f.agent.receive(await f.delivery({ from, key: "bankAgent" }))).toMatchObject({
        disposition: "rejected",
        reason: "unknown-key",
        outbound: [],
      });
      expect(f.world.web.requests).toHaveLength(before);
      expect(f.store.load().conversations).toEqual(saved.conversations);
      expect(f.onDeliver).not.toHaveBeenCalled();
    });

    it("holds a delivery signed with a changed key, and keeps its exchange open", async () => {
      const f = await exchange();
      await changeRobin(f);
      const wire = await f.delivery({ key: "new" });
      expect(await f.agent.receive(wire)).toMatchObject({
        disposition: "pending-approval",
        reason: "source-unknown",
      });
      expect(f.onDeliver).not.toHaveBeenCalled();
      const [id, hold] = required(Object.entries(f.agent.pendingTrustRequests())[0]);
      const yes = await signApproval(f.receiver.ownerKey, {
        type: "OwnerApproval",
        id: "urn:approval:answer",
        issuer: principal.party,
        actor: principal.actor,
        conversation: hold.message.conversation,
        actionDigest: hold.digest,
        decision: "approve",
        issuedAt: f.world.at,
        validUntil: later(f.world.at, 300),
      });
      expect(await f.agent.submitTrustDecision(id, yes)).toMatchObject({ admitted: true });
      expect(f.onDeliver).toHaveBeenCalledTimes(1);
      expect(f.store.load().trustHolds).toEqual({});
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("leaves no trace of a message that doesn't fit the exchange", async () => {
      const f = await exchange();
      const { conversations, seen } = f.store.load();
      const wire = await f.answer("deliver", {
        ref: "urn:msg:nothing",
        basis: { kind: "public" },
        operation,
        output: {},
      });
      expect(await f.agent.receive(wire)).toMatchObject({ disposition: "rejected", outbound: [] });
      expect(f.store.load()).toMatchObject({ conversations, seen });
      expect(await f.agent.receive(await f.delivery())).toMatchObject({ admitted: true });
    });

    it("refuses evidence with a message that only closes", async () => {
      const f = await exchange();
      const evidence = [{ role: "credential", format: "jws-compact", value: "a.b.c" }];
      const before = f.world.web.requests.length;
      expect(
        await f.agent.receive(await f.answer("refuse", { reason: "not-authorised" }, { evidence })),
      ).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
      expect(f.world.web.requests).toHaveLength(before);
      expect(f.phase()).not.toBe("refused");
    });

    it("asks for a mandate when the actor acts for somebody else", async () => {
      const f = await exchange(bank);
      expect(await f.agent.receive(await f.delivery({ key: "bankAgent" }))).toMatchObject({
        disposition: "rejected",
        reason: "representation-missing",
      });
      expect(f.onDeliver).not.toHaveBeenCalled();
      // A notice that only ends the exchange asks for nothing, whatever mandate it shows.
      const evidence = [await f.mandate("robin")];
      expect(
        await f.agent.receive(
          await f.answer("refuse", { reason: "not-authorised" }, { key: "bankAgent", evidence }),
        ),
      ).toMatchObject({ admitted: true });
    });

    it("takes in a delivery under the mandate that it brings, and only under a current one", async () => {
      const f = await exchange(bank);
      f.world.accept(root, direct, robinRoot({ root: WEB.bank, actions: [operation.id] }));
      const wire = async (key: "bank" | "robin") =>
        f.delivery({ key: "bankAgent", evidence: [await f.mandate(key)] });
      expect(await f.agent.receive(await wire("robin"))).toMatchObject({
        disposition: "rejected",
        outbound: [],
      });
      expect(f.onDeliver).not.toHaveBeenCalled();
      expect(await f.agent.receive(await wire("bank"))).toMatchObject({ admitted: true });
      expect(f.onDeliver).toHaveBeenCalledTimes(1);
      expect(f.store.load().rootEvidence?.mandates?.[f.request.conversation]).toBeDefined();
      // The record shows on what each item rested, also the request that went out (TA-13).
      const rows = f.ledger
        .entries()
        .flatMap(({ record }) => (record.type === "path-evidence" ? [record] : []));
      expect(rows.map(({ itemKind }) => itemKind)).toEqual([
        "message-out",
        "message-in",
        "mandate",
      ]);
      expect(rows[0]).toMatchObject({
        item: digestOf(f.request),
        messageId: f.request.id,
        path: { verdict: "pass" },
        replies: expect.any(Array),
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("refuses a delivery whose sender is blocked while it is judged", async () => {
      const f = await exchange();
      const wire = await f.delivery();
      const begin = f.world.web.begin.bind(f.world.web);
      vi.spyOn(f.world.web, "begin").mockImplementation((sender) => {
        const made = begin(sender);
        return {
          ...made,
          async document(address) {
            const read = await made.document(address);
            f.world.set({
              policy: {
                ...f.world.settings.policy,
                blockedKeys: [{ kid: f.world.key("robinAgent").kid, from: START }],
              },
            });
            return read;
          },
        };
      });
      expect(await f.agent.receive(wire)).toMatchObject({ disposition: "rejected", outbound: [] });
      expect(f.onDeliver).not.toHaveBeenCalled();
      expect(f.phase()).not.toBe("completed");
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it.each([
      "the operation",
      "another one",
    ])("goes on when the peer describes %s, and otherwise ends", async (offered) => {
      const f = await exchange();
      const models = [{ id: "urn:model:test", version: "1.0.0" }];
      const start = await f.runtime.startInvocation({
        peer: robin,
        operation,
        input: {},
        basis: { kind: "public" },
        purpose: PURPOSE,
        models,
        configuration: CONFIG_ED25519,
        discover: true,
      });
      const describe = required(start.outbound[0]).message;
      expect(describe.kind).toBe("describe");
      const described = (await (await controlsFixture()).make()).description();
      const operations = described.operations.map((entry) => ({
        ...entry,
        models,
        ...(offered === "another one" && { id: "urn:op:other" }),
      }));
      const wire = await f.answer(
        "description",
        { description: { ...described, operations } },
        { conversation: describe.conversation, inReplyTo: describe.id },
      );
      const result = await (await f.make()).receive(wire);
      expect(result).toMatchObject({ admitted: true });
      const next = offered === "the operation" ? "invoke" : "unsupported";
      expect(result.outbound.map(({ message }) => message.kind)).toEqual([next]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("accepts that the peer can't take part, under a configuration of its own", async () => {
      const f = await exchange();
      const start = await f.start(robin, {}, true);
      const describe = required(start.outbound[0]).message;
      const wire = await f.answer(
        "unsupported",
        { ref: describe.id, reason: "unsupported-configuration" },
        { conversation: describe.conversation, inReplyTo: describe.id },
      );
      expect(await (await f.make()).receive(wire)).toMatchObject({ admitted: true, outbound: [] });
      expect(f.store.load().conversations[describe.conversation]?.phase).toBe("unsupported");
    });

    it("binds an exchange opened with an actor only to the party that its answer proves", async () => {
      const own = (address: string) => robinRoot({ root: address, actions: [operation.id] });
      const f = await exchange({ actor: WEB.bankAgent } as Peer, async ({ world }) => {
        world.accept(root, direct, own(WEB.bank), own(WEB.bankAgent));
        await world.web.publish(WEB.bankAgent, [
          { key: world.key("other"), for: "assertionMethod" },
          { key: world.key("bankAgent"), for: "authentication" },
        ]);
      });
      const peer = () => f.store.load().conversations[f.request.conversation]?.peer;
      expect(peer()).toEqual({ actor: WEB.bankAgent });
      const options = { key: "bankAgent" as const, from: bank };
      expect(await f.agent.receive(await f.delivery(options))).toMatchObject({
        reason: "representation-missing",
      });
      expect(peer()).toEqual({ actor: WEB.bankAgent });
      const evidence = [await f.mandate("bank")];
      expect(await f.agent.receive(await f.delivery({ ...options, evidence }))).toMatchObject({
        admitted: true,
      });
      expect(peer()).toEqual(bank);
    });

    it.each([
      ["a request that was never made", { ref: "urn:msg:nothing" }],
      ["another operation", { operation: { ...operation, id: "urn:op:other" } }],
    ])("looks nobody up for an answer to %s", async (_, change) => {
      const f = await exchange();
      const before = f.world.web.requests.length;
      const wire = await f.answer("deliver", {
        basis: { kind: "invocation", invocation: f.request.id },
        operation,
        output: {},
        ...change,
      });
      expect(await f.agent.receive(wire)).toMatchObject({
        disposition: "rejected",
        reason: "protocol-violation",
        outbound: [],
      });
      expect(f.world.web.requests).toHaveLength(before);
    });

    it.each([
      "stop",
      "close",
    ])("decides about an answer when a %s comes during its lookup", async (act) => {
      const f = await exchange();
      const wire = await f.delivery();
      f.world.pass(1);
      const stop = await instruct(f, "stop", 1);
      const before = f.store.load();
      const begin = f.world.web.begin.bind(f.world.web);
      const lookup = pausePoint();
      vi.spyOn(f.world.web, "begin").mockImplementation((sender) => {
        const made = begin(sender);
        return {
          ...made,
          async document(address) {
            await lookup.here();
            return made.document(address);
          },
        };
      });
      const received = f.agent.receive(wire).catch((error: Error) => error);
      const done = await lookup.during(async () => {
        if (act === "stop") await f.agent.stop(stop);
        else await f.agent.close();
      });
      if (act === "stop") {
        // A stop is about what leaves. What the agent asked for before it can still come in.
        expect(await received).toMatchObject({ admitted: true, outbound: [] });
        await done();
        expect(f.phase()).toBe("completed");
        return;
      }
      expect(await received).not.toMatchObject({ admitted: true });
      expect(f.onDeliver).not.toHaveBeenCalled();
      expect(f.store.load()).toMatchObject({
        conversations: before.conversations,
        seen: before.seen,
      });
    });

    it.each([
      "deliver",
      "refuse",
      "nothing",
      "invoke",
    ])("changes nothing in the state that it began with, for %s", async (kind) => {
      const f = await exchange();
      const wire =
        kind === "deliver"
          ? await f.delivery()
          : kind === "invoke"
            ? await f.wire()
            : await f.answer("refuse", {
                reason: "not-authorised",
                ...(kind === "nothing" && { ref: "urn:msg:nothing" }),
              });
      const freeze = (value: unknown): void => {
        if (!value || typeof value !== "object" || types.isProxy(value)) return;
        if (Object.isFrozen(value)) return;
        Object.freeze(value);
        for (const part of Object.values(value)) freeze(part);
      };
      // The gates' memory writes these tables in place, and only once the whole is saved.
      const {
        contextItems: _items,
        knownIdentifiers: _identifiers,
        statementRefusals: _refusals,
        relianceHolds: _holds,
        relianceBindings: _bindings,
        precedenceHolds: _precedence,
        ...tables
      } = f.agent["state"];
      freeze(tables);
      expect((await f.agent.receive(wire)).admitted).toBe(kind === "nothing" ? undefined : true);
    });

    it("saves nothing of an answer whose write fails", async () => {
      const f = await exchange();
      const wire = await f.delivery();
      const saved = structuredClone(f.store.load());
      const rows = f.ledger.entries().length;
      const save = f.store.save.bind(f.store);
      const spy = vi.spyOn(f.store, "save").mockImplementation((state) => {
        if (state.seen["urn:msg:answer:1"]) throw new Error("disk full");
        save(state);
      });
      await expect(f.agent.receive(wire)).rejects.toThrow("disk full");
      expect(f.ledger.entries()).toHaveLength(rows);
      expect(f.store.load()).toEqual(saved);
      expect(f.onDeliver).not.toHaveBeenCalled();
      spy.mockRestore();
      expect(await f.agent.receive(wire)).toMatchObject({ admitted: true });
    });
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

  describe("agreements", () => {
    const terms = { purpose: PURPOSE, price: 7 };
    /** Two sides that negotiate: this agent, and `peer`, whose messages the test signs. */
    async function negotiation({
      peer = robin,
      hold = false,
      delivers = "offeror",
    }: {
      peer?: Peer;
      hold?: boolean;
      delivers?: "offeror" | "acceptor";
    } = {}) {
      const f = await fixture(hold);
      const act = (ctx: HandlerContext, parameters = {}) => ({
        action: "use" as const,
        operation: operation.id,
        target: operation.id,
        recipient: required(ctx.peer.party ?? ctx.peer.actor),
        conversation: ctx.conversation.id,
        purpose: PURPOSE,
        parameters,
      });
      const onProposal = vi.fn<NonNullable<OperationHandler["onProposal"]>>((ctx) => ({
        type: "accept",
        intent: act(ctx),
      }));
      const onAgreement = vi.fn<NonNullable<OperationHandler["onAgreement"]>>((ctx, agreement) => ({
        requiredOutcomes: [],
        messages: [
          {
            kind: "deliver",
            body: {
              ref: agreement.id,
              basis: { kind: "agreement", agreement: agreement.id },
              operation,
              output: { ok: 1 },
            },
            intent: act(ctx, { delivers: true }),
          },
        ],
      }));
      const onDeliver = vi.fn(() => ({ type: "none" as const }));
      const handler: Partial<OperationHandler> = {
        description: { ...f.handler.description, pattern: "negotiate" },
        agreementDelivery: delivers,
        intentForProposal: (ctx) => act(ctx),
        intentForInvoke: (ctx) => act(ctx),
        onProposal,
        onAgreement,
        onDeliver,
      };
      const open = (extra: Parameters<typeof f.make>[0] = {}) =>
        f.make(
          extra,
          {
            vocabulary: {
              "terms.purpose": { type: "identifier" },
              "terms.price": { type: "number" },
              "output.ok": { type: "number" },
            },
          },
          handler,
        );
      let agent = await open();
      const reopen = async (extra: Parameters<typeof f.make>[0] = {}) => {
        agent = await open(extra);
        return agent;
      };
      let number = 0;
      const mandate = async (more = {}) => ({
        role: "representation",
        format: "jws-compact",
        value: await signCompact(f.world.key("bank"), TYP.representation, {
          type: "RepresentationStatement",
          id: "urn:representation:bank",
          party: WEB.bank,
          actor: WEB.bankAgent,
          actorKid: f.world.key("bankAgent").kid,
          operations: [operation.id],
          issuedAt: START,
          validFrom: START,
          validUntil: later(START, 3600),
          ...more,
        }),
      });
      const say = async (
        kind: string,
        body: Record<string, unknown>,
        {
          from = peer,
          key = peer === robin ? "robinAgent" : "bankAgent",
          ...extra
        }: {
          from?: Peer;
          key?: Parameters<typeof f.world.key>[0];
          [field: string]: unknown;
        } = {},
      ) => ({
        format: "awp-jws-compact/0.1",
        jws: await signCompact(f.world.key(key), TYP.message, {
          ...f.message(1),
          id: `urn:msg:peer:${++number}`,
          conversation: "urn:conversation:offer",
          kind,
          from: { actor: from.actor, onBehalfOf: from.party },
          createdAt: f.world.at,
          expiresAt: later(f.world.at, 3600),
          body,
          evidence: peer === robin ? [] : [await mandate()],
          ...extra,
        }),
      });
      const offer = (more = {}, options = {}) => {
        const offered = { ...terms, ...more };
        return say(
          "propose",
          { operation, terms: offered, termsDigest: digestOf(offered), round: 1 },
          options,
        );
      };
      const acceptance = (
        { id, conversation }: { id: string; conversation: string },
        agreed: Record<string, unknown>,
        options: Parameters<typeof say>[2] = {},
      ) => {
        const termsDigest = digestOf(agreed);
        const agreement = derivedUrn("agreement", { proposal: id, termsDigest, selection: null });
        return say(
          "accept",
          { proposal: id, termsDigest, agreement },
          { conversation, inReplyTo: id, ...options },
        );
      };
      /** This agent makes the offer, and the peer accepts what `propose` carries. */
      const propose = async () => {
        const result = await agent.startNegotiation({
          peer,
          operation,
          terms,
          models: [],
          configuration: CONFIG_ED25519,
          discover: false,
        });
        expect(result.outbound, JSON.stringify(result)).toHaveLength(1);
        const { message } = required(result.outbound[0]);
        const accept = (options: Parameters<typeof say>[2] = {}) =>
          acceptance(message, terms, options);
        return { message, accept };
      };
      const kinds = (result: { outbound: readonly { kind: string }[] }) =>
        result.outbound.map(({ kind }) => kind);
      const owed = () =>
        Object.keys(f.store.load().domain).filter((key) => key.startsWith("_agreementAfter:"));
      return {
        ...f,
        get agent() {
          return agent;
        },
        reopen,
        say,
        offer,
        propose,
        mandate,
        kinds,
        owed,
        rows: (type: string) =>
          f.ledger
            .entries()
            .map(({ record }) => record)
            .filter((row) => row.type === type),
        act,
        acceptance,
        shipping: (ctx: HandlerContext) => ({
          requiredOutcomes: ["self" as const],
          effects: [
            {
              adapter: "urn:adapter:shipping",
              key: "urn:effect:1",
              params: {},
              intent: act(ctx),
              activityType: "example",
              receipt: { final: true },
            },
          ],
        }),
        withdraw: (terms: Record<string, unknown>, options = {}) =>
          say(
            "refuse",
            { ref: "urn:msg:peer:1", reason: "status-withdrawn", termsDigest: digestOf(terms) },
            options,
          ),
        onProposal,
        onAgreement,
        onDeliver,
        handlerUsed: handler,
      };
    }

    const down = (f: Awaited<ReturnType<typeof negotiation>>, web: string, state?: "down") =>
      f.world.web.outage(web, state);

    it.each([
      ["another agent", bank, "bankAgent", undefined],
      ["the same agent for another party", { ...robin, party: WEB.bank }, "robinAgent", undefined],
      ["other terms", robin, "robinAgent", { termsDigest: digestOf({}) }],
    ] as const)("forms no agreement from an acceptance by %s", async (_, from, key, change) => {
      const f = await negotiation();
      const { accept, message } = await f.propose();
      const wire = change
        ? await f.say(
            "accept",
            { proposal: message.id, agreement: "urn:agreement:other", ...change },
            { conversation: message.conversation, inReplyTo: message.id },
          )
        : await accept({ from, key, evidence: [await f.mandate()] });
      const result = await f.agent.receive(wire);
      expect(result.disposition, JSON.stringify(result)).toBe("rejected");
      expect(f.agent.agreements()).toEqual([]);
      expect(f.owed()).toEqual([]);
      expect(f.onAgreement).not.toHaveBeenCalled();
      expect(await f.agent.receive(await accept())).toMatchObject({ admitted: true });
      expect(f.agent.agreements()).toHaveLength(1);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("leaves nothing of an acceptance whose write fails", async () => {
      const f = await negotiation();
      const wire = await (await f.propose()).accept();
      const spy = vi.spyOn(f.store, "save").mockImplementationOnce(() => {
        throw new Error("disk full");
      });
      await expect(f.agent.receive(wire)).rejects.toThrow("disk full");
      spy.mockRestore();
      expect(f.store.load().agreements).toEqual({});
      expect(f.owed()).toEqual([]);
      expect(f.onAgreement).not.toHaveBeenCalled();
      const agent = await f.reopen();
      expect(agent.agreements()).toEqual([]);
      expect(f.kinds(await agent.receive(wire))).toEqual(["deliver"]);
      expect(agent.agreements()).toHaveLength(1);
    });

    it("finishes an agreement's plan once after the process ended in it", async () => {
      const f = await negotiation();
      const wire = await (await f.propose()).accept();
      const plan = required(f.onAgreement.getMockImplementation());
      f.onAgreement.mockImplementationOnce((...args) => {
        void f.agent.close();
        return plan(...args);
      });
      await f.agent.receive(wire).catch(() => {});
      expect(f.owed()).toHaveLength(1);
      const agent = await f.reopen();
      expect(agent.agreements()).toHaveLength(1);
      f.onAgreement.mockImplementation(plan);
      expect(f.kinds(await agent.recover())).toEqual(["propose", "deliver"]);
      expect(f.owed()).toEqual([]);
      expect(f.kinds(await (await f.reopen()).recover())).not.toContain("accept");
      expect(f.onAgreement).toHaveBeenCalledTimes(2);
      expect(f.rows("agreement")).toHaveLength(1);
    });

    it("keeps a step of the plan while the recipient can't be looked up", async () => {
      const f = await negotiation();
      const wire = await (await f.propose()).accept();
      const plan = required(f.onAgreement.getMockImplementation());
      f.onAgreement.mockImplementationOnce((...args) => {
        down(f, WEB.robin, "down");
        return plan(...args);
      });
      expect(await f.agent.receive(wire)).toMatchObject({
        admitted: true,
        outbound: [],
        reason: "lookup-failed",
      });
      expect(f.agent.agreements()).toHaveLength(1);
      expect(f.owed()).toHaveLength(1);
      expect((await f.agent.recover()).outbound).toEqual([]);
      expect(f.owed()).toHaveLength(1);
      down(f, WEB.robin);
      const agent = await f.reopen();
      expect(f.kinds(await agent.recover())).toEqual(["propose", "deliver"]);
      expect(f.owed()).toEqual([]);
      expect(f.onAgreement).toHaveBeenCalledOnce();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("keeps no plan for a handler that has none", async () => {
      const f = await negotiation();
      const wire = await (await f.propose()).accept();
      Object.assign(f.handlerUsed, { onAgreement: undefined });
      const agent = await f.reopen();
      expect(await agent.receive(wire)).toMatchObject({ admitted: true, outbound: [] });
      expect(agent.agreements()).toHaveLength(1);
      expect(f.owed()).toEqual([]);
    });

    it.each([
      [
        "compensation",
        {
          compensation: { amount: "5", currency: "GBP", payee: WEB.robin },
          service: "urn:service:1",
          validFrom: START,
          validUntil: later(START, 60),
        },
      ],
      ["replaces", { replaces: "urn:agreement:1" }],
      ["nothingFurtherDue", { nothingFurtherDue: true }],
    ])("refuses terms with %s before any lookup", async (_, more) => {
      const f = await negotiation();
      down(f, WEB.robin, "down");
      const reads = vi.spyOn(f.world.web, "begin");
      expect(await f.agent.receive(await f.offer(more))).toMatchObject({
        disposition: "rejected",
        reason: "unsupported-configuration",
        outbound: [],
      });
      expect(reads).not.toHaveBeenCalled();
      expect(f.onProposal).not.toHaveBeenCalled();
      expect(f.store.load().conversations).toEqual({});
      const counter = await f.agent.startNegotiation({
        peer: robin,
        operation,
        terms: { ...terms, ...more } as never,
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      });
      expect(counter).toMatchObject({
        disposition: "rejected",
        reason: "unsupported-configuration",
        outbound: [],
      });
      expect(reads).not.toHaveBeenCalled();
    });

    it("drops its question about an offer that is withdrawn first", async () => {
      const f = await negotiation({ hold: true, delivers: "acceptor" });
      expect(await f.agent.receive(await f.offer())).toMatchObject({
        disposition: "pending-approval",
      });
      expect(f.agent.pendingApprovals()).toHaveLength(1);
      const result = await f.agent.receive(await f.withdraw(terms));
      expect(result, JSON.stringify(result)).toMatchObject({ admitted: true, outbound: [] });
      expect(f.agent.pendingApprovals()).toEqual([]);
      expect(f.agent.agreements()).toEqual([]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("takes a withdrawal only with the mandate of whoever made the offer", async () => {
      const f = await negotiation({ peer: bank, hold: true, delivers: "acceptor" });
      await f.agent.receive(await f.offer());
      expect(await f.agent.receive(await f.withdraw(terms, { evidence: [] }))).toMatchObject({
        disposition: "rejected",
        reason: "representation-missing",
      });
      expect(f.agent.pendingApprovals()).toHaveLength(1);
      expect(await f.agent.receive(await f.withdraw(terms))).toMatchObject({ admitted: true });
      expect(f.agent.pendingApprovals()).toEqual([]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("voids an agreement when the withdrawal crossed the acceptance", async () => {
      const f = await negotiation({ delivers: "acceptor" });
      const offer = await f.offer();
      const withdrawal = await f.withdraw(terms);
      expect(f.kinds(await f.agent.receive(offer))).toEqual(["accept", "deliver"]);
      const result = await f.agent.receive(withdrawal);
      expect(result, JSON.stringify(result)).toMatchObject({ admitted: true });
      const agent = await f.reopen();
      expect(f.rows("agreement-voided")).toHaveLength(1);
      expect(f.kinds(await agent.recover())).not.toContain("deliver");
    });

    it.each([
      ["the offeror's key changed", "key"],
      ["the offeror can't be looked up", "outage"],
      ["the principal blocked the offeror", "block"],
    ] as const)("sends no acceptance when %s before the yes", async (_, change) => {
      const f = await negotiation({ hold: true, delivers: "acceptor" });
      await f.agent.receive(await f.offer());
      if (change === "key") await changeRobin(f);
      if (change === "outage") down(f, WEB.robin, "down");
      if (change === "block")
        f.world.set({
          policy: {
            ...f.world.settings.policy,
            blockedKeys: [{ kid: f.world.key("robinAgent").kid, from: START }],
          },
        });
      const result = await f.approve(f.agent);
      expect(result.outbound, JSON.stringify(result)).toEqual([]);
      expect(result.reason).toBe(
        { key: "source-unknown", outage: "lookup-failed", block: "prohibited" }[change],
      );
      expect(f.agent.agreements()).toEqual([]);
      expect(f.onAgreement).not.toHaveBeenCalled();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("accepts after the principal's yes, and then carries out its side", async () => {
      const f = await negotiation({ hold: true, delivers: "acceptor" });
      await f.agent.receive(await f.offer());
      const agent = await f.reopen();
      const result = await f.approve(agent);
      expect(f.kinds(result), JSON.stringify(result)).toEqual(["accept"]);
      expect(agent.agreements()).toHaveLength(1);
      // The delivery asks the principal by itself.
      const delivery = await f.approve(agent);
      expect(f.kinds(delivery), JSON.stringify(delivery)).toEqual(["deliver"]);
      expect(f.owed()).toEqual([]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("sends no acceptance once the offeror's mandate has ended", async () => {
      const f = await negotiation({ peer: bank, hold: true, delivers: "acceptor" });
      await f.agent.receive(
        await f.offer({}, { evidence: [await f.mandate({ validUntil: later(START, 60) })] }),
      );
      f.world.pass(61);
      const result = await f.approve(f.agent);
      expect(result.outbound, JSON.stringify(result)).toEqual([]);
      expect(result.reason).toBe("representation-expired");
      expect(f.agent.agreements()).toEqual([]);
    });

    it("refuses an offer without the mandate that it rests on", async () => {
      const f = await negotiation({ peer: bank });
      expect(await f.agent.receive(await f.offer({}, { evidence: [] }))).toMatchObject({
        disposition: "rejected",
        reason: "representation-missing",
        outbound: [],
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
      expect(f.onProposal).not.toHaveBeenCalled();
    });

    it("answers an offer with one of its own, which the peer accepts", async () => {
      const f = await negotiation();
      const price = { ...terms, price: 8 };
      f.onProposal.mockImplementationOnce((ctx) => ({
        type: "counter",
        terms: price,
        intent: f.act(ctx),
      }));
      const offer = await f.offer();
      const result = await f.agent.receive(offer);
      expect(f.kinds(result), JSON.stringify(result)).toEqual(["propose"]);
      const { message } = required(result.outbound[0]);
      expect(message.body).toMatchObject({ counters: "urn:msg:peer:1", terms: price });
      const accept = await f.acceptance(message, price);
      const agreed = await f.agent.receive(accept);
      expect(f.kinds(agreed), JSON.stringify(agreed)).toEqual(["deliver"]);
      expect(f.agent.agreements()).toMatchObject([{ offer: message.id, terms: price }]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("sends no counter-offer whose terms it can't carry out with trust roots", async () => {
      const f = await negotiation();
      f.onProposal.mockImplementationOnce((ctx) => ({
        type: "counter",
        terms: { ...terms, nothingFurtherDue: true },
        intent: f.act(ctx),
      }));
      expect(await f.agent.receive(await f.offer())).toMatchObject({
        reason: "unsupported-configuration",
        outbound: [],
      });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("accepts the peer's counter-offer", async () => {
      const f = await negotiation({ delivers: "acceptor" });
      const { message } = await f.propose();
      const price = { ...terms, price: 9 };
      const counter = (options = {}) =>
        f.say(
          "propose",
          {
            operation,
            terms: price,
            termsDigest: digestOf(price),
            round: 2,
            counters: message.id,
          },
          { conversation: message.conversation, inReplyTo: message.id, ...options },
        );
      // Somebody else can't counter in this exchange.
      expect(
        await f.agent.receive(
          await counter({ from: bank, key: "bankAgent", evidence: [await f.mandate()] }),
        ),
      ).toMatchObject({ disposition: "rejected" });
      const result = await f.agent.receive(await counter());
      expect(f.kinds(result), JSON.stringify(result)).toEqual(["accept", "deliver"]);
      expect(f.agent.agreements()).toMatchObject([{ terms: price }]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("answers a request that rests on the agreement", async () => {
      const f = await negotiation();
      f.onAgreement.mockImplementation(() => ({ requiredOutcomes: [] }));
      const { accept, message } = await f.propose();
      const request = (agreement: string, options = {}) =>
        f.say(
          "invoke",
          { operation, input: {}, basis: { kind: "agreement", agreement }, purpose: PURPOSE },
          { conversation: message.conversation, ...options },
        );
      expect(await f.agent.receive(await request("urn:agreement:none"))).toMatchObject({
        disposition: "rejected",
      });
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(await f.agent.receive(await accept())).toMatchObject({ admitted: true });
      const { id } = required(f.agent.agreements()[0]);
      expect(
        await f.agent.receive(
          await request(id, { from: bank, key: "bankAgent", evidence: [await f.mandate()] }),
        ),
      ).toMatchObject({ disposition: "rejected" });
      expect(f.onInvoke).not.toHaveBeenCalled();
      const result = await f.agent.receive(await request(id));
      expect(f.kinds(result), JSON.stringify(result)).toEqual(["deliver"]);
      expect(f.onInvoke).toHaveBeenCalledOnce();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("makes a request that rests on the agreement", async () => {
      const f = await negotiation();
      f.onAgreement.mockImplementation(() => ({ requiredOutcomes: [] }));
      await f.agent.receive(await (await f.propose()).accept());
      const agreement = required(f.agent.agreements()[0]);
      const ask = () =>
        f.agent.invokeUnderAgreement({
          conversation: agreement.conversation,
          operation,
          input: {},
          purpose: PURPOSE,
        });
      down(f, WEB.robin, "down");
      expect(await ask()).toMatchObject({ outbound: [], reason: "lookup-failed" });
      down(f, WEB.robin);
      const result = await ask();
      expect(f.kinds(result), JSON.stringify(result)).toEqual(["invoke"]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("does an effect of the plan once, and tells the peer", async () => {
      const f = await negotiation();
      const execute = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
      const effects = [{ id: "urn:adapter:shipping", execute, reconcile: vi.fn() }];
      f.onAgreement.mockImplementation((ctx) => f.shipping(ctx));
      const wire = await (await f.propose()).accept();
      const agent = await f.reopen({ effects });
      f.onAgreement.mockImplementationOnce((ctx, ...rest) => {
        down(f, WEB.robin, "down");
        return required(f.onAgreement.getMockImplementation())(ctx, ...rest);
      });
      const held = await agent.receive(wire);
      expect(held, JSON.stringify(held)).toMatchObject({ admitted: true, outbound: [] });
      expect(execute).not.toHaveBeenCalled();
      down(f, WEB.robin);
      const again = await f.reopen({ effects });
      const result = await again.recover();
      expect(f.kinds(result), JSON.stringify(result)).toContain("receipt");
      await again.recover();
      expect(execute).toHaveBeenCalledOnce();
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("sends the receipt of a finished effect once the recipient can be looked up", async () => {
      const f = await negotiation();
      const execute = vi.fn(async () => {
        down(f, WEB.robin, "down");
        return { conclusion: "completed" as const, observed: {} };
      });
      const effects = [{ id: "urn:adapter:shipping", execute, reconcile: vi.fn() }];
      f.onAgreement.mockImplementation((ctx) => f.shipping(ctx));
      const wire = await (await f.propose()).accept();
      const agent = await f.reopen({ effects });
      expect(await agent.receive(wire)).toMatchObject({ admitted: true, outbound: [] });
      expect((await agent.recover()).outbound).toEqual([]);
      down(f, WEB.robin);
      const again = await f.reopen({ effects });
      expect(f.kinds(await again.recover())).toEqual(["propose", "receipt"]);
      expect(execute).toHaveBeenCalledOnce();
      expect(Object.values(f.store.load().effects)).toMatchObject([
        { status: "concluded", conclusion: "completed", receiptSent: true },
      ]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("asks the adapter about an attempt that a crash cut short", async () => {
      const f = await negotiation();
      const execute = vi.fn(async () => {
        void agent.close();
        return { conclusion: "completed" as const, observed: {} };
      });
      const reconcile = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
      const effects = [{ id: "urn:adapter:shipping", execute, reconcile }];
      f.onAgreement.mockImplementation((ctx) => f.shipping(ctx));
      const wire = await (await f.propose()).accept();
      const agent = await f.reopen({ effects });
      await agent.receive(wire).catch(() => {});
      const again = await f.reopen({ effects });
      expect(f.kinds(await again.recover())).toContain("receipt");
      expect(execute).toHaveBeenCalledOnce();
    });

    it("keeps on what the offeror's key and mandate rested when it accepts", async () => {
      const f = await negotiation({ peer: bank, delivers: "acceptor" });
      const offer = await f.offer();
      await f.agent.receive(offer);
      const rows = f.rows("path-evidence");
      expect(rows.map(({ itemKind }) => itemKind)).toEqual(
        expect.arrayContaining(["message-in", "mandate", "message-out"]),
      );
      expect(rows.filter(({ messageId }) => messageId === "urn:msg:peer:1").length).toBeGreaterThan(
        0,
      );
    });

    describe.each([
      ["a direct party", robin],
      ["an agent with a mandate", bank],
    ] as const)("with %s", (_, peer) => {
      it("makes one agreement from an acceptance, and carries it out", async () => {
        const f = await negotiation({ peer });
        const { accept, message } = await f.propose();
        const wire = await accept();
        const result = await f.agent.receive(wire);
        expect(result, JSON.stringify(result)).toMatchObject({ admitted: true });
        expect(f.kinds(result), JSON.stringify(result)).toEqual(["deliver"]);
        expect(f.agent.agreements()).toMatchObject([
          {
            offer: message.id,
            offeror: { actor: principal.actor },
            acceptor: { actor: peer.actor },
          },
        ]);
        expect(f.onAgreement.mock.lastCall?.[2]).toBe("offeror");
        expect(f.owed()).toEqual([]);
        expect(await f.agent.receive(wire)).toMatchObject({ disposition: "duplicate" });
        expect(f.agent.agreements()).toHaveLength(1);
        expect(f.onAgreement).toHaveBeenCalledOnce();
        expect(gateRunProblems(f.trace.events())).toEqual([]);
      });

      it("accepts an offer, and carries out its own side", async () => {
        const f = await negotiation({ peer, delivers: "acceptor" });
        const result = await f.agent.receive(await f.offer());
        expect(result, JSON.stringify(result)).toMatchObject({ admitted: true });
        expect(f.kinds(result), JSON.stringify(result)).toEqual(["accept", "deliver"]);
        expect(f.onAgreement.mock.lastCall?.[2]).toBe("acceptor");
        expect(f.agent.agreements()).toMatchObject([
          { offeror: { actor: peer.actor }, acceptor: { actor: principal.actor } },
        ]);
        expect(f.owed()).toEqual([]);
        expect(gateRunProblems(f.trace.events())).toEqual([]);
      });
    });
  });
});
