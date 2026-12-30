// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import fs, { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { syncBuiltinESMExports } from "module";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { digestContent, digestOf } from "../src/core/canonical.js";
import type { AnyMessage } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { mandateOf, permit } from "../src/fixtures/credentials.js";
import type { GateContext } from "../src/gates/common.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction, TYP } from "../src/mechanisms/statements.js";
import { MessageNode } from "../src/model/message-nodes.js";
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
import { FileLedger, MemoryLedger, verifyLedger } from "../src/store/ledger.js";
import {
  FileStateStore,
  MemoryStateStore,
  normaliseState,
  type RuntimeState,
  type StateStore,
} from "../src/store/state.js";
import type { OutboundRoots } from "../src/trust/roots/outbound.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import earlier from "./fixtures/trust-question-earlier.json" with { type: "json" };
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
    gates: Pick<GateContext, "actionClaims"> = {},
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
  type Body = { number?: number; basis?: object; input?: object };
  const message = (from = robin, { number = 1, ...body }: Body = {}) => ({
    ...f.message(number),
    from: { actor: from.actor, onBehalfOf: from.party },
    createdAt: START,
    expiresAt: later(START, 3600),
    body: { ...f.message(number).body, purpose: PURPOSE, ...body },
  });
  const wire = async (
    evidence: { role: string; format: string; value: string }[] = [],
    signer = world.key("robinAgent"),
    from = robin,
    body: Body = {},
    header: { id?: string; conversation?: string } = {},
  ) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(signer, TYP.message, { ...message(from, body), ...header, evidence }),
  });
  /** The same message as a signed JSON-LD document. */
  const document = (key: ReturnType<typeof world.key>, body: Body = {}) =>
    writeMessagePacket(
      MessageNode.toNode({ ...message(robin, body), evidence: [] } as unknown as AnyMessage),
      { suite: "jws", key, created: START, verificationMethod: `urn:awp:key:${key.kid}` },
    );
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
  return { ...f, onInvoke, make, runtime, world, start, wire, document, approve, check };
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

  const statement = async (
    w: TrustWorld,
    {
      by = "bank",
      id = "urn:claim:registration",
      subject = WEB.bank,
      asOf = START,
    }: { by?: "bank" | "robin" | "fourth"; id?: string; subject?: string; asOf?: string } = {},
  ) => ({
    role: "credential" as const,
    format: "jws-compact",
    value: await signCompact(w.key(by), TYP.statement, {
      id,
      issuer: WEB[by],
      claimType: CLAIM,
      subject,
      method: "observed",
      asOf,
      terms: {
        policy: {
          id: `urn:terms:${id}`,
          permissions: [
            permit("use", id, [PURPOSE]),
            permit("distribute", id, [PURPOSE], [WEB.robin, WEB.bank]),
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

  it("asks again about an admitted fact that waits for an earlier register", async () => {
    const f = await fixture();
    const w = f.world;
    w.accept(direct, { ...root, root: WEB.body, approval: "urn:approval:sector-body" }, root);
    const item = await statement(w);
    f.onInvoke.mockImplementation((ctx) => ({
      type: "deliver",
      output: {},
      evidence: [item],
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    const first = await f.runtime.receive(await f.wire([item]));
    expect(first.outbound).toHaveLength(1);
    w.web.outage(WEB.body, "down");
    // The recipient's own route comes before the one that is down.
    const again = w.ask("bank", { role: "issuer", askAgain: true });
    const roots = required(f.runtime["inbound"].roots);
    expect((await roots.issuer(again, WEB.bank)).result.reason).toBe("lookup-failed");
    const waits = { admitted: true, outbound: [], reason: "lookup-failed" };
    const next = async (agent: typeof f.runtime, number: number) =>
      agent.receive(await f.wire([], undefined, undefined, { number }));
    expect(await next(f.runtime, 2)).toMatchObject(waits);
    const reopened = await f.make();
    expect(await next(reopened, 3)).toMatchObject(waits);
    w.web.outage(WEB.body, undefined);
    expect((await next(reopened, 4)).outbound).toHaveLength(1);
    expect(f.store.load().rootEvidence?.waiting).toBeUndefined();
  });

  it("asks only about the waiting facts that a message rests on", async () => {
    const f = await fixture();
    const w = f.world;
    w.accept(direct, { ...root, root: WEB.body, approval: "urn:approval:sector-body" }, root);
    const item = await statement(w);
    expect((await f.runtime.receive(await f.wire([item]))).outbound).toHaveLength(1);
    w.web.outage(WEB.body, "down");
    const roots = required(f.runtime["inbound"].roots);
    await roots.issuer(w.ask("bank", { role: "issuer", askAgain: true }), WEB.bank);
    const issuer = vi.spyOn(roots, "issuer");
    const send = async (number: number) =>
      f.runtime.receive(await f.wire([], undefined, undefined, { number }));
    // This reply carries nothing and rests on nothing, so nobody is asked about the statement.
    expect((await send(2)).outbound).toHaveLength(1);
    expect(issuer).not.toHaveBeenCalled();
    f.onInvoke.mockImplementation((ctx) => ({
      type: "deliver",
      output: {},
      evidence: [item],
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    expect(await send(3)).toMatchObject({ outbound: [], reason: "lookup-failed" });
    expect(issuer).toHaveBeenCalledTimes(1);
  });

  it("keeps the question open while a statement of the approved message waits", async () => {
    const f = await fixture(true);
    const w = f.world;
    w.accept(direct, { ...root, root: WEB.body, approval: "urn:approval:sector-body" }, root);
    const item = await statement(w);
    f.onInvoke.mockImplementation((ctx) => ({
      type: "deliver",
      output: {},
      evidence: [item],
      intent: f.handler.intentForInvoke!(ctx, {}),
    }));
    expect((await f.runtime.receive(await f.wire([item]))).pendingApproval).toBeDefined();
    w.web.outage(WEB.body, "down");
    const roots = required(f.runtime["inbound"].roots);
    await roots.issuer(w.ask("bank", { role: "issuer", askAgain: true }), WEB.bank);
    expect(await f.approve()).toMatchObject({ reason: "lookup-failed", outbound: [] });
    expect(f.runtime.pendingApprovals()).toHaveLength(1);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    w.web.outage(WEB.body, undefined);
    expect((await f.approve()).outbound).toHaveLength(1);
    expect(f.runtime.pendingApprovals()).toEqual([]);
  });

  /** The sector body is asked before the root that vouches for the bank, and is down for a while. */
  const waitForBank = async (f: Awaited<ReturnType<typeof fixture>>, agent = f.runtime) => {
    f.world.web.outage(WEB.body, "down");
    const roots = required(agent["inbound"].roots);
    await roots.issuer(f.world.ask("bank", { role: "issuer", askAgain: true }), WEB.bank);
  };
  const support = "urn:claim:support";
  const accept = async (w: TrustWorld) => {
    await w.web.publish(WEB.fourth, [{ key: w.key("fourth"), for: "assertionMethod" }]);
    w.accept(
      direct,
      robinRoot({ root: WEB.fourth, actions: [operation.id] }),
      { ...root, root: WEB.body, approval: "urn:approval:sector-body" },
      root,
    );
  };

  it.each([
    "before the answer",
    "while the answer is recorded",
  ])("keeps the question about a message open when a statement of its action waits %s", async (when) => {
    let during: (() => Promise<void>) | undefined;
    const flush = async () => {
      await during?.();
      during = undefined;
      return true;
    };
    const late = when !== "before the answer";
    const f = await fixture(false, 16, late ? flush : undefined, false, true);
    const w = f.world;
    await accept(w);
    const carried = await statement(w, { by: "robin" });
    f.onInvoke.mockImplementationOnce((ctx) => {
      const intent = required(f.handler.intentForInvoke?.(ctx, {}));
      return {
        type: "deliver",
        output: {},
        evidence: [carried],
        intent: {
          ...intent,
          purpose: PURPOSE,
          parameters: { ...intent.parameters, support: [support] },
        },
      };
    });
    const wire = await f.wire([carried, await statement(w, { id: support })]);
    expect((await f.runtime.receive(wire)).pendingApproval).toBeDefined();
    if (late) during = () => waitForBank(f);
    else await waitForBank(f);
    expect(await f.approve()).toMatchObject({ reason: "lookup-failed", outbound: [] });
    expect(f.runtime.pendingApprovals()).toHaveLength(1);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    w.web.outage(WEB.body, undefined);
    expect((await f.approve()).outbound).toHaveLength(1);
    expect(f.runtime.pendingApprovals()).toEqual([]);
  });

  it.each([
    "a reply",
    "the first message of a conversation",
  ])("has the question in every save until the yes about %s is used", async (what) => {
    let during: (() => Promise<void>) | undefined;
    const f = await fixture(true, 16, async () => {
      await during?.();
      during = undefined;
      return true;
    });
    const w = f.world;
    if (what === "a reply") {
      await accept(w);
      const item = await statement(w);
      f.onInvoke.mockImplementation((ctx) => ({
        type: "deliver",
        output: {},
        evidence: [item],
        intent: f.handler.intentForInvoke!(ctx, {}),
      }));
      expect((await f.runtime.receive(await f.wire([item]))).pendingApproval).toBeDefined();
      during = () => waitForBank(f);
    } else {
      w.accept({ ...root, expiresAt: later(START, 10) });
      expect((await f.start()).pendingApproval).toBeDefined();
      during = async () => {
        w.pass(10);
        w.accept(root);
        w.web.outage(WEB.register, "down");
      };
    }
    const saves: ReturnType<typeof f.store.load>[] = [];
    const save = f.store.save.bind(f.store);
    using _saves = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      saves.push(f.store.load());
    });
    expect(await f.approve()).toMatchObject({ reason: "lookup-failed", outbound: [] });
    expect(during).toBeUndefined();
    expect(saves.length).toBeGreaterThan(0);
    w.web.outage(what === "a reply" ? WEB.body : WEB.register, undefined);
    // A restart from any of them can still take the yes.
    for (const state of saves) {
      const [pending] = Object.values(state.pending);
      expect(state.usedApprovals).toEqual({});
      expect(["closed", "refused", "failed"]).not.toContain(
        state.conversations[required(pending).conversation]?.phase,
      );
    }
    save(required(saves[0]));
    const reopened = await f.make();
    expect(reopened.pendingApprovals()).toHaveLength(1);
    expect((await f.approve(reopened)).outbound).toHaveLength(1);
    expect(reopened.pendingApprovals()).toEqual([]);
  });

  it("gives a conflict as the reason, also when the path ends with it", async () => {
    const f = await fixture();
    const w = f.world;
    f.onInvoke.mockReturnValueOnce({ type: "none" }).mockImplementationOnce((ctx) => {
      const intent = required(f.handler.intentForInvoke?.(ctx, {}));
      const parameters = { ...intent.parameters, support: [support] };
      return { type: "deliver", output: {}, intent: { ...intent, purpose: PURPOSE, parameters } };
    });
    await accept(w);
    const wire = await f.wire([await statement(w, { id: support })]);
    expect((await f.runtime.receive(wire)).admitted).toBe(true);
    await waitForBank(f);
    w.web.outage(WEB.body, undefined);
    w.pass(1);
    // The route of the saved answer contradicts itself, and no other route has an answer.
    await w.web.reply(
      WEB.bank,
      w.reply("register", "bank"),
      w.reply("register", "bank", { keys: [w.key("new")] }),
    );
    expect(
      await f.runtime.receive(await f.wire([], undefined, undefined, { number: 2 })),
    ).toMatchObject({
      outbound: [],
      reason: "indeterminate-policy",
    });
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("lets a refusal of one statement go before the outage of another", async () => {
    const f = await fixture(true);
    const w = f.world;
    await accept(w);
    const other = "urn:claim:other";
    f.onInvoke.mockImplementationOnce((ctx) => {
      const intent = required(f.handler.intentForInvoke?.(ctx, {}));
      return {
        type: "deliver",
        output: {},
        intent: {
          ...intent,
          purpose: PURPOSE,
          parameters: { ...intent.parameters, support: [support, other] },
        },
      };
    });
    const items = [
      await statement(w, { id: support }),
      await statement(w, { by: "fourth", id: other }),
    ];
    expect((await f.runtime.receive(await f.wire(items))).pendingApproval).toBeDefined();
    w.set({
      policy: { ...w.settings.policy, ownList: [{ party: WEB.fourth, tasks: [], block: true }] },
    });
    await waitForBank(f);
    expect(await f.approve()).toMatchObject({ outbound: [] });
    const stop = f.trace.events().findLast((e) => e.outcome);
    expect(stop).toMatchObject({ outcome: "stop", reason: "prohibited" });
    expect(f.runtime.pendingApprovals()).toEqual([]);
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  describe.each([
    "preparation",
    "gate",
    "yes",
  ])("one decision for all statements, at the %s", (at) => {
    it.each([
      { action: ["denied", "down"], message: [] },
      { action: ["down", "denied"], message: [] },
      { action: ["denied"], message: ["down"] },
      { action: ["down"], message: ["denied"] },
      { action: [], message: ["denied", "down"] },
      { action: [], message: ["down", "denied"] },
    ])("a denial goes before an outage: action $action, message $message", async (places) => {
      // New settings make the recipient's own answer old too, so without a statement in the
      // action the gate stops at the recipient.
      const reason = at === "gate" && !places.action.length ? "lookup-failed" : "prohibited";
      const f = await fixture(at === "yes");
      const w = f.world;
      await accept(w);
      const items: Record<string, { id: string; item: Awaited<ReturnType<typeof statement>> }> = {
        down: { id: support, item: await statement(w, { id: support }) },
        denied: {
          id: "urn:claim:other",
          item: await statement(w, { by: "fourth", id: "urn:claim:other" }),
        },
      };
      const of = (names: string[]) => names.map((name) => required(items[name]));
      const change = async () => {
        const { policy } = w.settings;
        const blockedKeys = [{ kid: w.key("fourth").kid, from: START }];
        w.set({ policy: { ...policy, blockedKeys } });
        await waitForBank(f);
      };
      const all = of(["down", "denied"]).map(({ item }) => item);
      f.onInvoke.mockReturnValueOnce({ type: "none" }).mockImplementationOnce((ctx) => {
        const intent = required(f.handler.intentForInvoke?.(ctx, {}));
        const ids = of(places.action).map(({ id }) => id);
        return {
          type: "deliver",
          output: {},
          evidence: of(places.message).map(({ item }) => item),
          intent: {
            ...intent,
            purpose: PURPOSE,
            parameters: { ...intent.parameters, ...(ids.length && { support: ids }) },
          },
        };
      });
      expect((await f.runtime.receive(await f.wire(all))).admitted).toBe(true);
      const next = await f.wire([], undefined, undefined, { number: 2 });
      const roots = required(f.runtime["outboundRoots"]);
      if (at === "preparation") await change();
      if (at === "gate") {
        const prepare = roots.prepare.bind(roots);
        vi.spyOn(roots, "prepare").mockImplementationOnce(async (...args) => {
          const refused = await prepare(...args);
          expect(refused).toBeUndefined();
          await change();
          return refused;
        });
      }
      const result = await f.runtime.receive(next);
      if (at === "yes") {
        expect(result.pendingApproval).toBeDefined();
        await change();
        expect(await f.approve()).toMatchObject({ outbound: [], reason });
        expect(f.runtime.pendingApprovals()).toEqual([]);
      } else expect(result).toMatchObject({ outbound: [], reason });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });
  });

  it("asks about the statement that fits when another of its kind has become too old", async () => {
    const f = await fixture();
    const w = f.world;
    await accept(w);
    const agent = await f.make({ gates: { actionClaims: [{ action: "use", claims: [CLAIM] }] } });
    const old = later(START, 400 - 2 * 86_400);
    const items = [
      await statement(w, { by: "fourth", id: "urn:claim:other", asOf: old }),
      await statement(w, { id: support }),
    ];
    f.onInvoke.mockReturnValueOnce({ type: "none" }).mockImplementation((ctx) => {
      const intent = required(f.handler.intentForInvoke?.(ctx, {}));
      return { type: "deliver", output: {}, intent: { ...intent, purpose: PURPOSE } };
    });
    expect((await agent.receive(await f.wire(items))).admitted).toBe(true);
    await waitForBank(f, agent);
    w.pass(1000);
    w.web.outage(WEB.body, undefined);
    const next = await f.wire([], undefined, undefined, { number: 2 });
    expect((await agent.receive(next)).outbound).toHaveLength(1);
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

  describe("the principal's answer about a sender's changed key", () => {
    type Fixture = Awaited<ReturnType<typeof fixture>>;

    /** Robin was verified once. Then a new key signs a message, and the principal is asked. */
    async function held(
      peer = robin,
      gates: Parameters<Fixture["make"]>[1] = {},
      handler: Partial<OperationHandler> = {},
      withMandate = true,
      mandated: string = operation.id,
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
          operations: [mandated],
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

    /** The next lookup of a document waits until the test lets it go on. */
    function pausedLookup({ world }: Pick<Fixture, "world">) {
      const begin = world.web.begin.bind(world.web);
      const lookup = pausePoint();
      vi.spyOn(world.web, "begin").mockImplementation((sender) => {
        const made = begin(sender);
        return {
          ...made,
          async document(address) {
            await lookup.here();
            return made.document(address);
          },
        };
      });
      return lookup;
    }

    /** The same record in a real file, which can be opened again. */
    async function onFile(
      { ledger }: Pick<Fixture, "ledger">,
      run: (open: () => FileLedger, path: string) => Promise<void>,
    ) {
      const directory = mkdtempSync(join(tmpdir(), "agent-record-"));
      try {
        const path = join(directory, "record.jsonl");
        const open = () => new FileLedger(path);
        const first = open();
        for (const { record, at, statement } of ledger.entries())
          first.append(record, at, statement);
        expect(first.head()).toEqual(ledger.head());
        await run(open, path);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }

    const rowsOf = (ledger: FileLedger, type: string) =>
      ledger
        .entries()
        .map(({ record }) => record as Record<string, unknown>)
        .filter((row) => row.type === type);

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
      expect(f.rows("gate-decision").at(-1)).toMatchObject({ rule: "CORE-C-7" });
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
      expect(Object.values(f.store.load().seen)).toMatchObject([
        { digest: digestOf(f.hold.message), disposition: "rejected" },
      ]);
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

    it("binds the identifier of a message from its question on", async () => {
      const f = await held();
      const entry = () => Object.values(f.store.load().seen);
      const digest = digestOf(f.hold.message);
      const other = await f.sign([], f.world.key("new"), robin, { input: { score: 2 } });
      const conflicts = async () =>
        expect(await f.agent.receive(other)).toMatchObject({
          disposition: "rejected",
          reason: "replay-conflict",
        });
      expect(entry()).toMatchObject([{ digest, disposition: "pending-approval" }]);
      await conflicts();
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      expect(entry()).toMatchObject([{ digest, disposition: "approval-dropped" }]);
      f.world.pass(1);
      await f.agent.resume(await instruct(f, "resume", 2));
      await conflicts();
      const again = await f.make();
      expect(await again.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      const [id, hold] = required(Object.entries(again.pendingTrustRequests())[0]);
      const yes = await f.answer("approve", {
        actionDigest: hold.digest,
        issuedAt: later(f.world.at, 1),
      });
      f.world.pass(2);
      expect(await again.submitTrustDecision(id, yes)).toMatchObject({ admitted: true });
      expect(Object.keys(f.store.load().seen)).toEqual([f.hold.message.id]);
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("evaluates a held message again when no other replay entry fits", async () => {
      const f = await held();
      const agent = await f.make({ limits: { maxSeenMessages: 1 } });
      f.world.set({ continuity: [] });
      // The held message has the only place.
      expect(
        await agent.receive(await f.sign([], f.world.key("new"), robin, { number: 2 })),
      ).toMatchObject({ disposition: "rejected", reason: "capacity" });
      expect(await agent.receive(f.wire)).toMatchObject({ admitted: true });
    });

    it("refuses a message for good that a stop had left without a decision", async () => {
      const f = await held(robin, {}, { inputSchema: z.object({ missing: z.string() }) });
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      f.world.pass(1);
      await f.agent.resume(await instruct(f, "resume", 2));
      f.world.set({ continuity: [] });
      expect(await f.agent.receive(f.wire)).toMatchObject({ reason: "invalid-terms" });
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
    });

    it.each([
      "a yes",
      "a copy",
    ])("keeps the question when the last lookup after %s fails", async (retry) => {
      const f = await held();
      // Something signed explains the sender by now, so nothing rests on the yes.
      f.world.set({ continuity: [] });
      const roots = required(f.agent["inbound"].roots);
      vi.spyOn(roots, "admission").mockImplementationOnce(([path]) => {
        const failure = required(path);
        const result = {
          ...failure.result,
          verdict: "indeterminate",
          reason: "lookup-failed",
        } as const;
        return { failure: { ...failure, result } };
      });
      const yes = await f.answer("approve");
      const again = () =>
        retry === "a yes" ? f.agent.submitTrustDecision(f.id, yes) : f.agent.receive(f.wire);
      expect(await again()).toMatchObject({ disposition: "rejected", reason: "lookup-failed" });
      expect(Object.keys(f.store.load().trustHolds)).toEqual([f.id]);
      expect(Object.values(f.store.load().seen)).toMatchObject([
        { disposition: "pending-approval" },
      ]);
      expect(await again()).toMatchObject({ admitted: true });
      expect(gateRunProblems(f.trace.events())).toEqual([]);
    });

    it("names the question in its closing decision, whatever else the record says about it", async () => {
      const f = await held();
      const messageDigest = digestOf(f.hold.message);
      const entries = f.ledger.entries.bind(f.ledger);
      const [last] = entries().slice(-1);
      const other = {
        type: "gate-decision",
        gate: "inbound-gate",
        gateRun: "urn:run:other",
        outcome: "refuse",
        verdict: "fail",
        rule: "CORE-C-7",
        messageId: f.hold.message.id,
        messageDigest,
      };
      // A handler or another question about the same message can leave such a row.
      const read = vi
        .spyOn(f.ledger, "entries")
        .mockImplementation(() =>
          entries().flatMap((entry) =>
            entry.seq === last?.seq ? [entry, { ...entry, record: other }] : [entry],
          ),
        );
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      read.mockRestore();
      expect(f.rows("gate-decision").at(-1)).toMatchObject({
        outcome: "refuse",
        reason: "stopped-by-principal",
        messageDigest,
        actionDigest: f.hold.digest,
      });
      expect(f.rows("question-dropped")).toHaveLength(1);
    });

    it.each([
      ["stop", "stopped-by-principal"],
      ["timeout", "expired"],
    ])("closes a question saved without a row of its own on a %s", async (end, reason) => {
      const f = await held();
      const entries = f.ledger.entries.bind(f.ledger);
      vi.spyOn(f.ledger, "entries").mockImplementation(() =>
        entries().filter(({ record }) => record.type !== "trust-requested"),
      );
      f.world.pass(end === "stop" ? 1 : 3601);
      if (end === "stop") await f.agent.stop(await instruct(f, "stop", 1));
      else await f.agent.receive(f.wire);
      expect(f.rows("gate-decision").at(-1)).toMatchObject({
        outcome: "refuse",
        actionDigest: f.hold.digest,
        messageDigest: digestOf(f.hold.message),
      });
      expect(f.rows("question-dropped")).toMatchObject([
        { reason, actionDigest: f.hold.digest, configuration: CONFIG_ED25519 },
      ]);
    });

    it.each([
      "a copy of the message",
      "a late yes",
      "the same stop",
    ])("keeps the time of a stop that %s finishes", async (next) => {
      const f = await held();
      const yes = await f.answer("approve");
      f.world.pass(1);
      const stop = await instruct(f, "stop", 1);
      const stoppedAt = f.world.at;
      const append = f.ledger.append.bind(f.ledger);
      const full = vi.spyOn(f.ledger, "append").mockImplementation(() => {
        throw new Error("disk full");
      });
      await expect(f.agent.stop(stop)).rejects.toThrow("disk full");
      full.mockImplementation(append);
      const agent = await f.make();
      f.world.pass(3601);
      if (next === "a copy of the message") await agent.receive(f.wire);
      else if (next === "a late yes") await agent.submitTrustDecision(f.id, yes);
      else await agent.stop(stop);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "stopped-by-principal" }]);
      expect(f.rows("approval")).toEqual([]);
      expect(f.rows("principal-instruction")).toMatchObject([
        { action: "stop", outcome: "applied", at: stoppedAt },
      ]);
      expect(f.store.load().trustHolds).toEqual({});
    });

    it("gives each opening of a question its own digest within one millisecond", async () => {
      const f = await held();
      const yes = await f.answer("approve");
      const publish = (key: "new" | "other") =>
        f.world.web.publish(WEB.robin, [
          { key: f.world.key("robin"), for: "assertionMethod" },
          { key: f.world.key(key), for: "authentication" },
        ]);
      await publish("other");
      await f.agent.receive(await f.sign([], f.world.key("other")));
      await publish("new");
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      expect(Object.keys(f.agent.pendingTrustRequests())).toEqual([f.id]);
      const asked = f.rows("trust-requested").map(({ digest }) => digest);
      expect(new Set(asked).size).toBe(3);
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({
        disposition: "rejected",
        reason: "approval-denied",
      });
      expect(f.onInvoke).not.toHaveBeenCalled();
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

    it.each([
      "gate-decision",
      "question-dropped",
      "approval",
    ])("ends a question whatever %s a handler wrote about it", async (type) => {
      const f = await held();
      const entries = f.ledger.entries.bind(f.ledger);
      const [last] = entries().slice(-1);
      const row = {
        type,
        producer: "core",
        gate: "inbound-gate",
        outcome: "refuse",
        decision: "approve",
        conversation: f.hold.message.conversation,
        actionDigest: f.hold.digest,
        messageDigest: digestOf(f.hold.message),
      };
      const read = vi
        .spyOn(f.ledger, "entries")
        .mockImplementation(() =>
          entries().flatMap((entry) =>
            entry.seq === last?.seq ? [entry, { ...entry, record: row }] : [entry],
          ),
        );
      f.world.pass(3601);
      await f.agent.stop(await instruct(f, "stop", 1));
      read.mockRestore();
      expect(f.rows("gate-decision").at(-1)).toMatchObject({
        outcome: "refuse",
        reason: "approval-denied",
        actionDigest: f.hold.digest,
      });
      expect(f.rows("approval")).toMatchObject([{ decision: "timeout" }]);
      expect(f.rows("question-dropped")).toMatchObject([
        { reason: "expired", rule: f.rows("trust-requested")[0]?.rule },
      ]);
    });

    it.each([
      ["a yes", false],
      ["a copy", false],
      ["a copy with invalid input", true],
    ])("ends a question by the stop that arrived before its deadline, during %s", async (retry, invalid) => {
      const handler = invalid ? { inputSchema: z.object({ missing: z.string() }) } : {};
      const f = await held(robin, {}, handler);
      const yes = await f.answer("approve");
      f.world.pass(1);
      const stoppedAt = f.world.at;
      const stop = await instruct(f, "stop", 1);
      f.world.set({ continuity: [] });
      const agent = await f.make({}, {}, handler);
      const lookup = pausedLookup(f);
      const answered =
        retry === "a yes" ? agent.submitTrustDecision(f.id, yes) : agent.receive(f.wire);
      const stopped = await lookup.during(async () => {
        const result = agent.stop(stop);
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (!invalid) f.world.pass(3601);
        return result;
      });
      expect(await answered).toMatchObject({ disposition: "rejected" });
      expect(await stopped()).toMatchObject({ disposition: "local" });
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "stopped-by-principal" }]);
      expect(f.rows("approval")).toEqual([]);
      expect(f.rows("principal-instruction")).toMatchObject([{ action: "stop", at: stoppedAt }]);
      expect(f.store.load().trustHolds).toEqual({});
      expect(f.onInvoke).not.toHaveBeenCalled();
    });

    it("ends the message with the question when an answer is refused after the deadline", async () => {
      const f = await held();
      const yes = await f.answer("approve");
      f.world.pass(3601);
      await f.agent.refuseApproval(yes);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "expired" }]);
      expect(f.store.load().trustHolds).toEqual({});
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
    });

    it("counts a held message that arrives again like any other message", async () => {
      const f = await held();
      const counts = () =>
        Object.fromEntries(
          Object.entries(f.store.load().senderWindows ?? {})
            .filter(([bucket]) => bucket.endsWith(f.hold.kid))
            .map(([bucket, times]) => [bucket.split(":")[0], times.length]),
        );
      expect(counts()).toEqual({ key: 1 });
      await f.agent.receive(f.wire);
      expect(counts()).toEqual({ key: 2 });
      f.world.set({ continuity: [] });
      expect(await f.agent.receive(f.wire)).toMatchObject({ admitted: true });
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "duplicate" });
      expect(counts()).toEqual({ key: 3, duplicate: 1 });
    });

    it("keeps another sender's admitted message under the identifier of a held one", async () => {
      const f = await held();
      const { id } = f.hold.message;
      await f.world.web.publish(WEB.bank, [
        { key: f.world.key("bank"), for: "assertionMethod" },
        { key: f.world.key("bankAgent"), for: "authentication" },
      ]);
      const other = await f.sign([], f.world.key("bankAgent"), itself, { number: 2 }, { id });
      expect(await f.agent.receive(other)).toMatchObject({ admitted: true });
      const admitted = f.store.load().seen[id];
      expect(admitted).toMatchObject({ senderKid: f.world.key("bankAgent").kid });
      const yes = await f.answer("approve");
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({
        disposition: "rejected",
        reason: "replay-conflict",
      });
      expect(f.store.load().seen[id]).toEqual(admitted);
      expect(f.onInvoke).toHaveBeenCalledTimes(1);
      expect(await f.agent.receive(other)).toMatchObject({ disposition: "duplicate" });
    });

    it("knows the question again when the signed document is only written differently", async () => {
      const f = await held();
      const packet = await f.document(f.world.key("new"), { number: 2 });
      const spaced = { ...packet, jsonld: JSON.stringify(JSON.parse(packet.jsonld), null, 2) };
      expect(spaced.jsonld).not.toBe(packet.jsonld);
      await f.agent.receive(packet);
      const holds = f.agent.pendingTrustRequests();
      expect(Object.keys(holds)).toHaveLength(2);
      expect(await f.agent.receive(spaced)).toMatchObject({ disposition: "pending-approval" });
      expect(f.agent.pendingTrustRequests()).toEqual(holds);
      expect(f.rows("question-dropped")).toEqual([]);
      const [id, hold] = required(Object.entries(holds).find(([key]) => key !== f.id));
      const yes = await f.answer("approve", {
        actionDigest: hold.digest,
        conversation: hold.message.conversation,
      });
      expect(await f.agent.submitTrustDecision(id, yes)).toMatchObject({ admitted: true });
    });

    describe("a question that main at 7f36e35012 asked", () => {
      type Stores = { store: StateStore; ledger: MemoryLedger | FileLedger };
      const earlierState = earlier.state as unknown as RuntimeState;
      const [id, hold] = required(Object.entries(earlierState.trustHolds)[0]);
      const inMemory = () => {
        const store = new MemoryStateStore();
        const ledger = new MemoryLedger();
        return () => ({ store, ledger });
      };
      /** Each opening reads the files again. */
      const onDisk = (directory: string) => {
        let last: Stores | undefined;
        return () => {
          last?.store.close?.();
          last = {
            store: new FileStateStore(join(directory, "state")),
            ledger: new FileLedger(join(directory, "record.jsonl")),
          };
          return last;
        };
      };
      async function saved(where: string, run: (open: () => Stores) => Promise<void>) {
        const directory = mkdtempSync(join(tmpdir(), "earlier-question-"));
        try {
          const open = where === "in memory" ? inMemory() : onDisk(directory);
          const { store, ledger } = open();
          for (const { record, at, statement } of earlier.entries)
            ledger.append(record, at, statement);
          expect(ledger.head()).toEqual(earlierState.ledgerAuditHead);
          store.save(structuredClone(earlierState));
          await run(open);
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      }

      it.each([
        "in memory",
        "in a file",
      ])("keeps the state closed without the option (%s)", async (where) => {
        const f = await fixture();
        await saved(where, async (open) => {
          const { store, ledger } = open();
          const before = store.load();
          // A row beyond the saved head stays as well.
          ledger.append(
            { type: "duplicate", message: "urn:msg:x", interrupted: false, at: START },
            START,
          );
          const head = ledger.head();
          const save = vi.spyOn(store, "save");
          await expect(f.make({ store, ledger })).rejects.toThrow("endEarlierQuestions");
          expect(save).not.toHaveBeenCalled();
          expect(store.load()).toEqual(before);
          expect(ledger.head()).toEqual(head);
        });
      });

      it.each([
        "in memory",
        "in a file",
      ])("ends the question once with the option (%s)", async (where) => {
        const f = await fixture();
        await f.start(robin);
        await changeRobin(f);
        f.world.set({ domain: { principalDecides: true } });
        await saved(where, async (open) => {
          let stores = open();
          const rows = (type: string) =>
            stores.ledger
              .entries()
              .map(({ record }) => record as Record<string, unknown>)
              .filter((row) => row.type === type && JSON.stringify(row).includes(hold.message.id));
          const decisions = rows("gate-decision").length;
          const endEarlierQuestions = true;
          // Nothing is left behind when the save fails.
          vi.spyOn(stores.store, "save").mockImplementationOnce(() => {
            throw new Error("disk full");
          });
          await expect(f.make({ ...stores, endEarlierQuestions })).rejects.toThrow("disk full");
          expect(Object.keys(stores.store.load().trustHolds)).toEqual([id]);

          for (let i = 0; i < 2; i++) {
            stores = open();
            const agent = await f.make({ ...stores, ...(i === 0 && { endEarlierQuestions }) });
            expect(agent.pendingTrustRequests()).toEqual({});
            const ended = rows("gate-decision").slice(decisions);
            expect(ended).toMatchObject([
              {
                outcome: "refuse",
                reason: "approval-denied",
                rule: "CORE-C-7",
                messageId: hold.message.id,
                messageDigest: digestOf(hold.message),
                configuration: hold.message.configuration,
              },
            ]);
            expect(ended[0]).not.toHaveProperty("check");
            expect(agent["state"].trustHolds).toEqual({});
            expect(Object.values(stores.store.load().seen)).toMatchObject([
              { disposition: "rejected", digest: digestOf(hold.message) },
            ]);
            expect(await agent.receive(earlier.wire)).toMatchObject({ disposition: "duplicate" });
          }
        });
      });
    });

    it("gives an equal question another identity when its first row is gone", async () => {
      const f = await held();
      const yes = await f.answer("approve");
      await f.agent.stop(await instruct(f, "stop", 1));
      await f.agent.resume(await instruct(f, "resume", 2));
      const entries = f.ledger.entries.bind(f.ledger);
      vi.spyOn(f.ledger, "entries").mockImplementation(() =>
        entries().filter(({ record }) => record.type !== "trust-requested"),
      );
      expect(await f.agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
      vi.restoreAllMocks();
      const [again] = Object.values(f.agent.pendingTrustRequests());
      expect(again).toMatchObject({ createdAt: f.hold.createdAt, expiresAt: f.hold.expiresAt });
      expect(required(again).digest).not.toBe(f.hold.digest);
      expect((await f.agent.submitTrustDecision(f.id, yes)).disposition).toBe("rejected");
      expect(Object.values(f.agent.pendingTrustRequests())).toEqual([again]);
    });

    it("goes on after a row that was only written in part", async () => {
      const f = await held();
      await onFile(f, async (open, path) => {
        const ledger = open();
        const agent = await f.make({ ledger });
        const line = vi
          .spyOn(ledger as unknown as { writeLine(): void }, "writeLine")
          .mockImplementationOnce(() => {
            fs.appendFileSync(path, '<urn:row> <urn:part> "');
            ledger["unsettled"] = true;
            throw new Error("disk full");
          });
        const back = vi.spyOn(ledger, "takeBack").mockImplementation(() => {});
        await expect(
          agent.receive(await f.sign([], f.world.key("new"), robin, { number: 2 })),
        ).rejects.toThrow("disk full");
        expect(line).toHaveBeenCalled();
        back.mockRestore();
        expect(await agent.submitTrustDecision(f.id, await f.answer("approve"))).toMatchObject({
          admitted: true,
        });
        expect(verifyLedger(open().entries())).toMatchObject({ ok: true });
      });
    });

    it.each([
      "same",
      "restarted",
    ])("applies a stop before a resume that can't be saved (%s)", async (process) => {
      const f = await held();
      f.world.pass(1);
      const resume = await instruct(f, "resume", 2);
      const stop = await instruct(f, "stop", 1);
      let agent = await f.make();
      const lookup = pausedLookup(f);
      const copy = agent.receive(f.wire);
      const save = f.store.save.bind(f.store);
      const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
        if (state.principalControl?.sequence === 2) throw new Error("disk full");
        save(state);
      });
      const both = await lookup.during(async () => {
        const results = Promise.allSettled([agent.resume(resume), agent.stop(stop)]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        return results;
      });
      await copy;
      expect(await both()).toMatchObject([{ status: "rejected" }, { status: "fulfilled" }]);
      saving.mockRestore();
      if (process === "restarted") agent = await f.make();
      // The agent is stopped, as its record and the end of the question say.
      expect(agent.principalControl()).toMatchObject({ stopped: true, sequence: 1 });
      expect(f.store.load().principalControl).toMatchObject({ stopped: true, sequence: 1 });
      const applied = () =>
        f.rows("principal-instruction").map(({ action, outcome }) => [action, outcome]);
      expect(await agent.receive(f.wire)).toMatchObject({ reason: "stopped-by-principal" });
      expect(applied()).toEqual([["stop", "applied"]]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "stopped-by-principal" }]);
      await agent.resume(resume);
      expect(agent.principalControl()).toMatchObject({ stopped: false, sequence: 2 });
      expect(applied()).toEqual([
        ["stop", "applied"],
        ["resume", "applied"],
      ]);
      expect(await agent.receive(f.wire)).toMatchObject({ disposition: "pending-approval" });
    });

    it.each([
      "opens",
      "ends",
    ])("removes entries whose time is over when a question %s", async (step) => {
      const f = await held();
      const state = f.store.load();
      const [entry] = Object.values(state.seen);
      const old = { ...required(entry), expiresAt: "2020-01-01T00:00:00.000Z" };
      f.store.save({ ...state, seen: { ...state.seen, "urn:msg:old": old } });
      const agent = await f.make();
      f.world.pass(1);
      if (step === "ends") await agent.stop(await instruct(f, "stop", 1));
      else await agent.receive(await f.sign([], f.world.key("new"), robin, { number: 2 }));
      expect(Object.keys(f.store.load().seen)).not.toContain("urn:msg:old");
    });

    it("ends a question whose time was over before the stop as a timeout", async () => {
      const f = await held();
      f.world.pass(3601);
      await f.agent.stop(await instruct(f, "stop", 1));
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "expired" }]);
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
    });

    it.each([
      ["a stop", 1, "same"],
      ["a stop", 1, "restarted"],
      ["the end of its time", 3601, "same"],
      ["the end of its time", 3601, "restarted"],
    ])("writes the whole end of a question that %s closed (after %s s, %s)", async (_, seconds, process) => {
      const f = await held();
      await onFile(f, async (open) => {
        const ledger = open();
        const agent = await f.make({ ledger });
        const append = ledger.append.bind(ledger);
        vi.spyOn(ledger, "append").mockImplementation((record, ...rest) => {
          if (record.type === "question-dropped") throw new Error("disk full");
          return append(record, ...rest);
        });
        const back = vi.spyOn(ledger, "takeBack").mockImplementation(() => {});
        f.world.pass(seconds);
        const stop = await instruct(f, "stop", 1);
        await agent.stop(stop).catch(() => {});
        back.mockRestore();
        const closing = () =>
          rowsOf(open(), "gate-decision").filter(
            ({ messageId, outcome }) => messageId === f.hold.message.id && outcome === "refuse",
          );
        expect(closing()).toHaveLength(1);
        expect(rowsOf(open(), "question-dropped")).toEqual([]);
        expect(Object.keys(f.store.load().trustHolds)).toEqual([f.id]);
        let next = agent;
        if (process === "restarted") {
          next = await f.make({ ledger: open() });
        } else vi.mocked(ledger.append).mockImplementation(append);
        f.world.pass(1);
        await next.stop(stop);
        const reason = seconds === 1 ? "stopped-by-principal" : "approval-denied";
        expect(closing().map((row) => [row.outcome, row.reason])).toEqual([["refuse", reason]]);
        expect(rowsOf(open(), "question-dropped")).toMatchObject([
          { reason: seconds === 1 ? "stopped-by-principal" : "expired" },
        ]);
        expect(rowsOf(open(), "approval")).toHaveLength(seconds === 1 ? 0 : 1);
        expect(f.store.load().trustHolds).toEqual({});
      });
    });

    it.each([
      ["a stop", 1],
      ["the end of their time", 3601],
    ])("ends every question once when the write breaks after the first (%s)", async (_, seconds) => {
      const f = await held();
      for (const number of [2, 3])
        await f.agent.receive(await f.sign([], f.world.key("new"), robin, { number }));
      const ids = Object.keys(f.store.load().trustHolds);
      expect(ids).toHaveLength(3);
      await onFile(f, async (open) => {
        const ledger = open();
        const agent = await f.make({ ledger });
        const append = ledger.append.bind(ledger);
        let closed = 0;
        vi.spyOn(ledger, "append").mockImplementation((record, ...rest) => {
          if (closed) throw new Error("disk full");
          const entry = append(record, ...rest);
          if (record.type === "question-dropped") closed++;
          return entry;
        });
        vi.spyOn(ledger, "takeBack").mockImplementation(() => {});
        f.world.pass(seconds);
        const stop = await instruct(f, "stop", 1);
        await agent.stop(stop).catch(() => {});
        expect(closed).toBe(1);
        expect(Object.keys(f.store.load().trustHolds)).toEqual(ids);
        const next = await f.make({ ledger: open() });
        await next.stop(stop);
        const reason = seconds === 1 ? "stopped-by-principal" : "expired";
        expect(rowsOf(open(), "question-dropped").map((row) => row.reason)).toEqual(
          ids.map(() => reason),
        );
        const refused = rowsOf(open(), "gate-decision").filter((row) => row.outcome === "refuse");
        expect(new Set(refused.map(({ messageId }) => messageId)).size).toBe(3);
        expect(refused).toHaveLength(3);
        expect(f.store.load().trustHolds).toEqual({});
      });
    });

    it("says that a stop was applied when the first write of that row did not reach the disk", async () => {
      const f = await held();
      await onFile(f, async (open) => {
        const ledger = open();
        const agent = await f.make({ ledger });
        const append = ledger.append.bind(ledger);
        let failed = false;
        vi.spyOn(ledger, "append").mockImplementation((record, ...rest) => {
          if (failed || record.type !== "principal-instruction") return append(record, ...rest);
          failed = true;
          const sync = vi.spyOn(fs, "fsyncSync").mockImplementationOnce(() => {
            throw new Error("disk error");
          });
          syncBuiltinESMExports();
          try {
            return append(record, ...rest);
          } finally {
            sync.mockRestore();
            syncBuiltinESMExports();
          }
        });
        f.world.pass(1);
        const stop = await instruct(f, "stop", 1);
        await agent.stop(stop).catch(() => {});
        expect(failed).toBe(true);
        await agent.stop(stop);
        expect(rowsOf(open(), "principal-instruction")).toMatchObject([
          { action: "stop", outcome: "applied" },
        ]);
        expect(rowsOf(open(), "question-dropped")).toHaveLength(1);
      });
    });

    it("ends the question when its answer comes late as an approval of an action", async () => {
      const f = await held();
      const yes = await f.answer("approve");
      f.world.pass(3601);
      expect((await f.agent.submitApproval(yes)).disposition).toBe("rejected");
      expect(f.rows("approval-refused")).toMatchObject([{ id: "urn:approval:approve" }]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "expired" }]);
      expect(f.store.load().trustHolds).toEqual({});
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
    });

    it.each([
      ["is still unknown", false],
      ["is established by then", true],
    ])("judges no message while the agent is stopped when its sender %s", async (_, established) => {
      const f = await held();
      f.world.pass(1);
      await f.agent.stop(await instruct(f, "stop", 1));
      const { seen } = f.store.load();
      if (established) f.world.set({ continuity: [] });
      const other = await f.sign([], f.world.key("new"), robin, { number: 2 });
      const agent = await f.make();
      const { length } = f.world.web.requests;
      for (const wire of [f.wire, other])
        expect(await agent.receive(wire)).toMatchObject({
          disposition: "rejected",
          reason: "stopped-by-principal",
        });
      expect(f.world.web.requests).toHaveLength(length);
      expect(agent.pendingTrustRequests()).toEqual({});
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(f.store.load().seen).toEqual(seen);
      await agent.resume(await instruct(f, "resume", 2));
      for (const wire of [f.wire, other])
        expect(await agent.receive(wire)).toMatchObject(
          established ? { admitted: true } : { disposition: "pending-approval" },
        );
    });

    it("ends a question at the time of the stop when a resume comes first", async () => {
      const f = await held();
      const resume = await instruct(f, "resume", 2);
      const stop = await instruct(f, "stop", 1);
      const agent = await f.make();
      const lookup = pausedLookup(f);
      const copy = agent.receive(f.wire);
      const both = await lookup.during(async () => {
        f.world.pass(1);
        const results = [agent.resume(resume), agent.stop(stop)];
        await new Promise((resolve) => setTimeout(resolve, 20));
        f.world.pass(3601);
        return results;
      });
      await copy;
      await Promise.all(await both());
      expect(f.rows("question-dropped")).toMatchObject([{ reason: "stopped-by-principal" }]);
      expect(f.rows("approval")).toEqual([]);
      expect(agent.principalControl()).toMatchObject({ stopped: false });
    });

    it.each([
      "deny",
      "approve",
    ] as const)("takes what a question was about from the question after a %s", async (decision) => {
      const f = await held();
      const entries = f.ledger.entries.bind(f.ledger);
      const [last] = entries().slice(-1);
      const row = {
        type: "trust-requested",
        producer: "core",
        digest: f.hold.digest,
        requestId: f.id,
        actionDigest: f.hold.digest,
        messageId: "urn:msg:unrelated",
        messageDigest: digestOf(f.hold.message),
        digestBasis: "message-object",
        rule: "urn:rule:unrelated",
        configuration: "urn:configuration:unrelated",
      };
      vi.spyOn(f.ledger, "entries").mockImplementation(() =>
        entries().flatMap((entry) =>
          entry.seq === last?.seq ? [entry, { ...entry, record: row }] : [entry],
        ),
      );
      // The key that the yes names isn't the sender's any more.
      if (decision === "approve")
        await f.world.web.publish(WEB.robin, [
          { key: f.world.key("robin"), for: "assertionMethod" },
          { key: f.world.key("other"), for: "authentication" },
        ]);
      const result = await f.agent.submitTrustDecision(f.id, await f.answer(decision));
      vi.mocked(f.ledger.entries).mockRestore();
      const [question] = f.rows("trust-requested");
      const about = {
        messageId: f.hold.message.id,
        messageDigest: digestOf(f.hold.message),
        configuration: CONFIG_ED25519,
      };
      if (decision === "deny")
        expect(f.rows("gate-decision").at(-1)).toMatchObject({ ...about, outcome: "refuse" });
      const type = decision === "deny" ? "approval" : "approval-refused";
      expect(question?.rule).toBeDefined();
      expect(f.rows(type)).toMatchObject([
        {
          ...about,
          actionDigest: f.hold.digest,
          rule: question?.rule,
          reason: decision === "deny" ? "approval-denied" : result.reason,
        },
      ]);
    });

    it.each([
      1, 2,
    ])("writes the decision again when %s writes in a row did not reach the disk", async (failures) => {
      const f = await held();
      await onFile(f, async (open) => {
        const ledger = open();
        const agent = await f.make({ ledger });
        const append = ledger.append.bind(ledger);
        let failed = 0;
        vi.spyOn(ledger, "append").mockImplementation((record, ...rest) => {
          const { type, outcome } = record as { type: string; outcome?: string };
          if (failed === failures || type !== "gate-decision" || outcome !== "refuse")
            return append(record, ...rest);
          failed++;
          const sync = vi.spyOn(fs, "fsyncSync").mockImplementationOnce(() => {
            throw new Error("disk error");
          });
          syncBuiltinESMExports();
          try {
            return append(record, ...rest);
          } finally {
            sync.mockRestore();
            syncBuiltinESMExports();
          }
        });
        f.world.pass(1);
        const stop = await instruct(f, "stop", 1);
        await agent.stop(stop).catch(() => {});
        expect(failed).toBe(failures);
        await agent.stop(stop);
        expect(
          rowsOf(open(), "gate-decision").filter(({ outcome }) => outcome === "refuse"),
        ).toMatchObject([{ actionDigest: f.hold.digest, reason: "stopped-by-principal" }]);
        expect(rowsOf(open(), "question-dropped")).toHaveLength(1);
      });
    });

    it("keeps the question after a yes when the mandate can't be checked now", async () => {
      const f = await held(bank);
      await f.world.web.publish(WEB.bank, [{ key: f.world.key("other"), for: "assertionMethod" }]);
      const yes = await f.answer("approve");
      const refused = await f.agent.submitTrustDecision(f.id, yes);
      expect(refused).toMatchObject({ disposition: "rejected", outbound: [] });
      expect(refused.reason).toBe("unknown-key");
      expect(Object.keys(f.store.load().trustHolds)).toEqual([f.id]);
      expect(Object.values(f.store.load().seen)).toMatchObject([
        { disposition: "pending-approval" },
      ]);
      await f.world.web.publish(WEB.bank, [{ key: f.world.key("bank"), for: "assertionMethod" }]);
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({ admitted: true });
    });

    it("writes the row about a late yes again when its first write was not saved", async () => {
      const f = await held();
      await onFile(f, async (open) => {
        const first = open();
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
        expect(rowsOf(open(), "approval-refused")).toHaveLength(1);
        const second = open();
        const again = await f.make({ ledger: second });
        for (let i = 0; i < 2; i++) await again.submitTrustDecision(f.id, yes);
        expect(rowsOf(second, "approval-refused")).toHaveLength(1);
        const { seq } = required(
          second.entries().find(({ record }) => record.type === "approval-refused"),
        );
        expect(seq).toBeLessThanOrEqual(again.recordHead().seq);
      });
    });

    it.each([
      ["representation-missing", false],
      ["representation-out-of-scope", true],
    ])("closes the question after a yes when the reason is %s", async (reason, withMandate) => {
      const f = await held(bank, {}, {}, withMandate, "urn:operation:other");
      const yes = await f.answer("approve");
      expect(await f.agent.submitTrustDecision(f.id, yes)).toMatchObject({
        disposition: "rejected",
        reason,
      });
      expect(f.store.load().trustHolds).toEqual({});
      expect(Object.values(f.store.load().seen)).toMatchObject([{ disposition: "rejected" }]);
      expect(f.rows("question-dropped")).toMatchObject([{ reason }]);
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

    const instruct = (
      f: Pick<Fixture, "receiver" | "world">,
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
        validUntil: later(f.world.at, 7200),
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
      ["nothing else", "a yes", "changed"],
      ["more evidence", "a yes", "changed"],
      ["nothing else", "a yes", "explained"],
      ["nothing else", "a copy", "explained"],
      ["more evidence", "a copy", "explained"],
    ])("lets a stop during the lookup win, with %s to ask for, after %s, the sender %s", async (more, retry, sender) => {
      const claims = more === "more evidence" ? [CLAIM] : [];
      const f = await held(robin, { actionClaims: [{ action: operation.id, claims }] });
      const agent = await f.make({}, { actionClaims: [{ action: operation.id, claims }] });
      const yes = await f.answer("approve");
      f.world.pass(1);
      const stop = await instruct(f, "stop", 1);
      const lookup = pausedLookup(f);
      if (sender === "explained") f.world.set({ continuity: [] });
      const answered =
        retry === "a yes" ? agent.submitTrustDecision(f.id, yes) : agent.receive(f.wire);
      const stopped = await lookup.during(() => agent.stop(stop));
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
