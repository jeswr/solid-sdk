// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { CompactSign, calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";
import { expect } from "vitest";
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
  const host = await EngineHost.create({
    commit: "test",
    now: () => new Date(at),
    publicKey: jwk,
    sign,
  });
  return {
    host,
    sign: (payload: object, typ: PrincipalSignKind) =>
      sign(new TextEncoder().encode(JSON.stringify(payload)), typ),
    advance: (ms: number) => {
      at += ms;
    },
  };
}

export function validateTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  const require = createRequire(
    new URL("../../../../packages/solid-mcp/package.json", import.meta.url),
  );
  const { default: Ajv2020 } = require("ajv/dist/2020");
  const schema = JSON.parse(
    readFileSync(
      new URL(
        "../../../../packages/agent-reference/schemas/agent-trace.schema.json",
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
