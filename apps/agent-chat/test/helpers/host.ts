// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { CompactTraceFile } from "@jeswr/agent-reference/host";
import { CompactSign, calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";
import { expect, vi } from "vitest";
import {
  EngineHost,
  type PrincipalAsk,
  type PrincipalSignKind,
} from "../../src/engine/host/index.js";

export async function session() {
  let at = Date.parse("2026-11-29T10:00:00Z");
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  const sign = (bytes: Uint8Array, typ: PrincipalSignKind) =>
    new CompactSign(bytes).setProtectedHeader({ alg: "ES256", kid, typ }).sign(privateKey);
  const hostSign = vi.fn(sign);
  const host = await EngineHost.create({
    commit: "test",
    now: () => new Date(at),
    publicKey: jwk,
    sign: hostSign,
    demoMode: true,
  });
  await host.setMandate(host.mandateDraft());
  return {
    host,
    hostSign,
    sign: (payload: object, typ: PrincipalSignKind) =>
      sign(new TextEncoder().encode(JSON.stringify(payload)), typ),
    advance: (ms: number) => {
      at += ms;
    },
  };
}

export function validateTrace(trace: Awaited<ReturnType<EngineHost["trace"]>> | CompactTraceFile) {
  const require = createRequire(
    new URL("../../../../packages/solid-mcp/package.json", import.meta.url),
  );
  const { default: Ajv2020 } = require("ajv/dist/2020");
  const schema = JSON.parse(
    readFileSync(
      new URL(
        trace.schema === "agent-trace/0.2"
          ? "../../../../packages/agent-reference/schemas/agent-trace-0.2.schema.json"
          : "../../../../packages/agent-reference/schemas/agent-trace.schema.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const validate = new Ajv2020({ strict: false }).compile(schema);
  expect(validate(trace), JSON.stringify(validate.errors)).toBe(true);
  expect(JSON.stringify(trace)).not.toMatch(/"d"\s*:/);
}

export function approval(host: EngineHost): Extract<PrincipalAsk, { kind: "approval" }> {
  const [ask] = host.pending();
  if (ask?.kind !== "approval") throw new Error("Expected an action approval");
  return ask;
}

export function faceCheck(host: EngineHost): Extract<PrincipalAsk, { kind: "face-check" }> {
  const [ask] = host.pending();
  if (ask?.kind !== "face-check") throw new Error("Expected a face-check approval");
  return ask;
}

export async function approveFaceCheck(
  host: EngineHost,
  sign: Awaited<ReturnType<typeof session>>["sign"],
  attestation?: string,
) {
  const draft = host.approvalDraft(faceCheck(host), "approve");
  return host.admitFaceCheck(await sign(draft, "awp-approval+jws"), attestation);
}
