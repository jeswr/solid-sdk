// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  type ConversationEvent,
  type ConversationState,
  challengeState,
  challengeTarget,
  openConversation as engineOpen,
  transition as engineStep,
} from "../../../packages/agent-reference/src/core/conversation.ts";
import type { AnyMessage } from "../../../packages/agent-reference/src/core/types.ts";
import { openContext } from "../src/context.ts";
import {
  allowed,
  type Conversation,
  loadConversation,
  type Memory,
  type MessageEvent,
  openConversation,
  step,
  type Transition,
} from "../src/flows/conversation.ts";
import { SETTING } from "../src/flows/traces.ts";
import { FORMAL } from "../src/names.ts";

const FILE = `${FORMAL}/flows/conversation.ttl`;
const model = loadConversation(openContext().data);
const LIMITS = { maxMessagesPerConversation: 9, maxProposalRounds: 3 };
const setting = {
  ...SETTING,
  maxMessages: LIMITS.maxMessagesPerConversation,
  maxRounds: LIMITS.maxProposalRounds,
};
const STRONG = "https://w3id.org/jeswr/awp#config/signed-ed25519/0.1";
const WEAK = "https://w3id.org/jeswr/awp#config/entry-email/0.1";
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();

/** A small generator with a seed, so that a failure can be repeated (mulberry32). */
function generator(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}
type Random = ReturnType<typeof generator>;

/** Mostly the value that fits, sometimes another, so that both answers come up. */
const near = <T>(random: Random, right: T | undefined, others: readonly T[]) =>
  right !== undefined && random.chance(0.85) ? right : random.pick(others);

const KINDS = [
  "describe",
  "description",
  "propose",
  "propose",
  "accept",
  "accept",
  "challenge",
  "refuse",
  "unsupported",
  "indeterminate",
  "invoke",
  "invoke",
  "deliver",
  "deliver",
  "receipt",
  "receipt",
] as const;

/** Kinds that lead further from here, so that long conversations come up often enough. */
function likely(memory: Memory, out: boolean): readonly string[] {
  if (memory.state === "challenged") return ["invoke", "invoke", "propose"];
  if (Object.values(memory.requests).some((entry) => entry.replacementUntil)) return ["deliver"];
  if (memory.crossing && !out) return ["refuse", "receipt", "deliver"];
  if (memory.agreement) return ["deliver", "invoke", "challenge", "receipt", "refuse"];
  return memory.offer ? ["accept"] : ["propose", "invoke"];
}

function body(
  random: Random,
  kind: string,
  memory: Memory,
  out: boolean,
  turn: number,
): MessageEvent["body"] {
  const ids = ["m:other", ...memory.messages.map((entry) => entry.id)];
  const operation = near(random, memory.operation, [
    { id: "op:a", version: "1" },
    { id: "op:a", version: "2" },
    { id: "op:b", version: "1" },
  ]);
  const crossing = !out && memory.crossing;
  const agreementBasis = {
    kind: "agreement",
    agreement: near(random, memory.agreement?.name, ["agreement:other"]),
  };
  const by = out === random.chance(0.9) ? "peer" : "self";
  const open = Object.entries(memory.requests).find(
    ([, entry]) => !entry.delivered && entry.by === by,
  );
  switch (kind) {
    case "propose":
      return random.chance(0.8) && memory.offer
        ? {
            operation,
            round: near(random, memory.offer.round + 1, [1, 2, 5]),
            counters: near(random, memory.offer.id, ids),
            termsDigest: random.pick(["digest:1", "digest:2"]),
          }
        : { operation, round: near(random, 1, [2]), termsDigest: random.pick(["digest:1"]) };
    case "accept":
      return {
        proposal: near(random, memory.offer?.id, ids),
        termsDigest: near(random, memory.offer?.digest as string | undefined, ["digest:3"]),
        agreement: random.pick(["agreement:1", "agreement:2"]),
      };
    case "challenge": {
      const delivery = memory.agreement && memory.requests[memory.agreement.id]?.delivery;
      return {
        ref: near(random, random.chance(0.5) ? delivery : memory.invocation, ids),
        reason: "assurance-insufficient",
        needs: {
          id: "challenge:1",
          nonce: random.pick(["nonce:1", "nonce:2"]),
          expiresAt: minute(random.pick([1, turn + 1, turn + 2, 900, 900])),
          ...(random.chance(0.5) ? { claim: "income" } : { approval: "user-verified" }),
        },
      };
    }
    case "refuse":
    case "unsupported":
    case "indeterminate": {
      const crossed = memory.crossing && {
        id: memory.crossing.offer,
        digest: memory.crossing.digest,
      };
      const offer = (!out && crossed) || memory.offer;
      const withdraws =
        kind === "refuse" && offer !== undefined && random.chance(crossing ? 0.8 : 0.4);
      return {
        ref: withdraws ? near(random, offer?.id, ids) : random.pick(ids),
        reason: random.pick(["prohibited", "unsupported-configuration"]),
        ...(withdraws && {
          termsDigest: near(random, offer?.digest as string | undefined, ["digest:3"]),
        }),
      };
    }
    case "invoke": {
      const again = memory.challenge?.body;
      const fresh = {
        operation,
        input: { amount: random.pick([1, 2]) },
        basis: random.chance(memory.agreement ? 0.8 : 0.1)
          ? agreementBasis
          : { kind: "grant", grant: "g" },
        ...(random.chance(0.5) && { purpose: "purpose:1" }),
      };
      return {
        ...(again && random.chance(0.85) ? again : fresh),
        challenge:
          memory.state === "challenged" || random.chance(0.05)
            ? {
                id: near(random, memory.challenge?.id as string | undefined, ["challenge:2"]),
                nonce: near(random, memory.challenge?.nonce as string | undefined, ["nonce:3"]),
              }
            : undefined,
      };
    }
    case "deliver": {
      const ref = near(random, open?.[0], ids);
      return {
        ref,
        operation: near(random, open?.[1].operation, [operation]),
        basis: near(
          random,
          open && open[1].basis.kind !== "agreement"
            ? { kind: "invocation", invocation: ref }
            : agreementBasis,
          [{ kind: "invocation", invocation: "m:other" }, agreementBasis],
        ),
        output: {},
      };
    }
    case "receipt":
      return {
        ref: near(random, memory.agreement?.id, ids),
        activity: "activity:1",
        outcome: near(random, "completed", ["not-executed", "uncertain"]),
        final: random.chance(0.8),
      };
    default:
      return {};
  }
}

/** The state, and all of the memory that both have. */
const remembered = (memory: Memory) =>
  JSON.stringify([
    memory.state,
    memory.offer?.id,
    memory.agreement?.id,
    memory.invocation,
    memory.challenge?.nonce,
    memory.outcomes.self,
    memory.outcomes.peer,
    Object.entries(memory.requests).map(([id, entry]) => [id, entry.by, !!entry.delivered]),
  ]);
const inEngine = (state: ConversationState) =>
  JSON.stringify([
    state.phase,
    state.openProposal?.id,
    state.agreement,
    state.invocation,
    state.challenge?.nonce,
    state.outcomes.self,
    state.outcomes.peer,
    Object.entries(state.requests ?? {}).map(([id, entry]) => [id, entry.by, !!entry.delivered]),
  ]);

/** One random conversation, step by step, in the engine and in the model. */
function compare(
  conversation: Conversation,
  seed: number,
  used: Map<string, number>,
): string | undefined {
  const random = generator(seed);
  const record = (transition: string, from: string) => {
    const key = `${transition} from ${from}`;
    if (!used.has(key)) used.set(key, seed);
  };
  const deliveryBy = random.pick(["offeror", "acceptor", undefined] as const);
  const agreementByDigest = random.chance(0.3);
  const side = { ...setting, agreementByDigest, ...(deliveryBy && { deliveryBy }) };
  const required = random.pick([[], ["self"], ["peer"], ["self", "peer"]] as const);
  let memory: Memory = {
    ...openConversation("conversation:1"),
    configuration: WEAK,
    required,
  };
  let engine: ConversationState = {
    ...engineOpen({
      id: "conversation:1",
      role: "initiator",
      peer: {},
      configuration: WEAK,
      at: minute(0),
    }),
    requiredOutcomes: required,
  };
  for (let turn = 1; turn < 14; turn++) {
    const at = minute(turn);
    if (random.chance(0.12)) {
      const [name, type] = random.pick([
        ["approval-requested", "approval-pending"],
        ["approval-answered", "approval-resolved"],
        ["approval-answered", "approval-resolved"],
        ["time-passed", "expire"],
      ] as const);
      if (type === "expire" && random.chance(0.7)) continue;
      const before = memory;
      const mine = step(conversation, memory, { event: name, at }, side);
      const theirs = engineStep(engine, { type, at }, LIMITS);
      if (theirs.ok) engine = theirs.state;
      if (mine.ok) {
        memory = mine.memory;
        record(mine.transition, before.state);
      }
      const event = { event: name, at };
      if (allowed(conversation, before, event, side).transitions.length > 1)
        return `${seed}/${turn} ${name}: more than one transition`;
      if (remembered(memory) !== inEngine(engine))
        return `${seed}/${turn} ${name}: ${remembered(memory)}, engine ${inEngine(engine)}`;
      continue;
    }
    const out = random.chance(0.5);
    const kind = random.chance(0.6) ? random.pick(KINDS) : random.pick(likely(memory, out));
    const filled = body(random, kind, memory, out, turn);
    const refused = random.chance(0.15) ? "m:refused" : undefined;
    const challengedBody =
      out && kind === "challenge" && random.chance(0.4)
        ? body(random, "invoke", { ...memory, challenge: undefined }, false, turn)
        : undefined;
    const answers = challengedBody ? "m:candidate" : out ? refused : undefined;
    const event: MessageEvent = {
      kind,
      direction: out ? "sent" : "received",
      id: `m:${turn}`,
      conversation: random.chance(0.98) ? "conversation:1" : "conversation:2",
      configuration: near(random, engine.configuration, [WEAK, STRONG, "configuration:x"]),
      body: answers ? { ...filled, ref: answers } : filled,
      inReplyTo: answers ?? String(filled.ref),
      at,
      ...(answers && { answersRefused: answers }),
      ...(challengedBody && {
        challenged: { id: "m:candidate", delivery: false, body: challengedBody },
      }),
    };
    const message = { ...event, createdAt: at } as unknown as AnyMessage;
    const target =
      challengedBody &&
      challengeTarget(engine, {
        kind: "invoke",
        id: "m:candidate",
        body: challengedBody,
      } as unknown as AnyMessage);
    const crossing = memory.crossing;
    const sent = {
      type: "message",
      direction: out ? "out" : "in",
      message,
      at,
      agreementByDigest,
      ...(deliveryBy && { agreementDelivery: deliveryBy }),
      ...(answers && { refusedInbound: answers }),
      ...(target && {
        challengedRequest: { ...target, expected: challengeState(engine) },
      }),
      ...(crossing && {
        withdrawalAgreement: { offer: crossing.offer, termsDigest: crossing.digest },
      }),
    } as unknown as ConversationEvent;
    const { transitions } = allowed(conversation, memory, event, side);
    const mine = step(conversation, memory, event, side);
    const theirs = engineStep(engine, sent, LIMITS);
    const where = `${seed}/${turn} ${event.direction} ${kind} in ${memory.state}`;
    if (mine.ok !== theirs.ok)
      return `${where}: ${mine.ok ? mine.transition : mine.reasons}, engine ${theirs.ok ? theirs.state.phase : `${theirs.reason} ${theirs.detail}`}`;
    if (new Set(transitions.map(({ to, effects }) => `${to} ${effects}`)).size > 1)
      return `${where}: ${transitions.map((entry) => entry.name).join(" or ")}`;
    if (mine.ok && theirs.ok) {
      record(mine.transition, memory.state);
      memory = mine.memory;
      engine = theirs.state;
      if (remembered(memory) !== inEngine(engine))
        return `${where}: ${remembered(memory)}, engine ${inEngine(engine)}`;
    } else if (!mine.ok && !theirs.ok && !mine.reasons.includes(theirs.reason))
      return `${where}: ${mine.reasons}, engine ${theirs.reason} ${theirs.detail}`;
  }
  return undefined;
}

function firstDifference(
  conversation: Conversation,
  seeds: number,
  used = new Map<string, number>(),
) {
  for (let seed = 1; seed <= seeds; seed++) {
    const difference = compare(conversation, seed, used);
    if (difference) return difference;
  }
  return undefined;
}

describe("the conversation in RDF", () => {
  const changed = (entry: Transition, change: Partial<Transition>) => ({
    ...model,
    transitions: model.transitions.map((other) =>
      other === entry ? { ...entry, ...change } : other,
    ),
  });

  it("allows and refuses what the reference engine does, for the same reason", () => {
    const used = new Map<string, number>();
    expect(firstDifference(model, 60_000, used)).toBeUndefined();
    // Every transition came up from every state, and matters there.
    for (const entry of model.transitions)
      for (const state of entry.from) {
        const what = `${entry.name} from ${state}`;
        const from = new Set([...entry.from].filter((name) => name !== state));
        const seed = used.get(what);
        expect(seed, what).toBeDefined();
        expect(compare(changed(entry, { from }), seed as number, new Map()), what).toBeDefined();
      }
  });

  it("differs from the engine as soon as one guard is taken away", () => {
    const survivors = model.transitions.flatMap((entry) =>
      entry.guards
        .filter((guard) => {
          const guards = entry.guards.filter((name) => name !== guard);
          return !firstDifference(changed(entry, { guards }), 10_000);
        })
        .map((guard) => `${entry.name}: ${guard}`),
    );
    // The guards beside these two already need a digest of terms. They tell a withdrawal from
    // another refusal when it comes to the reason.
    expect(survivors).toEqual([
      "withdraw-offer: is-withdrawal",
      "withdraw-crossing: is-withdrawal",
    ]);
  });

  it("refuses to load a guard that no code decides", () => {
    const text = openContext().read(FILE);
    const context = openContext(undefined, {
      [FILE]: text.replace("g:round-limit a ans:Guard", "g:round-count a ans:Guard"),
    });
    expect(() => loadConversation(context.data)).toThrow("round-count, round-limit");
  });
});
