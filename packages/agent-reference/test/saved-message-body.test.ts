// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import type { ItemTerms } from "../src/gates/common.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentProfile } from "../src/profile/content.js";
import type { AgentRuntime, OutboundMessage } from "../src/runtime/agent.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned } from "../src/scenarios/common.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { controlsFixture, operation, required, sender } from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-quote";
const score = "score";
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
  "output.score": { type: "number", claimType: score },
} as const;

async function fixture({ profile = false } = {}) {
  const f = await controlsFixture();
  const trace = new TraceRecorder();
  const purposes: Record<string, readonly string[]> = { [purpose]: [score] };
  const content: ContentProfile = { vocabulary, purposes };
  const handler = {
    ...f.handler,
    ...(profile && { contentProfile: content }),
    onInvoke: (ctx: Parameters<NonNullable<typeof f.handler.onInvoke>>[0]) => ({
      ...f.onInvoke(ctx),
      output: { score: 7 },
    }),
  };
  const open = () =>
    f.make({
      handlers: [handler],
      gates: { sink: trace.sink("receiver"), ...(!profile && { vocabulary, purposes }) },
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
    async restart() {
      await runtime.checkpoint();
      runtime.close();
      runtime = await open();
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
    /** The rows of the outbound gate that did not pass, since the last call. */
    stops: () => {
      const rows = trace
        .events()
        .filter(
          ({ part, kind, verdict }) =>
            part === "outbound-gate" && kind === "check" && verdict === "fail",
        )
        .map(({ check, reason }) => ({ check, reason }));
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
    return { check: "data-terms", reason: "prohibited" };
  },
  "the recipients of an item": (f: Fixture, out: OutboundMessage) => {
    f.enter(
      { ...allowed, recipientMustBe: { task: "urn:task:other", label: "another party" } },
      out.conversation,
    );
    return { check: "data-terms", reason: "not-authorised" };
  },
  "the needs of the purpose": (f: Fixture) => {
    f.purposes[purpose] = [];
    return { check: "disclosure", reason: "excessive-scope" };
  },
  "the purposes": (f: Fixture) => {
    delete f.purposes[purpose];
    return { check: "disclosure", reason: "missing-context" };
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
  expect(result).toMatchObject({ status: "refused" });
  expect(send).not.toHaveBeenCalled();
  expect(f.stops()).toEqual([expected]);
  expect(f.runtime.disclosureHold(out.id)).toMatchObject({ protected: true, holds: false });
});

it("checks the body again at the last moment before the send", async () => {
  const f = await fixture();
  const out = await f.ask();
  const sent = vi.fn();
  const result = await f.runtime.transmit(
    { messageId: out.id, binding: "test", externalId: "test", wireDigest: wireDigest(out.wire) },
    {
      send: async (_out, lastCheck) => {
        f.enter(prohibited, out.conversation);
        lastCheck();
        sent();
        return { outcome: "accepted", providerRef: "test" };
      },
    },
  );
  expect(result).toMatchObject({ status: "refused" });
  expect(sent).not.toHaveBeenCalled();
  expect(f.stops()).toEqual([{ check: "data-terms", reason: "prohibited" }]);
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
