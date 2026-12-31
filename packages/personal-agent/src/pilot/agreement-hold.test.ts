// AUTHORED-BY Claude Opus 5.6
/**
 * Version 0.2 of the agreement rules on the pilot host: a message that waits for its agreement is
 * kept by the engine, shown as waiting, and offered to the carriers once the agreement is in
 * effect. An acceptance is offered again after a pause, until its final answer comes.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digestBytes } from "@jeswr/agent-reference/core/canonical";
import { Admission } from "@jeswr/agent-reference/gates/inbound";
import { signCompactBytes } from "@jeswr/agent-reference/mechanisms/jws";
import { signPrincipalInstruction } from "@jeswr/agent-reference/mechanisms/statements";
import { CONFIG_ED25519 } from "@jeswr/agent-reference/profile/configurations";
import type { AgentRuntime, OutboundMessage } from "@jeswr/agent-reference/runtime/agent";
import { AgreementRetries } from "@jeswr/agent-reference/runtime/agreement-retries";
import type { HandlerContext, OperationHandler } from "@jeswr/agent-reference/runtime/operations";
import { wireDigest } from "@jeswr/agent-reference/runtime/transmission";
import { Cast, craftSigned, mandateOf } from "@jeswr/agent-reference/scenarios/common";
import type { RuntimeState } from "@jeswr/agent-reference/store/state";
import { BASELINE } from "@jeswr/agent-reference/suites/baseline";
import { afterEach, expect, it, vi } from "vitest";
import { A2aDispatcher } from "./bindings/a2a.js";
import { confirmDelivered, main, openAgent, releaseRound, writeReleased } from "./cli.js";
import { AgentHost } from "./host.js";
import { generateSigningKey } from "./mechanisms/jws.js";
import { processInput } from "./service.js";

/** The next calls that fail for the file with this name, as on a busy disk. */
const failing = vi.hoisted(() => ({ open: "", read: "", fd: -1 }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const busy = () => Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
  return {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>) => {
      const name = String(args[0]);
      if (failing.open && name.endsWith(failing.open)) throw busy();
      const fd = fs.openSync(...args);
      if (failing.read && name.endsWith(failing.read)) failing.fd = fd;
      return fd;
    },
    readSync: (...args: Parameters<typeof fs.readSync>) => {
      if (args[0] !== failing.fd) return fs.readSync(...args);
      failing.fd = -1;
      throw busy();
    },
  };
});

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const step = "urn:step:quote";
const supplier = { name: "supplier", actor: "urn:agent:supplier", party: "urn:party:supplier" };
const buyer = { name: "buyer", actor: "urn:agent:buyer", party: "urn:party:buyer" };
const other = { name: "other", actor: "urn:agent:other", party: "urn:party:other" };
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
  for (const party of [supplier, buyer, other])
    await cast.add(party, mandateOf(party.name, [rule(operation.id), rule(step)]), [operation.id]);
  cast.introduce("supplier", "buyer");
  cast.introduce("other", "buyer");
  // The supplier's agent has a second key that the buyer knows too.
  const { key: secondKey } = await generateSigningKey("EdDSA");
  const pins = required(cast.trust.get("buyer"));
  const pin = required(
    pins.keys.find(({ role, subject }) => role === "actor" && subject === supplier.actor),
  );
  const { kid, alg, publicJwk } = secondKey;
  cast.trust.set("buyer", { ...pins, keys: [...pins.keys, { ...pin, kid, alg, publicJwk }] });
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
    /** What the supplier's own program reports about this message, as a file. */
    peerReport: async (wire: OutboundMessage["wire"], path: string) => {
      const input = { format: "envelope" as const, data: JSON.stringify(wire) };
      const report = await processInput(peer, input, {}, shell.threads, now());
      writeFileSync(path, JSON.stringify(report));
      return report;
    },
    /** The supplier signs the same message again, as another document. */
    signedAgain: ({ message }: OutboundMessage) => craftSigned(cast.get("supplier"), message),
    signedWithSecondKey: ({ message }: OutboundMessage) =>
      craftSigned({ ...cast.get("supplier"), actorKey: secondKey }, message),
    /** The same message as a compact JWS over these bytes. */
    signedBytes: async (payload: string) => ({
      format: "awp-jws-compact/0.1" as const,
      jws: await signCompactBytes(cast.get("supplier").actorKey, "awp-message+jws", payload),
    }),
    /** The buyer's principal blocks the supplier. */
    block: () => {
      const { gates } = (rt as unknown as { options: { gates: { resolver: unknown } } }).options;
      const { ownList } = (gates.resolver as { opts: { ownList: object[] } }).opts;
      ownList.push({ party: supplier.party, tasks: [], block: true });
    },
    /** The buyer's principal stops the agent, or lets it go on. */
    control: async (action: "stop" | "resume", sequence: number) => {
      const instruction = await signPrincipalInstruction(cast.get("buyer").ownerKey, {
        type: "PrincipalInstruction",
        actor: buyer.actor,
        issuer: buyer.party,
        action,
        sequence,
        issuedAt: now().toISOString(),
        validUntil: new Date(time + 3_600_000).toISOString(),
      });
      await (action === "stop" ? rt.stop(instruction) : rt.resume(instruction));
    },
    /** The same message, but from an agent that is not part of the conversation. */
    fromOther: async ({ message }: OutboundMessage) =>
      craftSigned(cast.get("other"), {
        ...message,
        from: { actor: other.actor, onBehalfOf: other.party },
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
  await f.host.call(() => f.host.ack(ids, true));
  expect(kinds(f.host)).toEqual([]);
  f.told.mockClear();
  await f.deliver(accepted.wire);
  expect(f.told).toHaveBeenCalled();
  expect(f.host.undelivered().map(({ id }) => id)).toEqual(ids);
  const listed = (await f.host.call(() => f.host.listOutbound({}))).outbound;
  expect(listed).toMatchObject([{ id: ids[0], conversation: offer.conversation }]);
  await f.host.call(() => f.host.ack(ids, true));
  expect(kinds(f.host)).toEqual([]);
});

it("tells the repeat of an admitted answer from another sender's message with its identifier", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async (wire: typeof receipt.wire) => required((await f.deliver(wire)).step);
  const refused = await f.fromOther(receipt);
  expect((await step(receipt.wire)).disposition).toBe("accepted");
  for (const _ of [1, 2]) {
    const { disposition, repeatsAdmittedAnswer } = await step(refused);
    expect({ disposition, repeatsAdmittedAnswer }).toEqual({ disposition: "rejected" });
  }
  expect(await step(receipt.wire)).toMatchObject({
    disposition: "duplicate",
    repeatsAdmittedAnswer: true,
  });
});

it("tells the repeat of an admitted answer from another signed document that says the same", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async (wire: typeof receipt.wire) => required((await f.deliver(wire)).step);
  expect((await step(receipt.wire)).disposition).toBe("accepted");
  const again = await f.signedAgain(receipt);
  expect(await step(again)).toMatchObject({ disposition: "rejected", reason: "replay-conflict" });
  // Once the replay entry is gone, only the answer itself is remembered.
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  const { disposition, repeatsAdmittedAnswer } = await step(again);
  expect({ disposition, repeatsAdmittedAnswer }).toEqual({ disposition: "duplicate" });
  expect((await step(receipt.wire)).repeatsAdmittedAnswer).toBe(true);
});

it("tells the repeat of an admitted compact answer from other bytes that say the same", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async (wire: typeof receipt.wire) => required((await f.deliver(wire)).step);
  const admitted = await f.signedBytes(JSON.stringify(receipt.message));
  const spaced = await f.signedBytes(JSON.stringify(receipt.message, null, 1));
  expect((await step(admitted)).disposition).toBe("accepted");
  const repeat = { disposition: "duplicate", repeatsAdmittedAnswer: true };
  const different = async () => {
    const { disposition, repeatsAdmittedAnswer } = await step(spaced);
    expect({ disposition, repeatsAdmittedAnswer }).toEqual({ disposition: "duplicate" });
  };
  await different();
  expect(await step(admitted)).toMatchObject(repeat);
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  await different();
  expect(await step(admitted)).toMatchObject(repeat);
});

it("refuses the repeat of an answer from a sender that is blocked since", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async () => required((await f.deliver(receipt.wire)).step);
  expect((await step()).disposition).toBe("accepted");
  f.block();
  const refused = { disposition: "rejected", reason: "not-authorised" };
  expect(await step()).toMatchObject(refused);
  // Also when only the answer itself is remembered.
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  const late = await step();
  expect(late).toMatchObject(refused);
  expect(late).not.toHaveProperty("repeatsAdmittedAnswer");
});

it("notes during a stop that a receipt has arrived, and nothing else", async () => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const receipt = required(f.host.undelivered()[0]);
  await f.step(offer.conversation);
  const work = required(f.host.undelivered().find(({ kind }) => kind === "invoke"));
  const ack = (ids: string[], delivered?: boolean) => f.host.call(() => f.host.ack(ids, delivered));
  await f.control("stop", 1);
  expect(await ack([receipt.id])).toEqual({
    acknowledged: [],
    unknown: [],
    waiting: [receipt.id],
  });
  expect(await ack([receipt.id, work.id], true)).toEqual({
    acknowledged: [receipt.id],
    unknown: [],
    waiting: [work.id],
  });
  expect(await ack([receipt.id], true)).toEqual({ acknowledged: [], unknown: [receipt.id] });
  expect(kinds(f.host)).toEqual([]);
  await f.control("resume", 2);
  expect(kinds(f.host)).toEqual(["invoke"]);
  expect(f.rt.owedCommitments()).toEqual([]);
});

it("tells the repeat of an answer that an older version recorded by its envelope", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async (wire: typeof receipt.wire) => required((await f.deliver(wire)).step);
  const again = await f.signedAgain(receipt);
  const other = await f.signedWithSecondKey(receipt);
  expect((await step(again)).disposition).toBe("accepted");
  const { state } = f.rt as unknown as { state: RuntimeState };
  const {
    answerActor: _actor,
    answerDocument: _document,
    ...older
  } = required(state.recordMessages[receipt.id]);
  expect(older).toMatchObject({ acceptanceReceipt: true, direction: "in" });
  state.recordMessages[receipt.id] = older;
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  expect(await step(again)).toMatchObject({
    disposition: "duplicate",
    repeatsAdmittedAnswer: true,
  });
  const { disposition, repeatsAdmittedAnswer } = await step(other);
  expect({ disposition, repeatsAdmittedAnswer }).toEqual({ disposition: "duplicate" });
  const { jws: _jws, ...pruned } = older;
  state.recordMessages[receipt.id] = pruned as typeof older;
  expect(await step(again)).not.toHaveProperty("repeatsAdmittedAnswer");
});

it("tells the repeat of an admitted answer when the same sender signed it with another key", async () => {
  const f = await fixture();
  const { receipt } = await f.replace();
  const step = async (wire: typeof receipt.wire) => required((await f.deliver(wire)).step);
  const again = await f.signedAgain(receipt);
  expect((await step(again)).disposition).toBe("accepted");
  const other = await f.signedWithSecondKey(receipt);
  expect(other).not.toEqual(again);
  const repeat = { disposition: "duplicate", repeatsAdmittedAnswer: true };
  expect(await step(other)).toMatchObject(repeat);
  // Also when only the answer itself is remembered.
  f.advance(Date.parse(receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  expect(await step(other)).toMatchObject(repeat);
  expect((await step(receipt.wire)).repeatsAdmittedAnswer).toBeUndefined();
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
  await f.host.call(() => f.host.ack([receipt.id], true));
  expect(retries.nextDue()?.kind).toBe("invoke");
  expect(sendable()).toEqual(["invoke"]);
});

it("gives work to a carrier only when the receipt that it follows has gone", async () => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const receipt = required(f.host.undelivered()[0]);
  const work = await f.step(offer.conversation);
  const invoke = required(work.outbound[0]);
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
  // A written file does not show that the receipt arrived.
  expect(await listed()).toEqual(["receipt"]);
  const late = join(f.root, "late");
  await writeReleased(f.agent, late, f.now);
  expect(existsSync(late)).toBe(false);
  await expect(f.host.call(() => f.host.ack([receipt.id, invoke.id]))).resolves.toEqual({
    acknowledged: [],
    unknown: [],
    waiting: [receipt.id, invoke.id],
  });
  expect(f.host.status().openReceipts).toEqual([
    {
      id: receipt.id,
      toActor: supplier.actor,
      wireDigest: wireDigest(receipt.wire),
      conversation: offer.conversation,
      tries: 3,
      waiting: [{ id: invoke.id, expiresAt: invoke.message.expiresAt }],
    },
  ]);
  expect(await f.host.listOutbound({})).toMatchObject({
    outbound: [{ id: receipt.id, wireDigest: wireDigest(receipt.wire) }],
  });
  const report = join(f.root, "report.json");
  await f.peerReport(receipt.wire, report);
  expect(await confirmDelivered(f.agent, report)).toBe(receipt.id);
  expect(f.host.status().openReceipts).toEqual([]);
  expect(await listed()).toEqual(["invoke"]);
  expect((await f.host.prepare(work.outbound)).map(({ kind }) => kind)).toEqual(["invoke"]);
});

/** A receipt written to the spool's `out/`, and a step that waits for it. */
async function spooled() {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  await f.step(offer.conversation);
  mkdirSync(join(f.root, "delivered"));
  const out = join(f.root, "first");
  await writeReleased(f.agent, out, f.now);
  const envelope = required(readdirSync(out).find((name) => name.endsWith(".envelope.json")));
  const wire = JSON.parse(readFileSync(join(out, envelope), "utf8"));
  const report = join(out, "report.json");
  await f.peerReport(wire, report);
  const print = vi.fn();
  return {
    ...f,
    receipt: required(f.host.undelivered().find(({ kind }) => kind === "receipt")),
    wire,
    /** The peer's report about this receipt. */
    report,
    print,
    delivered: join(f.root, "delivered"),
    /** The names in `delivered/`, without its archive. */
    left: () => readdirSync(join(f.root, "delivered")).filter((n) => !/^(done|rejected)$/.test(n)),
    /** The names in this archive, without the digest that starts each of them. */
    archived: (to: "done" | "rejected") => {
      const folder = join(f.root, "delivered", to);
      return (existsSync(folder) ? readdirSync(folder) : [])
        .map((name) => name.slice(name.lastIndexOf("-") + 1))
        .sort();
    },
    step: required(f.host.undelivered().find(({ kind }) => kind === "invoke")),
    round: () => releaseRound(f.agent, f.root, f.now, print),
    /** The kinds of the messages that the rounds have written. */
    written: () =>
      (existsSync(join(f.root, "out")) ? readdirSync(join(f.root, "out")) : []).flatMap((dir) =>
        readdirSync(join(f.root, "out", dir)).flatMap(
          (name) => /^\d+-(\w+)-.*envelope/.exec(name)?.[1] ?? [],
        ),
      ),
  };
}

it("takes the peer's report about a receipt from the spool, and nothing else", async () => {
  const f = await spooled();
  const report = JSON.parse(readFileSync(f.report, "utf8"));
  const { input, step: result } = report;
  const { wireDigest, ...withoutDigest } = input;
  // Our own file about the receipt says only that it was written.
  const ours = required(readdirSync(join(f.root, "first")).find((n) => n.endsWith(".review.json")));
  const bad: Record<string, unknown> = {
    a: { ...report, step: { ...result, messageId: f.step.id } },
    b: "no object",
    c: { ...report, input: withoutDigest },
    d: { ...report, input: { ...input, wireDigest: `${wireDigest}0` } },
    e: null,
    f: { ...report, padding: "x".repeat(1024 * 1024) },
    g: JSON.parse(readFileSync(join(f.root, "first", ours), "utf8")),
    h: { ...report, step: { ...result, disposition: "duplicate" } },
    m: { ...report, step: { ...result, disposition: "rejected", repeatsAdmittedAnswer: true } },
    i: { ...report, step: { ...result, disposition: "rejected" } },
    j: { input },
  };
  for (const [name, content] of Object.entries(bad))
    writeFileSync(join(f.delivered, `${name}.json`), JSON.stringify(content));
  symlinkSync(f.report, join(f.delivered, "k.json"));
  mkdirSync(join(f.delivered, "l.json"));
  writeFileSync(join(f.delivered, "half.json.part"), "{");
  await f.round();
  expect(f.print.mock.calls.map(([line]) => line.file)).toEqual(
    [..."abcdefghijklm"].map((name) => `${name}.json`),
  );
  expect(f.archived("rejected")).toHaveLength(13);
  expect(f.left()).toEqual(["half.json.part"]);
  expect(f.written()).toEqual([]);
  renameSync(f.report, join(f.delivered, "z.json"));
  await f.round();
  expect(f.archived("done")).toEqual(["z.json"]);
  expect(f.written()).toEqual(["invoke"]);
});

it("takes the peer's report about a second copy, and checks a confirmed receipt again", async () => {
  const f = await spooled();
  const { step: result } = await f.peerReport(f.wire, f.report);
  expect(result).toMatchObject({ disposition: "duplicate", repeatsAdmittedAnswer: true });
  expect(await confirmDelivered(f.agent, f.report)).toBe(f.receipt.id);
  expect(await confirmDelivered(f.agent, f.report)).toBe(f.receipt.id);
  const report = JSON.parse(readFileSync(f.report, "utf8"));
  report.input.wireDigest = "sha-256:other";
  writeFileSync(f.report, JSON.stringify(report));
  await expect(confirmDelivered(f.agent, f.report)).rejects.toThrow(/another envelope/);
});

it("keeps a good report for the next round when the confirmation can't be saved", async () => {
  const f = await spooled();
  renameSync(f.report, join(f.delivered, "a.json"));
  const save = vi.spyOn(f.rt["store"], "save").mockImplementationOnce(() => {
    throw new Error("disk full");
  });
  await f.round();
  expect(save).toHaveBeenCalled();
  expect(f.print).toHaveBeenCalledWith({ file: "a.json", error: "disk full" });
  // The confirmation doesn't count in this process either.
  expect(f.rt.owedCommitments().map(({ id }) => id)).toEqual([f.receipt.id]);
  expect(f.left()).toEqual(["a.json"]);
  expect(f.archived("rejected")).toEqual([]);
  expect(f.written()).toEqual([]);
  await f.round();
  expect(f.archived("done")).toEqual(["a.json"]);
  expect(f.written()).toEqual(["invoke"]);
});

it.each([
  "open",
  "read",
] as const)("keeps a good report when its file fails to %s for a moment", async (call) => {
  const f = await spooled();
  renameSync(f.report, join(f.delivered, "busy.json"));
  writeFileSync(join(f.delivered, "wrong.json"), "no JSON");
  failing[call] = "busy.json";
  await f.round();
  failing[call] = "";
  expect(f.print).toHaveBeenCalledWith({ file: "busy.json", error: "EIO: i/o error" });
  expect(f.left()).toEqual(["busy.json"]);
  expect(f.archived("rejected")).toEqual(["wrong.json"]);
  expect(f.written()).toEqual([]);
  await f.round();
  expect(f.archived("done")).toEqual(["busy.json"]);
  expect(f.written()).toEqual(["invoke"]);
});

it("announces work once its receipt has arrived", async () => {
  const f = await spooled();
  const round = () => f.host.call(() => f.host.advance());
  await round();
  f.advance(30_000);
  f.told.mockClear();
  await round();
  // The receipt is announced, and the work behind it isn't yet.
  expect(f.told).toHaveBeenCalledTimes(1);
  await round();
  expect(f.told).toHaveBeenCalledTimes(1);
  await f.host.call(() => f.host.ack([f.receipt.id], true));
  await round();
  expect(f.told).toHaveBeenCalledTimes(2);
  expect(kinds(f.host)).toEqual(["invoke"]);
});

it("keeps every confirmation file, also when two have the same name", async () => {
  const f = await spooled();
  for (const content of ["no JSON", "no JSON either", "no JSON"]) {
    writeFileSync(join(f.delivered, "report.json"), content);
    await f.round();
  }
  // The same report is kept each time that it comes, also under the longest possible name.
  const long = `${"é".repeat(125)}.json`;
  for (const name of ["report.json", "report.json", long]) {
    copyFileSync(f.report, join(f.delivered, name));
    await f.round();
  }
  expect(f.left()).toEqual([]);
  expect(f.archived("rejected")).toEqual(["report.json", "report.json", "report.json"]);
  expect(f.archived("done")).toEqual(["report.json", "report.json", `${"é".repeat(97)}.json`]);
  // The folders of the files that came in are not used for this.
  expect(["done", "rejected"].some((name) => existsSync(join(f.root, name)))).toBe(false);
});

it("keeps a saved confirmation when the clean-up after the save fails", async () => {
  const f = await spooled();
  const engine = f.rt as unknown as { ledger: object; ledgerAuditTrusted: boolean };
  const ledger = engine.ledger;
  engine.ledger = new Proxy(ledger, {
    get(target, key) {
      if (key === "requiresTrustedCheckpoint") return true;
      if (key === "preparePruning")
        return () => () => {
          throw new Error("disk full");
        };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await expect(f.rt.markHandedOff([f.receipt.id])).rejects.toThrow("disk full");
  engine.ledger = ledger;
  expect(f.rt.owedCommitments()).toEqual([]);
});

it("goes on after a confirmation file that can't be moved away", async () => {
  const f = await spooled();
  // A file stands where the archive folders should be, so the moves fail.
  for (const to of ["done", "rejected"]) writeFileSync(join(f.delivered, to), "");
  writeFileSync(join(f.delivered, "a.json"), "no JSON");
  renameSync(f.report, join(f.delivered, "b.json"));
  await f.round();
  expect(f.left()).toEqual(["a.json", "b.json"]);
  expect(f.written()).toEqual(["invoke"]);
  // The receipt counts only once, and the work isn't written again.
  await f.round();
  expect(f.written()).toEqual(["invoke"]);
});

it("does not write work that expired while it waited for its receipt", async () => {
  const f = await spooled();
  f.advance(Date.parse(f.step.message.expiresAt) - f.now().getTime());
  renameSync(f.report, join(f.delivered, "a.json"));
  await f.round();
  expect(f.archived("done")).toEqual(["a.json"]);
  expect(f.written()).toEqual([]);
  expect((await f.host.prepare(f.host.undelivered())).map(({ kind }) => kind)).toEqual([]);
});

it("keeps work back while the receipt that it follows could not be made", async () => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  const seal = vi.spyOn(f.rt["outbound"], "seal").mockImplementationOnce(() => {
    throw new Error("signing store down");
  });
  await f.rt.receive(accepted.wire);
  seal.mockRestore();
  expect(f.rt.waitingAnswers()).toEqual([accepted.id]);
  await f.step(offer.conversation);
  const { retries } = f.agent;
  const sendable = () => retries.sendable(f.host.undelivered()).map(({ kind }) => kind);
  expect(kinds(f.host)).toEqual(["invoke"]);
  expect(sendable()).toEqual([]);
  expect(retries.nextDue()).toBeUndefined();
  await f.host.call(() => f.host.advance());
  expect(sendable()).toEqual(expect.arrayContaining(["receipt", "invoke"]));
  expect(retries.nextDue()).toBeUndefined();
  const receipt = required(f.host.undelivered().find(({ kind }) => kind === "receipt"));
  await f.host.call(() => f.host.ack([receipt.id], true));
  expect(retries.nextDue()?.kind).toBe("invoke");
});

it.each([
  "by hand",
  "by the timer",
])("sends over A2A a receipt that was made later before the work that was queued first, %s", async (way) => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  const seal = vi.spyOn(f.rt["outbound"], "seal").mockImplementationOnce(() => {
    throw new Error("signing store down");
  });
  await f.rt.receive(accepted.wire);
  seal.mockRestore();
  await f.step(offer.conversation);
  const sent: string[] = [];
  vi.spyOn(f.rt, "transmit").mockImplementation(async ({ messageId }) => {
    sent.push(required(f.host.undelivered().find(({ id }) => id === messageId)).kind);
    return { status: "sent", providerRef: "ack:accepted", reconciled: false };
  });
  const peer = { actor: supplier.actor, url: "http://127.0.0.1:1/a2a/jsonrpc", token: "t" };
  const dispatcher = new A2aDispatcher(f.host, [peer], () => undefined);
  const send = async () => {
    if (way === "by hand") return dispatcher.dispatch();
    dispatcher.kick();
    await new Promise((resolve) => setImmediate(resolve));
    return dispatcher.idle();
  };
  await send();
  expect(sent).toEqual([]);
  await f.host.call(() => f.host.advance());
  await send();
  expect(sent).toEqual(["receipt", "invoke"]);
  expect(kinds(f.host)).toEqual([]);
});

it.each([
  "behind",
  "before",
])("sends ready work over A2A although the repeat of an arrived receipt fails (listed %s it)", async (place) => {
  const f = await fixture();
  const { offer, accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const { id } = required(f.host.undelivered()[0]);
  await f.host.call(() => f.host.ack([id], true));
  await f.deliver(accepted.wire);
  await f.step(offer.conversation);
  // After a restart the engine can list the repeat first.
  if (place === "before") {
    const list = f.host.undelivered.bind(f.host);
    vi.spyOn(f.host, "undelivered").mockImplementation((actor) => list(actor).reverse());
  }
  const sent: string[] = [];
  vi.spyOn(f.rt, "transmit").mockImplementation(async ({ messageId }) => {
    sent.push(messageId === id ? "receipt" : "work");
    if (messageId === id) return { status: "not-sent", detail: "the peer is busy" };
    return { status: "sent", providerRef: "ack:accepted", reconciled: false };
  });
  const peer = { actor: supplier.actor, url: "http://127.0.0.1:1/a2a/jsonrpc", token: "t" };
  const result = await new A2aDispatcher(f.host, [peer], () => undefined).dispatch();
  expect(result).toMatchObject({ delivered: [{ kind: "invoke" }], failed: [{ id }] });
  expect(sent).toEqual(place === "before" ? ["receipt", "work"] : ["work", "receipt"]);
  expect(kinds(f.host)).toEqual(["receipt"]);
});

it("announces an answer again after a failed send, although the engine no longer lists it", async () => {
  const f = await fixture();
  const { accepted } = await f.propose();
  await f.deliver(accepted.wire);
  const { id } = required(f.host.undelivered()[0]);
  await f.host.call(() => f.host.ack([id], true));
  expect(f.rt.undeliveredOutbound()).toEqual([]);
  await f.deliver(accepted.wire);
  // Only the host keeps this repeat, and it stays until the peer has accepted it.
  expect(f.rt.undeliveredOutbound()).toEqual([]);
  expect(await f.host.call(() => f.host.ack([id]))).toMatchObject({ waiting: [id] });
  expect(kinds(f.host)).toEqual(["receipt"]);
  f.agent.retries.forget(id);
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

it("shows no offer that may have arrived to a caller that carries it itself", async () => {
  const f = await fixture();
  const agreed = f.rt.conversation(f.first.conversation)?.agreementDigest;
  const started = await f.rt.startNegotiation({
    peer: supplier,
    operation,
    terms: { ...quote, replaces: [required(agreed)] },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const offer = required(started.outbound[0]);
  const listed = async () => (await f.host.call(() => f.host.listOutbound({}))).outbound;
  expect(await listed()).toMatchObject([{ id: offer.id }]);
  await f.rt.transmit(
    {
      messageId: offer.id,
      binding: "test",
      externalId: "test",
      wireDigest: wireDigest(offer.wire),
    },
    {
      send: async (_out, lastCheck) => {
        lastCheck();
        throw new Error("The connection was lost.");
      },
    },
  );
  expect(await listed()).toEqual([]);
  // The carriers that send through the engine still see it.
  expect(f.host.undelivered().map(({ id }) => id)).toEqual([offer.id]);
});
