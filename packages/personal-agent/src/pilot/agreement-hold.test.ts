// AUTHORED-BY Claude Opus 5.6
/**
 * Version 0.2 of the agreement rules on the pilot host: a message that waits for its agreement is
 * kept by the engine, shown as waiting, and offered to the carriers once the agreement is in
 * effect. An acceptance is offered again after a pause, until its final answer comes.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Admission } from "@jeswr/agent-reference/gates/inbound";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import type { AgentRuntime, OutboundMessage } from "@jeswr/agent-reference/runtime/agent";
import { AgreementRetries } from "@jeswr/agent-reference/runtime/agreement-retries";
import type { HandlerContext, OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { Cast, craftSigned, mandateOf } from "@jeswr/agent-reference/scenarios/common";
import { BASELINE } from "@jeswr/agent-reference/suites/baseline";
import { afterEach, expect, it, vi } from "vitest";
import { main, openAgent, writeReleased } from "./cli.js";
import { AgentHost } from "./host.js";

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const step = "urn:step:quote";
const supplier = { name: "supplier", actor: "urn:agent:supplier", party: "urn:party:supplier" };
const buyer = { name: "buyer", actor: "urn:agent:buyer", party: "urn:party:buyer" };
const quote = { price: 450, currency: "GBP" };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0).reverse()) clean();
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing fixture value");
  return value;
}

/** A buyer on the pilot host with one agreement in effect, and the supplier's own runtime. */
async function fixture() {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const root = mkdtempSync(join(tmpdir(), "awp-hold-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  await main(
    [
      ["init", "--name", "alice", "--party", "https://alice.example/#me"],
      ["--actor", "https://agents.alice.example/personal#agent", "--dir", root],
      ["--now", now().toISOString(), "--policy-engine=solid-odrl"],
    ].flat(),
    { stdout: () => undefined },
  );
  const shell = await openAgent(root, "alice", now);
  cleanups.push(() => shell.close());

  const cast = new Cast(now);
  const rule = (target: string) => ({
    id: `urn:rule:${target}`,
    type: "permission" as const,
    action: "use" as const,
    target,
  });
  for (const party of [supplier, buyer])
    await cast.add(party, mandateOf(party.name, [rule(operation.id), rule(step)]), [operation.id]);
  cast.introduce("supplier", "buyer");
  const intent = (target: string) => (ctx: HandlerContext) => ({
    action: "use" as const,
    operation: operation.id,
    target,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
  });
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Fictional quote",
      pattern: "negotiate",
      access: "public",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    contentProfile: {
      identifiers: ["urn:activity:quote"],
      vocabulary: {
        "terms.price": { type: "number", values: [450] },
        "terms.currency": { type: "code", values: ["GBP"] },
      },
    },
    agreementDelivery: "offeror",
    intentForProposal: intent(operation.id),
    intentForInvoke: intent(step),
    onProposal: (ctx) => ({ type: "accept", intent: intent(operation.id)(ctx) }),
    onInvoke: () => ({
      type: "receipt",
      activity: "urn:activity:quote",
      outcome: "completed",
      final: true,
    }),
  };
  const gates = { configuration: { ...BASELINE, versions: { commitments: "0.2" } } };
  const options = { gates, trackHandOff: true };
  const open = async (name: string) => {
    const { runtime } = await cast.runtime(name, [handler], [], [CONFIG_ED25519], options);
    cleanups.push(() => runtime.close());
    return runtime;
  };
  const peer = await open("supplier");
  const rt: AgentRuntime = await open("buyer");
  const agent = { ...shell, rt, retries: new AgreementRetries(rt, now) };
  const host = new AgentHost(agent, now);
  const told = vi.fn();
  host.onOutbound(told);

  const deliver = (wire: OutboundMessage["wire"]) =>
    host.call(() =>
      host.deliver({ format: "envelope", data: JSON.stringify(wire), carrier: "test" }),
    );
  /** The supplier offers these terms, and the host accepts them. Returns both sides' messages. */
  const accept = async (terms: object) => {
    const started = await peer.startNegotiation({
      peer: buyer,
      operation,
      terms: { ...terms },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
    const offer = required(started.outbound[0]);
    await deliver(offer.wire);
    const accepted = required(host.undelivered().find(({ kind }) => kind === "accept"));
    const receipt = required((await peer.receive(accepted.wire)).outbound[0]);
    return { offer, accepted, receipt };
  };
  const first = await accept(quote);
  await deliver(first.receipt.wire);
  const digest = (first.offer.message.body as { termsDigest: string }).termsDigest;
  return {
    agent,
    host,
    peer,
    rt,
    root,
    now,
    told,
    deliver,
    replace: () => accept({ ...quote, replaces: [digest] }),
    first: first.offer,
    refuse: async (receipt: OutboundMessage) =>
      craftSigned(cast.get("supplier"), {
        ...receipt.message,
        id: "urn:test:refuse",
        kind: "refuse",
        body: { ref: receipt.message.inReplyTo, reason: "approval-denied" },
      }),
    /** The host's own offer of a change, and the supplier's acceptance. */
    propose: async () => {
      const started = await rt.startNegotiation({
        peer: supplier,
        operation,
        terms: { ...quote, replaces: [digest] },
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      });
      const offer = required(started.outbound[0]);
      await host.call(() => host.ack([offer.id]));
      return { offer, accepted: required((await peer.receive(offer.wire)).outbound[0]) };
    },
    step: (conversation: string) => {
      return rt.sendMessage(conversation, {
        kind: "invoke",
        body: {
          operation,
          input: {},
          basis: {
            kind: "agreement",
            agreement: required(rt.conversation(conversation)?.agreementDigest),
          },
        },
        intent: {
          action: "use",
          operation: operation.id,
          target: step,
          recipient: supplier.party,
          conversation,
          parameters: {},
        },
      });
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

const kinds = (host: AgentHost) => host.undelivered().map(({ kind }) => kind);

it("offers a step to the carriers only when the change before it has its final answer", async () => {
  const f = await fixture();
  expect(kinds(f.host)).toEqual([]);
  const { offer, accepted, receipt } = await f.replace();
  await f.host.call(() => f.host.ack([accepted.id]));
  const held = await f.step(offer.conversation);
  expect(held.outbound).toEqual([]);
  expect(kinds(f.host)).not.toContain("invoke");
  expect(f.host.status().waitingForAgreement).toMatchObject([{ id: expect.any(String) }]);
  f.told.mockClear();
  await f.deliver(receipt.wire);
  expect(f.told).toHaveBeenCalled();
  expect(kinds(f.host)).toEqual(["invoke"]);
  expect(f.host.status().waitingForAgreement).toEqual([]);
  await f.host.call(() => f.host.ack(f.host.undelivered().map(({ id }) => id)));
  expect(kinds(f.host)).toEqual([]);
});

it("offers an acceptance again after a growing pause, until its final answer", async () => {
  const f = await fixture();
  const { accepted, receipt } = await f.replace();
  await f.host.call(() => f.host.ack([accepted.id]));
  // The peer may still miss it, so it stays listed.
  expect(kinds(f.host)).toEqual(["accept"]);
  const toldAfter = async (ms: number) => {
    f.told.mockClear();
    f.advance(ms);
    await f.host.call(() => f.host.advance());
    return f.told.mock.calls.length;
  };
  expect(await toldAfter(29_000)).toBe(0);
  expect(await toldAfter(1_000)).toBe(1);
  // No carrier took it, and it is not announced a second time.
  expect(await toldAfter(5_000)).toBe(0);
  await f.host.call(() => f.host.ack([accepted.id]));
  expect(await toldAfter(59_000)).toBe(0);
  expect(await toldAfter(1_000)).toBe(1);
  await f.deliver(receipt.wire);
  expect(kinds(f.host)).toEqual([]);
  expect(await toldAfter(3_600_000)).toBe(0);
});

it("looks for released messages by itself, until it is told to stop", async () => {
  const f = await fixture();
  const { offer, accepted, receipt } = await f.replace();
  await f.host.call(() => f.host.ack([accepted.id]));
  await f.step(offer.conversation);
  const [work] = f.rt.agreementMessages();
  expect(work?.state).toBe("waiting");
  const announced: string[][] = [];
  f.host.onOutbound(() => announced.push(f.host.undelivered().map(({ id }) => id)));
  const stop = f.host.pollAgreements(() => undefined, 5);
  // The agreement takes effect in the engine, and only the timer can tell the carriers.
  await f.host.call(() => f.rt.receive(receipt.wire));
  await vi.waitFor(() => expect(announced).toEqual([[work?.id]]));
  stop();
  await f.host.drain();
  const polls = vi.spyOn(f.host, "advance");
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(polls).not.toHaveBeenCalled();
});

it("ends a waiting step when the change before it is refused", async () => {
  const f = await fixture();
  const { offer, accepted, receipt } = await f.replace();
  await f.host.call(() => f.host.ack([accepted.id]));
  await f.step(offer.conversation);
  await f.deliver(await f.refuse(receipt));
  expect(kinds(f.host)).toEqual([]);
  expect(f.host.status().waitingForAgreement).toEqual([]);
});

it("releases a step under the old agreement when the change is refused", async () => {
  const f = await fixture();
  const { accepted, receipt } = await f.replace();
  await f.host.call(() => f.host.ack([accepted.id]));
  await f.step(f.first.conversation);
  expect(kinds(f.host)).not.toContain("invoke");
  await f.deliver(await f.refuse(receipt));
  expect(kinds(f.host)).toEqual(["invoke"]);
});

it("offers a final answer again when the peer asks again", async () => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const answer = f.host.undelivered();
  expect(answer.map(({ kind }) => kind)).toEqual(["receipt"]);
  const ids = answer.map(({ id }) => id);
  await f.host.call(() => f.host.ack(ids));
  expect(kinds(f.host)).toEqual([]);
  f.told.mockClear();
  await f.deliver(accepted.wire);
  expect(f.told).toHaveBeenCalled();
  expect(f.host.undelivered().map(({ id }) => id)).toEqual(ids);
  const listed = (await f.host.call(() => f.host.listOutbound({}))).outbound;
  expect(listed).toMatchObject([{ id: ids[0], conversation: offer.conversation }]);
  await f.host.call(() => f.host.ack(ids));
  expect(kinds(f.host)).toEqual([]);
});

it("writes a released step to files once, and an acceptance again after its pause", async () => {
  const f = await fixture();
  const write = async (name: string) => {
    const dir = join(f.root, name);
    await writeReleased(f.agent, dir, f.now);
    const files = existsSync(dir) ? readdirSync(dir) : [];
    return files.filter((file) => file.endsWith(".envelope.json")).map((file) => file.slice(3, 9));
  };
  const { offer, receipt } = await f.replace();
  await f.step(offer.conversation);
  expect(await write("first")).toEqual(["accept"]);
  expect(await write("soon")).toEqual([]);
  f.advance(30_000);
  expect(await write("later")).toEqual(["accept"]);
  await f.deliver(receipt.wire);
  expect(await write("settled")).toEqual(["invoke"]);
  f.advance(3_600_000);
  expect(await write("after")).toEqual([]);
});

it("keeps work back while the receipt that it follows is in its pause", async () => {
  const f = await fixture();
  const { retries } = f.agent;
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const receipt = required(f.host.undelivered()[0]);
  // The receipt could not be handed over.
  retries.attempted(receipt.id);
  await f.step(offer.conversation);
  const sendable = () => retries.sendable(f.host.undelivered()).map(({ kind }) => kind);
  expect(kinds(f.host)).toEqual(["receipt", "invoke"]);
  expect(sendable()).toEqual([]);
  expect(retries.nextDue()).toBeUndefined();
  f.advance(30_000);
  expect(sendable()).toEqual(["receipt", "invoke"]);
  // One by one, the work waits until the receipt has gone.
  expect(retries.nextDue()).toBeUndefined();
  await f.host.call(() => f.host.ack([receipt.id]));
  expect(retries.nextDue()?.kind).toBe("invoke");
  expect(sendable()).toEqual(["invoke"]);
});

it("gives work to a carrier only when the receipt that it follows has gone", async () => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const receipt = required(f.host.undelivered()[0]);
  const work = await f.step(offer.conversation);
  const listed = async () =>
    ((await f.host.call(() => f.host.listOutbound({}))).outbound as { kind: string }[]).map(
      ({ kind }) => kind,
    );
  // The step's own output, the list and the files leave the work out.
  expect(await f.host.prepare(work.outbound)).toEqual([]);
  expect(await listed()).toEqual(["receipt"]);
  f.agent.retries.attempted(receipt.id);
  const early = join(f.root, "early");
  await writeReleased(f.agent, early, f.now);
  expect(existsSync(early)).toBe(false);
  f.advance(30_000);
  await writeReleased(f.agent, early, f.now);
  expect(readdirSync(early).filter((name) => name.endsWith(".envelope.json"))).toEqual([
    expect.stringContaining("-receipt-"),
  ]);
  expect(await listed()).toEqual(["invoke"]);
  expect((await f.host.prepare(work.outbound)).map(({ kind }) => kind)).toEqual(["invoke"]);
});

it("announces an answer again after a failed send, although the engine no longer lists it", async () => {
  const f = await fixture();
  const { accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const { id } = required(f.host.undelivered()[0]);
  await f.host.call(() => f.host.ack([id]));
  await f.deliver(accepted.wire);
  f.host.sendFailed(id);
  const poll = async (ms: number) => {
    f.told.mockClear();
    f.advance(ms);
    await f.host.call(() => f.host.advance());
    return f.told.mock.calls.length;
  };
  expect(await poll(29_000)).toBe(0);
  expect(await poll(1_000)).toBe(1);
  expect(await poll(5_000)).toBe(0);
});

it("keeps the pause of a failed message that needs no agreement", async () => {
  const f = await fixture();
  const started = await f.rt.startNegotiation({
    peer: supplier,
    operation,
    terms: { price: 450 },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const { id, kind } = required(started.outbound[0]);
  expect(kind).toBe("propose");
  const poll = async (ms: number) => {
    f.told.mockClear();
    f.advance(ms);
    await f.host.call(() => f.host.advance());
    return f.told.mock.calls.length;
  };
  expect(await poll(0)).toBe(1);
  f.host.sendFailed(id);
  expect(await poll(5_000)).toBe(0);
  expect(await poll(24_000)).toBe(0);
  expect(await poll(1_000)).toBe(1);
  // The next pause is longer.
  f.host.sendFailed(id);
  expect(await poll(59_000)).toBe(0);
  expect(await poll(1_000)).toBe(1);
});

/** The host asks for more evidence, and the peer has asked for that answer twice. */
async function repeatedChallenge(repeats = true) {
  const f = await fixture();
  using _incomplete = vi.spyOn(Admission.prototype, "complete").mockResolvedValueOnce({
    ok: false,
    reason: "missing-context",
    detail: "Evidence is incomplete.",
    askMore: true,
  });
  const started = await f.peer.startInvocation({
    peer: buyer,
    operation,
    input: {},
    basis: { kind: "public" },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const { wire } = required(started.outbound[0]);
  await f.deliver(wire);
  const challenge = required(f.host.undelivered().find(({ kind }) => kind === "challenge"));
  if (challenge.message.kind !== "challenge") throw new Error("Expected challenge");
  const end = Date.parse(challenge.message.body.needs.expiresAt);
  if (repeats) {
    await f.host.call(() => f.host.ack([challenge.id]));
    expect(kinds(f.host)).toEqual([]);
  }
  const repeat = repeats ? await f.deliver(wire) : { outbound: [] };
  return {
    ...f,
    challenge,
    repeat,
    again: () => f.deliver(wire),
    list: (limit?: number) => f.host.call(() => f.host.listOutbound({ limit })),
    end: () => f.advance(end - f.now().getTime()),
  };
}

it("shows a challenge again while it is open, and not afterwards", async () => {
  const f = await repeatedChallenge();
  const { id } = f.challenge;
  expect(f.repeat.outbound).toMatchObject([{ id }]);
  expect(await f.list()).toMatchObject({ outbound: [{ id }], total: 1 });
  f.end();
  expect(f.now().getTime()).toBeLessThan(Date.parse(f.challenge.message.expiresAt));
  expect(f.host.undelivered()).toEqual([]);
  expect(await f.list()).toMatchObject({ outbound: [], total: 0 });
  expect((await f.again()).outbound).toEqual([]);
});

it("leaves out a challenge that ends while the page is shown", async () => {
  const f = await repeatedChallenge();
  const other = { ...f.challenge, id: "urn:test:first", kind: "deliver" as const };
  let slow = false;
  using _ends = vi.spyOn(f.rt, "disclosureHold").mockImplementation((id) => {
    // The first item of the page takes until the challenge is over.
    if (slow && id === other.id) f.end();
    return { protected: false, holds: true };
  });
  using _more = vi.spyOn(f.rt, "undeliveredOutbound").mockReturnValue([other]);
  // Now both are prepared.
  expect(await f.list()).toMatchObject({ total: 2 });
  slow = true;
  const listed = await f.list();
  expect(listed).toMatchObject({ outbound: [{ id: other.id }], total: 1 });
  expect(listed).not.toHaveProperty("nextCursor");
});

it("leaves out a challenge that ends while it is shown itself", async () => {
  const f = await repeatedChallenge();
  // Now it is prepared.
  expect(await f.list()).toMatchObject({ total: 1 });
  const mayRepeat = f.rt.mayRepeatReply.bind(f.rt);
  let asking = false;
  using _asks = vi.spyOn(f.rt, "mayRepeatReply").mockImplementation((id) => {
    asking = true;
    try {
      return mayRepeat(id);
    } finally {
      asking = false;
    }
  });
  using ends = vi.spyOn(f.rt, "disclosureHold").mockImplementation((id) => {
    // Only the page itself takes until the challenge is over.
    if (!asking && id === f.challenge.id) f.end();
    return { protected: false, holds: true };
  });
  expect(await f.list()).toMatchObject({ outbound: [], total: 0 });
  expect(ends).toHaveBeenCalled();
});

it("records the first hand-off of a challenge that is reported after its end", async () => {
  const f = await repeatedChallenge(false);
  const { id } = f.challenge;
  f.end();
  expect(f.host.undelivered()).toEqual([]);
  const ack = () => f.host.call(() => f.host.ack([id]));
  expect(await ack()).toEqual({ acknowledged: [id], unknown: [] });
  expect(await ack()).toEqual({ acknowledged: [], unknown: [id] });
});

it("records a hand-off that is reported after the challenge is over", async () => {
  const f = await repeatedChallenge();
  const { id } = f.challenge;
  f.end();
  expect(f.host.undelivered()).toEqual([]);
  const ack = () => f.host.call(() => f.host.ack([id, "urn:test:unknown"]));
  expect(await ack()).toEqual({ acknowledged: [id], unknown: ["urn:test:unknown"] });
  // It is known only until somebody has acknowledged it.
  expect(await ack()).toEqual({ acknowledged: [], unknown: [id, "urn:test:unknown"] });
});

it("leaves out a challenge that ends while the list is prepared", async () => {
  const f = await repeatedChallenge();
  const mayRepeat = f.rt.mayRepeatReply.bind(f.rt);
  using _ends = vi.spyOn(f.rt, "mayRepeatReply").mockImplementationOnce((id) => {
    const open = mayRepeat(id);
    f.end();
    return open;
  });
  const listed = await f.list();
  expect(listed).toMatchObject({ outbound: [], total: 0 });
  expect(JSON.stringify(listed)).not.toContain(f.challenge.id);
});
