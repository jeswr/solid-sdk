// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import type { GateContext, ItemTerms } from "../src/gates/common.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { ContentProfile } from "../src/profile/content.js";
import type { AgentRuntime, OutboundMessage } from "../src/runtime/agent.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { Configuration } from "../src/suites/registry.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { carriageBytes } from "../src/wire/carriage.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-quote";
const score = "score";
/** A later version of the same operation, with its own words. */
const otherOperation = { ...operation, version: "0.2" };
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
  const rule = { type: "permission", action: "use", target: operation.id } as const;
  // Free text goes only with a yes of the principal.
  const mandate = mandateOf(
    "body",
    [rule],
    [{ ...rule, action: "distribute" }],
  )({
    owner: principal.party,
    actor: principal.actor,
    validFrom: f.now().toISOString(),
    validUntil: new Date(f.now().getTime() + 86_400_000).toISOString(),
  });
  const mandateJws = await signMandate(f.receiver.ownerKey, mandate);
  const purposes: Record<string, readonly string[]> = { [purpose]: [score] };
  const content: ContentProfile = { vocabulary, purposes };
  const handler = {
    ...f.handler,
    onInvoke: (ctx: Parameters<NonNullable<typeof f.handler.onInvoke>>[0]) => ({
      ...f.onInvoke(ctx),
      output: { score: 7 },
    }),
  };
  const open = (words: ContentProfile["vocabulary"] = vocabulary, now = gates) =>
    f.make({
      mandateJws,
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
        ...now,
      },
    });
  let runtime = await open();
  const enter = (terms: ItemTerms, conversation: string, claimType = score) =>
    runtime["gateMemory"].enter(conversation, {
      id: `urn:test:${claimType}`,
      digest: "sha-256:test",
      kind: "memory",
      accepted: true,
      label: "Fictional score",
      claimType,
      source: "urn:party:receiver",
      subject: "urn:party:receiver",
      terms,
    });
  const start = (input: Record<string, unknown> = { score: 7 }, conversation?: string) =>
    runtime.startInvocation({
      peer: sender,
      operation,
      input: input as never,
      basis: { kind: "public" },
      purpose,
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
      conversation,
    });
  return {
    ...f,
    trace,
    purposes,
    enter,
    get runtime() {
      return runtime;
    },
    async restart(words?: ContentProfile["vocabulary"], now?: Partial<GateContext>, rdf = false) {
      await runtime.checkpoint();
      runtime.close();
      if (rdf) f.store.save(stateFromRdf(stateDataset(f.store.load())));
      runtime = await open(words, now);
    },
    ask: async (input?: Record<string, unknown>) => required((await start(input)).outbound[0]),
    start,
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

const heldForYes = async (f: Fixture, input: object = { score: 7 }, conversationId?: string) => {
  // Nobody has said that the purpose needs the note, so the free text waits for a yes.
  f.enter(allowed, "*", "note");
  const held = await f.start({ ...input, note: "Fictional words" }, conversationId);
  const conversation = required(held.conversation);
  const { actionDigest } = required(held.pendingApproval);
  const approval = await f.cast.approval(principal.name, actionDigest, conversation);
  return { conversation, actionDigest, approve: () => f.runtime.submitApproval(approval) };
};

it.each([
  false,
  true,
])("keeps a caller-supplied conversation ID as free text after approval (restart: %s)", async (restart) => {
  const conversation = "urn:conversation:caller-supplied-reference";
  const purposes = { [purpose]: [] };
  const f = await fixture({ gates: { purposes } });
  const { approve } = await heldForYes(f, { reference: conversation }, conversation);
  if (restart) await f.restart(undefined, { purposes, taskId: "urn:task:other" }, true);

  const out = required((await approve()).outbound[0]);
  expect(out.message).toMatchObject({
    kind: "invoke",
    conversation,
    body: { input: { reference: conversation } },
  });
  expect(f.runtime["state"].outbox[out.id]?.conveyance).toMatchObject({
    task: conversation,
    taskConfigured: false,
    bodyClaims: [],
  });
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
});

it.each([
  "live",
  "restarted",
  "purpose narrowed",
  "legacy equal task",
] as const)("checks a configured task equal to the conversation ID (%s)", async (mode) => {
  const conversation = "urn:conversation:configured-reference";
  const f = await fixture({ gates: { taskId: conversation } });
  const { actionDigest, approve } = await heldForYes(f, { reference: conversation }, conversation);
  if (mode === "legacy equal task") {
    const pending = required(f.runtime["state"].pending[actionDigest]);
    const continuation = pending.continuation;
    if (!continuation || typeof continuation !== "object" || Array.isArray(continuation))
      throw new Error("expected a saved release");
    delete continuation.bodyTaskConfigured;
  }
  if (mode !== "live") {
    if (mode === "purpose narrowed") f.purposes[purpose] = [];
    await f.restart(undefined, { taskId: "urn:task:other" }, true);
  }
  const before = f.stops().length;
  const released = await approve();
  if (mode === "purpose narrowed" || mode === "legacy equal task") {
    const reason = mode === "purpose narrowed" ? "excessive-scope" : "missing-context";
    expect(released).toMatchObject({ disposition: "rejected", reason, outbound: [] });
    expect(f.stops().slice(before)).toContainEqual({
      check: "disclosure",
      verdict: "indeterminate",
      reason,
    });
    return;
  }

  const out = required(released.outbound[0]);
  expect(f.runtime["state"].outbox[out.id]?.conveyance).toMatchObject({
    task: conversation,
    taskConfigured: true,
    bodyClaims: [score],
  });
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
});

/** Make a message, open the agent again, and see whether the message leaves. */
const ways = {
  "a queued message": async (f: Fixture, change: (conversation: string) => Promise<void>) => {
    const out = await f.ask();
    await change(out.conversation);
    return (await transmit(f.runtime, out)).result.status === "sent";
  },
  "a repeated reply": async (f: Fixture, change: (conversation: string) => Promise<void>) => {
    const request = await invocation(f);
    const reply = required((await f.runtime.receive(request)).outbound[0]);
    expect(reply.message.kind).toBe("deliver");
    await change(reply.conversation);
    const { outbound } = await f.runtime.receive(request);
    return outbound.some(({ id }) => id === reply.id);
  },
  "a message held for approval": async (
    f: Fixture,
    change: (conversation: string) => Promise<void>,
  ) => {
    const { conversation, approve } = await heldForYes(f);
    await change(conversation);
    const out = (await approve()).outbound[0];
    return !!out && (await transmit(f.runtime, out)).result.status === "sent";
  },
  "a held message with an identifier of its task": async (
    f: Fixture,
    change: (conversation: string) => Promise<void>,
    task = "*",
  ) => {
    const reference = "urn:test:known-reference";
    f.runtime["gateMemory"].identifiers[task] = [reference];
    const { conversation, approve } = await heldForYes(f, { reference });
    await change(conversation);
    const out = (await approve()).outbound[0];
    return !!out && (await transmit(f.runtime, out)).result.status === "sent";
  },
  "a message that waits before its first check": async (
    f: Fixture,
    change: (conversation: string) => Promise<void>,
  ) => {
    vi.spyOn(
      f.runtime as unknown as { messageAgreementRefusal: () => unknown },
      "messageAgreementRefusal",
    ).mockReturnValueOnce({ reason: "pending-agreement" });
    const waiting = await f.start();
    expect(waiting).toMatchObject({ disposition: "pending-agreement", outbound: [] });
    await change(required(waiting.conversation));
    const out = (await f.runtime.recover()).outbound[0];
    return !!out && (await transmit(f.runtime, out)).result.status === "sent";
  },
  "an approved message that has to wait": async (
    f: Fixture,
    change: (conversation: string) => Promise<void>,
  ) => {
    const { conversation, approve } = await heldForYes(f);
    vi.spyOn(
      f.runtime as unknown as { heldReleaseRefusal: () => Promise<unknown> },
      "heldReleaseRefusal",
    ).mockResolvedValueOnce({ reason: "pending-agreement" });
    expect(await approve()).toMatchObject({ disposition: "pending-agreement", outbound: [] });
    await change(conversation);
    const out = (await f.runtime.recover()).outbound[0];
    return !!out && (await transmit(f.runtime, out)).result.status === "sent";
  },
};
const tasks = ["urn:task:first", "urn:task:second", undefined] as const;

it.each(
  (Object.keys(ways) as (keyof typeof ways)[]).flatMap((way) =>
    tasks.flatMap((made) => tasks.filter((now) => now !== made).map((now) => ({ way, made, now }))),
  ),
)("reads the items of the task that $way was made for ($made, then $now)", async ({
  way,
  made,
  now,
}) => {
  for (const leaves of [true, false]) {
    // An approved message only waits for an agreement under this version.
    const configuration = { ...BASELINE, versions: { commitments: "0.2" } };
    const gates = way === "an approved message that has to wait" ? { configuration } : {};
    const f = await fixture({ gates: { ...gates, taskId: made } });
    let before = 0;
    const left = await ways[way](
      f,
      async (conversation) => {
        before = f.stops().length;
        f.enter(leaves ? allowed : prohibited, made ?? conversation);
        f.enter(leaves ? prohibited : allowed, now ?? conversation);
        await f.restart(undefined, { ...gates, taskId: now });
      },
      made,
    );
    expect(left).toBe(leaves);
    expect(f.stops().slice(before)).toEqual(
      leaves ? [] : [{ check: "data-terms", verdict: "fail", reason: "prohibited" }],
    );
  }
});

it.each([
  true,
  false,
])("knows the present task in a waiting message only if it was made for it (made for another: %s)", async (other) => {
  const [first, second] = tasks;
  const made = other ? first : second;
  const f = await fixture({ gates: { taskId: made } });
  // Nobody has said that the purpose needs the note, so free text waits for a yes.
  f.enter(allowed, made, "note");
  vi.spyOn(
    f.runtime as unknown as { messageAgreementRefusal: () => unknown },
    "messageAgreementRefusal",
  ).mockReturnValueOnce({ reason: "pending-agreement" });
  expect(await f.start({ reference: second })).toMatchObject({
    disposition: "pending-agreement",
    outbound: [],
  });
  await f.restart(undefined, { taskId: second });
  const { outbound } = await f.runtime.recover();
  expect(outbound).toHaveLength(other ? 0 : 1);
  expect(f.runtime.pendingApprovals()).toHaveLength(other ? 1 : 0);
});

// The name is part of the saved form, so another one would lose the task of what is saved now.
it.each([
  "a message held for approval",
  "a message that waits before its first check",
  "an approved message that has to wait",
] as const)("saves the task of %s as `bodyTask`", async (way) => {
  const gates = { configuration: { ...BASELINE, versions: { commitments: "0.2" } } };
  const f = await fixture({ gates: { ...gates, taskId: tasks[0] } });
  let saved: unknown[] = [];
  await ways[way](f, async () => {
    const { pending, domain } = f.runtime["state"];
    saved =
      way === "a message held for approval"
        ? Object.values(pending).map(({ continuation }) => continuation)
        : Object.entries(domain)
            .filter(([key]) => key.startsWith("_agreementWait:"))
            .map(([, entry]) => (entry as { value: unknown }).value);
  });
  expect(saved).toMatchObject([{ bodyTask: tasks[0] }]);
});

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

it("leaves an entry of an earlier version, which names no claims, as it was", async () => {
  const f = await fixture({ profile: true });
  const out = await f.ask();
  const { outbox } = f.runtime["state"];
  const { conveyance: _conveyance, ...rest } = required(outbox[out.id]);
  outbox[out.id] = rest;
  f.enter(prohibited, out.conversation);
  expect(f.runtime.disclosureHold(out.id)).toEqual({ protected: false, holds: true });
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
  expect(f.stops()).toEqual([]);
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

it("checks the body right before a repeated reply is written", async () => {
  const f = await fixture();
  const binding = new DirectHttpBinding(f.runtime);
  const http = directHttpRequest(carriageBytes(await invocation(f)));
  const first = await binding.handle(http);
  expect(first.status).toBe(200);
  await vi.waitFor(() => expect(f.runtime.transmissions()).toMatchObject([{ status: "sent" }]));
  expect((await binding.handle(http)).body).toEqual(first.body);
  const receive = f.runtime.receive.bind(f.runtime);
  vi.spyOn(f.runtime, "receive").mockImplementationOnce(async (...args) => {
    const result = await receive(...args);
    narrow["the terms of an item"](f, required(result.outbound[0]));
    return result;
  });
  const again = await binding.handle(http);
  expect(again.status).toBe(202);
  expect(again.body).toEqual(new Uint8Array());
  expect(f.runtime.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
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
  // Under the other version the purpose needs nothing.
  conversations[conversation] = {
    ...required(conversations[conversation]),
    operation: otherOperation,
  };
  expect((await transmit(f.runtime, out)).result).toMatchObject({ status: "sent" });
  expect(f.stops()).toEqual([]);
});

it.each([
  { what: "the body", kept: true },
  { what: "the body", kept: false },
  { what: "a carried statement", kept: false },
])("records $what under the configuration that decided about it (conversation: $kept)", async ({
  what,
  kept,
}) => {
  const body = what === "the body";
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
  if (body) f.enter(prohibited, out.conversation);
  else
    vi.spyOn(
      f.runtime as unknown as { queuedCarriedItemRefusal: () => unknown },
      "queuedCarriedItemRefusal",
    ).mockReturnValue({
      reason: "unsupported-term",
      carriedItem: true,
      check: "data-terms",
      verdict: "indeterminate",
      detail: "Fictional.",
    });
  if (!kept) delete f.runtime["state"].conversations[out.conversation];
  expect((await transmit(f.runtime, out)).result.status).toBe("refused");
  expect(f.stops()).toEqual([
    { check: "data-terms", verdict: "indeterminate", reason: "unsupported-term" },
  ]);
  const row = f.trace.events().findLast(({ kind }) => kind === "check");
  // The message names the first one. Without its conversation, other checks use the default.
  const suite = body ? "odrl-rules" : "odrl-model-tighten";
  expect(row?.refs).toMatchObject([{ layer: "usage-control", suite }]);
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
