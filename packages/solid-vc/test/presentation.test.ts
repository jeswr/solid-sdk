// AUTHORED-BY Claude Opus 5.6
// Presentations: signed for one challenge and domain, and refused for everything else (sst-g1hr).
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { canonicalNQuads } from "../src/canonicalize.js";
import { countersign } from "../src/countersign.js";
import { credentialToJsonLd, credentialToRdf } from "../src/credential.js";
import { issue } from "../src/issue.js";
import { generateKeyPairForSuite } from "../src/keys.js";
import {
  presentationToRdf,
  signPresentation,
  type VerifyPresentationOptions,
  verifyPresentation,
} from "../src/presentation.js";
import { DataIntegritySuite, type ProofSuite } from "../src/proof.js";
import { serialize } from "../src/serialize.js";
import type {
  DataIntegrityProof,
  KeyPair,
  VerifiableCredential,
  VerifiablePresentation,
} from "../src/types.js";
import { verifyCredential } from "../src/verify.js";
import {
  LEGACY_SVC_NS,
  RDF_TYPE,
  SEC,
  STATUS_BITSTRING_ENTRY,
  VC,
  VC_V2_CONTEXT,
  XSD,
} from "../src/vocab.js";
import { ISSUER, issuerKey, keyResolver } from "./helpers.js";

const HOLDER = "https://bob.example/profile#me";
const MALLORY = "https://mallory.example/profile#me";
const CHALLENGE = "c-7f3a91";
const DOMAIN = "https://shop.example";
const NOW = new Date("2026-06-01T00:00:00Z");
const NAME = "https://schema.org/name";
const PERSON = "https://types.example/Person";

let issuer: KeyPair;
let holder: KeyPair;
let mallory: KeyPair;
let credential: VerifiableCredential;
let presentation: VerifiablePresentation;
let options: VerifyPresentationOptions;

const issued = (id: string, name: string, extra = {}) =>
  issue({
    credential: {
      id,
      issuer: ISSUER,
      validFrom: "2026-01-01T00:00:00Z",
      credentialSubject: { id: HOLDER, [NAME]: name },
      ...extra,
    },
    key: issuer,
  });
const sign = (overrides: Partial<Parameters<typeof signPresentation>[0]> = {}) =>
  signPresentation({
    presentation: { holder: HOLDER, verifiableCredential: [credential] },
    key: holder,
    challenge: CHALLENGE,
    domain: DOMAIN,
    created: NOW,
    ...overrides,
  });
const proofOf = (vp: VerifiablePresentation) => vp.proof as DataIntegrityProof;
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const codes = async (vp: unknown, overrides: Partial<VerifyPresentationOptions> = {}) => {
  const result = await verifyPresentation(vp as VerifiablePresentation, {
    ...options,
    ...overrides,
  });
  expect(result.verified).toBe(result.errors.length === 0);
  // Nobody can read an authenticated holder off a failed result.
  expect(result.holder).toBe(result.verified ? HOLDER : undefined);
  return result.errors.map((error) => error.code);
};

beforeAll(async () => {
  issuer = await issuerKey();
  holder = await generateKeyPairForSuite(`${HOLDER}#key-1`, "Ed25519");
  mallory = await generateKeyPairForSuite(`${MALLORY}#key-1`, "Ed25519");
  credential = await issued("urn:uuid:vc-1", "Bob");
  presentation = await sign();
  options = {
    challenge: CHALLENGE,
    domain: DOMAIN,
    now: NOW,
    resolveKey: keyResolver(issuer, holder, mallory),
  };
});

describe("signPresentation and verifyPresentation", () => {
  it("round-trips, also over JSON, and names the holder and each credential's result", async () => {
    expect(proofOf(presentation)).toMatchObject({
      type: "DataIntegrityProof",
      proofPurpose: "authentication",
      challenge: CHALLENGE,
      domain: DOMAIN,
      verificationMethod: `${HOLDER}#key-1`,
      created: NOW.toISOString(),
    });
    expect(presentation.id).toMatch(/^urn:uuid:/);
    expect(await verifyPresentation(wire(presentation), options)).toEqual({
      verified: true,
      errors: [],
      holder: HOLDER,
      credentials: [{ verified: true, errors: [], issuer: ISSUER }],
    });
  });

  it("supports P-256, extra types, several credentials and countersigned ones", async () => {
    const p256 = await generateKeyPairForSuite(`${HOLDER}#key-2`, "P-256");
    const cosigner = await generateKeyPairForSuite(`${ISSUER}#key-9`, "Ed25519");
    const second = await countersign(await issued("urn:uuid:vc-2", "Robert"), cosigner);
    const vp = await signPresentation({
      presentation: {
        id: "urn:uuid:vp-1",
        type: ["VerifiablePresentation", "https://types.example/Entry"],
        holder: HOLDER,
        verifiableCredential: [credential, second],
      },
      key: p256,
      suite: new DataIntegritySuite("ecdsa-rdfc-2019"),
      challenge: CHALLENGE,
      domain: DOMAIN,
    });
    const resolveKey = keyResolver(issuer, cosigner, p256);
    expect(await codes(vp, { resolveKey })).toEqual([]);
    // Every credential, its order aside, and every one of its proofs is under the signature.
    const [first, two] = vp.verifiableCredential as [VerifiableCredential, VerifiableCredential];
    const oneProof = { ...two, proof: (two.proof as DataIntegrityProof[])[0] };
    for (const verifiableCredential of [[first], [two], [first, oneProof], [first, first, two]]) {
      expect(await codes({ ...vp, verifiableCredential }, { resolveKey })).toEqual([
        "INVALID_SIGNATURE",
      ]);
    }
    expect(await codes({ ...vp, type: undefined }, { resolveKey })).toEqual(["INVALID_SIGNATURE"]);
    expect(await codes({ ...vp, id: "urn:uuid:vp-2" }, { resolveKey })).toEqual([
      "INVALID_SIGNATURE",
    ]);
  });

  // The fixture is this presentation as VC 2.0 JSON-LD, canonicalised by jsonld.js 9.0.0 with the
  // pinned context. The suite's own streaming parser drops `@graph` containers in an array.
  it("signs the graph that the VC 2.0 JSON-LD context describes", async () => {
    const proof = (n: number, extra = {}): DataIntegrityProof => ({
      type: "DataIntegrityProof",
      cryptosuite: "eddsa-rdfc-2022",
      verificationMethod: `${ISSUER}#key-${n}`,
      proofPurpose: "assertionMethod",
      created: "2026-01-01T00:00:00Z",
      proofValue: `z${n}`,
      ...extra,
    });
    const vc = (n: number, name: string, proofs: VerifiableCredential["proof"]) => ({
      id: `urn:uuid:vc-${n}`,
      issuer: ISSUER,
      validFrom: "2026-01-01T00:00:00Z",
      credentialSubject: { id: HOLDER, [NAME]: name },
      proof: proofs,
    });
    const quads = presentationToRdf({
      id: "urn:uuid:vp-1",
      type: ["https://types.example/Entry"],
      holder: HOLDER,
      verifiableCredential: [
        vc(1, "Bob", proof(1)),
        vc(2, "Robert", [proof(1), proof(2, { challenge: "c", domain: "d" })]),
      ],
    });
    const fixture = readFileSync(new URL("./fixtures/presentation-v2.nq", import.meta.url), "utf8");
    expect(await canonicalNQuads(quads)).toBe(fixture);
  });

  it("keeps the credentials' claims apart in named graphs", async () => {
    const quads = presentationToRdf({
      id: "urn:uuid:vp-1",
      holder: HOLDER,
      verifiableCredential: [credential, await issued("urn:uuid:vc-2", "Robert")],
    });
    const graphs = quads.filter((q) => q.predicate.value === NAME).map((q) => q.graph.value);
    expect(new Set(graphs).size).toBe(2);
    expect(graphs).not.toContain("");
    expect(await serialize(quads, "application/n-quads")).toContain("Robert");
  });
});

describe("verifyPresentation refuses a proof for another request", () => {
  it.each([
    "c-other",
    "",
    " c-7f3a91",
    "C-7F3A91",
    undefined,
    null,
    5,
    [CHALLENGE],
  ])("when the expected challenge is %j", async (challenge) => {
    expect(await codes(presentation, { challenge: challenge as string })).toEqual([
      "CHALLENGE_MISMATCH",
    ]);
  });

  it.each([
    "https://evil.example",
    "https://shop.example/",
    "http://shop.example",
    "",
    undefined,
    null,
    [DOMAIN],
  ])("when the expected domain is %j", async (domain) => {
    expect(await codes(presentation, { domain: domain as string })).toEqual(["DOMAIN_MISMATCH"]);
  });

  it("when the proof's challenge or domain was rewritten to the expected value", async () => {
    const stolen = await sign({ challenge: "c-other", domain: "https://other.example" });
    expect(await codes(stolen)).toEqual(["CHALLENGE_MISMATCH", "DOMAIN_MISMATCH"]);
    const proof = { ...proofOf(stolen), challenge: CHALLENGE, domain: DOMAIN };
    expect(await codes({ ...stolen, proof })).toEqual(["INVALID_SIGNATURE"]);
  });

  it("when the proof carries no challenge or domain, whatever the verifier expects", async () => {
    const { proof: _proof, ...unsignedVp } = presentation;
    const proof = await new DataIntegritySuite().sign(presentationToRdf(unsignedVp), {
      key: holder,
      proofPurpose: "authentication",
      created: NOW,
    });
    expect(proof).not.toHaveProperty("challenge");
    const vp = { ...unsignedVp, proof };
    const expected = ["CHALLENGE_MISMATCH", "DOMAIN_MISMATCH"];
    expect(await codes(vp)).toEqual(expected);
    // Two absent values are not a match.
    expect(
      await codes(vp, {
        challenge: undefined as unknown as string,
        domain: undefined as unknown as string,
      }),
    ).toEqual(expected);
  });

  it("leaves replay to the caller: the same challenge verifies again", async () => {
    expect(await codes(presentation)).toEqual([]);
    expect(await codes(presentation)).toEqual([]);
  });
});

describe("verifyPresentation binds the holder", () => {
  it("refuses another party's signature over someone's presentation", async () => {
    expect(await codes(await sign({ key: mallory }))).toEqual(["HOLDER_MISMATCH"]);
  });

  it("refuses a holder swapped after signing", async () => {
    expect(await codes({ ...presentation, holder: MALLORY })).toEqual([
      "HOLDER_MISMATCH",
      "INVALID_SIGNATURE",
    ]);
  });

  it("refuses a holder other than the expected one", async () => {
    expect(await codes(presentation, { expectedHolder: HOLDER })).toEqual([]);
    expect(await codes(presentation, { expectedHolder: MALLORY })).toEqual(["HOLDER_MISMATCH"]);
    expect(await codes(presentation, { expectedHolder: "" })).toEqual(["HOLDER_MISMATCH"]);
  });

  it("uses isControlledBy for the holder too, and lets isHolderControlledBy replace it", async () => {
    const Authentication = "https://w3id.org/security#authentication";
    const isControlledBy = vi.fn(async (_method: string, party: string) => party === ISSUER);
    expect(await codes(presentation, { isControlledBy })).toEqual(["HOLDER_MISMATCH"]);
    expect(isControlledBy).toHaveBeenCalledWith(`${HOLDER}#key-1`, HOLDER, Authentication);
    const isHolderControlledBy = vi.fn(() => true);
    expect(await codes(presentation, { isControlledBy, isHolderControlledBy })).toEqual([]);
    expect(isHolderControlledBy).toHaveBeenCalledExactlyOnceWith(
      `${HOLDER}#key-1`,
      HOLDER,
      Authentication,
    );
  });

  it("refuses when the control check or the key lookup fails", async () => {
    const down = () => Promise.reject(new Error("offline"));
    expect(await codes(presentation, { isHolderControlledBy: down })).toEqual(["HOLDER_MISMATCH"]);
    expect(await codes(presentation, { resolveKey: keyResolver(issuer) })).toEqual([
      "INVALID_SIGNATURE",
    ]);
    expect(await codes(presentation, { resolveKey: down })).toContain("INVALID_SIGNATURE");
  });
});

describe("verifyPresentation checks every proof and credential", () => {
  it("refuses a proof made for another purpose", async () => {
    const { proof: _proof, ...unsignedVp } = presentation;
    for (const proofPurpose of ["assertionMethod", "https://evil.example/ns#authentication"]) {
      const proof = await new DataIntegritySuite().sign(presentationToRdf(unsignedVp), {
        key: holder,
        proofPurpose,
        created: NOW,
        challenge: CHALLENGE,
        domain: DOMAIN,
      });
      expect(await codes({ ...unsignedVp, proof })).toEqual(["PROOF_PURPOSE_MISMATCH"]);
    }
    const proof = { ...proofOf(presentation), proofPurpose: "assertionMethod" };
    expect(await codes({ ...presentation, proof })).toEqual([
      "PROOF_PURPOSE_MISMATCH",
      "INVALID_SIGNATURE",
    ]);
  });

  it("accepts the purpose as its full IRI", async () => {
    const proof = {
      ...proofOf(presentation),
      proofPurpose: "https://w3id.org/security#authentication",
    };
    expect(await codes({ ...presentation, proof })).toEqual([]);
  });

  it("requires every proof of a set to pass", async () => {
    const { proof, ...unsignedVp } = presentation;
    const other = proofOf(await sign({ presentation: unsignedVp, challenge: "c-other" }));
    expect(await codes({ ...presentation, proof: [proof] })).toEqual([]);
    expect(await codes({ ...presentation, proof: [proof, other] })).toEqual(["CHALLENGE_MISMATCH"]);
  });

  it("refuses an unknown suite, a changed date and a broken signature", async () => {
    const proof = proofOf(presentation);
    expect(await codes({ ...presentation, proof: { ...proof, cryptosuite: "none" } })).toEqual([
      "UNKNOWN_CRYPTOSUITE",
    ]);
    for (const change of [{ created: "2027-01-01T00:00:00Z" }, { proofValue: "z111" }]) {
      expect(await codes({ ...presentation, proof: { ...proof, ...change } })).toEqual([
        "INVALID_SIGNATURE",
      ]);
    }
  });

  it("refuses a tampered, expired, untrusted or revoked credential", async () => {
    const tampered = { ...credential, credentialSubject: { id: HOLDER, [NAME]: "Mallory" } };
    const vp = await sign({
      presentation: { holder: HOLDER, verifiableCredential: [credential, tampered] },
    });
    const result = await verifyPresentation(vp, options);
    expect(result.verified).toBe(false);
    expect(result.errors).toEqual([
      {
        code: "CREDENTIAL_INVALID",
        message: "presented credential 1 did not verify: INVALID_SIGNATURE",
      },
    ]);
    expect(result.credentials.map(({ verified }) => verified)).toEqual([true, false]);

    const old = await issued("urn:uuid:vc-3", "Bob", { validUntil: "2026-02-01T00:00:00Z" });
    expect(
      await codes(await sign({ presentation: { holder: HOLDER, verifiableCredential: [old] } })),
    ).toEqual(["CREDENTIAL_INVALID"]);
    expect(await codes(presentation, { trustedIssuers: [MALLORY] })).toEqual([
      "CREDENTIAL_INVALID",
    ]);
    expect(
      await codes(presentation, { resolveStatus: () => ({ status: "revoked", reason: "x" }) }),
    ).toEqual(["CREDENTIAL_INVALID"]);
  });

  it("never lets a caller relax the credentials' own purpose", async () => {
    const vc = await issue({
      credential: { ...credential, proof: undefined } as never,
      key: issuer,
      options: { proofPurpose: "authentication" },
    });
    const vp = await sign({ presentation: { holder: HOLDER, verifiableCredential: [vc] } });
    expect(await codes(vp, { expectedProofPurpose: "authentication" } as never)).toEqual([
      "CREDENTIAL_INVALID",
    ]);
  });
});

describe("malformed presentations", () => {
  const cases: [string, (vp: VerifiablePresentation) => unknown][] = [
    ["null", () => null],
    ["undefined", () => undefined],
    ["a string", () => "vp"],
    ["an array", () => []],
    ["no id", ({ id: _id, ...vp }) => vp],
    ["a relative id", (vp) => ({ ...vp, id: "vp-1" })],
    ["no holder", ({ holder: _holder, ...vp }) => vp],
    ["a relative holder", (vp) => ({ ...vp, holder: "bob" })],
    ["a holder object", (vp) => ({ ...vp, holder: { id: HOLDER } })],
    ["a type string", (vp) => ({ ...vp, type: "VerifiablePresentation" })],
    ["a non-string type", (vp) => ({ ...vp, type: [5] })],
    ["an empty type", (vp) => ({ ...vp, type: [""] })],
    ["no credentials", (vp) => ({ ...vp, verifiableCredential: [] })],
    ["a credential outside an array", (vp) => ({ ...vp, verifiableCredential: credential })],
    ["a null credential", (vp) => ({ ...vp, verifiableCredential: [null] })],
    ["a credential by reference", (vp) => ({ ...vp, verifiableCredential: ["urn:uuid:vc-1"] })],
    [
      "a credential without an id",
      (vp) => ({ ...vp, verifiableCredential: [{ ...credential, id: undefined }] }),
    ],
    [
      "a credential without a proof",
      (vp) => ({ ...vp, verifiableCredential: [{ ...credential, proof: undefined }] }),
    ],
    [
      "a credential without an issuer",
      (vp) => ({ ...vp, verifiableCredential: [{ ...credential, issuer: undefined }] }),
    ],
    [
      "a credential with a null proof",
      (vp) => ({ ...vp, verifiableCredential: [{ ...credential, proof: [null] }] }),
    ],
    ["an unsigned extra member", (vp) => ({ ...vp, termsOfUse: "none" })],
    ["a JSON-LD context", (vp) => ({ ...vp, "@context": VC_V2_CONTEXT })],
    ["a null proof", (vp) => ({ ...vp, proof: null })],
    ["a proof string", (vp) => ({ ...vp, proof: "z1" })],
    [
      "another proof type",
      (vp) => ({ ...vp, proof: { ...proofOf(vp), type: "Ed25519Signature2020" } }),
    ],
    ["an unsigned proof member", (vp) => ({ ...vp, proof: { ...proofOf(vp), nonce: "n" } })],
    ["a list of domains", (vp) => ({ ...vp, proof: { ...proofOf(vp), domain: [DOMAIN] } })],
    ["no proof value", (vp) => ({ ...vp, proof: { ...proofOf(vp), proofValue: undefined } })],
    [
      "an empty verification method",
      (vp) => ({ ...vp, proof: { ...proofOf(vp), verificationMethod: "" } }),
    ],
  ];

  it.each(cases)("refuses %s without throwing", async (_case, change) => {
    expect(await codes(change(presentation))).toEqual(["MALFORMED"]);
  });

  it("reports a missing proof", async () => {
    const { proof: _proof, ...unsignedVp } = presentation;
    expect(await codes(unsignedVp)).toEqual(["NO_PROOF"]);
    expect(await codes({ ...unsignedVp, proof: [] })).toEqual(["NO_PROOF"]);
  });
});

// The signature says nothing about these, so anybody passing the credential on could add them.
describe("a presented credential with something that is not signed", () => {
  const List = "https://issuer.example/status/1";
  const status = {
    type: "BitstringStatusListEntry" as const,
    statusPurpose: "revocation",
    statusListIndex: "7",
    statusListCredential: List,
  };
  const related = { id: "https://issuer.example/policy", digestMultibase: "zQm", mediaType: "x/y" };
  const claims = {
    id: HOLDER,
    type: PERSON,
    [NAME]: ["Bob", "Rob"],
    "https://schema.org/address": {
      "https://schema.org/postalCode": "N1",
      floors: [1, 2.5, false],
    },
    "https://schema.org/birthDate": {
      "@value": "1990-04-01",
      "@type": "http://www.w3.org/2001/XMLSchema#date",
    },
  };
  let full: VerifiableCredential;
  beforeAll(async () => {
    full = await issued("urn:uuid:vc-full", "Bob", {
      type: ["VerifiableCredential", "Membership"],
      validUntil: "2027-01-01T00:00:00Z",
      relatedResource: [related],
      credentialStatus: status,
      credentialSubject: claims,
    });
  });
  const present = (vc: unknown) =>
    sign({
      presentation: { holder: HOLDER, verifiableCredential: [vc as VerifiableCredential] },
    });
  const good = { resolveStatus: () => ({ status: "valid" as const }) };
  const swap = (vp: VerifiablePresentation, vc: unknown) =>
    wire({ ...vp, verifiableCredential: [vc] });

  it("verifies when everything in it is signed, whatever members it uses", async () => {
    expect(await codes(wire(await present(full)), good)).toEqual([]);
    const several = await issued("urn:uuid:vc-several", "Bob", {
      credentialStatus: [{ ...status, id: `${List}#7` }],
      credentialSubject: [claims, { [NAME]: "Ann" }],
    });
    expect(await codes(wire(await present(several)), good)).toEqual([]);
    // Undefined is the same as absent, and does not survive JSON.
    expect(await codes(await present({ ...full, evidence: undefined }), good)).toEqual([]);
  });

  it.each<[string, (vc: VerifiableCredential) => unknown]>([
    ["evidence", (vc) => ({ ...vc, evidence: [{ id: "https://evil.example" }] })],
    ["a name", (vc) => ({ ...vc, name: "Doctor of Medicine" })],
    ["an expiry of the older data model", (vc) => ({ ...vc, expirationDate: "2099-01-01" })],
    ["a JSON-LD context", (vc) => ({ ...vc, "@context": VC_V2_CONTEXT })],
    ["a null member", (vc) => ({ ...vc, refreshService: null })],
    ["a list for a date", (vc) => ({ ...vc, validUntil: [vc.validUntil] })],
    ["a type string", (vc) => ({ ...vc, type: "Membership" })],
    ["a type that is dropped", (vc) => ({ ...vc, type: [...(vc.type ?? []), "https://"] })],
    ["a nested type", (vc) => ({ ...vc, type: ["VerifiableCredential", ["Membership"]] })],
    [
      "a resource's other digest",
      (vc) => ({ ...vc, relatedResource: [{ ...related, digestSRI: "sha" }] }),
    ],
    [
      "a resource's listed digest",
      (vc) => ({ ...vc, relatedResource: [{ ...related, digestMultibase: ["zQm"] }] }),
    ],
    ["a resource outside an array", (vc) => ({ ...vc, relatedResource: "" })],
    ["a null resource", (vc) => ({ ...vc, relatedResource: [null] })],
    ["a status note", (vc) => ({ ...vc, credentialStatus: { ...status, statusReference: List } })],
    ["a null claim", (vc) => ({ ...vc, credentialSubject: { ...claims, limit: null } })],
    ["an empty claim", (vc) => ({ ...vc, credentialSubject: { ...claims, exclusions: [] } })],
    [
      "a nested null claim",
      (vc) => ({ ...vc, credentialSubject: { ...claims, [NAME]: ["Bob", "Rob", null] } }),
    ],
    [
      "a claim in a nested object",
      (vc) => ({
        ...vc,
        credentialSubject: {
          ...claims,
          "https://schema.org/address": { ...claims["https://schema.org/address"], until: null },
        },
      }),
    ],
    ["a subject by reference", (vc) => ({ ...vc, credentialSubject: [claims, "x"] })],
    ...(
      [
        ["a repeated value", { [NAME]: ["Bob", "Rob", "Bob"] }],
        [
          "a value repeated in another spelling",
          { [NAME]: ["Bob", "Rob", { "@value": "Bob", "@type": `${XSD}string` }] },
        ],
        ["a list in a list", { [NAME]: [["Bob"], ["Rob"]] }],
        ["a claim under its full address too", { limit: 5, [`${LEGACY_SVC_NS}limit`]: 5 }],
        ["a repeated type", { type: [PERSON, PERSON] }],
        ["a type under its full address too", { [RDF_TYPE]: PERSON }],
        [
          "a status list repeated with its datatype",
          { encodedList: ["uH4", { "@value": "uH4", "@type": `${SEC}multibase` }] },
        ],
        [
          "a repeat in a nested object",
          { "https://schema.org/address": { floors: [1, 2.5, false, 1] } },
        ],
      ] as const
    ).map(([name, change]): [string, (vc: VerifiableCredential) => unknown] => [
      name,
      (vc) => ({ ...vc, credentialSubject: { ...claims, ...change } }),
    ]),
    ["the same subject twice", (vc) => ({ ...vc, credentialSubject: [claims, claims] })],
    [
      "one subject split in two",
      (vc) => {
        const { [NAME]: name, ...rest } = claims;
        return { ...vc, credentialSubject: [rest, { id: HOLDER, [NAME]: name }] };
      },
    ],
  ])("refuses %s, added on the way or by the holder", async (_name, change) => {
    const vp = await present(full);
    expect(await codes(swap(vp, change(full)), good)).toEqual(["MALFORMED"]);
    await expect(present(change(full))).rejects.toThrow(/credential|relatedResource/i);
  });

  it("refuses an id added blank to a subject without one, or in a list", async () => {
    const anonymous = await issued("urn:uuid:vc-anon", "Bob", {
      credentialSubject: { [NAME]: "B" },
    });
    const vp = await present(anonymous);
    expect(await codes(wire(vp))).toEqual([]);
    for (const id of ["", " ", 5, [HOLDER]]) {
      const credentialSubject = { ...anonymous.credentialSubject, id };
      expect(await codes(swap(vp, { ...anonymous, credentialSubject }))).toEqual(["MALFORMED"]);
    }
  });

  // None of these can be told apart from what was signed, and none is the wrong spelling.
  it("may be reordered or respelled, as the README says, and keeps equal nested objects", async () => {
    const line = { price: 5 };
    const vc = await issued("urn:uuid:vc-order", "Bob", {
      credentialSubject: {
        id: HOLDER,
        type: ["A", "B"],
        limit: 5,
        [NAME]: ["a", "b"],
        lines: [line, line],
      },
    });
    const vp = await present(vc);
    expect(await codes(wire(vp))).toEqual([]);
    const { limit, ...rest } = vc.credentialSubject as Record<string, unknown>;
    const typed = { "@value": "5", "@type": `${XSD}integer` };
    for (const credentialSubject of [
      { ...rest, limit, [NAME]: ["b", "a"] },
      { ...rest, [`${LEGACY_SVC_NS}limit`]: limit },
      { ...rest, limit: typed },
    ])
      expect(await codes(swap(vp, { ...vc, credentialSubject }))).toEqual([]);
    const three = { ...rest, limit, lines: [line, line, line] };
    expect(await codes(swap(vp, { ...vc, credentialSubject: three }))).toContain(
      "INVALID_SIGNATURE",
    );
  });

  it("is refused by verifyCredential on its own too, as the README says", async () => {
    const added = { ...credential, evidence: "none" };
    const check = { resolveKey: options.resolveKey, now: NOW };
    expect((await verifyCredential(added, check)).verified).toBe(false);
  });
});

// The credential's own members are claims about its id, so a subject with that id could carry them.
describe("a credential about itself", () => {
  const id = "urn:uuid:vc 1";
  const check = { now: NOW };
  const past = { "@value": "2026-02-01T00:00:00Z", "@type": `${XSD}dateTime` };
  const status = {
    type: "BitstringStatusListEntry",
    statusPurpose: "revocation",
    statusListIndex: "7",
    statusListCredential: "https://issuer.example/status/1",
  };
  const { type: _type, ...statusClaims } = status;
  const moved = { ...statusClaims, [RDF_TYPE]: STATUS_BITSTRING_ENTRY };
  const resolveStatus: VerifyPresentationOptions["resolveStatus"] = (vc) =>
    vc.credentialStatus ? { status: "revoked", reason: "x" } : { status: "absent" };
  const about = (extra: object, subject: object = {}) =>
    issued(id, "x", { credentialSubject: { id, [NAME]: "Itself", ...subject }, ...extra });

  it.each<[string, object, string, (vc: VerifiableCredential) => object[]]>([
    [
      "expiry",
      { validUntil: past["@value"] },
      "EXPIRED",
      (vc) => [{ ...vc.credentialSubject, [`${VC}validUntil`]: past }],
    ],
    [
      "status",
      { credentialStatus: status },
      "STATUS_REVOKED",
      (vc) => [{ ...vc.credentialSubject, [`${VC}credentialStatus`]: moved }],
    ],
  ])("cannot hide its %s in its subject", async (_name, extra, code, move) => {
    const vc = await about(extra);
    const opts = { ...options, ...check, resolveStatus };
    expect((await verifyCredential(vc, opts)).errors.map((e) => e.code)).toEqual([code]);
    const { validUntil: _until, credentialStatus: _status, ...rest } = vc;
    for (const self of [id, "urn:uuid:vc%201"]) {
      const [subject] = move(vc);
      const hidden = { ...rest, credentialSubject: { ...subject, id: self } };
      const result = await verifyCredential(hidden as VerifiableCredential, opts);
      expect(result.errors.map((e) => e.code)).toEqual(["MALFORMED"]);
      expect(result.errors[0]?.message).toContain("credential's own id");
      const vp = await sign({ presentation: { holder: HOLDER, verifiableCredential: [vc] } });
      expect(await codes({ ...vp, verifiableCredential: [hidden] }, { resolveStatus })).toEqual([
        "MALFORMED",
      ]);
      expect(() => credentialToJsonLd(hidden as VerifiableCredential)).toThrow(/own id/);
      await expect(
        issue({ credential: hidden as VerifiableCredential, key: issuer }),
      ).rejects.toThrow(/own id/);
    }
  });

  it("is otherwise accepted, and another subject may use the same claims", async () => {
    const vc = await about({});
    expect((await verifyCredential(vc, { ...options, ...check })).verified).toBe(true);
    const other = await about({}, { id: "urn:uuid:other", [`${VC}validUntil`]: past });
    expect((await verifyCredential(other, { ...options, ...check })).verified).toBe(true);
    expect(credentialToJsonLd(vc)).toHaveProperty("credentialSubject.id", id);
  });
});

describe("signPresentation refuses misuse", () => {
  it.each<[string, Record<string, unknown>, RegExp]>([
    ["no challenge", { challenge: undefined }, /challenge/],
    ["an empty challenge", { challenge: "" }, /challenge/],
    ["no domain", { domain: undefined }, /domain/],
    ["an empty domain", { domain: "" }, /domain/],
    ["a list of domains", { domain: [DOMAIN] }, /domain/],
    ["no holder", { presentation: { verifiableCredential: [] } }, /holder/],
    [
      "no credentials",
      { presentation: { holder: HOLDER, verifiableCredential: [] } },
      /credential/,
    ],
  ])("%s", async (_case, overrides, message) => {
    await expect(sign(overrides)).rejects.toThrow(message);
  });

  it("an already signed presentation", async () => {
    await expect(sign({ presentation })).rejects.toThrow(/proof/);
  });

  it("a suite that leaves the challenge, domain or purpose out of its proof", async () => {
    const inner = new DataIntegritySuite();
    const suite = (change: Partial<DataIntegrityProof>): ProofSuite => ({
      cryptosuite: inner.cryptosuite,
      sign: async (quads, signOptions) => ({
        ...(await inner.sign(quads, signOptions)),
        ...change,
      }),
      verify: inner.verify.bind(inner),
    });
    await expect(sign({ suite: suite({}) })).resolves.toBeDefined();
    for (const change of [
      { challenge: undefined },
      { domain: "https://other.example" },
      { proofPurpose: "assertionMethod" },
    ])
      await expect(sign({ suite: suite(change) })).rejects.toThrow(/did not bind/);
  });
});

describe("credential proofs", () => {
  it("stay byte-identical, and now sign a challenge or domain that they carry", async () => {
    expect(credential.proof).not.toHaveProperty("challenge");
    expect(credential.proof).not.toHaveProperty("domain");
    const check = { resolveKey: options.resolveKey, now: NOW };
    expect((await verifyCredential(credential, check)).verified).toBe(true);
    // An unsigned challenge added later used to be ignored.
    const added = { ...credential, proof: { ...credential.proof, challenge: CHALLENGE } };
    expect((await verifyCredential(added as VerifiableCredential, check)).verified).toBe(false);
    const { proof: _proof, ...claims } = credential;
    const proof = await new DataIntegritySuite().sign(credentialToRdf(claims), {
      key: issuer,
      proofPurpose: "assertionMethod",
      created: NOW,
      domain: DOMAIN,
    });
    expect((await verifyCredential({ ...claims, proof }, check)).verified).toBe(true);
  });
});
