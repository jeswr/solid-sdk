// AUTHORED-BY Claude Opus 5.6
/** Limits that a mandate sets on the terms of an offer (MG-7, MG-8), through two real runtimes. */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DirectBus } from "../src/bindings/direct.js";
import { DIRECT_HTTP_PATH, DirectHttpBinding } from "../src/bindings/direct-http.js";
import { digestOf } from "../src/core/canonical.js";
import type { ActionIntent, Iri, JsonObject } from "../src/core/types.js";
import { mandateOf, permit } from "../src/fixtures/credentials.js";
import { NORTH, SAM } from "../src/fixtures/mortgage.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import {
  evaluateIntent,
  mandateSchema,
  type OwnerMandate,
  signMandate,
  statusMandateSchema,
  type TermLimits,
} from "../src/mechanisms/mandate.js";
import type { PolicyEngine } from "../src/mechanisms/policy-engine.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { policyDataset, policyFromStore } from "../src/model/store/policy.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentVocabulary } from "../src/profile/content.js";
import { PURPOSE } from "../src/profile/vocabulary.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast } from "../src/scenarios/common.js";
import { MemoryStateStore } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { describeApprovalEvidence } from "../src/wire/approval-release.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

const OFFER = { id: "urn:test:op:offer", version: "1" } as const;
const MODEL = { id: "urn:test:model:offer", version: "1" } as const;
const LIMITS: TermLimits = {
  operation: OFFER.id,
  terms: [
    { id: "urn:test:limit:loan", term: "loan", label: "loan", max: 400_000, unit: "USD" },
    { id: "urn:test:limit:rate", term: "rate", label: "rate", max: 5.5, unit: "percent" },
    { id: "urn:test:limit:monthly", term: "monthly", label: "payment", max: 2_300, unit: "USD" },
    { id: "urn:test:limit:fees", term: "fees", label: "fees", max: 1_500, unit: "USD" },
  ],
};
const TERMS: JsonObject = {
  loan: { value: 380_000, unit: "USD" },
  rate: { value: 4.6, unit: "percent" },
  monthly: { value: 1_948, unit: "USD" },
  fees: { value: 995, unit: "USD" },
};

const base = {
  description: {
    id: OFFER.id,
    version: OFFER.version,
    label: "A binding offer (synthetic)",
    pattern: "negotiate" as const,
    access: "represented" as const,
    roles: ["initiator", "responder"] as ("initiator" | "responder")[],
    models: [MODEL],
    purposes: [PURPOSE.mortgageApplication],
    effects: ["a binding agreement"],
    outcomes: ["accepted or refused"],
  },
  termsSchema: z.record(z.string(), z.unknown()) as unknown as z.ZodType<JsonObject>,
  contentProfile: {
    vocabulary: Object.fromEntries(
      ["loan", "rate", "monthly", "fees"].flatMap((term) => [
        [`terms.${term}.value`, { type: "number" as const }],
        [`terms.${term}.unit`, { type: "code" as const, values: ["USD", "GBP", "percent"] }],
      ]),
    ),
  },
  requiresRepresentation: false,
  onAgreement: () => ({ requiredOutcomes: ["self" as const] }),
};

const intent = (ctx: HandlerContext, termsDigest: string): ActionIntent => ({
  operation: OFFER.id,
  action: "use",
  target: OFFER.id,
  purpose: PURPOSE.mortgageApplication,
  ...(ctx.peer.party ? { recipient: ctx.peer.party } : {}),
  parameters: { termsDigest },
  conversation: ctx.conversation.id,
});

/** Sam's own statement that this agent acts for Sam goes with an acceptance. */
const PAPER = permit(
  "distribute",
  "urn:awp:representation:9bee9851dc6b465da3e8823e6485c61c:1794560400000",
  [PURPOSE.mortgageApplication],
  [NORTH.party],
  "#paper",
);

async function offer(
  terms: JsonObject,
  options: {
    limits?: TermLimits | null;
    approval?: boolean;
    /** A permission for the same offers that sets no limits and comes first. */
    unlimitedFirst?: boolean;
    /** People who must each approve an acceptance. */
    people?: string[];
    /** Sam must approve each message that carries the statement that the agent acts for Sam. */
    paper?: boolean;
    /** Both agents use version 0.2 of the commitments profile, where a step can wait. */
    waiting?: boolean;
    /** Sam's agent states how long it keeps its record, so each question has an entry for its end. */
    recordPolicy?: { period: string } | undefined;
    /** Values that only the lender's agent lets out, so that Sam's agent has to judge them. */
    lenderVocabulary?: ContentVocabulary;
    /** An offer that Sam's agent admits and refuses before this one. */
    before?: JsonObject;
    /** Sam's agent can give access to a pod with a reply. */
    accessPod?: boolean;
    intent?: (intent: ActionIntent) => ActionIntent;
  } = {},
) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const { limits = LIMITS } = options;
  const accept = {
    ...permit("use", OFFER.id, [PURPOSE.mortgageApplication], [NORTH.party], "#accept"),
    ...(limits ? { termLimits: limits } : {}),
    ...(options.people
      ? {
          approvals: {
            count: options.people.length,
            people: options.people,
            distinctFromRequester: true,
          },
        }
      : {}),
  };
  const other = permit("use", "urn:test:op:other", [PURPOSE.mortgageApplication], undefined, "#o");
  const { termLimits: _limits, ...unlimited } = { termLimits: undefined, ...accept };
  const permissions = options.unlimitedFirst
    ? [{ ...unlimited, id: "urn:test:permission:unlimited" as const }, accept]
    : [accept];
  await cast.add(
    SAM,
    options.approval
      ? mandateOf("m", [other], permissions)
      : mandateOf("m", [...permissions, other], options.paper ? [PAPER] : []),
    [OFFER.id],
  );
  await cast.add(NORTH, mandateOf("n", [permit("use", OFFER.id, [PURPOSE.mortgageApplication])]), [
    OFFER.id,
  ]);
  cast.introduce(SAM.name, NORTH.name);
  for (const party of options.people ?? []) {
    await cast.add(
      { name: party, party, actor: `${party}:agent`, email: "agent@approver.example" },
      mandateOf("p", [], []),
      [],
    );
    cast.introduce(SAM.name, party);
  }
  const consumer: OperationHandler = {
    ...base,
    intentForProposal: (ctx, body) => intent(ctx, digestOf(body)),
    onProposal: (ctx, body) => {
      if (options.before && body.termsDigest === digestOf(options.before))
        return { type: "refuse", reason: "invalid-terms" };
      const honest = intent(ctx, body.termsDigest);
      return { type: "accept", intent: options.intent?.(honest) ?? honest };
    },
  };
  const lender: OperationHandler = {
    ...base,
    intentForProposal: (ctx, body) => intent(ctx, digestOf(body)),
    contentProfile: {
      vocabulary: { ...base.contentProfile.vocabulary, ...options.lenderVocabulary },
    },
  };
  const store = new MemoryStateStore();
  const gates = options.waiting
    ? { configuration: { ...BASELINE, versions: { commitments: "0.2" } } }
    : {};
  const sam = await cast.runtime(SAM.name, [consumer], [], [CONFIG_ED25519], {
    store,
    gates,
    ...(options.recordPolicy ? { recordPolicy: options.recordPolicy } : {}),
  });
  if (options.accessPod) Object.assign(sam.runtime["options"].gates!, { accessPod: {} });
  const north = await cast.runtime(NORTH.name, [lender], [], [CONFIG_ED25519], { gates });
  const bus = new DirectBus().register(sam.runtime, north.runtime);
  const propose = async (offered: JsonObject) => {
    const step = await north.runtime.startNegotiation({
      peer: { actor: SAM.actor, party: SAM.party },
      operation: OFFER,
      terms: offered,
      models: [MODEL],
    });
    bus.send(north.runtime, step);
    await bus.run();
    return step;
  };
  if (options.before) await propose(options.before);
  const out = await propose(terms);
  const conversation = out.conversation as string;
  return {
    cast,
    sam,
    north,
    bus,
    conversation,
    advance: (ms: number) => {
      time += ms;
    },
    /** Sam's agent started again on its saved state and record. */
    open: async (
      extra: {
        trackHandOff?: boolean;
        mandateJws?: string;
        recordPolicy?: { period: string } | undefined;
      } = {},
    ) => {
      const agent = cast.get(SAM.name);
      const trust = await TrustStore.load(cast.trust.get(SAM.name));
      return AgentRuntime.create({
        identity: { actor: SAM.actor, party: SAM.party, operator: SAM.operator },
        actorKeys: [agent.actorKey],
        trust,
        mandateJws: agent.mandateJws,
        representationJws: agent.representationJws,
        accepted: [CONFIG_ED25519],
        handlers: [consumer],
        store,
        ledger: sam.ledger,
        now,
        gates: { resolver: cast.ownListResolver(SAM.name, trust), ...gates },
        ...extra,
      });
    },
    /** The next version of Sam's mandate, which by default allows a rate of at most 4.5 percent. */
    tighter: (
      people?: string[],
      rate: { max?: number; unit?: string } = { max: 4.5 },
      /** The version, and whether the paper that goes with an acceptance may no longer be shared. */
      {
        version = 2,
        withoutPaper = false,
        approvers,
        forbidden = false,
        validUntil,
      }: {
        validUntil?: string;
        version?: number;
        withoutPaper?: boolean;
        approvers?: string[];
        /** Whether the mandate now prohibits the acceptance as such. */
        forbidden?: boolean;
      } = {},
    ) => {
      const agent = cast.get(SAM.name);
      const current = decodeCompactPayload(agent.mandateJws) as unknown as OwnerMandate;
      const lower = {
        ...LIMITS,
        terms: LIMITS.terms.map((t) => (t.term === "rate" ? { ...t, ...rate } : t)),
      };
      const change = (policy: OwnerMandate["autonomous"]) => ({
        ...policy,
        ...(withoutPaper || forbidden
          ? {
              prohibitions: [
                ...(policy.prohibitions ?? []),
                {
                  id: "urn:test:prohibition:new" as const,
                  type: "prohibition" as const,
                  action: forbidden ? ("use" as const) : PAPER.action,
                  target: forbidden ? OFFER.id : PAPER.target,
                },
              ],
            }
          : {}),
        permissions: policy.permissions?.map((p) =>
          p.target === OFFER.id
            ? {
                ...p,
                termLimits: lower,
                ...(approvers
                  ? { approvals: { count: 1, people: approvers, distinctFromRequester: true } }
                  : {}),
              }
            : people && p.target === PAPER.target
              ? { ...p, approvals: { count: 1, people, distinctFromRequester: true } }
              : p,
        ),
      });
      return signMandate(agent.ownerKey, {
        ...current,
        version,
        ...(validUntil ? { validUntil } : {}),
        autonomous: change(current.autonomous),
        withApproval: change(current.withApproval),
      });
    },
    accepted: () => north.runtime.agreements().length,
    pending: () => sam.runtime.pendingApprovals(),
    stop: (verdict = "fail") =>
      sam.ledger
        .entries()
        .map((entry) => entry.record as JsonObject)
        .findLast((r) => r.type === "gate-check" && r.check === "mandate" && r.verdict === verdict),
    /** Every recorded check that a limit on an offer's terms decided. */
    limitStops: () =>
      sam.ledger
        .entries()
        .map((entry) => entry.record as JsonObject)
        .filter((r) => r.type === "gate-check" && r.reason === "limit-exceeded"),
  };
}

describe("a mandate's limits on the terms of an offer", () => {
  it("lets the agent accept an offer within, or exactly at, every limit", async () => {
    const run = await offer(TERMS);
    expect(run.accepted()).toBe(1);
    // The record names the offer whose terms met the limits.
    expect(run.stop("pass")).toMatchObject({ termsDigest: digestOf(TERMS) });
    const atLimit = Object.fromEntries(
      LIMITS.terms.map(({ term, max, unit }) => [term, { value: max, unit }]),
    );
    expect((await offer(atLimit)).accepted()).toBe(1);
  });

  it.each(LIMITS.terms)("stops an offer whose $term alone is over the limit", async (limit) => {
    for (const approval of [false, true]) {
      const run = await offer(
        { ...TERMS, [limit.term]: { value: limit.max + 0.1, unit: limit.unit } },
        { approval },
      );
      expect(run.accepted()).toBe(0);
      expect(run.pending()).toEqual([]);
      expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
      expect(JSON.stringify(run.stop())).toContain(limit.id);
    }
  });

  const text: ContentVocabulary = {
    "terms.rate.value": { type: "code", values: ["4.6"] },
  };
  const extra: ContentVocabulary = {
    "terms.rate.for": { type: "code", values: ["one year"] },
  };
  it.each<[string, unknown, ContentVocabulary?]>([
    ["missing", undefined],
    ["a bare number", 4.6, { "terms.rate": { type: "number" } }],
    ["text", { value: "4.6", unit: "percent" }, text],
    ["another unit", { value: 4.6, unit: "GBP" }],
    ["negative", { value: -1, unit: "percent" }],
    ["qualified by an extra member", { value: 4.6, unit: "percent", for: "one year" }, extra],
  ])("never passes a limited term that is %s", async (_name, rate, lenderVocabulary) => {
    const { rate: _rate, ...rest } = TERMS;
    const offered = { ...rest, ...(rate === undefined ? {} : { rate }) } as JsonObject;
    const run = await offer(offered, { lenderVocabulary });
    expect(run.accepted()).toBe(0);
    expect(run.pending()).toEqual([]);
    expect(run.stop("indeterminate")).toMatchObject({ reason: "indeterminate-policy" });
    expect(JSON.stringify(run.stop("indeterminate"))).toContain("urn:test:limit:rate");
    const free = await offer(offered, { lenderVocabulary, limits: null });
    expect(free.accepted()).toBe(1);
  });

  it.each([
    ["another target", (i: ActionIntent) => ({ ...i, target: "urn:test:op:other" })],
    [
      "another offer",
      (i: ActionIntent) => ({ ...i, parameters: { termsDigest: digestOf(TERMS) } }),
    ],
    ["no offer", (i: ActionIntent) => ({ ...i, parameters: {} })],
  ])("reads the terms of the accepted offer when the action names %s", async (_n, change) => {
    const over = { ...TERMS, rate: { value: 6.1, unit: "percent" } };
    // Sam's agent holds both offers, so either digest finds one.
    const run = await offer(over, { intent: change, before: TERMS });
    expect(run.accepted()).toBe(0);
    // The record names the offer that was checked, not the one that the action states.
    expect(run.stop()).toMatchObject({ reason: "limit-exceeded", termsDigest: digestOf(over) });
    expect(JSON.stringify(run.stop())).toContain("urn:test:limit:rate");
    const within = await offer({ ...TERMS, fees: { value: 1, unit: "USD" } }, { intent: change });
    expect(within.accepted()).toBe(1);
  });

  it("applies the limits when a permission without any would have allowed the action", async () => {
    const over = { ...TERMS, rate: { value: 6.1, unit: "percent" } };
    for (const approval of [false, true]) {
      const run = await offer(over, { approval, unlimitedFirst: true });
      expect(run.accepted()).toBe(0);
      expect(run.pending()).toEqual([]);
      expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
    }
  });

  it.each([
    ["over", { max: 4.5 }, "limit-exceeded"],
    ["not comparable with", { unit: "GBP" }, "indeterminate-policy"],
  ] as const)("refuses for good a held acceptance whose terms are %s a new limit", async (_n, rate, reason) => {
    const run = await offer(TERMS, { paper: true, waiting: true });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const approval = await run.cast.approval(SAM.name, digest, run.conversation);
    const mandateJws = await run.tighter(undefined, rate);
    expect(await runtime.reloadMandate(mandateJws)).toMatchObject({ ok: true });
    const waits = (agent: AgentRuntime) =>
      Object.keys(agent["state"].domain).filter((key) => key.startsWith("_agreementWait:"));
    expect(await runtime.submitApproval(approval)).toMatchObject({
      disposition: "rejected",
      reason,
      outbound: [],
    });
    expect(waits(runtime)).toEqual([]);
    expect(run.pending()).toEqual([]);
    runtime.close();
    const reopened = await run.open({ mandateJws });
    expect((await reopened.recover()).outbound).toEqual([]);
    expect(waits(reopened)).toEqual([]);
    expect(reopened.agreements()).toEqual([]);
  });

  it.each([
    [undefined, false],
    [{ unit: "GBP" }, true],
  ])("ends a step that waits only if its terms fail the limits (new limit: %j)", async (rate, ends) => {
    const run = await offer(TERMS, { paper: true, waiting: true });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const approval = await run.cast.approval(SAM.name, digest, run.conversation);
    // Something else that cannot be decided yet leaves the step waiting.
    const undecided = vi
      .spyOn(
        runtime as unknown as { heldReleaseRefusal: () => Promise<{ reason: string }> },
        "heldReleaseRefusal",
      )
      .mockResolvedValue({ reason: "indeterminate-policy" });
    expect(await runtime.submitApproval(approval)).toMatchObject({
      disposition: "pending-agreement",
    });
    const waits = () =>
      Object.keys(runtime["state"].domain).filter((key) => key.startsWith("_agreementWait:"));
    await runtime.recover();
    expect(waits()).toHaveLength(1);
    undecided.mockRestore();
    if (rate)
      expect(await runtime.reloadMandate(await run.tighter(undefined, rate))).toMatchObject({
        ok: true,
      });
    const { outbound } = await runtime.recover();
    expect(waits()).toEqual([]);
    expect(outbound.filter(({ kind }) => kind === "accept")).toHaveLength(ends ? 0 : 1);
  });

  it("does not hold the agent's own proposal to the limits on what it accepts", async () => {
    const run = await offer(TERMS);
    const step = await run.sam.runtime.startNegotiation({
      discover: false,
      configuration: CONFIG_ED25519,
      peer: { actor: NORTH.actor, party: NORTH.party },
      operation: OFFER,
      terms: { ...TERMS, rate: { value: 6.1, unit: "percent" } },
      models: [MODEL],
    });
    expect(step.disposition).not.toBe("rejected");
    expect(step.outbound.map(({ kind }) => kind)).toEqual(["propose"]);
  });

  it("keeps an approved acceptance that waits in the queue from leaving over a new limit", async () => {
    const run = await offer(TERMS, { approval: true });
    const digest = run.pending()[0]?.actionDigest as string;
    run.sam.runtime.close();
    const runtime = await run.open({ trackHandOff: true });
    const { outbound } = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    const queued = (agent: AgentRuntime) =>
      agent.undeliveredOutbound().filter(({ kind }) => kind === "accept");
    expect(queued(runtime)).toHaveLength(1);
    expect(runtime.disclosureHold(accept.id).holds).toBe(true);

    const mandateJws = await run.tighter();
    expect(await runtime.reloadMandate(mandateJws)).toMatchObject({ ok: true });
    const request = {
      messageId: accept.id,
      binding: "test",
      externalId: "send-1",
      wireDigest: wireDigest(accept.wire),
    };
    const check = async (agent: AgentRuntime) => {
      // The binding still sees the message, so that it can report why it was not sent.
      expect(queued(agent)).toHaveLength(1);
      expect(agent.disclosureHold(accept.id)).toMatchObject({ protected: true, holds: false });
      const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
      expect(await agent.transmit(request, { send })).toMatchObject({ status: "refused" });
      expect(send).not.toHaveBeenCalled();
      expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
      expect(JSON.stringify(run.stop())).toContain("urn:test:limit:rate");
    };
    await check(runtime);
    runtime.close();
    await check(await run.open({ trackHandOff: true, mandateJws }));
  });

  it("records the stop of each attempt to send, and lets a wider mandate release it", async () => {
    const run = await offer(TERMS, { approval: true });
    const digest = run.pending()[0]?.actionDigest as string;
    run.sam.runtime.close();
    let runtime = await run.open({ trackHandOff: true });
    const { outbound } = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
    const attempt = () =>
      runtime.transmit(
        {
          messageId: accept.id,
          binding: "test",
          externalId: "send-1",
          wireDigest: wireDigest(accept.wire),
        },
        { send },
      );
    const mandateJws = await run.tighter();
    expect(await runtime.reloadMandate(mandateJws)).toMatchObject({ ok: true });
    for (let n = 0; n < 2; n++) expect(await attempt()).toMatchObject({ status: "refused" });
    runtime.close();
    runtime = await run.open({ trackHandOff: true, mandateJws });
    await runtime.recover();
    expect(await attempt()).toMatchObject({ status: "refused" });
    const stop = expect.objectContaining({ messageId: accept.id, termsDigest: digestOf(TERMS) });
    expect(run.limitStops()).toEqual([stop, stop, stop]);
    expect(send).not.toHaveBeenCalled();

    const wider = await run.tighter(undefined, { max: 9 }, { version: 3 });
    expect(await runtime.reloadMandate(wider)).toMatchObject({ ok: true });
    expect(await attempt()).toMatchObject({ status: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stops a direct HTTP send of an acceptance over a new limit, and records it", async () => {
    const run = await offer(TERMS, { approval: true });
    const digest = run.pending()[0]?.actionDigest as string;
    const { outbound } = await run.sam.runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    const { runtime } = run.sam;
    const exchange = vi.fn(async () => ({ status: 202, headers: {}, body: new Uint8Array() }));
    const binding = new DirectHttpBinding(
      {
        receive: (input, meta) => runtime.receive(input, meta),
        endpointsFor: () => [`http://127.0.0.1:9${DIRECT_HTTP_PATH}`],
        mayRepeatReply: (id) => runtime.mayRepeatReply(id),
        // The trust list has only an email address for this peer.
        transmit: (request, provider) =>
          runtime.transmit(request, {
            ...provider,
            send: (out, lastCheck) => provider.send({ ...out, endpoints: [] }, lastCheck),
          }),
      },
      { allowLoopback: true, exchange },
    );
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    await expect(binding.send(accept)).rejects.toMatchObject({ status: "refused" });
    expect(exchange).not.toHaveBeenCalled();
    expect(run.limitStops()).toEqual([
      expect.objectContaining({ messageId: accept.id, termsDigest: digestOf(TERMS) }),
    ]);
    // The same send goes out once a later mandate allows the terms.
    const wide = await run.tighter(undefined, { max: 5 }, { version: 3 });
    expect(await runtime.reloadMandate(wide)).toMatchObject({ ok: true });
    await binding.send(accept);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it("records the stop on recovery when a host keeps no hand-off list", async () => {
    const run = await offer(TERMS, { approval: true, waiting: true });
    const digest = run.pending()[0]?.actionDigest as string;
    const { runtime } = run.sam;
    const { outbound } = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    expect(outbound.map(({ kind }) => kind)).toContain("accept");
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    const accepts = async (agent: AgentRuntime) =>
      (await agent.recover()).outbound.filter(({ kind }) => kind === "accept");
    const stop = expect.objectContaining({ termsDigest: digestOf(TERMS), check: "mandate" });
    expect(await accepts(runtime)).toEqual([]);
    expect(run.limitStops()).toEqual([stop]);
    expect(await accepts(runtime)).toEqual([]);
    expect(run.limitStops()).toEqual([stop, stop]);
  });

  it.each([
    "mandate-invalid",
    "mandate-withdrawn",
  ])("records %s, and no limit, for an acceptance over a limit of a mandate that has ended", async (reason) => {
    const run = await offer(TERMS, { approval: true, waiting: true });
    const digest = run.pending()[0]?.actionDigest as string;
    const { runtime } = run.sam;
    const { outbound } = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    const expired = reason === "mandate-invalid";
    const narrow = await run.tighter(undefined, undefined, {
      validUntil: expired ? "2026-11-13T09:00:30.000Z" : undefined,
    });
    expect(await runtime.reloadMandate(narrow)).toMatchObject({ ok: true });
    if (expired) run.advance(60_000);
    else expect(await runtime.revokeMandate()).toMatchObject({ revoked: true });
    expect((await runtime.recover()).outbound.filter(({ kind }) => kind === "accept")).toEqual([]);
    expect(run.stop()).toMatchObject({ messageId: accept.id, reason });
    const from = run.sam.ledger.entries().length;
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
    const request = {
      messageId: accept.id,
      binding: "test",
      externalId: "send-1",
      wireDigest: wireDigest(accept.wire),
    };
    expect(await runtime.transmit(request, { send })).toMatchObject({ status: "refused" });
    expect(send).not.toHaveBeenCalled();
    expect(rowsOf(run, from)).toContainEqual(
      expect.objectContaining({ type: "gate-check", verdict: "fail", reason }),
    );
    expect(run.limitStops()).toEqual([]);
  });

  it("lets no queued acceptance leave while the mandate in force is not loaded", async () => {
    const run = await offer(TERMS, { approval: true, waiting: true });
    const digest = run.pending()[0]?.actionDigest as string;
    const old = run.sam.runtime;
    const { outbound } = await old.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    expect(await old.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    old.close();
    // The host still has the old mandate file, which the saved version rules out.
    const runtime = await run.open({ trackHandOff: true });
    expect((await runtime.recover()).outbound.filter(({ kind }) => kind === "accept")).toEqual([]);
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
    expect(
      await runtime.transmit(
        {
          messageId: accept.id,
          binding: "test",
          externalId: "send-1",
          wireDigest: wireDigest(accept.wire),
        },
        { send },
      ),
    ).toMatchObject({ status: "refused", reason: "not-authorised" });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])("reads the terms from the saved agreement once the offer is deleted (and its conversation: %s)", async (compacted) => {
    const run = await offer(TERMS, { approval: true });
    const digest = run.pending()[0]?.actionDigest as string;
    run.sam.runtime.close();
    const runtime = await run.open({ trackHandOff: true });
    const { outbound } = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    const accept = outbound.find(({ kind }) => kind === "accept");
    if (!accept) throw new Error("an acceptance expected");
    // What a deletion duty on a claim inside the offer does, and then a compacted conversation.
    const { domain, conversations } = runtime["state"];
    const offers = Object.keys(domain).filter((key) => key.startsWith("_offer:"));
    expect(offers).toHaveLength(1);
    for (const key of offers) delete domain[key];
    if (compacted) delete conversations[run.conversation];
    const refusal = () => {
      const entry = runtime["state"].outbox[accept.id];
      if (!entry) throw new Error("a queued acceptance expected");
      return runtime["overTermRefusal"](entry, accept.message);
    };
    expect(refusal()).toBeUndefined();
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    expect(refusal()?.term).toMatchObject({
      reason: "limit-exceeded",
      rule: { id: "urn:test:limit:rate" },
    });
  });

  it("asks once an offer is within the limits, if the permission needs approval", async () => {
    const run = await offer(TERMS, { approval: true });
    expect(run.accepted()).toBe(0);
    const [pending] = run.pending();
    const released = await run.sam.runtime.submitApproval(
      await run.cast.approval(SAM.name, pending?.actionDigest as string, run.conversation),
    );
    run.bus.send(run.sam.runtime, released);
    await run.bus.run();
    expect(run.accepted()).toBe(1);
  });

  it.each([
    false,
    true,
  ])("checks a waiting acceptance against the current limits (after a restart: %s)", async (restart) => {
    const run = await offer(TERMS, { approval: true });
    const digest = run.pending()[0]?.actionDigest as string;
    const approval = await run.cast.approval(SAM.name, digest, run.conversation);
    let { runtime } = run.sam;
    if (restart) {
      runtime.close();
      runtime = await run.open();
    }
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    const released = await runtime.submitApproval(approval);
    expect(released.outbound.filter(({ kind }) => kind === "accept")).toEqual([]);
    expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
  });

  it.each([
    [undefined],
    [["urn:test:ada"]],
  ])("checks an acceptance held for its papers against the current limits (people: %s)", async (people) => {
    const run = await offer(TERMS, { paper: true });
    const { runtime } = run.sam;
    const [pending] = run.pending();
    // The question is about the message with the paper, after the action itself was allowed.
    expect(pending?.intent).toMatchObject({ action: "distribute", target: PAPER.target });
    const digest = pending?.actionDigest as string;
    const approval = await run.cast.approval(SAM.name, digest, run.conversation);
    expect(await runtime.reloadMandate(await run.tighter(people))).toMatchObject({ ok: true });
    const asked = () =>
      run.sam.ledger
        .entries()
        .filter(({ record }) => (record as JsonObject).kind === "ask-principal").length;
    const before = asked();
    const released = await runtime.submitApproval(approval);
    expect(released).toMatchObject({ disposition: "rejected", reason: "limit-exceeded" });
    expect(released.outbound).toEqual([]);
    expect(run.accepted()).toBe(0);
    expect(asked()).toBe(before);
    expect(await runtime.pendingNamedApprovalRequests()).toEqual([]);
    expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
    expect(JSON.stringify(run.stop())).toContain("urn:test:limit:rate");
  });

  it("records the limit as the reason when the new mandate also forbids sharing the papers", async () => {
    const run = await offer(TERMS, { paper: true });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const approval = await run.cast.approval(SAM.name, digest, run.conversation);
    const mandateJws = await run.tighter(undefined, undefined, { withoutPaper: true });
    expect(await runtime.reloadMandate(mandateJws)).toMatchObject({ ok: true });
    expect(await runtime.submitApproval(approval)).toMatchObject({
      disposition: "rejected",
      reason: "limit-exceeded",
    });
    expect(run.limitStops()).toEqual([
      expect.objectContaining({ termsDigest: digestOf(TERMS), check: "mandate" }),
    ]);
    const last = run.sam.ledger
      .entries()
      .map(({ record }) => record as JsonObject)
      .findLast(({ type }) => type === "gate-decision");
    expect(last).toMatchObject({ outcome: "stop", reason: "limit-exceeded" });
    expect(run.pending()).toEqual([]);
  });

  it("tells the owner that a limit decided, and the peer only that it is not authorised", async () => {
    const run = await offer({ ...TERMS, rate: { value: 6.1, unit: "percent" } });
    const refusals = (runtime: { ledger: AgentRuntime["ledger"] }, type: string) =>
      runtime.ledger
        .entries()
        .map(({ record }) => record as JsonObject)
        .filter((record) => record.type === type);
    expect(refusals(run.sam, "refusal")).toEqual([
      expect.objectContaining({ kind: "refuse", reason: "limit-exceeded" }),
    ]);
    const [sent] = Object.values(run.sam.runtime["state"].outbox).filter(
      ({ kind }) => kind === "refuse",
    );
    expect(sent && run.sam.runtime["outboundFromEntry"](sent).message.body).toMatchObject({
      reason: "not-authorised",
    });
    // The host gets both, so that it can answer the peer without the owner's reason.
    expect(run.bus.results).toContainEqual(
      expect.objectContaining({ reason: "limit-exceeded", peerReason: "not-authorised" }),
    );
  });

  it("keeps the two reasons apart when a refused reply would have given access to a pod", async () => {
    const run = await offer(
      { ...TERMS, rate: { value: 6.1, unit: "percent" } },
      {
        accessPod: true,
        intent: (action) => ({ ...action, parameters: { ...action.parameters, access: [] } }),
      },
    );
    expect(run.accepted()).toBe(0);
    expect(run.bus.results).toContainEqual(
      expect.objectContaining({
        disposition: "rejected",
        reason: "limit-exceeded",
        peerReason: "not-authorised",
        detail: expect.stringContaining("rate"),
        outbound: [],
      }),
    );
  });

  it("asks nobody else to approve an acceptance that a new limit rules out", async () => {
    const people = ["urn:test:ada", "urn:test:ben"];
    const run = await offer(TERMS, { approval: true, people });
    const { runtime } = run.sam;
    const requests = await runtime.pendingNamedApprovalRequests();
    expect(requests.map(({ party }) => party)).toEqual(people);
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    expect(await runtime.pendingNamedApprovalRequests()).toEqual([]);
    // A request that was already waiting to go out stays here too.
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
    const [request] = requests;
    if (!request) throw new Error("a request expected");
    expect(await runtime.transmit(request, { send })).toMatchObject({ status: "refused" });
    expect(send).not.toHaveBeenCalled();
  });

  it("reports a term that is over its limit before one that cannot be read", async () => {
    const run = await offer({
      ...TERMS,
      loan: { value: 380_000, unit: "GBP" },
      rate: { value: 6.1, unit: "percent" },
    });
    expect(run.accepted()).toBe(0);
    expect(run.stop()).toMatchObject({ reason: "limit-exceeded" });
    expect(JSON.stringify(run.stop())).toContain("urn:test:limit:rate");
  });

  it("does not ask a policy engine for the matched permission of an unrelated action", () => {
    const other = permit(
      "use",
      "urn:test:op:other",
      [PURPOSE.mortgageApplication],
      undefined,
      "#o",
    );
    const limited = {
      ...permit("use", OFFER.id, [PURPOSE.mortgageApplication]),
      id: "#a" as Iri,
      termLimits: LIMITS,
    };
    const mandate = mandateOf("m", [limited, other])({
      owner: SAM.party,
      actor: SAM.actor,
      validFrom: "2026-11-01T00:00:00Z",
      validUntil: "2026-12-01T00:00:00Z",
    });
    const evaluate = vi.fn((candidate: { id: Iri }) =>
      candidate.id === mandate.autonomous.id
        ? { effect: "permit" as const, reason: "a permission applies" }
        : { effect: "not-applicable" as const, reason: "none" },
    );
    const decision = evaluateIntent({
      loaded: { mandate, digest: digestOf(mandate) },
      intent: {
        operation: "urn:test:op:other",
        action: "use",
        target: "urn:test:op:other",
        purpose: PURPOSE.mortgageApplication,
        parameters: {},
        conversation: "urn:test:conversation",
      },
      decider: SAM.actor,
      at: "2026-11-13T09:00:00.000Z",
      engine: { evaluate } as unknown as PolicyEngine,
    });
    expect(evaluate).toHaveBeenCalled();
    expect(decision).toMatchObject({ outcome: "permit" });
  });

  const signed = (
    run: Awaited<ReturnType<typeof offer>>,
    person: string,
    digest: string,
    id = "urn:test:approval:late",
  ) =>
    signStatement(run.cast.get(person).actorKey, ORGANISATION_APPROVAL_TYP, {
      type: "OrganisationApproval",
      id,
      actionDigest: digest,
      signer: person,
      actor: SAM.actor,
      conversation: run.conversation,
      issuedAt: "2026-11-13T09:00:00.000Z",
      validUntil: "2026-11-13T10:00:00.000Z",
    });

  const rowsOf = (run: Awaited<ReturnType<typeof offer>>, from = 0) =>
    run.sam.ledger
      .entries()
      .slice(from)
      .map(({ record }) => record as JsonObject);

  it.each([
    [undefined],
    [{ period: "P30D" }],
  ])("keeps a question open until its last answer, and then stops (record policy: %j)", async (recordPolicy) => {
    const [ada, ben] = ["urn:test:ada", "urn:test:ben"] as const;
    const run = await offer(TERMS, { approval: true, people: [ada, ben], recordPolicy });
    const digest = run.pending()[0]?.actionDigest as string;
    const mandateJws = await run.tighter();
    expect(await run.sam.runtime.reloadMandate(mandateJws)).toMatchObject({ ok: true });
    const from = run.sam.ledger.entries().length;
    run.sam.runtime.close();
    const runtime = await run.open({ mandateJws, recordPolicy });
    const kinds = () => rowsOf(run, from).map(({ type, outcome }) => outcome ?? type);

    // Neither a restart nor a signature that doesn't verify ends the question.
    expect((await runtime.recover()).outbound).toEqual([]);
    const [head, , tail] = (await signed(run, ada, digest)).split(".");
    const [, body] = (await signed(run, ada, digest, "urn:test:approval:forged")).split(".");
    expect(await runtime.submitOrganisationApproval([head, body, tail].join("."))).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });
    expect(runtime.pendingApprovals()).toHaveLength(1);

    // One of two answers is recorded. Nobody is asked again and nothing is decided.
    expect(await runtime.submitOrganisationApproval(await signed(run, ada, digest))).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
      outbound: [],
    });
    expect(runtime.pendingApprovals()).toHaveLength(1);
    expect(kinds()).toContain("organisation-approval");
    expect(kinds()).not.toContain("approval-requested");
    expect(kinds()).not.toContain("ask-principal");
    expect(run.limitStops()).toEqual([]);

    const last = await signed(run, ben, digest, "urn:test:approval:ben");
    const ended = await runtime.submitOrganisationApproval(last);
    expect(ended).toMatchObject({
      disposition: "rejected",
      reason: "limit-exceeded",
      peerReason: "not-authorised",
      detail: expect.stringContaining("rate"),
    });
    expect(ended.outbound.map(({ message }) => [message.kind, message.body])).toEqual([
      ["refuse", expect.objectContaining({ reason: "not-authorised" })],
    ]);
    expect(runtime.pendingApprovals()).toEqual([]);
    expect(run.limitStops()).toHaveLength(1);
    const answers = rowsOf(run, from).filter(({ type }) => type === "organisation-approval");
    expect(answers.map(({ signer }) => signer)).toEqual([ada, ben]);

    // A new signature meets a closed question, also after a restart.
    runtime.close();
    const again = await run.open({ mandateJws, recordPolicy });
    const late = await signed(run, ada, digest, "urn:test:approval:again");
    expect(await again.submitOrganisationApproval(late)).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
      outbound: [],
    });
    expect(run.limitStops()).toHaveLength(1);
  });

  it("does not count an answer that was given for other evidence", async () => {
    const [ada, ben] = ["urn:test:ada", "urn:test:ben"] as const;
    const run = await offer(TERMS, { approval: true, people: [ada, ben] });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const submit = async (person: string, id: string) =>
      runtime.submitOrganisationApproval(await signed(run, person, digest, id));
    expect(await submit(ada, "urn:test:approval:ada")).toMatchObject({
      reason: "approval-required",
    });
    // The agent proposes the same acceptance again with another statement, so the question changes.
    const [question] = Object.values(runtime["state"].pending);
    if (!question?.releaseBinding) throw new Error("a held acceptance expected");
    Object.assign(question.releaseBinding, {
      evidence: describeApprovalEvidence([
        { role: "credential", format: "jws-compact", value: "other" },
      ]),
    });
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    const from = run.sam.ledger.entries().length;
    expect(await submit(ben, "urn:test:approval:ben")).toMatchObject({
      disposition: "pending-approval",
      reason: "approval-required",
      outbound: [],
    });
    expect(run.pending()).toHaveLength(1);
    const kinds = rowsOf(run, from).map(({ type, outcome }) => outcome ?? type);
    expect(kinds).toContain("organisation-approval");
    expect(kinds).not.toContain("approval-requested");
    expect(kinds).not.toContain("ask-principal");
    expect(run.limitStops()).toEqual([]);
    // Ada's answer for the new statement completes the question, and then the limit decides.
    expect(await submit(ada, "urn:test:approval:ada-again")).toMatchObject({
      disposition: "rejected",
      reason: "limit-exceeded",
    });
    expect(run.pending()).toEqual([]);
  });

  it.each([
    [undefined],
    [{ period: "P30D" }],
  ])("refuses an answer by somebody whom the mandate no longer names (record policy: %j)", async (recordPolicy) => {
    const [ada, ben] = ["urn:test:ada", "urn:test:ben"] as const;
    const run = await offer(TERMS, { approval: true, people: [ada, ben], recordPolicy });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const narrow = await run.tighter(undefined, undefined, { approvers: [ben] });
    expect(await runtime.reloadMandate(narrow)).toMatchObject({ ok: true });
    const from = run.sam.ledger.entries().length;
    expect(await runtime.submitOrganisationApproval(await signed(run, ada, digest))).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
      outbound: [],
    });
    expect(run.pending()).toHaveLength(1);
    expect(rowsOf(run, from).filter(({ type }) => type === "organisation-approval")).toEqual([]);
    expect(run.limitStops()).toEqual([]);
    // One answer from Ben is all that the mandate now requires.
    const answer = await signed(run, ben, digest, "urn:test:approval:ben");
    expect(await runtime.submitOrganisationApproval(answer)).toMatchObject({
      reason: "limit-exceeded",
    });
    expect(run.pending()).toEqual([]);
  });

  it.each([
    ["mandate", "not-authorised", 60_000, "2026-11-13T09:00:30.000Z"],
    ["message", "expired", 86_400_000, undefined],
  ])("does not name a limit once the %s itself has expired", async (_name, reason, wait, validUntil) => {
    const run = await offer(TERMS, { paper: true });
    const { runtime } = run.sam;
    expect(run.pending()).toHaveLength(1);
    const digest = run.pending()[0]?.actionDigest as string;
    const narrow = await run.tighter(undefined, undefined, { validUntil });
    expect(await runtime.reloadMandate(narrow)).toMatchObject({ ok: true });
    run.advance(wait);
    const released = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    expect(released.outbound).toEqual([]);
    expect(released.reason).toBe(reason);
    expect(run.limitStops()).toEqual([]);
  });

  it("lets an answer release the acceptance if a wider mandate comes first", async () => {
    const ada = "urn:test:ada";
    const run = await offer(TERMS, { approval: true, people: [ada] });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    expect(await runtime.reloadMandate(await run.tighter())).toMatchObject({ ok: true });
    await runtime.recover();
    const wide = await run.tighter(undefined, { max: 5 }, { version: 3 });
    expect(await runtime.reloadMandate(wide)).toMatchObject({ ok: true });
    const { outbound } = await runtime.submitOrganisationApproval(await signed(run, ada, digest));
    expect(outbound.map(({ kind }) => kind)).toEqual(["accept"]);
    expect(run.limitStops()).toEqual([]);
  });

  it.each([
    [false, "limit-exceeded", 1],
    [true, "not-authorised", 0],
  ])("puts a limit before a general denial, unless the status lookup failed (failed: %s)", async (failed, reason, stops) => {
    const run = await offer(TERMS, { approval: true });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const narrow = await run.tighter(undefined, undefined, { forbidden: true });
    expect(await runtime.reloadMandate(narrow)).toMatchObject({ ok: true });
    const { deps } = runtime["outbound"] as unknown as { deps: Record<string, unknown> };
    if (failed) deps.mandateStatus = () => ({ reason: "lookup-failed", party: SAM.party });
    const ended = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    expect(ended.reason).toBe(reason);
    expect(run.limitStops()).toHaveLength(stops);
  });

  it.each([
    ["GBP", "missing-context (purpose)", "missing-context"],
    ["GBP", "unsupported-term (purpose)", "unsupported-term"],
    ["GBP", "undecided", "indeterminate-policy"],
    ["percent", "missing-context (purpose)", "limit-exceeded"],
  ])("records the exact policy reason unless a limit is exceeded (rate in %s, %s)", async (unit, policy, reason) => {
    const run = await offer(TERMS, { approval: true });
    const { runtime } = run.sam;
    const digest = run.pending()[0]?.actionDigest as string;
    const narrow = await run.tighter(undefined, { max: 4.5, unit });
    expect(await runtime.reloadMandate(narrow)).toMatchObject({ ok: true });
    const decide = runtime["actionDecision"].bind(runtime);
    vi.spyOn(
      runtime as unknown as { actionDecision: typeof decide },
      "actionDecision",
    ).mockImplementation((...args) => {
      const { decision, ...rest } = decide(...args);
      return { ...rest, decision: { ...decision, outcome: "indeterminate", reason: policy } };
    });
    const from = run.sam.ledger.entries().length;
    const ended = await runtime.submitApproval(
      await run.cast.approval(SAM.name, digest, run.conversation),
    );
    expect(ended.outbound.map(({ kind }) => kind)).not.toContain("accept");
    const stops = rowsOf(run, from).filter(
      (r) => r.type === "gate-check" && r.check === "mandate" && r.actionDigest === digest,
    );
    expect(stops.map((r) => r.reason)).toEqual([reason]);
  });

  it("changes nothing for a mandate that sets no limits", async () => {
    const over = { ...TERMS, rate: { value: 6.1, unit: "percent" } };
    const run = await offer(over, { limits: null });
    expect(run.accepted()).toBe(1);
  });

  it("keeps the limits in the stored policy and refuses a malformed one", () => {
    const mandate = mandateOf("m", [
      { ...permit("use", OFFER.id, [PURPOSE.mortgageApplication]), id: "#a", termLimits: LIMITS },
    ])({
      owner: SAM.party,
      actor: SAM.actor,
      validFrom: "2026-11-01T00:00:00Z",
      validUntil: "2026-12-01T00:00:00Z",
    });
    expect(mandateSchema.safeParse(mandate).success).toBe(true);
    // `mandate-signed` 0.2 names a status place, and takes the same limits.
    const withStatus = { ...mandate, statusPlace: "https://sam.example/status" };
    expect(statusMandateSchema.parse(withStatus).autonomous.permissions?.[0]).toMatchObject({
      termLimits: LIMITS,
    });
    const stored = policyFromStore(
      policyDataset(mandate.autonomous as never) as never,
      mandate.autonomous.id,
    );
    expect(stored.permissions?.[0]).toMatchObject({ termLimits: LIMITS });
    const change = (patch: JsonObject): OwnerMandate =>
      ({
        ...mandate,
        autonomous: {
          ...mandate.autonomous,
          permissions: mandate.autonomous.permissions?.map((r) => ({ ...r, ...patch })),
        },
      }) as unknown as OwnerMandate;
    for (const patch of [
      { termLimits: { ...LIMITS, terms: [] } },
      { termLimits: { ...LIMITS, note: "x" } },
      { type: "prohibition" },
      { termLimit: 1 },
    ] as unknown as JsonObject[])
      for (const schema of [mandateSchema, statusMandateSchema])
        expect(schema.safeParse(change(patch)).success).toBe(false);
  });
});
