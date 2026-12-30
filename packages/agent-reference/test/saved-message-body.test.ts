// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import type { GateContext, ItemTerms } from "../src/gates/common.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentProfile } from "../src/profile/content.js";
import type { AgentRuntime, OutboundMessage } from "../src/runtime/agent.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned } from "../src/scenarios/common.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { Configuration } from "../src/suites/registry.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-quote";
const score = "score";
const otherOperation = { id: "urn:op:fictional-other", version: "0.1" };
const allowed: ItemTerms = {
  policy: { id: "urn:test:terms", permissions: [{ type: "permission", action: "distribute" }] },
};
const prohibited: ItemTerms = {
  policy: { id: "urn:test:terms", prohibitions: [{ type: "prohibition", action: "distribute" }] },
};
const vocabulary = {
  "input.score": { type: "number", claimType: score },
  "input.reference": { type: "identifier", claimType: score },
  "input.kind": { type: "code", values: ["fictional"] },
  "observed.score": { type: "number", claimType: score },
  "output.score": { type: "number", claimType: score },
} as const;

async function fixture({ profile = false, gates = {} as Partial<GateContext> } = {}) {
  const f = await controlsFixture();
  const trace = new TraceRecorder();
  const purposes: Record<string, readonly string[]> = { [purpose]: [score] };
  const content: ContentProfile = { vocabulary, purposes };
  const handler = {
    ...f.handler,
    onInvoke: (ctx: Parameters<NonNullable<typeof f.handler.onInvoke>>[0]) => ({
      ...f.onInvoke(ctx),
      output: { score: 7 },
    }),
  };
  const open = (words: ContentProfile["vocabulary"] = vocabulary) =>
    f.make({
      handlers: [
        { ...handler, ...(profile && { contentProfile: { ...content, vocabulary: words } }) },
        {
          ...handler,
          description: { ...handler.description, ...otherOperation },
          ...(profile && { contentProfile: { vocabulary: words, purposes: { [purpose]: [] } } }),
        },
      ],
      gates: {
        sink: trace.sink("receiver"),
        ...(!profile && { vocabulary: words, purposes }),
        ...gates,
      },
    });
  let runtime = await open();
  const enter = (terms: ItemTerms, conversation: string) =>
    runtime["gateMemory"].enter(conversation, {
      id: "urn:test:score",
      digest: "sha-256:test",
      kind: "memory",
      accepted: true,
      label: "Fictional score",
      claimType: score,
      source: "urn:party:receiver",
      subject: "urn:party:receiver",
      terms,
    });
  return {
    ...f,
    trace,
    purposes,
    enter,
    get runtime() {
      return runtime;
    },
    async restart(words?: ContentProfile["vocabulary"]) {
      await runtime.checkpoint();
      runtime.close();
      runtime = await open(words);
    },
    ask: async (input: Record<string, unknown> = { score: 7 }) => {
      const step = await runtime.startInvocation({
        peer: sender,
        operation,
        input: input as never,
        basis: { kind: "public" },
        purpose,
        models: [],
        configuration: CONFIG_ED25519,
        discover: false,
      });
      return required(step.outbound[0]);
    },
    /** The rows of the outbound gate that did not pass. */
    stops: () => {
      const rows = trace
        .events()
        .filter(
          ({ part, kind, verdict }) =>
            part === "outbound-gate" &&
            kind === "check" &&
            (verdict === "fail" || verdict === "indeterminate"),
        )
        .map(({ check, verdict, reason }) => ({ check, verdict, reason }));
      return rows;
    },
  };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const transmit = async (runtime: AgentRuntime, out: OutboundMessage) => {
  const send = vi.fn(async (_out: OutboundMessage, lastCheck: () => void) => {
    lastCheck();
    return { outcome: "accepted" as const, providerRef: "test" };
  });
  const result = await runtime.transmit(
    { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
    { send },
  );
  return { result, send };
};

const narrow = {
  "the terms of an item": (f: Fixture, out: OutboundMessage) => {
    f.enter(prohibited, out.conversation);
    return { check: "data-terms", verdict: "fail", reason: "prohibited" };
  },
  "terms that can't be decided": (f: Fixture, out: OutboundMessage) => {
    f.enter({ policy: { ...allowed.policy, "urn:test:unknown": 1 } } as never, out.conversation);
    return { check: "data-terms", verdict: "indeterminate", reason: "unsupported-term" };
  },
  "the recipients of an item": (f: Fixture, out: OutboundMessage) => {
    f.enter(
      { ...allowed, recipientMustBe: { task: "urn:task:other", label: "another party" } },
      out.conversation,
    );
    return { check: "data-terms", verdict: "fail", reason: "not-authorised" };
  },
  "the needs of the purpose": (f: Fixture) => {
    f.purposes[purpose] = [];
    return { check: "disclosure", verdict: "indeterminate", reason: "excessive-scope" };
  },
  "the purposes": (f: Fixture) => {
    delete f.purposes[purpose];
    return { check: "disclosure", verdict: "indeterminate", reason: "missing-context" };
  },
};
const changes = Object.keys(narrow) as (keyof typeof narrow)[];

it.each(
  changes.flatMap((change) => [
    // A running agent keeps the purposes that it was made with.
    ...(change.includes("purpose") ? [] : [{ change, restart: false, profile: false }]),
    { change, restart: true, profile: false },
    { change, restart: true, profile: true },
  ]),
)("checks the body of a saved message before it leaves ($change, restart: $restart)", async ({
  change,
  restart,
  profile,
}) => {
  const f = await fixture({ profile });
  const out = await f.ask();
  f.enter(allowed, out.conversation);
  expect(f.stops()).toEqual([]);
  const expected = narrow[change](f, out);
  if (restart) await f.restart();
  const { result, send } = await transmit(f.runtime, out);
  expect(result).toMatchObject({ status: "refused", reason: "not-authorised" });
  expect(send).not.toHaveBeenCalled();
  expect(f.stops()).toEqual([expected]);
  expect(f.runtime.disclosureHold(out.id)).toMatchObject({ protected: true, holds: false });
});

it.each([
  "the terms of an item",
  "terms that can't be decided",
  "the recipients of an item",
] as const)("checks the body again at the last moment before the send (%s)", async (change) => {
  const f = await fixture();
  const out = await f.ask();
  const sent = vi.fn();
  let expected: object | undefined;
  const result = await f.runtime.transmit(
    { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
    {
      send: async (_out, lastCheck) => {
        expected = narrow[change](f, out);
        lastCheck();
        sent();
        return { outcome: "accepted", providerRef: "test" };
      },
    },
  );
  expect(result).toMatchObject({ status: "refused", reason: "not-authorised" });
  expect(sent).not.toHaveBeenCalled();
  expect(f.stops()).toEqual([expected]);
});

it.each([
  "the terms of an item",
  "terms that can't be decided",
  "the recipients of an item",
] as const)("checks the body again before the message is saved to be sent (%s)", async (change) => {
  const f = await fixture();
  const gate = f.runtime["outbound"];
  const seal = gate.seal.bind(gate);
  let expected: object | undefined;
  vi.spyOn(gate, "seal").mockImplementation((message, ...rest) => {
    expected = narrow[change](f, message as unknown as OutboundMessage);
    return seal(message, ...rest);
  });
  await expect(f.ask()).rejects.toThrow();
  expect(expected).toBeDefined();
  expect(f.stops()).toEqual([expected]);
  expect(f.runtime.undeliveredOutbound()).toEqual([]);
});

it.each([
  false,
  true,
])("sends a saved message whose context did not change (restart: %s)", async (restart) => {
  const f = await fixture();
  const out = await f.ask({ score: 7, kind: "fictional" });
  f.enter(allowed, out.conversation);
  if (restart) await f.restart();
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
  expect(f.stops()).toEqual([]);
});

const invocation = (f: Fixture) => {
  const message = f.message(1);
  return craftSigned(f.peer, { ...message, body: { ...message.body, purpose } } as never);
};

it.each(changes)("checks the body of a reply that is given again (%s)", async (change) => {
  const f = await fixture();
  const request = await invocation(f);
  const [reply] = (await f.runtime.receive(request)).outbound;
  expect(required(reply).message.kind).toBe("deliver");
  // Without a change it is given again.
  const again = await f.runtime.receive(request);
  expect(again.outbound.map(({ id }) => id)).toEqual([required(reply).id]);
  expect(f.runtime.mayRepeatReply(required(reply).id)).toBe(true);
  const expected = narrow[change](f, required(reply));
  await f.restart();
  expect(f.runtime.mayRepeatReply(required(reply).id)).toBe(false);
  expect((await f.runtime.receive(request)).outbound).toEqual([]);
  expect(f.stops()).toEqual([expected]);
});

it.each([
  "sends",
  "stops",
])("a string that is not known any more decides nothing, and its claim stays (%s)", async (way) => {
  const f = await fixture();
  const known = "urn:test:known-reference";
  f.runtime["gateMemory"].identifiers["*"] = [known];
  const out = await f.ask({ reference: known });
  if (way === "stops") f.enter(prohibited, out.conversation);
  await f.restart();
  const memory = f.runtime["gateMemory"];
  for (const [scope, ids] of Object.entries(memory.identifiers))
    memory.identifiers[scope] = ids.filter((id) => id !== known);
  expect(memory.knownIdentifiers(out.conversation, out.conversation, {})).not.toContain(known);
  const { result } = await transmit(f.runtime, out);
  expect(result.status).toBe(way === "sends" ? "sent" : "refused");
});

it.each([
  "compacted",
  "older",
])("checks the body of an entry without its conversation or claims (%s)", async (entry) => {
  const f = await fixture({ profile: true });
  const [out, other] = [await f.ask(), await f.ask()];
  const state = f.runtime["state"];
  if (entry === "compacted")
    for (const { conversation } of [out, other]) delete state.conversations[conversation];
  else
    for (const { id } of [out, other]) {
      const { conveyance: _conveyance, ...rest } = required(state.outbox[id]);
      state.outbox[id] = rest;
    }
  f.enter(prohibited, other.conversation);
  expect(f.runtime.disclosureHold(out.id)).toEqual({ protected: false, holds: true });
  expect(f.runtime.disclosureHold(other.id)).toMatchObject({ holds: false });
});

const claimed = Object.fromEntries(
  Object.entries(vocabulary).map(([path, type]) => [path, { ...type, claimType: score }]),
);

it.each([
  { input: { kind: "fictional" }, leaves: true },
  { input: { kind: "fictional", score: 7 }, leaves: false },
])("keeps the claim types that were found when the message was made ($leaves)", async ({
  input,
  leaves,
}) => {
  const f = await fixture();
  const out = await f.ask(input);
  expect(f.runtime["state"].outbox[out.id]?.conveyance?.bodyClaims).toEqual(leaves ? [] : [score]);
  f.enter(prohibited, out.conversation);
  // The words that the agent has now would say something else about both.
  await f.restart(
    leaves
      ? claimed
      : ({ "input.score": { type: "number" }, "input.kind": claimed["input.kind"] } as never),
  );
  expect((await transmit(f.runtime, out)).result.status).toBe(leaves ? "sent" : "refused");
});

it.each([
  "a request for approval",
  "a payment",
  "another message",
])("reads the body of an older entry, but not what the gate itself built (%s)", async (what) => {
  const f = await fixture();
  const out = await f.ask();
  f.enter(prohibited, out.conversation);
  const state = f.runtime["state"];
  const { conveyance: _conveyance, ...rest } = required(state.outbox[out.id]);
  state.outbox[out.id] = {
    ...rest,
    ...(what === "a request for approval" && { namedApproval: { actionDigest: "sha-256:a" } }),
    ...(what === "a payment" && { intent: { ...required(rest.intent), action: "pay" } }),
  };
  expect(f.runtime.disclosureHold(out.id).holds).toBe(what !== "another message");
});

it("checks the body right before a repeated reply is written, and records it once", async () => {
  const f = await fixture();
  const binding = new DirectHttpBinding(f.runtime);
  const http = directHttpRequest(carriageBytes(await invocation(f)));
  const first = await binding.handle(http);
  expect(first.status).toBe(200);
  await vi.waitFor(() => expect(f.runtime.transmissions()).toMatchObject([{ status: "sent" }]));
  expect((await binding.handle(http)).body).toEqual(first.body);
  const receive = f.runtime.receive.bind(f.runtime);
  let expected: object | undefined;
  vi.spyOn(f.runtime, "receive").mockImplementationOnce(async (...args) => {
    const result = await receive(...args);
    expected = narrow["the terms of an item"](f, required(result.outbound[0]));
    return result;
  });
  const again = await binding.handle(http);
  expect(again.status).toBe(202);
  expect(again.body).toEqual(new Uint8Array());
  expect(f.stops()).toEqual([expected]);
  expect(f.runtime.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
  // The row is in the record under the configuration of the reply, and the gate run has ended.
  expect(f.ledger.entries().filter(({ record }) => record.outcome === "stop")).toHaveLength(1);
});

it("ends like a message whose carried statement may not go", async () => {
  const ends = [];
  for (const which of ["body", "statement"]) {
    const f = await fixture();
    const out = await f.ask();
    f.runtime["state"].domain[`_agreementDue:${out.id}`] = true;
    if (which === "body") f.enter(prohibited, out.conversation);
    else
      vi.spyOn(
        f.runtime as unknown as { queuedCarriedItemRefusal: () => unknown },
        "queuedCarriedItemRefusal",
      ).mockReturnValue({ reason: "prohibited", carriedItem: true, detail: "Fictional." });
    const results = [];
    for (let i = 0; i < 2; i++) {
      const { result, send } = await transmit(f.runtime, out);
      expect(send).not.toHaveBeenCalled();
      results.push([result.status, "reason" in result && result.reason]);
    }
    const state = f.runtime["state"];
    ends.push({
      results,
      listed: f.runtime.undeliveredOutbound().map(({ id }) => id === out.id),
      refusedSend: state.outbox[out.id]?.refusedSend,
      due: state.domain[`_agreementDue:${out.id}`],
      stops: f.stops().map(({ verdict, reason }) => [verdict, reason]),
    });
  }
  expect(ends[0]).toEqual(ends[1]);
  expect(ends[0]).toMatchObject({
    due: undefined,
    stops: [
      ["fail", "prohibited"],
      ["fail", "prohibited"],
    ],
  });
});

it("uses the operation that a receipt was made for, which its body does not name", async () => {
  const f = await fixture({ profile: true });
  const { conversation } = await f.ask();
  const state = f.runtime["state"];
  const conversations = state.conversations;
  conversations[conversation] = { ...required(conversations[conversation]), phase: "agreed" };
  const step = await f.runtime.sendReceipt(conversation, {
    activity: "urn:test:activity",
    outcome: "completed",
    observed: { score: 7 },
    final: false,
  });
  const out = required(step.outbound[0]);
  expect(out.message.body).not.toHaveProperty("operation");
  expect(state.outbox[out.id]?.conveyance).toMatchObject({
    bodyClaims: [score],
    contentOperation: operation,
  });
  // The purpose of this other operation needs nothing.
  conversations[conversation] = {
    ...required(conversations[conversation]),
    operation: otherOperation,
  };
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
  expect(f.stops()).toEqual([]);
});

it.each([
  true,
  false,
])("decides and records under the configuration that the message names (conversation: %s)", async (kept) => {
  // The two configurations read the same terms in another way, and name another suite for it.
  const own: Configuration = {
    ...BASELINE,
    id: "urn:test:own",
    versions: { "usage-control": "0.2" },
  };
  const f = await fixture({
    gates: {
      configuration: {
        ...BASELINE,
        layers: { ...BASELINE.layers, "usage-control": "odrl-model-tighten" },
      },
      configurations: { [CONFIG_ED25519]: own },
    },
  });
  const out = await f.ask();
  f.enter(prohibited, out.conversation);
  if (!kept) delete f.runtime["state"].conversations[out.conversation];
  expect((await transmit(f.runtime, out)).result.status).toBe("refused");
  expect(f.stops()).toEqual([
    { check: "data-terms", verdict: "indeterminate", reason: "unsupported-term" },
  ]);
  const row = f.trace.events().findLast(({ kind }) => kind === "check");
  expect(row?.refs).toMatchObject([{ layer: "usage-control", suite: "odrl-rules" }]);
});

it("records the principal's block of the recipient's registration", async () => {
  const f = await fixture();
  const out = await f.ask();
  narrow["the recipients of an item"](f, out);
  const answer = "Blocked by the principal";
  vi.spyOn(
    f.runtime["outbound"] as unknown as { recipientRole: () => unknown },
    "recipientRole",
  ).mockReturnValue({ outcome: "blocked", path: [], question: "another party", answer });
  expect((await transmit(f.runtime, out)).result.status).toBe("refused");
  const row = f.trace.events().findLast(({ kind }) => kind === "check");
  expect(row).toMatchObject({ check: "data-terms", resolution: { answer } });
});
