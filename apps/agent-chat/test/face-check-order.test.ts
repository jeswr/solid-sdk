// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { AgentRuntime, digestContent, IDP, MemoryLedger } from "@jeswr/agent-reference/host";
import { base64url, CompactSign, decodeProtectedHeader, generateKeyPair } from "jose";
import { expect, it, vi } from "vitest";
import { ERRAND, encodePayload, SAM } from "../src/engine/host/world.js";
import { faceCheck, session } from "./helpers/host.js";

it.each([
  "forged signature",
  "altered payload",
])("refuses a face-check approval with %s before calling the provider", async (problem) => {
  const { host, sign } = await session();
  const tasks = vi.spyOn(AgentRuntime.prototype, "runTask");
  const admission = vi.spyOn(AgentRuntime.prototype, "admitStatements");
  const records = vi.spyOn(MemoryLedger.prototype, "append");
  try {
    expect(await host.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const shopper = admission.mock.contexts.find(
      (runtime): runtime is AgentRuntime =>
        runtime instanceof AgentRuntime && runtime.identity.party === SAM,
    );
    if (!shopper) throw new Error("Expected the shopper to admit the payroll statement");
    const initialFacts = structuredClone(shopper.admittedStatements());
    const ask = faceCheck(host);
    const draft = host.approvalDraft(ask, "approve");
    const signed = await sign(draft, "awp-approval+jws");
    const [header, , signature] = signed.split(".");
    const alteredPayload = base64url.encode(encodePayload({ ...draft, note: "changed" }));
    const { privateKey } = await generateKeyPair("ES256");
    const forged = await new CompactSign(encodePayload(draft))
      .setProtectedHeader({ ...decodeProtectedHeader(signed), alg: "ES256" })
      .sign(privateKey);
    const invalid =
      problem === "forged signature" ? forged : `${header}.${alteredPayload}.${signature}`;
    const providerCalls = () =>
      tasks.mock.contexts.filter(
        (runtime) => runtime instanceof AgentRuntime && runtime.identity.party === IDP,
      );
    records.mockClear();
    expect(await host.admitFaceCheck(invalid)).toEqual({
      status: "blocked",
      reason: "approval-denied",
    });
    expect.soft(providerCalls()).toHaveLength(0);
    expect.soft(shopper.admittedStatements()).toEqual(initialFacts);
    expect(host.pending()).toEqual([ask]);
    expect.soft(records.mock.results.map(({ value }) => value)).toContainEqual(
      expect.objectContaining({
        sealVersion: 2,
        record: expect.objectContaining({
          type: "verification",
          verifier: ERRAND,
          protectedObject: digestContent(invalid),
          outcome: "invalid",
        }),
      }),
    );

    expect(await host.admitFaceCheck(signed)).toEqual({ status: "approval" });
    expect(providerCalls()).toHaveLength(1);
    expect(shopper.admittedStatements()).toContainEqual(
      expect.objectContaining({ claimType: "identity.approval", issuer: IDP }),
    );
  } finally {
    records.mockRestore();
    admission.mockRestore();
    tasks.mockRestore();
    await host.close();
  }
});

it("keeps a signed denial out of the face-check submission path after a clock correction", async () => {
  const { host, sign, advance } = await session();
  const check = AgentRuntime.prototype.preflightApproval;
  const preflight = vi.spyOn(AgentRuntime.prototype, "preflightApproval");
  const submit = vi.spyOn(AgentRuntime.prototype, "submitApproval");
  try {
    expect(await host.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const ask = faceCheck(host);
    const denial = await sign(host.approvalDraft(ask, "deny"), "awp-approval+jws");
    preflight.mockImplementationOnce(async function (this: AgentRuntime, jws) {
      advance(-1_000);
      try {
        return await check.call(this, jws);
      } finally {
        advance(1_000);
      }
    });

    expect(await host.admitFaceCheck(denial)).toEqual({
      status: "blocked",
      reason: "approval-denied",
    });
    await expect(preflight.mock.results[0]?.value).resolves.toEqual({
      ok: false,
      reason: "approval-denied",
    });
    expect.soft(submit).not.toHaveBeenCalled();
    expect(host.pending()).toEqual([ask]);
    expect(await host.answer(ask, denial)).toMatchObject({ signedDecision: "deny" });
    expect(host.pending()).toEqual([]);
  } finally {
    submit.mockRestore();
    preflight.mockRestore();
    await host.close();
  }
});

it.each([
  true,
  false,
])("uses the engine's expiry outcome when the clock is corrected = %s", async (corrected) => {
  const { host, sign, advance } = await session();
  const check = AgentRuntime.prototype.preflightApproval;
  const preflight = vi.spyOn(AgentRuntime.prototype, "preflightApproval");
  const retry = vi.spyOn(AgentRuntime.prototype, "retryChallenge");
  const tasks = vi.spyOn(AgentRuntime.prototype, "runTask");
  try {
    expect(await host.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const ask = faceCheck(host);
    const signed = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
    const untilExpiry = host.remainingTime(ask);
    retry.mockClear();
    preflight.mockImplementationOnce(async function (this: AgentRuntime, jws) {
      advance(untilExpiry);
      try {
        return await check.call(this, jws);
      } finally {
        if (corrected) advance(-untilExpiry);
      }
    });

    const outcome = await host.admitFaceCheck(signed);
    await expect(preflight.mock.results[0]?.value).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
    expect(retry).toHaveBeenCalledExactlyOnceWith(ask.conversation);
    expect(tasks.mock.contexts).not.toContainEqual(
      expect.objectContaining({ identity: expect.objectContaining({ party: IDP }) }),
    );
    if (corrected) {
      expect.soft(outcome).toEqual({ status: "blocked", reason: "approval-required" });
      expect
        .soft(host.pending())
        .toMatchObject([{ kind: "face-check", conversation: ask.conversation }]);
      expect(await host.admitFaceCheck(signed)).toEqual({ status: "approval" });
    } else {
      expect(outcome).toEqual({ status: "blocked", reason: "expired" });
      await expect(retry.mock.results[0]?.value).resolves.toMatchObject({ reason: "expired" });
      expect(host.pending()).toEqual([]);
    }
  } finally {
    tasks.mockRestore();
    retry.mockRestore();
    preflight.mockRestore();
    await host.close();
  }
});
