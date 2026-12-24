// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import type { AnyMessage, JsonObject } from "../src/core/types.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { copyData } from "../src/model/copy.js";
import { alternativeWireId, CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:fictional-catalogue";
const trustGate = {
  purposes: { [purpose]: [] },
  trust: { levels: ["own-list" as const], onUnknown: "ask-principal" as const },
};

async function approveSender(
  f: Awaited<ReturnType<typeof controlsFixture>>,
  runtime: AgentRuntime,
  message: { id: string },
) {
  const [id, hold] = required(
    Object.entries(runtime.pendingTrustRequests()).find(([, h]) => h.message.id === message.id),
  );
  const approval = await f.cast.approval(principal.name, hold.digest, hold.message.conversation);
  return { id, approval, submit: () => runtime.submitTrustDecision(id, approval) };
}

it("keeps an approved held message usable until its conversation exists (sst-ans.179)", async () => {
  const f = await controlsFixture();
  const terms = { purpose };
  const intent = (ctx: HandlerContext) => ({
    ...required(f.handler.intentForInvoke?.(ctx, {})),
    purpose,
  });
  const handler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, pattern: "negotiate" },
    contentProfile: { vocabulary: { "terms.purpose": { type: "identifier" } } },
    intentForProposal: intent,
    onProposal: (ctx, body) =>
      body.round === 1
        ? { type: "counter", terms, intent: intent(ctx) }
        : { type: "refuse", reason: "terms-not-acceptable" },
  };
  let n = 0;
  const runtime = await f.make({
    handlers: [handler],
    newId: () => `urn:test:receiver:${++n}`,
    gates: { ...trustGate, identifiers: [purpose] },
  });
  const propose = (id: number, round: number, counters?: string) => {
    const { body: _body, ...envelope } = f.message(1);
    return {
      ...envelope,
      id: `urn:msg:proposal:${id}`,
      kind: "propose",
      body: {
        operation,
        terms,
        termsDigest: digestOf(terms),
        round,
        ...(counters ? { counters } : {}),
      },
    } as unknown as AnyMessage;
  };
  // The third round overtakes the first, so its conversation does not exist yet.
  const late = propose(3, 3, "urn:test:receiver:1");
  const lateWire = await craftSigned(f.peer, late);
  expect(await runtime.receive(lateWire)).toMatchObject({ disposition: "pending-approval" });
  const held = await approveSender(f, runtime, late);
  expect(await held.submit()).toMatchObject({
    disposition: "rejected",
    reason: "protocol-violation",
  });
  expect(f.store.load().seen[late.id]).toBeUndefined();
  expect(f.store.load().usedApprovals).toEqual({});
  expect(runtime.pendingTrustRequests()[held.id]).toBeDefined();

  const first = propose(1, 1);
  await runtime.receive(await craftSigned(f.peer, first));
  const opened = await (await approveSender(f, runtime, first)).submit();
  expect(opened.outbound.map(({ id, kind }) => [id, kind])).toEqual([
    ["urn:test:receiver:1", "propose"],
  ]);

  expect(await held.submit()).toMatchObject({
    disposition: "accepted",
    outbound: [{ kind: "refuse" }],
  });
  expect(runtime.pendingTrustRequests()).toEqual({});
});

it("carries a sender approval through the configuration hold (sst-ans.180)", async () => {
  const f = await controlsFixture();
  f.onInvoke.mockReturnValue({ type: "none" } as never);
  const entry = alternativeWireId("entry-email");
  const permission = { type: "permission" as const, action: "use" as const, target: operation.id };
  const receiver = await f.cast.add(
    principal,
    mandateOf(
      "both-approvals",
      [permission],
      [{ ...permission, target: "urn:awp:operation:accept-weaker-configuration" }],
    ),
    [operation.id],
    { ownerKey: f.receiver.ownerKey },
  );
  f.cast.pin(principal.name, sender.name);
  const make = () =>
    f.make({
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
      accepted: [CONFIG_ED25519, entry],
      gates: trustGate,
    });
  let runtime = await make();
  const invoke = (id: number, configuration = CONFIG_ED25519) => {
    const message = f.message(id);
    return { ...message, configuration, body: { ...message.body, purpose } } as AnyMessage;
  };
  const strong = invoke(1);
  await runtime.receive(await craftSigned(f.peer, strong));
  await (await approveSender(f, runtime, strong)).submit();
  const calls = f.onInvoke.mock.calls.length;

  // The remembered sender pin lapses, then a weaker message needs both decisions.
  const state = f.store.load();
  state.trustPins = [];
  runtime.close();
  f.store.save(state);
  runtime = await make();
  const weak = invoke(2, entry);
  expect(await runtime.receive(await craftSigned(f.peer, weak))).toMatchObject({
    disposition: "pending-approval",
    reason: "source-unknown",
  });
  const held = await approveSender(f, runtime, weak);
  const second = await held.submit();
  expect(second).toMatchObject({ disposition: "pending-approval", reason: "approval-required" });
  expect(runtime.pendingTrustRequests()).toEqual({});
  expect(f.store.load().trustPins).toHaveLength(1);
  expect(f.onInvoke).toHaveBeenCalledTimes(calls);

  // Both decisions survive a restart between them.
  runtime.close();
  runtime = await make();
  const digest = required(second.pendingApproval).actionDigest;
  const approved = await runtime.submitApproval(
    await f.cast.approval(principal.name, digest, weak.conversation),
  );
  expect(approved).toMatchObject({ disposition: "accepted", admitted: true });
  expect(f.onInvoke).toHaveBeenCalledTimes(calls + 1);
  expect(await held.submit()).toMatchObject({ reason: "approval-denied" });
});

it("keeps the earlier hold when the row for a new request cannot be written (sst-ans.296)", async () => {
  const f = await controlsFixture(true, false);
  const runtime = await f.make();
  const append = f.ledger.append.bind(f.ledger);
  const error = new Error("Fictional ledger failure");
  let failing = true;
  vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (failing && record.type === "approval-requested") throw error;
    return append(record, ...args);
  });
  const message = f.message(1);
  const wire = await craftSigned(f.peer, message);

  // Nothing was asked on the record, so nothing may wait for an answer.
  await runtime.receive(wire).catch((thrown: unknown) => expect(thrown).toBe(error));
  expect(runtime.pendingApprovals()).toEqual([]);

  failing = false;
  const next = f.message(2);
  expect(await runtime.receive(await craftSigned(f.peer, next))).toMatchObject({
    disposition: "pending-approval",
  });
  const held = required(runtime.pendingApprovals()[0]);
  const saved = copyData(required(runtime["state"].pending[held.actionDigest]));
  const conversation = runtime.conversation(next.conversation);

  failing = true;
  f.advance(1000);
  expect(() =>
    runtime["park"](next.conversation, held.intent, saved.continuation as never),
  ).toThrow(error);
  expect(runtime["state"].pending[held.actionDigest]).toEqual(saved);
  expect(runtime.conversation(next.conversation)).toEqual(conversation);

  failing = false;
  const result = await runtime.submitApproval(
    await f.cast.approval(principal.name, held.actionDigest, held.conversation),
  );
  expect(result.outbound).toHaveLength(1);
  runtime.close();
});
