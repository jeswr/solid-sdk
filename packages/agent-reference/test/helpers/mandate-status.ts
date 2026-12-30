// AUTHORED-BY Claude Opus 5.6
import { digestOf } from "../../src/core/canonical.js";
import type { ActionIntent, JsonObject } from "../../src/core/types.js";
import type { SigningKey } from "../../src/mechanisms/jws.js";
import { type OwnerMandate, signMandate } from "../../src/mechanisms/mandate.js";
import {
  type MandateStatusAnswer,
  signMandateStatus,
} from "../../src/mechanisms/mandate-status-answer.js";
import { signStatement, TYP } from "../../src/mechanisms/statements.js";
import { TrustStore } from "../../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../../src/profile/configurations.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../../src/runtime/agent.js";
import type {
  EffectAdapter,
  EffectResult,
  HandlerContext,
  OperationHandler,
} from "../../src/runtime/operations.js";
import { Cast, mandateOf } from "../../src/scenarios/common.js";
import { MemoryLedger } from "../../src/store/ledger.js";
import { MemoryStateStore } from "../../src/store/state.js";
import { TraceRecorder } from "../../src/trace/recorder.js";
import { required } from "./runtime-controls.js";

export const APPLY = { id: "urn:op:application", version: "0.1" };
/** A plain question and answer. The handler asks for no representation unless told to. */
export const ASK = { id: "urn:op:statement", version: "0.1" };
const NOTICE = { id: "urn:op:general-notice", version: "0.1" };
const PURPOSE = "urn:purpose:application";
const people = {
  sam: { name: "sam", actor: "urn:agent:sam", party: "urn:party:sam" },
  bank: { name: "bank", actor: "urn:agent:north-bank", party: "urn:party:north-bank" },
} as const;
export type Who = keyof typeof people;
const harbour = {
  name: "harbour",
  actor: "urn:agent:harbour-bank",
  party: "urn:party:harbour-bank",
} as const;

/** What a principal publishes at the place its mandate names. */
type Publish = (now: string, place: string) => Promise<string | undefined>;

/**
 * Sam's agent negotiates with North Bank's. Every mandate names a status place, and the
 * agents ask it. `held` puts the bank's acceptance behind an approval by the bank.
 */
export async function statusFixture(
  opts: {
    held?: boolean;
    /** With `held`: Harbour Bank must approve the acceptance, with its agent's key. */
    countersigned?: boolean;
    withoutPlace?: readonly Who[];
    /** Each mandate permits its actions only before this instant. */
    permittedUntil?: string;
    /** A key that a mandate names for its status; "own" is the agent's own key. */
    statusKeys?: Partial<Record<Who, OwnerMandate["statusKey"] | "own">>;
    optIn?: boolean;
    /** The bank delivers and records an effect as soon as it accepts; runs just before. */
    performs?: () => void;
    /** The bank's handler for a question requires the asker's representation. */
    askNeedsRepresentation?: boolean;
    /** What the bank delivers after an agreement needs no approval, also when the agreement did. */
    delivers?: boolean;
    /** Anybody may ask the bank a question. */
    publicAsk?: boolean;
    /** The answer to a question is given to the gate without a stated action. */
    unstated?: boolean;
    /** What each agent's effect finds when it is reconciled. */
    reconciled?: () => EffectResult;
    /** The first call of an effect ends like this instead of completing. */
    firstEffect?: () => EffectResult;
  } = {},
) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const rule = (id: string, target = APPLY.id) => ({
    id: `urn:rule:${id}`,
    type: "permission" as const,
    action: "use" as const,
    target,
    ...(opts.permittedUntil
      ? {
          constraints: [
            {
              leftOperand: "dateTime" as const,
              operator: "lt" as const,
              rightOperand: opts.permittedUntil,
            },
          ],
        }
      : {}),
  });
  for (const who of ["sam", "bank"] as const) {
    const held = who === "bank" && opts.held;
    const asks = [rule(`${who}-asks`, ASK.id), rule(`${who}-notifies`, NOTICE.id)];
    await cast.add(
      people[who],
      mandateOf(
        who,
        held ? asks : [rule(who), ...asks],
        held
          ? [
              {
                ...rule(who),
                ...(opts.countersigned
                  ? {
                      approvals: {
                        count: 1,
                        people: [harbour.party],
                        distinctFromRequester: false,
                      },
                    }
                  : {}),
              },
            ]
          : [],
      ),
      [APPLY.id, ASK.id, NOTICE.id],
    );
  }
  await cast.add(harbour, mandateOf("harbour", [], []), []);
  cast.pin("bank", "harbour");
  cast.introduce("sam", "bank");

  /** The mandates as version 0.1 would have them, without a place to ask. */
  const v01 = { sam: cast.get("sam").mandateJws, bank: cast.get("bank").mandateJws };
  const mandates = {} as Record<Who, { mandate: OwnerMandate; jws: string; rep: string }>;
  for (const who of ["sam", "bank"] as const) {
    const agent = cast.get(who);
    const signed = JSON.parse(
      Buffer.from(required(agent.mandateJws.split(".")[1]), "base64url").toString(),
    ) as OwnerMandate;
    const named = opts.statusKeys?.[who];
    const statusKey =
      named === "own" ? (agent.actorKey.publicJwk as OwnerMandate["statusKey"]) : named;
    const mandate: OwnerMandate = {
      ...signed,
      actorKid: agent.actorKey.kid,
      ...(opts.withoutPlace?.includes(who) ? {} : { statusPlace: `https://${who}.example/status` }),
      ...(statusKey ? { statusKey } : {}),
    };
    const jws = await signMandate(agent.ownerKey, mandate);
    const rep = JSON.parse(
      Buffer.from(required(agent.representationJws.split(".")[1]), "base64url").toString(),
    );
    mandates[who] = {
      mandate,
      jws,
      rep: await signStatement(agent.ownerKey, TYP.representation, { ...rep, mandate: jws }),
    };
  }
  const answer = (who: Who, over: Partial<MandateStatusAnswer> = {}, key?: SigningKey) =>
    signMandateStatus(key ?? cast.get(who).ownerKey, {
      type: "MandateStatusAnswer",
      issuer: people[who].party,
      mandate: digestOf(mandates[who].mandate),
      withdrawn: false,
      madeAt: now().toISOString(),
      validUntil: new Date(time + 60_000).toISOString(),
      ...over,
    });
  const places: Record<Who, Publish> = { sam: () => answer("sam"), bank: () => answer("bank") };
  const asked: Record<Who, string[]> = { sam: [], bank: [] };
  const resolver = (who: Who) => ({
    resolve: (id: string) => {
      asked[who].push(id);
      return places[id.startsWith("https://sam.example/") ? "sam" : "bank"](
        now().toISOString(),
        id,
      );
    },
  });

  const intent = (ctx: HandlerContext): ActionIntent => ({
    action: "use",
    operation: APPLY.id,
    target: APPLY.id,
    purpose: PURPOSE,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
  });
  const deliveryIntent = (ctx: Parameters<typeof intent>[0]): ActionIntent => ({
    ...intent(ctx),
    operation: ASK.id,
    target: ASK.id,
  });
  const executed: string[] = [];
  const adapter: EffectAdapter = {
    id: "urn:adapter:ledger",
    execute: async (key) => {
      executed.push(key);
      if (executed.length === 1 && opts.firstEffect) return opts.firstEffect();
      return { conclusion: "completed" as const, observed: {} };
    },
    reconcile: async () =>
      opts.reconciled?.() ?? { conclusion: "not-executed" as const, reason: "nothing found" },
  };
  const seen: string[] = [];
  const handler: OperationHandler = {
    contentProfile: {
      vocabulary: {
        "terms.purpose": { type: "identifier" },
        "terms.validUntil": { type: "date" },
      },
      purposes: { [PURPOSE]: [] },
    },
    description: {
      ...APPLY,
      label: "application",
      pattern: "negotiate",
      access: "represented",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: true,
    agreementDelivery: "acceptor",
    intentForProposal: intent,
    onProposal: (ctx) => {
      seen.push("proposal");
      return { type: "accept", intent: intent(ctx) };
    },
    onAgreement: (ctx, agreement, role) => {
      if (role === "offeror" || !opts.performs) return { requiredOutcomes: [] };
      opts.performs();
      return {
        requiredOutcomes: [],
        effects: [
          {
            adapter: adapter.id,
            key: "urn:effect:1",
            params: {},
            intent: intent(ctx),
            activityType: "record",
          },
        ],
        messages: [
          {
            kind: "deliver",
            body: {
              operation: APPLY,
              ref: agreement.id,
              basis: { kind: "agreement", agreement: agreement.id },
              output: {},
            },
            intent: opts.delivers ? deliveryIntent(ctx) : intent(ctx),
          },
        ],
      };
    },
    onDeliver: () => {
      seen.push("delivery");
      return { type: "none" };
    },
  };
  const asks = (operation: typeof ASK, purpose: string): OperationHandler => {
    const asking = (ctx: HandlerContext) => ({
      ...intent(ctx),
      operation: operation.id,
      target: operation.id,
      purpose,
    });
    return {
      contentProfile: { vocabulary: {}, purposes: { [purpose]: [] } },
      description: {
        ...operation,
        label: "statement",
        pattern: "invoke",
        access: opts.publicAsk ? "public" : "represented",
        roles: ["initiator", "responder"],
        models: [],
        effects: [],
        outcomes: [],
      },
      requiresRepresentation: opts.askNeedsRepresentation ?? false,
      intentForInvoke: asking,
      onInvoke: (ctx) => {
        seen.push("question");
        return {
          type: "deliver",
          output: {},
          ...(opts.unstated ? {} : { intent: asking(ctx) }),
        };
      },
      onDeliver: () => {
        seen.push("answer");
        return { type: "none" };
      },
    };
  };
  const trace = new TraceRecorder();
  const agents = {} as Record<Who, { store: MemoryStateStore; ledger: MemoryLedger }>;
  for (const who of ["sam", "bank"] as const)
    agents[who] = { store: new MemoryStateStore(), ledger: new MemoryLedger() };
  const make = async (who: Who, extra: Partial<AgentRuntimeOptions> = {}) => {
    const trust = await TrustStore.load(cast.trust.get(who));
    const { name, ...identity } = people[who];
    return AgentRuntime.create({
      identity,
      actorKeys: [cast.get(who).actorKey],
      mandateJws: mandates[who].jws,
      representationJws: mandates[who].rep,
      accepted: [CONFIG_ED25519],
      trust,
      handlers: [handler, asks(ASK, PURPOSE), asks(NOTICE, "urn:purpose:duties")],
      effects: [adapter],
      core: { id: "urn:test:status", version: "1", kind: "scripted" },
      ...agents[who],
      now,
      ...extra,
      gates: {
        resolver: cast.ownListResolver(name, trust),
        sink: trace.sink(name),
        ...(opts.optIn === false ? {} : { mandateStatusAnswers: { resolver: resolver(who) } }),
        ...extra.gates,
      },
    });
  };
  const propose = (runtime: AgentRuntime, terms: JsonObject = {}) =>
    runtime.startNegotiation({
      peer: { actor: people.bank.actor, party: people.bank.party },
      operation: APPLY,
      terms: { purpose: PURPOSE, ...terms },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
  const question = (runtime: AgentRuntime) =>
    runtime.startInvocation({
      peer: { actor: people.bank.actor, party: people.bank.party },
      configuration: CONFIG_ED25519,
      discover: false,
      operation: ASK,
      models: [],
      input: {},
      basis: { kind: "represented" },
      purpose: PURPOSE,
    });
  const verdicts = (agent: Who, check: string) =>
    trace
      .events()
      .filter((e) => e.agent === agent && e.check === check)
      .map((e) => (e.verdict === "pass" ? "pass" : `${e.verdict}: ${e.reason}`));
  return {
    cast,
    people,
    mandates,
    v01,
    configuration: CONFIG_ED25519,
    resolver,
    answer,
    places,
    asked,
    seen,
    executed,
    adapter,
    trace,
    agents,
    make,
    propose,
    question,
    verdicts,
    intent,
    now,
    advance: (ms: number) => {
      time += ms;
    },
    first: (r: { outbound: readonly { wire: unknown; message: { kind: string } }[] }) =>
      required(r.outbound[0]),
  };
}
