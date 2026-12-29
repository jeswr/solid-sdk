// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import {
  type AuthorizationGrant,
  authorizationGrantSchema,
  FictionalAuthorizationServer,
} from "../src/mechanisms/authorization-server.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { alternativeWireId } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { mandateOf } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

async function setup() {
  const owner = await testKey("grant-test-owner"),
    actor = await testKey("grant-test-actor"),
    issuer = await testKey("grant-test-issuer");
  let at = "2026-11-13T09:00:00.000Z";
  const mandate = mandateOf("grant-test", [
    { type: "permission", action: "use", target: "urn:operation:test" },
  ])({
    owner: "urn:person:sam",
    actor: "urn:actor:sam",
    validFrom: at,
    validUntil: "2026-11-14T09:00:00.000Z",
  });
  const trust = await TrustStore.load({
    version: 1,
    owner: mandate.issuer,
    sourceAuthority: [],
    keys: [
      {
        kid: owner.kid,
        alg: owner.alg,
        publicJwk: owner.publicJwk,
        role: "party",
        subject: mandate.issuer,
      },
      {
        kid: issuer.kid,
        alg: issuer.alg,
        publicJwk: issuer.publicJwk,
        role: "issuer",
        subject: "urn:server:bank",
      },
    ],
  });
  const server = new FictionalAuthorizationServer("urn:server:bank", issuer, () => at);
  const consent = await signStatement(owner, "awp-grant-consent+jws", {
    issuer: mandate.issuer,
    actor: mandate.subject,
    kid: actor.kid,
    mandateDigest: digestOf(mandate),
    validUntil: mandate.validUntil,
  });
  const grant = await server.issue(mandate, actor.kid, ["urn:lender"], consent, trust);
  const input = {
    trust,
    actor: mandate.subject,
    party: mandate.issuer,
    kid: actor.kid,
    audience: "urn:lender",
    accepted: true,
  };
  return {
    server,
    issuer,
    owner,
    actor,
    mandate,
    grant,
    input,
    advance: () => {
      at = "2027-01-01T00:00:00.000Z";
    },
  };
}

it("keeps the authorization-server grant when reload receives an owner-signed mandate", async () => {
  const f = await setup();
  const source = await signMandate(f.owner, f.mandate);
  const recorded: string[] = [];
  const rt = await AgentRuntime.create({
    identity: { actor: f.input.actor, party: f.input.party },
    actorKeys: [f.actor],
    trust: f.input.trust,
    mandateJws: source,
    accepted: [alternativeWireId("authority-authorization-server")],
    handlers: [],
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
    now: () => new Date("2026-11-13T09:00:00.000Z"),
    gates: {
      authorizationGrant: {
        load: (candidate) =>
          f.server.verify(f.grant, { ...f.input, accepted: candidate === source }),
        onGrantRecorded: (loaded) => recorded.push(loaded.digest),
        check: async () => undefined,
      },
    },
  });
  const digest = rt.activeMandateDigest();
  expect(digest).toBeDefined();
  expect(recorded).toEqual([digest]);
  const revised = await signMandate(f.owner, { ...f.mandate, version: 2 });
  expect(await rt.reloadMandate(revised)).toEqual({
    ok: false,
    code: "authorization-grant-reload-unsupported",
    reason: "authorization-server grants must be installed at startup",
  });
  expect(rt.activeMandateDigest()).toBe(digest);
  expect(recorded).toEqual([digest]);
});
it("requires accepted issuer, principal, actor, key, audience, exact detail scopes and time", async () => {
  const f = await setup();
  const valid = await f.server.verify(f.grant, f.input);
  expect(valid.ok).toBe(true);
  if (valid.ok)
    expect(valid.loaded.mandate.autonomous.permissions?.[0]?.target).toBe("urn:operation:test");
  for (const field of [
    { accepted: false },
    { actor: "urn:actor:thief" },
    { party: "urn:person:other" },
    { kid: "copied-key" },
    { audience: "urn:other-lender" },
  ])
    expect((await f.server.verify(f.grant, { ...f.input, ...field })).ok).toBe(false);
  for (const mutate of [
    (p: AuthorizationGrant) => {
      delete p.act;
    },
    (p: AuthorizationGrant) => {
      p.exp = 1;
    },
    (p: AuthorizationGrant) => {
      p.authorization_details[0]!.actions.push("distribute");
    },
    (p: AuthorizationGrant) => {
      p.authorization_details[0]!.policy.assigner = "urn:person:other";
    },
  ]) {
    const p = authorizationGrantSchema.parse(decodeCompactPayload(f.grant));
    mutate(p);
    expect((await f.server.verify(await signStatement(f.issuer, "at+jwt", p), f.input)).ok).toBe(
      false,
    );
  }
  f.advance();
  expect((await f.server.verify(f.grant, f.input)).ok).toBe(false);
});
it("fails closed on unavailable or stale status and on withdrawal", async () => {
  const f = await setup();
  f.server.available = false;
  expect(await f.server.verify(f.grant, f.input)).toMatchObject({
    ok: false,
    reason: "lookup-failed",
  });
  f.server.available = true;
  f.server.revoke();
  expect(await f.server.verify(f.grant, f.input)).toMatchObject({
    ok: false,
    reason: "mandate-withdrawn",
  });
  f.advance();
  expect(f.server.current()).toBe("lookup-failed");
});
