// AUTHORED-BY Codex GPT-6.2 Sol
import { describe, expect, it, vi } from "vitest";
import type { AnyMessage, EvidenceItem } from "../src/core/types.js";
import { claimSchema } from "../src/gates/inbound.js";
import { type SigningKey, signCompact } from "../src/mechanisms/jws.js";
import { TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519, CONFIG_WEBID } from "../src/profile/configurations.js";
import type { HandlerContext } from "../src/runtime/operations.js";
import { mandateOf } from "../src/scenarios/common.js";
import {
  acceptedRoot,
  CLAIM,
  PURPOSE,
  robinRoot,
  START,
  TrustWorld,
  WEB,
} from "../src/standins/trust-roots-world.js";
import { outlineOf } from "../src/trace/types.js";
import type { Continuity } from "../src/trust/roots/continuity.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

const from = { actor: WEB.bankAgent, onBehalfOf: WEB.bank };
const robin = { actor: WEB.robinAgent, onBehalfOf: WEB.robin };
const direct = robinRoot({ actions: [operation.id] });

async function fixture(world: TrustWorld, legacy = false, identity = principal, web = world.web) {
  const f = await controlsFixture();
  const receiver =
    identity === principal
      ? f.receiver
      : await f.cast.add(identity, mandateOf(identity.name, []), [operation.id]);
  const local = await TrustStore.load(f.cast.trust.get(identity.name));
  const { kid, publicJwk, alg } = world.key("bankAgent");
  const trust = await TrustStore.load({
    ...local.data,
    keys: [
      ...local.data.keys,
      { kid, publicJwk, alg, subject: WEB.bankAgent, party: WEB.bank, role: "actor" },
    ],
  });
  const onInvoke = vi.fn(async (_ctx: HandlerContext) => ({ type: "none" as const }));
  const runtime = await f.make({
    trust,
    identity,
    actorKeys: [receiver.actorKey],
    mandateJws: receiver.mandateJws,
    representationJws: receiver.representationJws,
    now: () => new Date(world.at),
    handlers: [{ ...f.handler, onInvoke }],
    gates: {
      sink: f.trace.sink("receiver"),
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
      ...(!legacy && {
        trustRoots: {
          principal: identity.party,
          configuration: CONFIG_ED25519,
          settings: () => ({
            ...world.settings,
            store: { ...world.settings.store, principal: identity.party },
          }),
          dereferencer: web,
          saveContinuity: (continuity: Continuity) => world.set({ continuity }),
        },
      }),
    },
  });
  const message = (id = 1, sender: AnyMessage["from"] = from, evidence: EvidenceItem[] = []) => {
    const base = f.message(id);
    return {
      ...base,
      to: { actor: identity.actor, party: identity.party },
      from: sender,
      createdAt: START,
      expiresAt: "2026-12-28T10:00:00.000Z",
      body: { ...base.body, purpose: PURPOSE },
      evidence,
    } as AnyMessage;
  };
  const signed = async (msg = message(), key = world.key("bankAgent")) => ({
    format: "awp-jws-compact/0.1",
    jws: await signCompact(key, TYP.message, msg),
  });
  const claim = async (
    key: SigningKey = world.key("bank"),
    issuer: string = WEB.bank,
  ): Promise<EvidenceItem> => ({
    role: "credential",
    format: "jws-compact",
    value: await signCompact(key, TYP.statement, {
      id: "urn:claim:registration",
      issuer,
      claimType: CLAIM,
      subject: WEB.bank,
      method: "observed",
      asOf: START,
    }),
  });
  const events = () => f.trace.events();
  const refused = async (wire: unknown, reason: string, verdict = "fail") => {
    const before = world.settings.continuity;
    const seen = structuredClone(runtime["state"].seen);
    const facts = runtime["gateMemory"].facts.size;
    const calls = onInvoke.mock.calls.length;
    const start = events().length;
    expect(await runtime.receive(wire)).toMatchObject({
      disposition: "rejected",
      reason,
      outbound: [],
    });
    const checks = events().slice(start);
    expect(checks).toContainEqual(
      expect.objectContaining({ verdict, reason, resolution: expect.anything() }),
    );
    expect(checks.some((e) => e.kind === "message-out" || e.kind === "store")).toBe(false);
    expect(onInvoke).toHaveBeenCalledTimes(calls);
    expect(runtime["state"].seen).toEqual(seen);
    expect(runtime["gateMemory"].facts.size).toBe(facts);
    expect(world.settings.continuity).toEqual(before);
    expect(runtime["state"].trustPins).toEqual([]);
  };
  return { runtime, message, signed, claim, events, refused, onInvoke };
}

describe("inbound trust roots", () => {
  it.each([
    "compact",
    "document",
  ])("resolves a %s sender and issuer before admission", async (format) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const msg = f.message(1, from, [await f.claim()]);
    const key = world.key("bankAgent");
    const wire =
      format === "compact"
        ? await f.signed(msg)
        : await writeMessagePacket(MessageNode.toNode(msg), {
            suite: "jws",
            key,
            created: START,
            verificationMethod: "urn:awp:key:" + key.kid,
          });
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "accepted",
      admitted: true,
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
    const checks = f.events().filter((e) => e.resolution);
    expect(checks).toContainEqual(
      expect.objectContaining({
        check: "integrity",
        verdict: "pass",
        resolution: expect.objectContaining({
          identity: expect.objectContaining({
            question: { identifier: WEB.bankAgent, role: "actor", kid: key.kid },
            method: expect.objectContaining({ kid: key.kid, alg: "EdDSA" }),
          }),
          authority: expect.objectContaining({
            question: expect.objectContaining({
              party: WEB.bank,
              purpose: PURPOSE,
              claimTypes: [CLAIM],
              actions: [operation.id],
            }),
          }),
          checkedAt: START,
          reuseUntil: expect.any(String),
        }),
      }),
    );
    expect(checks).toContainEqual(
      expect.objectContaining({
        check: "source",
        verdict: "pass",
        resolution: expect.objectContaining({
          identity: expect.objectContaining({
            question: { identifier: WEB.bank, role: "issuer", kid: world.key("bank").kid },
          }),
        }),
      }),
    );
    expect(world.settings.continuity.map((k) => k.role)).toEqual(
      expect.arrayContaining(["actor", "issuer"]),
    );
    expect(world.web.requests.some((r) => r.at === "https://northbank.example/")).toBe(false);
  });

  it.each([
    ["no route", "source-unknown"],
    ["missing key", "unknown-key"],
    ["wrong relationship", "sender-key-mismatch"],
    ["bad delegation", "evidence-invalid"],
    ["suspended", "source-not-authoritative"],
    ["withdrawn", "status-withdrawn"],
    ["blocked", "prohibited"],
    ["conflict", "indeterminate-policy"],
  ])("refuses %s even with an old pin", async (failure, reason) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    if (failure === "no route") world.accept();
    if (failure === "missing key") world.web.withdrawDocument(WEB.bankAgent);
    if (failure === "wrong relationship")
      await world.web.publish(WEB.bankAgent, [
        { key: world.key("bankAgent"), for: "assertionMethod" },
      ]);
    if (failure === "bad delegation") world.web.present(WEB.root, WEB.bank, ["bad"]);
    if (failure === "suspended") await world.says("register", "bank", { status: "suspended" });
    if (failure === "withdrawn") await world.says("root", "register", { status: "withdrawn" });
    if (failure === "blocked")
      world.set({
        policy: {
          ...world.settings.policy,
          blockedKeys: [{ kid: world.key("bankAgent").kid, from: START }],
        },
      });
    if (failure === "conflict")
      await world.web.reply(
        WEB.bank,
        world.reply("register", "bank"),
        world.reply("register", "bank", { keys: [world.key("other")] }),
      );
    await f.refused(await f.signed(), reason, failure === "conflict" ? "indeterminate" : "fail");
  });

  it("treats an outage as a first delivery on retry", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const wire = await f.signed(f.message(1, robin), world.key("robinAgent"));
    world.web.outage(WEB.robinAgent, "down");
    await f.refused(wire, "lookup-failed", "indeterminate");
    world.web.outage(WEB.robinAgent, undefined);
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "accepted",
      admitted: true,
    });
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it.each([
    false,
    true,
  ])("checks a changed key before asking the principal (%s)", async (principalDecides) => {
    const world = await TrustWorld.create();
    world.accept(direct);
    world.set({ domain: { principalDecides } });
    const f = await fixture(world);
    const old = world.key("robinAgent");
    const next = world.key("new");
    expect(await f.runtime.receive(await f.signed(f.message(1, robin), old))).toMatchObject({
      admitted: true,
    });
    const record = world.settings.continuity;
    world.pass(1);
    await world.web.publish(WEB.robinAgent, [{ key: next, for: "authentication" }]);
    const wire = await f.signed(f.message(2, robin), next);
    if (!principalDecides) await f.refused(wire, "source-unknown");
    else {
      expect(await f.runtime.receive(wire)).toMatchObject({
        disposition: "pending-approval",
        reason: "source-unknown",
        outbound: [],
      });
      const question = f.events().find((e) => e.kind === "ask-principal")?.chat?.text;
      expect(question).toContain(old.kid);
      expect(question).toContain(next.kid);
      expect(question).toContain(START);
      expect(Object.keys(f.runtime.pendingTrustRequests())).toHaveLength(1);
    }
    expect(world.settings.continuity).toEqual(record);
    expect(f.onInvoke).toHaveBeenCalledOnce();
  });

  it("keeps sender and issuer keys separate in both directions", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    await f.refused(await f.signed(f.message(), world.key("bank")), "unknown-key");
    await f.refused(
      await f.signed(f.message(2, from, [await f.claim(world.key("bankAgent"))])),
      "unknown-key",
    );
  });

  it("honours a block made during the lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          const doc = await lookup.document(address);
          world.set({
            policy: {
              ...world.settings.policy,
              blockedKeys: [{ kid: world.key("robinAgent").kid, from: START }],
            },
          });
          return doc;
        },
      };
    });
    await f.refused(await f.signed(f.message(1, robin), world.key("robinAgent")), "prohibited");
  });

  it("ignores a key and address supplied by the message and bounds requests before lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const key = world.key("other");
    const msg = f.message(1, robin);
    await f.refused(
      await f.signed(
        {
          ...msg,
          body: { ...msg.body, input: { jwk: key.publicJwk, jku: WEB.bank } },
        } as AnyMessage,
        key,
      ),
      "unknown-key",
    );
    expect(world.web.requests.map((r) => r.at)).toEqual([
      "https://robin.example/",
      "https://robin.example/agent",
    ]);
    world.web.requests.length = 0;
    expect(
      await f.runtime.receive(
        await f.signed({ ...msg, evidence: Array(100).fill(await f.claim()) }, key),
      ),
    ).toMatchObject({ reason: "bounds-exceeded" });
    expect(
      await f.runtime.receive(await f.signed({ ...msg, configuration: CONFIG_WEBID }, key)),
    ).toMatchObject({ reason: "unsupported-configuration" });
    expect(world.web.requests).toEqual([]);
  });

  it("isolates two principals using the same dereferencer", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const other = await TrustWorld.create();
    other.accept();
    const identity = { name: "other", actor: "urn:agent:other", party: "urn:party:other" };
    const g = await fixture(other, false, identity, world.web);
    const wire = await f.signed(f.message(1, robin), world.key("robinAgent"));
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
    await g.refused(await g.signed(g.message(1, robin), world.key("robinAgent")), "source-unknown");
    expect(other.settings.continuity).toEqual([]);
  });

  it("requires an independently verified proof before holding an unknown sender", async () => {
    const world = await TrustWorld.create();
    world.accept();
    world.set({ domain: { principalDecides: true } });
    const f = await fixture(world);
    const wire = await f.signed();
    await f.refused({ ...wire, jws: wire.jws.replace(/\.[^.]+$/, ".bad") }, "bad-signature");
    expect(f.runtime.pendingTrustRequests()).toEqual({});
    expect(await f.runtime.receive(wire)).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    const [id] = Object.keys(f.runtime.pendingTrustRequests());
    expect(await f.runtime.submitTrustDecision(required(id), "unverified")).toMatchObject({
      reason: "unsupported-configuration",
    });
    expect(world.settings.continuity).toEqual([]);
  });

  it("checks the sender again if an issuer lookup changes policy", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const begin = world.web.begin.bind(world.web);
    vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      if (sender === WEB.bank)
        world.set({
          policy: {
            ...world.settings.policy,
            blockedKeys: [{ kid: world.key("robinAgent").kid, from: START }],
          },
        });
      return begin(sender);
    });
    await f.refused(
      await f.signed(f.message(1, robin, [await f.claim()]), world.key("robinAgent")),
      "prohibited",
    );
  });

  it("does not save even the sender when an issuer is unreachable", async () => {
    const world = await TrustWorld.create();
    world.accept(direct, acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    world.web.outage(WEB.register, "down");
    const wire = await f.signed(f.message(1, robin, [await f.claim()]), world.key("robinAgent"));
    await f.refused(wire, "lookup-failed", "indeterminate");
    world.web.outage(WEB.register, undefined);
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
  });

  it("refuses an outbound request under the inbound-only configuration", async () => {
    const world = await TrustWorld.create();
    const f = await fixture(world);
    expect(
      await f.runtime.startInvocation({
        peer: { actor: WEB.bankAgent, party: WEB.bank },
        operation,
        input: {},
        basis: { kind: "public" },
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      }),
    ).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration", outbound: [] });
  });

  it("lets the handler check the admitted proof and its exact authority", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const item = await f.claim();
    f.onInvoke.mockImplementationOnce(async (ctx) => {
      const options = { typ: TYP.statement, role: "issuer" as const, schema: claimSchema };
      expect((await ctx.verify(item.value, options)).verification.outcome).toBe("valid");
      await expect(ctx.verify(item.value, { ...options, role: "actor" })).rejects.toMatchObject({
        reason: "unsupported-configuration",
      });
      const query = { source: WEB.bank, claimType: CLAIM, subject: WEB.bank };
      expect(ctx.assessSource(query).outcome).toBe("accepted");
      expect(ctx.assessSource({ ...query, subject: WEB.robin }).outcome).toBe("not-accepted");
      return { type: "none" };
    });
    const wire = await f.signed(f.message(1, from, [item]));
    expect(await f.runtime.receive(wire)).toMatchObject({ admitted: true });
    const context = required(f.onInvoke.mock.calls[0])[0];
    // Outside the receive, the proof no longer has a live resolver.
    await expect(
      context.verify(item.value, { typ: TYP.statement, role: "issuer", schema: claimSchema }),
    ).rejects.toMatchObject({ reason: "unsupported-configuration" });
  });

  it("does not admit a batch with a second untrusted issuer", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id] }));
    const f = await fixture(world);
    const first = await f.claim();
    const second = await f.claim(world.key("robin"), WEB.robin);
    await f.refused(await f.signed(f.message(1, from, [first, second])), "source-unknown");
  });

  it("requires the operation and each claim kind to be inside the sender scope", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ actions: [operation.id], claimTypes: [] }));
    const f = await fixture(world);
    await f.refused(await f.signed(f.message(1, from, [await f.claim()])), "source-unknown");
    world.accept(acceptedRoot());
    await f.refused(await f.signed(), "source-unknown");
  });

  it("does not accept a sender's key for a direct issuer even when both uses are listed", async () => {
    const world = await TrustWorld.create();
    world.accept(direct);
    const f = await fixture(world);
    const key = world.key("robin");
    await world.web.publish(WEB.robin, [
      { key, for: "authentication" },
      { key, for: "assertionMethod" },
    ]);
    const sender = { actor: WEB.robin, onBehalfOf: WEB.robin };
    await f.refused(
      await f.signed(f.message(1, sender, [await f.claim(key, WEB.robin)]), key),
      "sender-key-mismatch",
    );
  });

  it("keeps the legacy outline when a roots gate runs in the same process", async () => {
    const world = await TrustWorld.create();
    const legacy = async () => {
      const f = await fixture(world, true);
      expect(await f.runtime.receive(await f.signed())).toMatchObject({ admitted: true });
      return JSON.stringify(outlineOf({ events: f.events() }));
    };
    const before = await legacy();
    expect(world.web.requests).toEqual([]);
    const f = await fixture(world);
    await f.refused(await f.signed(), "source-unknown");
    expect(await legacy()).toBe(before);
  });
});
