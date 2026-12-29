// AUTHORED-BY OpenAI Codex GPT-6
import { join } from "node:path";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { loadCase } from "../src/engine/load.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { deletionDuties, evaluateItemTerms } from "../src/gates/quality.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { BASELINE } from "../src/suites/baseline.js";
import { required } from "./helpers/runtime-controls.js";

it.each([
  "0.1",
  "0.2",
])("keeps the original target and clock on a mapped statement under %s", async (version) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "care-abroad"),
    table = required(scenario.mappingTables[0]).value,
    clinical = required(scenario.statements[0]),
    at = "2026-11-13T09:00:00.000Z";
  const source = await testKey("mapping/original-source"),
    registry = await testKey("mapping/registry"),
    issuer = "urn:fictional:care-abroad:party-2",
    subject = required(clinical.subject);
  const pin = (key: typeof source, subject: string) => ({
    kid: key.kid,
    alg: key.alg,
    publicJwk: key.publicJwk,
    role: "issuer" as const,
    subject,
  });
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:clinic",
    keys: [pin(source, issuer), pin(registry, table.issuer)],
    sourceAuthority: [
      {
        id: "urn:clinical-source",
        version: "1",
        source: issuer,
        claimTypes: [clinical.kind],
        subjects: [subject],
      },
      {
        id: "urn:mapping-source",
        version: "1",
        source: table.issuer,
        claimTypes: ["code-mapping"],
        subjects: [table.fromList],
      },
    ],
  });
  const original = {
    ...clinical.value,
    id: "urn:scenario:care-abroad:medicine",
    issuer,
    subject,
    claimType: clinical.kind,
    method: clinical.method,
    asOf: at,
    terms: {
      policy: {
        id: "urn:p",
        permissions: [
          { type: "permission", action: "use" },
          { type: "permission", action: "distribute" },
        ],
        prohibitions: [
          {
            type: "prohibition",
            action: "distribute",
            target: "urn:scenario:care-abroad:medicine",
          },
        ],
        obligations: [
          {
            action: "delete",
            constraints: [{ leftOperand: "elapsedTime", operator: "lteq", rightOperand: "P8D" }],
          },
        ],
      },
    },
  };
  const jws = await signStatement(source, TYP.statement, original),
    memory = new GateMemory();
  const resolver = new LocalDocumentResolver({
    [table.id]: await signStatement(registry, "awp-code-mapping-table+jws", table),
    [table.status.ref]: await signStatement(
      registry,
      "awp-status-list+jws",
      required(scenario.documents[0]).value,
    ),
  });
  let clock = at;
  const configuration = {
    ...BASELINE,
    versions: { "usage-control": version },
    vocabularies: ["uses", "purposes"].map((n) => `https://answerableagents.org/ns/vocab/${n}/0.1`),
  };
  const gate = new InboundGate({
    identity: { actor: "urn:clinic" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => clock,
    record: () => {},
    memory,
    agreementTerms: () => undefined,
    gate: {
      configuration,
      codeMappings: {
        policy: { ...required(profile.codeMappings), assurance: "recomputed" },
        resolver,
      },
      reliance: {
        id: "urn:reliance",
        rules: profile.claims.map((c) => ({
          id: `urn:reliance:${c.kind}`,
          claimType: c.kind,
          methods: c.methods,
          maxAgeDays: c.maxAgeDays,
          text: "Mapping quality.",
        })),
      },
    },
  });
  expect(
    await gate.admitStatements([{ jws }], {
      task: "urn:task",
      purpose: "https://answerableagents.org/ns/purpose/marketing",
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  const mapped = required([...memory.facts.values()][0]);
  expect(mapped.digest).toBe(digestOf(mapped.statement));
  expect(mapped.original?.digest).toBe(digestOf(original));
  expect(mapped.terms).toEqual(mapped.statement?.terms);
  expect(
    evaluateItemTerms(
      mapped.terms,
      {
        agent: "urn:clinic",
        target: mapped.id,
        action: "distribute",
        recipient: "urn:recipient",
        at,
        admittedAt: at,
      },
      undefined,
      configuration,
    ).verdict,
  ).toBe("fail");
  if (version === "0.2") {
    expect([...deletionDuties(required(mapped.terms), mapped.id, at)]).toEqual([
      { source: "urn:p", due: "2026-11-21T09:00:00.000Z" },
    ]);
    clock = "2026-11-13T09:01:00.000Z";
    expect(
      await gate.admitStatements([{ jws }], {
        task: "urn:task",
        purpose: "https://answerableagents.org/ns/purpose/marketing",
      }),
    ).toEqual({ admitted: 1, refused: 0 });
    expect(memory.facts.get(mapped.id)?.admittedAt).toBe(at);
  }
});
