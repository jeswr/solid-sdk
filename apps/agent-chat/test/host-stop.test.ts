// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Claude Opus 5.5
import { AgentRuntime, MemoryStateStore } from "@jeswr/agent-reference/host";
import { decodeJwt } from "jose";
import { expect, it, vi } from "vitest";
import { PAYMENT } from "../src/engine/host/mandate.js";
import { approval, session } from "./helpers/host.js";

const typ = "awp-principal-instruction+jws";

it("stops every tool while idle and refuses lower and repeated resume sequences", async () => {
  const { host, sign } = await session();
  const draft = host.instructionDraft("stop");
  expect(draft).toMatchObject({ type: "PrincipalInstruction", action: "stop", sequence: 1 });
  expect(await host.stop(await sign(draft, typ))).toMatchObject({ disposition: "local" });
  const after = host.instructionDraft("resume");
  expect(after.sequence).toBe(2);
  expect(await host.resume(await sign({ ...after, sequence: 1 }, typ))).toMatchObject({
    disposition: "rejected",
  });
  for (const tool of [
    () => host.tools.searchProducts("shoes"),
    () => host.tools.buyProduct("p:socks"),
    () => host.tools.explainRules(),
    () => host.tools.compareLenders(),
    () => host.tools.applyForDecision("org:north"),
  ]) {
    await expect(tool()).rejects.toMatchObject({ reason: "stopped-by-principal" });
  }
  const resume = await sign(after, typ);
  expect(await host.resume(resume)).toMatchObject({ disposition: "local" });
  expect(await host.resume(resume)).toMatchObject({ disposition: "rejected" });
  expect((await host.tools.searchProducts("socks")).map(({ id }) => id)).toContain("p:socks");
}, 120_000);

it("voids a waiting approval and refuses a pre-stop signature after resume", async () => {
  const { host, sign, advance } = await session();
  const invoke = vi.spyOn(AgentRuntime.prototype, "startInvocation");
  let request: Parameters<AgentRuntime["startInvocation"]>[0] | undefined;
  let shopper: AgentRuntime | undefined;
  try {
    await host.tools.buyProduct("p:socks");
    const index = invoke.mock.calls.findIndex(([input]) => input.operation.id === PAYMENT);
    request = invoke.mock.calls[index]?.[0];
    const runtime = invoke.mock.contexts[index];
    if (runtime instanceof AgentRuntime) shopper = runtime;
  } finally {
    invoke.mockRestore();
  }
  if (!request || !shopper) throw new Error("Expected the shopper's payment invocation");
  const old = approval(host);
  const draft = host.approvalDraft(old, "approve");
  const signature = await sign(draft, "awp-approval+jws");
  advance(1);
  await host.stop(await sign(host.instructionDraft("stop"), typ));
  expect(host.pending()).toEqual([]);
  await host.resume(await sign(host.instructionDraft("resume"), typ));
  advance(1);
  expect(
    await shopper.sendMessage(old.conversation, {
      kind: "invoke",
      body: {
        operation: { ...request.operation },
        input: request.input,
        basis: request.basis,
        ...(request.purpose ? { purpose: request.purpose } : {}),
      },
      intent: old.intent,
    }),
  ).toMatchObject({ pendingApproval: { actionDigest: old.actionDigest } });
  const current = approval(host);
  expect(current.actionDigest).toBe(old.actionDigest);
  expect(shopper.paymentApprovalBinding(current.actionDigest)).toEqual(draft.payment);
  const refusal = await host.answer(current, signature);
  // A payment approval signed before the stop is refused for the stop (caller and record agree).
  expect(refusal).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
  expect(refusal.detail).toBeUndefined();
  expect(approval(host).actionDigest).toBe(current.actionDigest);
  expect(
    (await host.trace()).events.some(
      ({ kind, settlement }) =>
        kind === "message-out" && settlement?.objects.some(({ name }) => name === "Payment order"),
    ),
  ).toBe(false);
}, 60_000);

it.each([
  false,
  true,
])("applies Stop before the next bus release (immediate resume %s)", async (resumeImmediately) => {
  const { host, sign } = await session();
  const stop = await sign(host.instructionDraft("stop"), typ);
  const receive = AgentRuntime.prototype.receive;
  const intercept = vi.spyOn(AgentRuntime.prototype, "receive").mockImplementation(async function (
    this: AgentRuntime,
    ...args: Parameters<AgentRuntime["receive"]>
  ) {
    const result = await receive.apply(this, args);
    // The shopper has checked and signed the checkout reply. It is still on the bus.
    if (this.identity.actor === "urn:errand:agent" && result.kind === "propose") {
      expect(result.outbound).toHaveLength(1);
      expect(await host.stop(stop)).toMatchObject({ disposition: "local" });
      if (resumeImmediately) {
        const resume = await sign(host.instructionDraft("resume"), typ);
        expect(await host.resume(resume)).toMatchObject({ disposition: "local" });
      }
    }
    return result;
  });
  try {
    await expect(host.tools.buyProduct("p:socks")).rejects.toMatchObject({
      reason: "stopped-by-principal",
    });
  } finally {
    intercept.mockRestore();
  }
  const trace = await host.trace();
  expect(
    trace.events.some(
      ({ agent, kind, packet }) =>
        agent === "store:stride" && kind === "message-in" && packet?.kind === "accept",
    ),
  ).toBe(false);
  expect(host.pending()).toEqual([]);
}, 120_000);

it("voids a merchant trust ask while the state store cannot be read", async () => {
  const { host, sign, advance } = await session();
  const receive = vi.spyOn(AgentRuntime.prototype, "receive");
  let held: Parameters<AgentRuntime["receive"]> | undefined;
  let shopper: AgentRuntime | undefined;
  try {
    expect(await host.tools.buyProduct("p:tempo")).toMatchObject({ status: "trust" });
    for (const [index, call] of receive.mock.calls.entries()) {
      const result = await receive.mock.results[index]?.value;
      if (result?.reason === "source-unknown") {
        held = call;
        const runtime = receive.mock.contexts[index];
        if (runtime instanceof AgentRuntime) shopper = runtime;
        break;
      }
    }
  } finally {
    receive.mockRestore();
  }
  if (!held || !shopper) throw new Error("Expected the shopper's held message");
  const [ask] = host.pending();
  if (ask?.kind !== "trust") throw new Error("Expected a trust question");
  const old = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
  advance(1);
  const load = vi.spyOn(MemoryStateStore.prototype, "load").mockImplementation(() => {
    throw new Error("The state store cannot be read");
  });
  try {
    expect(await host.stop(await sign(host.instructionDraft("stop"), typ))).toMatchObject({
      disposition: "local",
    });
    expect(host.pending()).toEqual([]);
    await expect(host.tools.explainRules()).rejects.toMatchObject({
      reason: "stopped-by-principal",
    });
  } finally {
    load.mockRestore();
  }
  await host.resume(await sign(host.instructionDraft("resume"), typ));
  expect(host.pending()).toEqual([]);
  advance(1);
  expect(await shopper.receive(...held)).toMatchObject({ disposition: "pending-approval" });
  const [live] = host.pending();
  expect(live).toMatchObject({
    kind: "trust",
    requestId: ask.requestId,
    actionDigest: decodeJwt(old).actionDigest,
  });
  if (live?.kind !== "trust") throw new Error("Expected the reopened trust question");
  expect(await host.answer(live, old)).toMatchObject({
    reason: "stopped-by-principal",
    outbound: [],
  });
  expect(host.pending()).toContainEqual(live);
}, 60_000);
