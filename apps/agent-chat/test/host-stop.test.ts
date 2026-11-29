// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
import { AgentRuntime, MemoryStateStore } from "@jeswr/agent-reference/host";
import { expect, it, vi } from "vitest";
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
}, 30_000);

it("voids a waiting approval and refuses a pre-stop signature after resume", async () => {
  const { host, sign, advance } = await session();
  await host.tools.buyProduct("p:socks");
  const old = approval(host);
  const signature = await sign(host.approvalDraft(old, "approve"), "awp-approval+jws");
  advance(1);
  await host.stop(await sign(host.instructionDraft("stop"), typ));
  expect(host.pending()).toEqual([]);
  await host.resume(await sign(host.instructionDraft("resume"), typ));
  expect(await host.answer(old, signature)).toMatchObject({
    reason: "approval-denied",
    outbound: [],
  });
  expect(
    (await host.trace()).events.some(
      ({ kind, settlement }) =>
        kind === "message-out" && settlement?.objects.some(({ name }) => name === "Payment order"),
    ),
  ).toBe(false);
}, 30_000);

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
}, 30_000);

it("voids a merchant trust ask while the state store cannot be read", async () => {
  const { host, sign } = await session();
  expect(await host.tools.buyProduct("p:tempo")).toMatchObject({ status: "trust" });
  const [ask] = host.pending();
  if (ask?.kind !== "trust") throw new Error("Expected a trust question");
  const old = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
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
  expect(await host.answer(ask, old)).toMatchObject({ reason: "approval-denied", outbound: [] });
}, 30_000);
