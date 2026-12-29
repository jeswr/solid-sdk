// AUTHORED-BY Codex GPT-6.2 Sol
import { describe, expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { mandateOf, permit } from "../src/fixtures/credentials.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { TYP } from "../src/mechanisms/statements.js";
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
import { normaliseState } from "../src/store/state.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

const root = acceptedRoot({ actions: [operation.id] });
const direct = robinRoot({ actions: [operation.id] });
const bank = { actor: WEB.bankAgent, party: WEB.bank };
const robin = { actor: WEB.robin, party: WEB.robin };

async function fixture(
  hold = false,
  maxEvidenceItems = 16,
  flush?: () => Promise<boolean>,
  bounded = false,
  messageOnly = false,
) {
  const world = await TrustWorld.create();
  world.accept(root, direct);
  await world.web.publish(WEB.robin, [
    { key: world.key("robin"), for: "assertionMethod" },
    { key: world.key("robinAgent"), for: "authentication" },
  ]);
  const f = await controlsFixture(hold, !hold);
  const receiver = messageOnly
    ? await reissue(f.receiver, {
        now: f.now(),
        mandate: mandateOf(
          "receiver",
          [{ type: "permission", action: "use", target: operation.id }],
          [{ type: "permission", action: "distribute", target: "urn:claim:registration" }],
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
      handlers: [{ ...f.handler, onInvoke }],
      limits: { maxEvidenceItems },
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
  const wire = async (evidence: { role: string; format: string; value: string }[] = []) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(world.key("robinAgent"), TYP.message, {
      ...f.message(1),
      from: { actor: WEB.robin, onBehalfOf: WEB.robin },
      createdAt: START,
      expiresAt: later(START, 3600),
      body: { ...f.message(1).body, purpose: PURPOSE },
      evidence,
    }),
  });
  const approve = async (agent = runtime, decision: "approve" | "deny" = "approve") => {
    const pending = required(agent.pendingApprovals()[0]);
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
  ])("only records the arrival of a retry with %s reply", async (mode) => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    f.onInvoke.mockReturnValueOnce(
      mode === "none" ? { type: "none" } : { type: "deliver", output: {}, evidence: [item] },
    );
    const wire = await f.wire([item]);
    const first = await f.runtime.receive(wire);
    expect(first.disposition).toBe(mode === "none" ? "accepted" : "pending-approval");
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

  it.each([
    "root-removed",
    "expired",
    "blocked",
    "method-changed",
  ])("shows where a retained issuer path ended at release and dispatch: %s", async (ended) => {
    for (const dispatch of [false, true]) {
      const f = await fixture();
      const w = f.world;
      const item = await statement(w);
      if (ended === "expired") w.accept({ ...root, expiresAt: later(START, 10) }, direct);
      if (ended === "method-changed") w.accept({ ...direct, root: WEB.bank }, direct);
      const end = async () => {
        if (ended === "method-changed") {
          await w.web.publish(WEB.bank, [{ key: w.key("new"), for: "assertionMethod" }]);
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
    expect(saved?.approvedIntent?.parameters.recipientKey).toEqual({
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

  it.each([
    true,
    false,
  ])("records the exact key question and its answer (opening description %s)", async (discover) => {
    const f = await fixture();
    await f.start();
    f.world.set({ domain: { principalDecides: true } });
    await f.world.web.publish(WEB.bankAgent, [{ key: f.world.key("new"), for: "authentication" }]);
    const held = await f.start(bank, {}, discover);
    const actionDigest = required(held.pendingApproval).actionDigest;
    const question = required(
      f.trace.events().find((e) => e.kind === "ask-principal" && e.actionDigest === actionDigest),
    ).caption;
    await f.approve();
    const rows = f.ledger.entries().map((e) => e.record);
    expect(rows).toContainEqual(
      expect.objectContaining({
        type: "gate-decision",
        outcome: "ask-principal",
        actionDigest,
        question,
        principal: principal.party,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ type: "approval", actionDigest, decision: "approve" }),
    );
  });

  it.each([
    "approve",
    "deny",
    "expire-key",
  ] as const)("asks separately about a statement after key review, then %s", async (decision) => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    f.world.set({ domain: { principalDecides: true } });
    f.onInvoke.mockImplementationOnce(async () => {
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("new"), for: "authentication" },
        { key: f.world.key("robinAgent"), for: "authentication" },
      ]);
      return { type: "deliver", output: {}, evidence: [item] };
    });
    const wire = await f.wire([item]);
    const first = await f.runtime.receive(wire);
    expect(first).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
      outbound: [],
    });
    const key = required(first.pendingApproval);
    expect(key.intent.parameters.recipientReview).toEqual(expect.any(String));
    const second = await f.approve(await f.make());
    expect(second).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
      outbound: [],
    });
    const disclosure = required(second.pendingApproval);
    expect(disclosure.actionDigest).not.toBe(key.actionDigest);
    expect(disclosure.intent.parameters.recipientReview).toBeUndefined();
    expect(
      f.trace
        .events()
        .find((e) => e.kind === "ask-principal" && e.actionDigest === disclosure.actionDigest)?.chat
        ?.text,
    ).toContain("registration");
    expect(f.store.load().outbox).toEqual({});
    const agent = await f.make();
    if (decision === "expire-key") f.world.pass(10);
    const result = await f.approve(agent, decision === "deny" ? "deny" : "approve");
    if (decision === "deny") {
      expect(result).toMatchObject({ reason: "approval-denied", outbound: [] });
      expect(f.store.load().outbox).toEqual({});
      return;
    }
    expect(result.outbound).toHaveLength(1);
    expect(f.store.load().outbox[result.outbound[0]!.id]?.approval).toBe(disclosure.actionDigest);
    if (decision === "expire-key") {
      f.world.pass(290);
      const entry = required(result.outbound[0]);
      const send = vi.fn();
      const reopened = await f.make();
      expect(
        await reopened.transmit(
          {
            messageId: entry.id,
            wireDigest: wireDigest(entry.wire),
            binding: "direct",
            externalId: entry.id,
          },
          { send },
        ),
      ).toMatchObject({ status: "refused", reason: "approval-required" });
      expect(send).not.toHaveBeenCalled();
      expect((await reopened.receive(wire)).outbound).toEqual([]);
      return;
    }
    const retry = await (await f.make()).receive(wire);
    expect(retry).toMatchObject({ disposition: "duplicate", outbound: result.outbound });
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("asks about the statement even when the reply has an action", async () => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    f.world.set({ domain: { principalDecides: true } });
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("new"), for: "authentication" },
        { key: f.world.key("robinAgent"), for: "authentication" },
      ]);
      return {
        type: "deliver",
        output: {},
        evidence: [item],
        intent: f.handler.intentForInvoke!(ctx, {}),
      };
    });
    const wire = await f.wire([item]);
    const first = await f.runtime.receive(wire);
    expect(first).toMatchObject({ disposition: "pending-approval", outbound: [] });
    expect(first.pendingApproval?.intent.parameters.recipientReview).toEqual(expect.any(String));
    const second = await f.approve(await f.make());
    expect(second).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
      outbound: [],
    });
    expect(second.pendingApproval?.actionDigest).not.toBe(first.pendingApproval?.actionDigest);
    const result = await f.approve(await f.make());
    expect(result.outbound).toHaveLength(1);
    const retry = await (await f.make()).receive(wire);
    expect(retry).toMatchObject({ disposition: "duplicate", outbound: result.outbound });
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("refuses a saved continuation that changes the question", async () => {
    const f = await fixture();
    await f.start();
    f.world.set({ domain: { principalDecides: true } });
    await f.world.web.publish(WEB.bankAgent, [{ key: f.world.key("new"), for: "authentication" }]);
    const held = await f.start(bank, {}, true);
    const state = f.store.load();
    const pending = state.pending[held.pendingApproval!.actionDigest]!;
    Reflect.deleteProperty(pending.continuation as object, "recipientReview");
    f.store.save(state);
    expect(await f.approve(await f.make())).toMatchObject({
      reason: "approval-mismatch",
      outbound: [],
    });
  });

  it("gives a reply again without treating its key review as content approval", async () => {
    const f = await fixture(false, 16, undefined, false, true);
    const item = await statement(f.world);
    const allowed = await reissue(f.receiver, {
      now: f.now(),
      mandate: mandateOf("receiver", [
        { type: "permission", action: "use", target: operation.id },
        { type: "permission", action: "distribute", target: "urn:claim:registration" },
      ]),
      representationOperations: [operation.id],
      validityDays: 60,
    });
    const agent = await f.make({ mandateJws: allowed.mandateJws });
    f.world.set({ domain: { principalDecides: true } });
    f.onInvoke.mockImplementationOnce(async () => {
      await f.world.web.publish(WEB.robin, [
        { key: f.world.key("robin"), for: "assertionMethod" },
        { key: f.world.key("new"), for: "authentication" },
        { key: f.world.key("robinAgent"), for: "authentication" },
      ]);
      return { type: "deliver", output: {}, evidence: [item] };
    });
    const wire = await f.wire([item]);
    const held = await agent.receive(wire);
    expect(held.pendingApproval?.intent.parameters.recipientReview).toEqual(expect.any(String));
    const sent = await f.approve(agent);
    expect(sent.outbound).toHaveLength(1);
    const reopened = await f.make({ mandateJws: allowed.mandateJws });
    const before = f.trace.events().length;
    expect(await reopened.receive(wire)).toMatchObject({ outbound: sent.outbound });
    const checks = f.trace
      .events()
      .slice(before)
      .filter((e) => e.kind === "check");
    expect(checks.some((e) => e.check === "limits-approval")).toBe(true);
    expect(checks.some((e) => e.reason === "approval-given")).toBe(false);
  });

  it("asks for action approval separately after a recipient change", async () => {
    const f = await fixture(true);
    const w = f.world;
    const { kid, alg, publicJwk } = w.key("bankAgent");
    w.set({
      domain: { principalDecides: true },
      continuity: [
        { identifier: WEB.bankAgent, role: "actor", kid, alg, publicJwk, lastVerified: START },
      ],
    });
    await w.web.publish(WEB.bankAgent, [{ key: w.key("new"), for: "authentication" }]);
    const first = await f.start();
    expect(first).toMatchObject({ disposition: "pending-approval", reason: "source-unknown" });
    const second = await f.approve(await f.make());
    expect(second).toMatchObject({ disposition: "pending-approval", outbound: [] });
    expect(second.pendingApproval?.actionDigest).not.toBe(first.pendingApproval?.actionDigest);
    expect((await f.approve(await f.make())).outbound).toHaveLength(1);
  });

  it("asks about both fingerprints for a held opening message", async () => {
    const f = await fixture();
    await f.start();
    f.world.set({ domain: { principalDecides: true } });
    await f.world.web.publish(WEB.bankAgent, [{ key: f.world.key("new"), for: "authentication" }]);
    const held = await f.start(bank, {}, true);
    const question = f.trace
      .events()
      .find(
        (e) => e.kind === "ask-principal" && e.actionDigest === held.pendingApproval?.actionDigest,
      );
    expect(question?.caption).toContain("nothing signed explains it");
    expect(question?.caption).toContain(f.world.key("bankAgent").kid);
    expect(question?.caption).toContain(f.world.key("new").kid);
    expect(question?.caption).toContain(START);
    const approved = await f.approve();
    expect(approved.outbound).toHaveLength(1);
    expect(f.world.settings.continuity).toContainEqual(
      expect.objectContaining({ kid: f.world.key("new").kid }),
    );
    expect(gateRunProblems(f.trace.events())).toEqual([]);
  });

  it("binds a fresh approval to the changed method", async () => {
    const f = await fixture();
    expect((await f.start()).outbound).toHaveLength(1);
    f.world.set({ domain: { principalDecides: true } });
    await f.world.web.publish(WEB.bankAgent, [{ key: f.world.key("new"), for: "authentication" }]);
    expect(await f.start()).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
      outbound: [],
    });
    expect((await f.approve()).outbound).toHaveLength(1);
    expect(f.world.settings.continuity).toContainEqual(
      expect.objectContaining({ kid: f.world.key("new").kid }),
    );
  });

  it.each([
    "bounded",
    "blocked",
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
    f.world.accept();
    await task("urn:task:two");
    expect(execute).toHaveBeenCalledOnce();
    f.check("fail", "source-unknown");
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
