// AUTHORED-BY Claude Opus 5.6 (sst-ans.405)
/** Two agents of this engine make an agreement, and each knows the other by trust roots alone. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import { PURPOSE, robinRoot, TrustWorld, WEB } from "../src/standins/trust-roots-world.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { operation, required } from "./helpers/runtime-controls.js";

beforeAll(() => vi.stubEnv("AWP_STORE_RDF", "1"));
afterAll(() => vi.unstubAllEnvs());

const robin = { name: "robin", actor: WEB.robinAgent, party: WEB.robin };
const bank = { name: "bank", actor: WEB.bankAgent, party: WEB.bank };
type Identity = { name: string; actor: string; party: string };
const terms = { purpose: PURPOSE, price: 7 };

async function agents() {
  const world = await TrustWorld.create();
  const now = () => new Date(world.at);
  const cast = new Cast(now);
  const executed = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
  const delivered = vi.fn(() => ({ type: "none" as const }));
  const agent = async (own: Identity) => {
    const provisioned = await cast.add(
      own,
      mandateOf(own.name, [{ type: "permission", action: "use", target: operation.id }]),
      [operation.id],
    );
    const party = { key: provisioned.ownerKey, for: "assertionMethod" as const };
    const actor = { key: provisioned.actorKey, for: "authentication" as const };
    await world.web.publish(own.party, [party]);
    await world.web.publish(own.actor, [actor]);
    const act = (ctx: HandlerContext, parameters = {}) => ({
      action: "use" as const,
      operation: operation.id,
      target: operation.id,
      recipient: required(ctx.peer.party ?? ctx.peer.actor),
      conversation: ctx.conversation.id,
      purpose: PURPOSE,
      parameters,
    });
    const handler: OperationHandler = {
      description: {
        ...operation,
        label: "Fictional catalogue",
        pattern: "negotiate",
        access: "public",
        roles: ["initiator", "responder"],
        models: [],
        effects: ["urn:adapter:shipping"],
        outcomes: [],
      },
      requiresRepresentation: true,
      agreementDelivery: "offeror",
      intentForProposal: (ctx) => act(ctx),
      intentForInvoke: (ctx) => act(ctx),
      onProposal: (ctx) => ({ type: "accept", intent: act(ctx) }),
      onAgreement: (ctx, agreement, role) =>
        role === "acceptor"
          ? { requiredOutcomes: ["peer"] }
          : {
              requiredOutcomes: ["self"],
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
              effects: [
                {
                  adapter: "urn:adapter:shipping",
                  key: `urn:effect:${agreement.id}`,
                  params: {},
                  intent: act(ctx),
                  activityType: "example",
                  receipt: { final: true },
                },
              ],
            },
      onDeliver: delivered,
    };
    const ledger = new MemoryLedger();
    const store = new MemoryStateStore();
    const trace = new TraceRecorder();
    let continuity = world.settings.continuity;
    const runtime = await AgentRuntime.create({
      identity: own,
      actorKeys: [provisioned.actorKey],
      mandateJws: provisioned.mandateJws,
      representationJws: provisioned.representationJws,
      accepted: [CONFIG_ED25519],
      // Nothing is introduced beforehand.
      trust: await TrustStore.load({
        ...provisioned.trust,
        keys: provisioned.trust.keys.filter(({ role }) => role === "party"),
      }),
      handlers: [handler],
      effects: [{ id: "urn:adapter:shipping", execute: executed, reconcile: vi.fn() }],
      core: { id: "urn:test:agreements", version: "1", kind: "scripted" },
      store,
      ledger,
      now,
      trackHandOff: true,
      gates: {
        sink: trace.sink(own.name),
        vocabulary: {
          "terms.purpose": { type: "identifier" },
          "terms.price": { type: "number" },
          "output.ok": { type: "number" },
        },
        purposes: { [PURPOSE]: [] },
        trustRoots: {
          principal: own.party,
          settings: () => ({
            ...world.settings,
            continuity,
            store: {
              version: 1,
              principal: own.party,
              roots: [WEB.robin, WEB.bank].map((root) =>
                robinRoot({ root, actions: [operation.id] }),
              ),
            },
          }),
          configuration: CONFIG_ED25519,
          dereferencer: world.web,
          saveContinuity: (next) => {
            continuity = next;
          },
        },
      },
    });
    return { runtime, ledger, trace, own };
  };
  return { robin: await agent(robin), bank: await agent(bank), executed, delivered };
}

it.each([
  ["the bank", "bank", "robin"],
  ["the person", "robin", "bank"],
] as const)("makes, performs and settles an agreement that %s offers", async (_, from, to) => {
  const f = await agents();
  const [offeror, acceptor] = [f[from], f[to]];
  const queue = (
    await offeror.runtime.startNegotiation({
      peer: { actor: acceptor.own.actor, party: acceptor.own.party },
      operation,
      terms,
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    })
  ).outbound.map((out) => ({ out, to: acceptor }));
  const kinds: string[] = [];
  while (queue.length) {
    const { out, to } = required(queue.shift());
    kinds.push(`${to.own.name}: ${out.kind}`);
    const result = await to.runtime.receive(out.wire);
    expect(result, `${out.kind} ${result.reason} ${result.detail}`).toMatchObject({
      admitted: true,
    });
    expect(result.reason).toBeUndefined();
    const other = to === acceptor ? offeror : acceptor;
    queue.push(...result.outbound.map((next) => ({ out: next, to: other })));
  }
  expect(kinds).toEqual([`${to}: propose`, `${from}: accept`, `${to}: deliver`, `${to}: receipt`]);
  const made = [offeror, acceptor].map(({ runtime }) => runtime.agreements());
  expect(made[0]).toHaveLength(1);
  expect(made[1]).toMatchObject([
    { id: required(made[0]?.[0]).id, terms, offeror: { actor: offeror.own.actor } },
  ]);
  expect(f.executed).toHaveBeenCalledOnce();
  expect(f.delivered).toHaveBeenCalledOnce();
  for (const { trace, runtime } of [offeror, acceptor]) {
    expect(gateRunProblems(trace.events())).toEqual([]);
    expect(runtime.agreements()).toMatchObject([{ terms }]);
  }
});
