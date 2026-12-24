// AUTHORED-BY Claude Opus 5.6
import { digestOf } from "../../src/core/canonical.js";
import type { ActionIntent } from "../../src/core/types.js";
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
  HandlerContext,
  OperationHandler,
} from "../../src/runtime/operations.js";
import { Cast, mandateOf } from "../../src/scenarios/common.js";
import { MemoryLedger } from "../../src/store/ledger.js";
import { MemoryStateStore } from "../../src/store/state.js";
import { TraceRecorder } from "../../src/trace/recorder.js";
import { required } from "./runtime-controls.js";

export const APPLY = { id: "urn:op:application", version: "0.1" };
const PURPOSE = "urn:purpose:application";
const people = {
  sam: { name: "sam", actor: "urn:agent:sam", party: "urn:party:sam" },
  bank: { name: "bank", actor: "urn:agent:north-bank", party: "urn:party:north-bank" },
} as const;
export type Who = keyof typeof people;

/** What a principal publishes at the place its mandate names. */
type Publish = (now: string) => Promise<string | undefined>;

/**
 * Sam's agent negotiates with North Bank's. Every mandate names a status place, and the
 * agents ask it. `held` puts the bank's acceptance behind an approval by the bank.
 */
export async function statusFixture(
  opts: {
    held?: boolean;
    withoutPlace?: readonly Who[];
    optIn?: boolean;
    /** The bank delivers and records an effect as soon as it accepts; runs just before. */
    performs?: () => void;
  } = {},
) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const rule = (id: string) => ({
    id: `urn:rule:${id}`,
    type: "permission" as const,
    action: "use" as const,
    target: APPLY.id,
  });
  for (const who of ["sam", "bank"] as const) {
    const held = who === "bank" && opts.held;
    await cast.add(people[who], mandateOf(who, held ? [] : [rule(who)], held ? [rule(who)] : []), [
      APPLY.id,
    ]);
  }
  cast.introduce("sam", "bank");

  const mandates = {} as Record<Who, { mandate: OwnerMandate; jws: string; rep: string }>;
  for (const who of ["sam", "bank"] as const) {
    const agent = cast.get(who);
    const signed = JSON.parse(
      Buffer.from(required(agent.mandateJws.split(".")[1]), "base64url").toString(),
    ) as OwnerMandate;
    const mandate: OwnerMandate = {
      ...signed,
      actorKid: agent.actorKey.kid,
      ...(opts.withoutPlace?.includes(who) ? {} : { statusPlace: `https://${who}.example/status` }),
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
      return places[id === "https://sam.example/status" ? "sam" : "bank"](now().toISOString());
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
  const executed: string[] = [];
  const adapter: EffectAdapter = {
    id: "urn:adapter:ledger",
    execute: async (key) => {
      executed.push(key);
      return { conclusion: "completed" as const, observed: {} };
    },
    reconcile: async () => ({ conclusion: "not-executed" as const, reason: "nothing found" }),
  };
  const seen: string[] = [];
  const handler: OperationHandler = {
    contentProfile: {
      vocabulary: { "terms.purpose": { type: "identifier" } },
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
            intent: intent(ctx),
          },
        ],
      };
    },
    onDeliver: () => {
      seen.push("delivery");
      return { type: "none" };
    },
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
      handlers: [handler],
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
  const propose = (runtime: AgentRuntime) =>
    runtime.startNegotiation({
      peer: { actor: people.bank.actor, party: people.bank.party },
      operation: APPLY,
      terms: { purpose: PURPOSE },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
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
