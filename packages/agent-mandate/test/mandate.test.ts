// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol

import {
  buildBitstringStatusListCredential,
  type Credential,
  createBitstringStatusResolver,
  createStatusBitstring,
  credentialToRdf,
  DataIntegritySuite,
  digestQuads,
  issue,
  type JsonValue,
  type KeyPair,
  setStatusBit,
  statusListCredentialToTurtle,
  type VerifiableCredential,
} from "@jeswr/solid-vc";
import { beforeAll, expect, it } from "vitest";
import { mandateToTurtle, parseMandateCredential } from "../src/document.js";
import {
  createVcMandateVerifier,
  defaultMandate,
  issueMandate,
  limitConstraint,
  mandateCredential,
  type VcMandateOptions,
} from "../src/mandate.js";
import { evaluateIntent } from "../src/policy.js";
import { AGENT, LIMIT_OPERANDS, ODRL } from "../src/types.js";
import {
  ACTOR,
  approvalKey,
  clock,
  edKey,
  ID,
  INVALID_INSTANTS,
  intent,
  MILLISECOND_FRACTIONS,
  mandate,
  NOW,
  OWNER,
  profileResolver,
  STATUS,
} from "./helpers.js";

let key: KeyPair;
let options: VcMandateOptions;
let credential: VerifiableCredential;
beforeAll(async () => {
  key = await edKey();
  credential = await issueMandate(mandate(), key, {
    statusListCredential: STATUS,
    statusListIndex: "1",
  });
  options = {
    read: async () => credential,
    ownerWebId: OWNER,
    agentWebId: ACTOR,
    statusListCredential: STATUS,
    webIdKeyResolver: await profileResolver(key),
    resolveStatus: async () => ({ status: "valid" }),
    now: clock,
  };
});
it("loads a signed embedded agreement and evaluates the default mandate", async () => {
  const m = await createVcMandateVerifier(options).load();
  expect(m).toMatchObject({ id: ID, issuer: OWNER, subject: ACTOR, validFrom: NOW.toISOString() });
  expect(await evaluateIntent(m, intent())).toEqual({
    decision: "confirm-required",
    reason: "owner-approval",
  });
  expect((await evaluateIntent(m, intent({ action: `${AGENT}Transfer` }))).decision).toBe(
    "prohibited",
  );
});
/** Sign the claims as they stand, as an issuer without `issue()`'s own checks would. */
async function signAsIs(claims: Credential): Promise<VerifiableCredential> {
  const proof = await new DataIntegritySuite().sign(credentialToRdf(claims), {
    key,
    proofPurpose: "assertionMethod",
    created: NOW,
  });
  return { ...claims, proof };
}
it.each([
  "validFrom",
  "validUntil",
] as const)("rejects signed non-date-time %s literals on both loading paths", async (field) => {
  const date = field === "validFrom" ? "2026-10-25" : "2026-11-25";
  for (const value of [
    date,
    `${date} 12:00:00Z`,
    `${date}T12:00Z`,
    `${date}t12:00:00z`,
    date.replaceAll("-", "/"),
  ]) {
    const claims = {
      ...mandateCredential(mandate(), {
        statusListCredential: STATUS,
        statusListIndex: "1",
      }),
      [field]: value,
    };
    // Sign the malformed lexical value so integrity alone cannot explain rejection.
    const signed = await signAsIs(claims);
    expect(Number.isFinite(Date.parse(value))).toBe(true);
    expect(await parseMandateCredential(await mandateToTurtle(signed))).toBeUndefined();
    expect(
      await createVcMandateVerifier({ ...options, read: async () => signed }).load(),
    ).toBeUndefined();
  }
});
it.each([
  "Z",
  "+02:00",
  "-02:00",
  "+13:59",
  "-13:59",
  "+14:00",
  "-14:00",
])("accepts structural date-time validity with timezone %j on both loading paths", async (zone) => {
  const claims = {
    ...mandateCredential(mandate(), { statusListCredential: STATUS, statusListIndex: "1" }),
    validFrom: `2026-10-25T12:00:00.000${zone}`,
    validUntil: `2026-11-25T12:00:00.000${zone}`,
  };
  const signed = await issue({ credential: claims, key, options: { created: NOW } });
  const parsed = await parseMandateCredential(await mandateToTurtle(signed));
  expect(parsed).toBeDefined();
  for (const vc of [signed, parsed])
    expect(
      await createVcMandateVerifier({ ...options, read: async () => vc }).load(),
    ).toMatchObject({
      validFrom: claims.validFrom,
      validUntil: claims.validUntil,
    });
});
it.each(
  MILLISECOND_FRACTIONS,
)("preserves lossless signed validity fractions: %s", async (fraction) => {
  const claims = {
    ...mandateCredential(mandate(), { statusListCredential: STATUS, statusListIndex: "1" }),
    validFrom: `2026-10-25T12:00:00.${fraction}+14:00`,
    validUntil: `2026-11-25T12:00:00.${fraction}-14:00`,
  };
  const signed = await issue({ credential: claims, key, options: { created: NOW } });
  const parsed = await parseMandateCredential(await mandateToTurtle(signed));
  expect(parsed).toBeDefined();
  for (const vc of [signed, parsed])
    expect(
      await createVcMandateVerifier({ ...options, read: async () => vc }).load(),
    ).toMatchObject({ validFrom: claims.validFrom, validUntil: claims.validUntil });
});
it.each([
  "validFrom",
  "validUntil",
] as const)("rejects signed invalid or lossy instants in %s", async (field) => {
  for (const value of INVALID_INSTANTS) {
    const claims = {
      ...mandateCredential(mandate(), { statusListCredential: STATUS, statusListIndex: "1" }),
      validFrom: "2025-01-01T00:00:00Z",
      validUntil: "2027-01-01T00:00:00Z",
      [field]: value,
    };
    const signed = await signAsIs(claims);
    expect(await parseMandateCredential(await mandateToTurtle(signed)), value).toBeUndefined();
    expect(
      await createVcMandateVerifier({
        ...options,
        read: async () => signed,
        now: () =>
          new Date(field === "validFrom" ? "2026-12-01T00:00:00Z" : "2026-01-01T00:00:00Z"),
      }).load(),
      value,
    ).toBeUndefined();
  }
});
it.each([
  "prototype",
  "non-enumerable",
] as const)("calls resolver callbacks with their receiver when key control is %s", async (placement) => {
  class Resolver {
    keyCalls = 0;
    controlCalls = 0;
    constructor(readonly allowed: boolean) {}
    readonly resolveKey = async function (this: Resolver, method: string) {
      expect(method).toBe(key.verificationMethod);
      this.keyCalls++;
      return key.publicKey;
    };
    async isControlledBy(method: string, issuer: string) {
      expect(method).toBe(key.verificationMethod);
      expect(issuer).toBe(OWNER);
      this.controlCalls++;
      return this.allowed;
    }
  }
  for (const allowed of [false, true]) {
    const resolver = new Resolver(allowed);
    if (placement === "non-enumerable")
      Object.defineProperty(resolver, "isControlledBy", { value: resolver.isControlledBy });
    const loaded = await createVcMandateVerifier({ ...options, webIdKeyResolver: resolver }).load();
    if (allowed) {
      expect(loaded?.id).toBe(ID);
      expect(resolver.keyCalls).toBeGreaterThan(0);
    } else expect(loaded).toBeUndefined();
    expect(resolver.controlCalls).toBeGreaterThan(0);
  }
});
it("requires both resolver callbacks at runtime instead of falling back to prefix trust", async () => {
  const resolveKey = async () => key.publicKey;
  const isControlledBy = async () => true;
  for (const resolver of [
    undefined,
    null,
    {},
    { resolveKey },
    { isControlledBy },
    { resolveKey: "invalid", isControlledBy },
    { resolveKey, isControlledBy: "invalid" },
  ])
    expect(
      await createVcMandateVerifier({
        ...options,
        webIdKeyResolver: resolver as unknown as VcMandateOptions["webIdKeyResolver"],
      }).load(),
    ).toBeUndefined();
});
it("rejects invalid hashes and invalid accounting limits", () => {
  for (const recipientHashes of [[], ["plaintext"], [`sha256:${"g".repeat(64)}`]])
    expect(() =>
      defaultMandate({ id: ID, ownerWebId: OWNER, agentWebId: ACTOR, recipientHashes, now: NOW }),
    ).toThrow("hashes");
  for (const [operand, value, enforcement] of [
    ["unknown", 1, "soft"],
    [LIMIT_OPERANDS[0] as string, -1, "hard"],
    [LIMIT_OPERANDS[0] as string, Number.NaN, "soft"],
    [LIMIT_OPERANDS[0] as string, 1, "unknown"],
  ] as const)
    expect(() => limitConstraint(operand, value, enforcement as "hard")).toThrow("limit");
});
it("round-trips hard and soft ODRL limit vocabulary", async () => {
  const m = {
    ...mandate(),
    limits: LIMIT_OPERANDS.map((operand, i) =>
      limitConstraint(operand, i + 0.5, i % 2 ? "hard" : "soft"),
    ),
  };
  const vc = await issueMandate(m, key, { statusListCredential: STATUS, statusListIndex: "2" });
  expect(
    (await createVcMandateVerifier({ ...options, read: async () => vc }).load())?.limits,
  ).toEqual(m.limits);
});
it.each([
  "2026-10-26",
  "2026-10-26T12:00:00",
])("refuses to sign a policy boundary without a zone (%s)", async (rightOperand) => {
  const m = mandate();
  const rule = {
    type: "permission",
    action: "read",
    constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand }],
  } as const;
  await expect(
    issueMandate({ ...m, autonomous: { ...m.autonomous, permissions: [rule] } }, key, {
      statusListCredential: STATUS,
      statusListIndex: "1",
    }),
  ).rejects.toThrow(/zone/);
});

it("refuses to issue ambiguous scalar constraints throughout a mandate", async () => {
  const constraint = { leftOperand: "count", operator: "eq", rightOperand: [1, 2] } as const;
  const rule = { type: "permission" as const, action: "read", constraints: [constraint] };
  const duty = { action: "inform" as const, constraints: [constraint] };
  for (const changes of [
    { autonomous: { ...mandate().autonomous, permissions: [rule] } },
    { withApproval: { ...mandate().withApproval, permissions: [rule] } },
    { prohibitions: [{ ...rule, type: "prohibition" as const }] },
    {
      autonomous: {
        ...mandate().autonomous,
        permissions: [{ ...rule, constraints: [], duties: [duty] }],
      },
    },
    { withApproval: { ...mandate().withApproval, obligations: [duty] } },
  ]) {
    await expect(
      issueMandate({ ...mandate(), ...changes }, key, {
        statusListCredential: STATUS,
        statusListIndex: "1",
      }),
    ).rejects.toThrow("right operand");
  }
});
it("rejects signed scalar operands in either RDF order during verification and Turtle parsing", async () => {
  const digests: string[] = [];
  for (const rightOperand of [
    [1, 2],
    [2, 1],
  ]) {
    const claims = mandateCredential(mandate(), {
      statusListCredential: STATUS,
      statusListIndex: "1",
    });
    const agreement = (claims.credentialSubject as Record<string, JsonValue>)[
      `${AGENT}agreement`
    ] as Record<string, JsonValue>;
    agreement[`${ODRL}prohibition`] = [
      {
        [`${ODRL}action`]: `${AGENT}SendMessage`,
        [`${ODRL}constraint`]: [
          {
            [`${ODRL}leftOperand`]: `${ODRL}count`,
            [`${ODRL}operator`]: `${ODRL}eq`,
            [`${ODRL}rightOperand`]: rightOperand,
          },
        ],
      },
    ];
    const signed = await issue({ credential: claims, key, options: { created: NOW } });
    digests.push(await digestQuads(credentialToRdf(signed)));
    expect(
      await createVcMandateVerifier({ ...options, read: async () => signed }).load(),
    ).toBeUndefined();
    expect(await parseMandateCredential(await mandateToTurtle(signed))).toBeUndefined();
  }
  expect(digests[0]).toBe(digests[1]);
});
it("rejects unsupported fields during issuance at every policy depth", async () => {
  const constraint = { leftOperand: "count", operator: "eq", rightOperand: 1 } as const;
  const duty = { action: "inform" as const };
  const rule = { type: "permission" as const, action: "read" };
  for (const changes of [
    { autonomous: { ...mandate().autonomous, delegatedUnder: "urn:parent" } },
    { withApproval: { ...mandate().withApproval, refinement: "urn:restriction" } },
    { autonomous: { ...mandate().autonomous, permissions: [{ ...rule, refinement: "x" }] } },
    { prohibitions: [{ ...rule, type: "prohibition" as const, refinement: "x" }] },
    {
      autonomous: {
        ...mandate().autonomous,
        permissions: [{ ...rule, constraints: [{ ...constraint, unit: "urn:unit" }] }],
      },
    },
    {
      autonomous: {
        ...mandate().autonomous,
        permissions: [{ ...rule, duties: [{ ...duty, consequence: "urn:consequence" }] }],
      },
    },
    { withApproval: { ...mandate().withApproval, obligations: [{ ...duty, consequence: "x" }] } },
    { limits: [{ ...limitConstraint(LIMIT_OPERANDS[0] as string, 1, "hard"), unit: "urn:unit" }] },
  ])
    await expect(
      issueMandate({ ...mandate(), ...changes }, key, {
        statusListCredential: STATUS,
        statusListIndex: "1",
      }),
    ).rejects.toThrow("Unsupported field");
});
it("rejects complete signed graphs containing unrepresentable restrictions on every verification path", async () => {
  const paths = [
    [],
    [`${AGENT}agreement`],
    [`${AGENT}agreement`, `${AGENT}withApproval`],
    [`${AGENT}agreement`, `${AGENT}withApproval`, `${ODRL}permission`, 0],
    [`${AGENT}agreement`, `${AGENT}withApproval`, `${ODRL}permission`, 0, `${ODRL}constraint`, 0],
    [`${AGENT}agreement`, `${ODRL}prohibition`, 0],
    [`${AGENT}agreement`, `${AGENT}autonomous`, `${ODRL}obligation`, 0],
    [`${AGENT}agreement`, `${AGENT}withApproval`, `${ODRL}permission`, 0, `${ODRL}duty`, 0],
    [`${AGENT}agreement`, `${ODRL}constraint`, 0],
  ];
  for (const path of paths) {
    const m = mandate();
    const claims = mandateCredential(
      {
        ...m,
        autonomous: { ...m.autonomous, obligations: [{ action: "inform" }] },
        withApproval: {
          ...m.withApproval,
          permissions: m.withApproval.permissions?.map((r) => ({
            ...r,
            duties: [{ action: "inform" }],
          })),
        },
        limits: [limitConstraint(LIMIT_OPERANDS[0] as string, 1, "hard")],
      },
      { statusListCredential: STATUS, statusListIndex: "1" },
    );
    let restricted = claims.credentialSubject as JsonValue;
    for (const key of path)
      restricted = (restricted as Record<string | number, JsonValue>)[key] as JsonValue;
    (restricted as Record<string, JsonValue>)[`${ODRL}refinement`] = {
      [`${ODRL}and`]: "urn:restriction",
    };
    const signed = await issue({ credential: claims, key, options: { created: NOW } });
    expect(
      await createVcMandateVerifier({ ...options, read: async () => signed }).load(),
    ).toBeUndefined();
    expect(await parseMandateCredential(await mandateToTurtle(signed))).toBeUndefined();
  }
});
it("rejects unavailable credentials, status and invalid proofs", async () => {
  for (const changes of [
    { read: async () => undefined },
    {
      read: async () => {
        throw new Error("offline");
      },
    },
    { resolveStatus: async () => ({ status: "revoked" as const, reason: "fixture revoked" }) },
    { resolveStatus: async () => ({ status: "unreachable" as const, reason: "fixture offline" }) },
    {
      resolveStatus: async () => {
        throw new Error("unreadable");
      },
    },
    { now: () => new Date("2099-01-01") },
    { now: () => new Date("2000-01-01") },
    { webIdKeyResolver: { resolveKey: async () => undefined, isControlledBy: async () => false } },
  ])
    expect(await createVcMandateVerifier({ ...options, ...changes }).load()).toBeUndefined();
});
it("refuses missing validity, owner, suite, status and policy bindings", async () => {
  for (const mutate of [
    (v: VerifiableCredential) => {
      delete (v as { id?: string }).id;
    },
    (v: VerifiableCredential) => {
      (v as { issuer: string }).issuer = "https://other.example/#me";
    },
    (v: VerifiableCredential) => {
      delete (v as { validFrom?: string }).validFrom;
    },
    (v: VerifiableCredential) => {
      delete (v as { validUntil?: string }).validUntil;
    },
    (v: VerifiableCredential) => {
      (v as { proof: unknown }).proof = [];
    },
    (v: VerifiableCredential) => {
      (v as { proof: unknown }).proof = [
        { ...(v.proof as object), cryptosuite: "ecdsa-rdfc-2019" },
      ];
    },
    (v: VerifiableCredential) => {
      delete (v as { credentialStatus?: unknown }).credentialStatus;
    },
    (v: VerifiableCredential) => {
      (v as { credentialStatus: unknown }).credentialStatus = [
        { ...(v.credentialStatus as object), statusPurpose: "suspension" },
      ];
    },
    (v: VerifiableCredential) => {
      (v as { credentialStatus: unknown }).credentialStatus = {
        ...(v.credentialStatus as object),
        statusListCredential: "https://other.example/status",
      };
    },
    (v: VerifiableCredential) => {
      (v.credentialSubject as Record<string, unknown>)[`${AGENT}agreement`] = undefined;
    },
  ]) {
    const vc = structuredClone(credential);
    mutate(vc);
    expect(
      await createVcMandateVerifier({ ...options, read: async () => vc }).load(),
    ).toBeUndefined();
  }
  expect(
    await createVcMandateVerifier({
      ...options,
      statusListCredential: "https://pod.example/wrong",
    }).load(),
  ).toBeUndefined();
});
it("rejects signed graphs with a mismatching agreement binding", async () => {
  for (const [field, value] of [
    ["http://www.w3.org/1999/02/22-rdf-syntax-ns#type", "urn:wrong"],
    ["http://www.w3.org/ns/odrl/2/assigner", "https://other.example/#me"],
    ["http://www.w3.org/ns/odrl/2/assignee", "https://other.example/#me"],
    ["http://www.w3.org/ns/odrl/2/uid", "urn:wrong"],
  ]) {
    const vc = structuredClone(credential);
    const agreement = (vc.credentialSubject as Record<string, Record<string, unknown>>)[
      `${AGENT}agreement`
    ] as Record<string, unknown>;
    agreement[field as string] = value;
    const signed = await issue({ credential: vc, key, options: { created: NOW } });
    expect(
      await createVcMandateVerifier({ ...options, read: async () => signed }).load(),
    ).toBeUndefined();
  }
});
it("rejects a signed limit outside the accounting vocabulary", async () => {
  const m = {
    ...mandate(),
    limits: [
      {
        leftOperand: "urn:unsupported",
        operator: "lteq" as const,
        rightOperand: 1,
        enforcement: "hard" as const,
      },
    ],
  };
  const vc = await issueMandate(m, key, { statusListCredential: STATUS, statusListIndex: "1" });
  expect(
    await createVcMandateVerifier({ ...options, read: async () => vc }).load(),
  ).toBeUndefined();
});
it("rejects an absent status result and invalid verification clock", async () => {
  expect(
    await createVcMandateVerifier({
      ...options,
      resolveStatus: async () => ({ status: "absent" }),
    }).load(),
  ).toBeUndefined();
  expect(
    await createVcMandateVerifier({ ...options, now: () => new Date("invalid") }).load(),
  ).toBeUndefined();
  expect(
    await createVcMandateVerifier({
      ...options,
      now: () => new Date(credential.validUntil as string),
    }).load(),
  ).toBeUndefined();
});
it("verifies actual signed bitstring status lists and refuses revoked or unreadable lists", async () => {
  for (const revoked of [false, true]) {
    const bits = createStatusBitstring();
    setStatusBit(bits, 1, revoked);
    const list = await issue({
      credential: await buildBitstringStatusListCredential({
        id: STATUS,
        issuer: OWNER,
        statusPurpose: "revocation",
        bits,
        validFrom: NOW.toISOString(),
        validUntil: "2026-11-01T00:00:00Z",
      }),
      key,
      options: { created: NOW },
    });
    const resolveStatus = createBitstringStatusResolver({
      ...options.webIdKeyResolver,
      now: NOW,
      fetch: async () =>
        new Response(JSON.stringify(list), { headers: { "content-type": "application/ld+json" } }),
    });
    const result = await createVcMandateVerifier({ ...options, resolveStatus }).load();
    if (revoked) expect(result).toBeUndefined();
    else expect(result?.id).toBe(ID);
  }
  const resolveStatus = createBitstringStatusResolver({
    ...options.webIdKeyResolver,
    now: NOW,
    fetch: async () => new Response("unreadable", { status: 503 }),
  });
  expect(await createVcMandateVerifier({ ...options, resolveStatus }).load()).toBeUndefined();
});

it("issues and verifies non-extractable P-256 mandates and rejects revocation through an ECDSA status list", async () => {
  const p256 = await approvalKey();
  expect(p256.privateKey.extractable).toBe(false);
  const signed = await issueMandate(
    mandate(),
    p256,
    {
      statusListCredential: STATUS,
      statusListIndex: "0",
    },
    { cryptosuite: "ecdsa-rdfc-2019" },
  );
  const parsed = await parseMandateCredential(await mandateToTurtle(signed));
  expect(parsed).toBeDefined();
  const resolver = await profileResolver(p256);
  for (const revoked of [false, true]) {
    const bits = createStatusBitstring();
    setStatusBit(bits, 0, revoked);
    const list = await issue({
      credential: await buildBitstringStatusListCredential({
        id: STATUS,
        issuer: OWNER,
        statusPurpose: "revocation",
        bits,
        validFrom: NOW.toISOString(),
        validUntil: "2026-11-25T00:00:00Z",
      }),
      key: p256,
      suite: new DataIntegritySuite("ecdsa-rdfc-2019"),
      options: { created: NOW },
    });
    for (const transport of [JSON.stringify(list), await statusListCredentialToTurtle(list)]) {
      const resolveStatus = createBitstringStatusResolver({
        ...resolver,
        now: NOW,
        fetch: async () => new Response(transport),
      });
      for (const read of [async () => signed, async () => parsed]) {
        const loaded = await createVcMandateVerifier({
          ...options,
          read,
          webIdKeyResolver: resolver,
          resolveStatus,
        }).load();
        if (revoked) expect(loaded).toBeUndefined();
        else {
          expect(loaded?.id).toBe(ID);
          expect((await evaluateIntent(loaded, intent())).decision).toBe("confirm-required");
        }
      }
    }
  }
});
it("rejects a third cryptosuite and more than one proof", async () => {
  const proof = Array.isArray(credential.proof) ? credential.proof[0] : credential.proof;
  for (const proofs of [[{ ...proof, cryptosuite: "third-suite" }], [proof, proof], [undefined]]) {
    const vc = { ...credential, proof: proofs } as VerifiableCredential;
    expect(
      await createVcMandateVerifier({ ...options, read: async () => vc }).load(),
    ).toBeUndefined();
  }
});
it("permits remembering only when the owner explicitly grants that action", async () => {
  const m = mandate();
  const action = `${AGENT}Remember`;
  expect((await evaluateIntent(m, intent({ action }))).decision).toBe("confirm-required");
  expect(
    await evaluateIntent(
      { ...m, autonomous: { ...m.autonomous, permissions: [{ type: "permission", action }] } },
      intent({ action }),
    ),
  ).toEqual({ decision: "permit", reason: "autonomous" });
});

it("preserves registry HMAC hashes verbatim with or without the optional sha256 prefix", () => {
  for (const hash of ["a".repeat(64), `sha256:${"a".repeat(64)}`]) {
    const built = defaultMandate({
      id: ID,
      ownerWebId: OWNER,
      agentWebId: ACTOR,
      recipientHashes: [hash],
      now: NOW,
    });
    expect(built.withApproval.permissions?.[0]?.constraints?.[0]?.rightOperand).toEqual([hash]);
  }
});
// AUTHORED-BY Claude Opus 5.5
it("signs the spend-limit currency into the agreement and returns it from every verification path", async () => {
  const m = {
    ...mandate(),
    limits: [limitConstraint(`${AGENT}spendPerDay`, 0, "hard")],
    currency: "GBP",
  };
  const vc = await issueMandate(m, key, { statusListCredential: STATUS, statusListIndex: "3" });
  const verified = await createVcMandateVerifier({ ...options, read: async () => vc }).load();
  expect(verified?.currency).toBe("GBP");
  const parsed = await parseMandateCredential(await mandateToTurtle(vc));
  if (!parsed) throw new Error("Expected the TriG mandate to parse");
  expect(await digestQuads(credentialToRdf(parsed))).toBe(await digestQuads(credentialToRdf(vc)));
  expect(
    (await createVcMandateVerifier({ ...options, read: async () => parsed }).load())?.currency,
  ).toBe("GBP");
  // Without a signed currency the verified mandate carries none (spend limits then fail closed).
  expect("currency" in ((await createVcMandateVerifier(options).load()) ?? {})).toBe(false);
  // A changed currency breaks the signature; a malformed one is never issued.
  const agreement = (vc.credentialSubject as Record<string, JsonValue>)[`${AGENT}agreement`];
  const tampered = {
    ...vc,
    credentialSubject: {
      ...(vc.credentialSubject as Record<string, JsonValue>),
      [`${AGENT}agreement`]: {
        ...(agreement as Record<string, JsonValue>),
        "https://schema.org/currency": "USD",
      },
    },
  } as VerifiableCredential;
  expect(await createVcMandateVerifier({ ...options, read: async () => tampered }).load()).toBe(
    undefined,
  );
  // A malformed code signed by other software is refused on both entry paths.
  const unsigned = mandateCredential(
    { ...m, currency: undefined },
    { statusListCredential: STATUS, statusListIndex: "4" },
  );
  const lower = await issue({
    credential: {
      ...unsigned,
      credentialSubject: {
        ...(unsigned.credentialSubject as Record<string, JsonValue>),
        [`${AGENT}agreement`]: {
          ...((unsigned.credentialSubject as Record<string, JsonValue>)[
            `${AGENT}agreement`
          ] as Record<string, JsonValue>),
          "https://schema.org/currency": "gbp",
        },
      },
    },
    key,
    options: { created: new Date(m.validFrom) },
  });
  expect(await createVcMandateVerifier({ ...options, read: async () => lower }).load()).toBe(
    undefined,
  );
  expect(await parseMandateCredential(await mandateToTurtle(lower))).toBeUndefined();
  for (const currency of ["gbp", "POUND", ""])
    expect(() =>
      mandateCredential({ ...m, currency }, { statusListCredential: STATUS, statusListIndex: "0" }),
    ).toThrow("ISO 4217");
});

it.each([
  undefined,
  [],
  ["Preference"],
  ["Preference", "Health"],
])("round-trips signed memory scope %j without turning OFF into the preference default", async (names) => {
  const memoryScope = names?.map((name) => `https://w3id.org/dpv/pd#${name}`);
  const m = { ...mandate(), memoryScope };
  const vc = await issueMandate(m, key, { statusListCredential: STATUS, statusListIndex: "1" });
  const parsed = await parseMandateCredential(await mandateToTurtle(vc));
  expect(parsed).toBeDefined();
  for (const candidate of [vc, parsed]) {
    const loaded = await createVcMandateVerifier({
      ...options,
      read: async () => candidate,
    }).load();
    expect(loaded).toBeDefined();
    expect(loaded?.memoryScope).toEqual(memoryScope);
  }
  const tampered = {
    ...vc,
    credentialSubject: {
      ...(vc.credentialSubject as Record<string, JsonValue>),
      [`${AGENT}agreement`]: {
        ...((vc.credentialSubject as Record<string, JsonValue>)[`${AGENT}agreement`] as Record<
          string,
          JsonValue
        >),
        [`${AGENT}memoryScope`]: ["https://w3id.org/dpv/pd#Financial"],
      },
    },
  } as VerifiableCredential;
  expect(
    await createVcMandateVerifier({ ...options, read: async () => tampered }).load(),
  ).toBeUndefined();
});
it.each([
  "not-an-iri",
  "https://other.example/Health",
  ["http://www.w3.org/1999/02/22-rdf-syntax-ns#nil", "https://w3id.org/dpv/pd#Health"],
])("rejects a malformed memory scope even with a valid owner signature: %j", async (scope) => {
  const unsigned = mandateCredential(mandate(), {
    statusListCredential: STATUS,
    statusListIndex: "1",
  });
  const signed = await issue({
    credential: {
      ...unsigned,
      credentialSubject: {
        ...(unsigned.credentialSubject as Record<string, JsonValue>),
        [`${AGENT}agreement`]: {
          ...((unsigned.credentialSubject as Record<string, JsonValue>)[
            `${AGENT}agreement`
          ] as Record<string, JsonValue>),
          [`${AGENT}memoryScope`]: scope,
        },
      },
    },
    key,
    options: { created: NOW },
  });
  expect(await parseMandateCredential(await mandateToTurtle(signed))).toBeUndefined();
  expect(
    await createVcMandateVerifier({ ...options, read: async () => signed }).load(),
  ).toBeUndefined();
});
it("refuses to issue malformed memory categories", () => {
  expect(() =>
    mandateCredential(
      { ...mandate(), memoryScope: ["pd:Health"] },
      {
        statusListCredential: STATUS,
        statusListIndex: "1",
      },
    ),
  ).toThrow("category IRIs");
});
