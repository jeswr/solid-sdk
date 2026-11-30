// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { AgentRuntime, IDP } from "@jeswr/agent-reference/host";
import { base64url, CompactSign, decodeProtectedHeader, generateKeyPair } from "jose";
import { expect, it, vi } from "vitest";
import { encodePayload, SAM } from "../src/engine/host/world.js";
import { faceCheck, session } from "./helpers/host.js";

it.each([
  "forged signature",
  "altered payload",
])("refuses a face-check approval with %s before calling the provider", async (problem) => {
  const { host, sign } = await session();
  const tasks = vi.spyOn(AgentRuntime.prototype, "runTask");
  const admission = vi.spyOn(AgentRuntime.prototype, "admitStatements");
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
    expect(await host.admitFaceCheck(invalid)).toEqual({
      status: "blocked",
      reason: "approval-denied",
    });
    expect.soft(providerCalls()).toHaveLength(0);
    expect.soft(shopper.admittedStatements()).toEqual(initialFacts);
    expect(host.pending()).toEqual([ask]);

    expect(await host.admitFaceCheck(signed)).toEqual({ status: "approval" });
    expect(providerCalls()).toHaveLength(1);
    expect(shopper.admittedStatements()).toContainEqual(
      expect.objectContaining({ claimType: "identity.approval", issuer: IDP }),
    );
  } finally {
    admission.mockRestore();
    tasks.mockRestore();
    await host.close();
  }
});
