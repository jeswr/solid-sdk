// AUTHORED-BY Claude Opus 5.6
//
// Everything a verified credential says is under its signature. The proof covers the RDF a
// credential lowers to, so a member that lowering leaves out must not survive verification,
// and issuing must not return one.

import { beforeAll, describe, expect, it } from "vitest";
import {
  bitstringStatusListEntry,
  type Credential,
  countersign,
  credentialToJsonLd,
  DataIntegritySuite,
  issue,
  issueAgentAuthorization,
  type KeyPair,
  SuiteRegistry,
  type VerifiableCredential,
  type VerifyCredentialOptions,
  verifyCredential,
} from "../src/index.js";
import { AGENT, ISSUER, issuerKey, keyResolver } from "./helpers.js";

type Json = Record<string, unknown>;

const LIST = "https://alice.example/status/1";
const POLICY = "https://alice.example/policy";
let key: KeyPair;
let options: VerifyCredentialOptions;
let signed: VerifiableCredential;

async function sign(extra: Json = {}): Promise<VerifiableCredential> {
  const credential = {
    id: "https://alice.example/credentials/1",
    issuer: ISSUER,
    type: ["https://vocab.example/Diploma"],
    validFrom: "2026-01-01T00:00:00Z",
    credentialSubject: {
      id: AGENT,
      "https://schema.org/name": "Bob",
      address: { city: "Oxford", tags: ["a", "b"] },
    },
    relatedResource: [{ id: POLICY, digestMultibase: "zQm", mediaType: "text/turtle" }],
    ...extra,
  };
  return issue({ credential: credential as unknown as Credential, key });
}

const verify = (vc: unknown, extra: Partial<VerifyCredentialOptions> = {}) =>
  verifyCredential(vc as VerifiableCredential, { ...options, ...extra });
const codes = async (vc: unknown) => (await verify(vc)).errors.map((error) => error.code);

beforeAll(async () => {
  key = await issuerKey();
  options = { resolveKey: keyResolver(key), allowUncheckedStatus: true };
  signed = await sign({
    credentialStatus: { ...entry("1"), id: "https://alice.example/entries/1" },
  });
});

function entry(statusListIndex: string, statusListCredential = LIST) {
  return bitstringStatusListEntry({
    statusPurpose: "revocation",
    statusListIndex: Number(statusListIndex),
    statusListCredential,
  });
}

/** The signed credential with one part of it changed. */
function changed(edit: (vc: Json) => void): Json {
  const copy = structuredClone(signed) as unknown as Json;
  edit(copy);
  return copy;
}

const subject = (vc: Json) => vc.credentialSubject as Json;
const proof = (vc: Json) => vc.proof as Json;
const status = (vc: Json) => vc.credentialStatus as Json;
const related = (vc: Json) => (vc.relatedResource as Json[])[0] as Json;

describe("verifyCredential refuses what the signature does not cover", () => {
  const cases: [string, (vc: Json) => void][] = [
    ["an unknown credential member", (vc) => Object.assign(vc, { evidence: "text" })],
    ["a data-model 1.1 end date", (vc) => Object.assign(vc, { expirationDate: "2099-01-01" })],
    ["a credential member that is null", (vc) => Object.assign(vc, { name: null })],
    ["a null claim", (vc) => Object.assign(subject(vc), { honours: null })],
    ["an empty-list claim", (vc) => Object.assign(subject(vc), { "PhD, first class": [] })],
    ["a list claim of nothing", (vc) => Object.assign(subject(vc), { honours: [[], [null]] })],
    ["a null inside a list claim", (vc) => Object.assign(subject(vc), { l: ["x", null] })],
    ["a nested null claim", (vc) => Object.assign(subject(vc).address as Json, { zip: null })],
    ["a nested empty list", (vc) => Object.assign(subject(vc).address as Json, { zip: [] })],
    ["an empty subject type list", (vc) => Object.assign(subject(vc), { type: [] })],
    ["a type that is no IRI", (vc) => (vc.type as string[]).push("https://a.example:99999/P")],
    ["a blank type", (vc) => (vc.type as string[]).push(" ")],
    ["a type that is no string", (vc) => (vc.type as unknown[]).push(5)],
    ["a type that is no list", (vc) => Object.assign(vc, { type: "https://vocab.example/D" })],
    ["a null type", (vc) => Object.assign(vc, { type: null })],
    ["an unknown proof member", (vc) => Object.assign(proof(vc), { nonce: "x" })],
    ["a proof expiry", (vc) => Object.assign(proof(vc), { expires: "2099-01-01T00:00:00Z" })],
    ["a proof id", (vc) => Object.assign(proof(vc), { id: "https://alice.example/p" })],
    ["an unknown status member", (vc) => Object.assign(status(vc), { statusMessage: "fine" })],
    ["a status that is null", (vc) => Object.assign(vc, { credentialStatus: null })],
    ["an unknown related-resource member", (vc) => Object.assign(related(vc), { digestSRI: "x" })],
    ["a media type that is no string", (vc) => Object.assign(related(vc), { mediaType: ["a"] })],
    ["a credential id that is no string", (vc) => Object.assign(vc, { id: [vc.id] })],
    ["a blank credential id", (vc) => Object.assign(vc, { id: " " })],
    [
      "a subject beside null",
      (vc) => Object.assign(vc, { credentialSubject: [subject(vc), null] }),
    ],
    ["no subject at all", (vc) => Object.assign(vc, { credentialSubject: [] })],
    ["a null subject", (vc) => Object.assign(vc, { credentialSubject: null })],
    ["a text subject", (vc) => Object.assign(vc, { credentialSubject: "Bob" })],
  ];

  it("verifies the credential the cases start from", async () => {
    expect(await verify(changed(() => {}))).toEqual({ verified: true, errors: [], issuer: ISSUER });
  });

  it.each(cases)("%s", async (_name, edit) => {
    expect(await codes(changed(edit))).toEqual(["MALFORMED"]);
  });

  it.each([["relatedResource"], ["credentialStatus"]])("an empty %s list", async (member) => {
    const { [member]: _, ...claims } = signed as unknown as Json;
    const { proof: _proof, ...unsigned } = claims;
    const vc = await issue({ credential: unsigned as unknown as Credential, key });
    expect((await verify(vc)).verified).toBe(true);
    expect(await codes({ ...vc, [member]: [] })).toEqual(["MALFORMED"]);
  });

  it.each([
    ["a list", ["https://mallory.example/#me"]],
    ["a number", 7],
    ["an empty string", ""],
    ["a space", " "],
    ["null", null],
  ])("an id on an anonymous subject that is %s", async (_name, id) => {
    const vc = await sign({ credentialSubject: { "https://schema.org/name": "Bob" } });
    expect((await verify(vc)).verified).toBe(true);
    const named = { ...vc, credentialSubject: { ...vc.credentialSubject, id } };
    expect(await codes(named)).toEqual(["MALFORMED"]);
  });

  it("two status entries or related resources under one id", async () => {
    const id = "https://alice.example/entries/1";
    const two = [
      { ...entry("1"), id },
      { ...entry("2", "https://alice.example/status/2"), id },
    ];
    expect(await codes({ ...signed, credentialStatus: two })).toEqual(["MALFORMED"]);
    await expect(sign({ credentialStatus: two })).rejects.toThrow("repeats an id");
    const resources = [
      { id: POLICY, digestMultibase: "zA" },
      { id: POLICY, digestMultibase: "zB" },
    ];
    expect(await codes({ ...signed, relatedResource: resources })).toEqual(["MALFORMED"]);
    await expect(sign({ relatedResource: resources })).rejects.toThrow("repeats an id");
  });

  it("every proof of a set, not only the first", async () => {
    const both = await countersign(signed, key);
    expect((await verify(both)).verified).toBe(true);
    const [first, second] = both.proof as unknown as Json[];
    const extra = { ...both, proof: [first, { ...second, nonce: "x" }] };
    expect(await codes(extra)).toEqual(["MALFORMED"]);
  });

  it.each([
    { challenge: "nonce" },
    { domain: "https://rp.example" },
  ])("covers a proof's challenge and domain, so adding %j breaks it", async (extra) => {
    expect(await codes(changed((vc) => Object.assign(proof(vc), extra)))).toEqual([
      "INVALID_SIGNATURE",
    ]);
  });

  it("still reports a signed claim that was changed as an invalid signature", async () => {
    expect(await codes(changed((vc) => Object.assign(subject(vc), { extra: "x" })))).toEqual([
      "INVALID_SIGNATURE",
    ]);
  });
});

describe("verifyCredential keeps accepting genuine credentials", () => {
  it("with contexts, absent optional members and a JSON round trip", async () => {
    const minimal = await issue({
      credential: { issuer: ISSUER, credentialSubject: { id: AGENT } },
      key,
    });
    const contexts = ["https://www.w3.org/ns/credentials/v2", { schema: "https://schema.org/" }];
    for (const vc of [
      minimal,
      signed,
      JSON.parse(JSON.stringify(signed)),
      { "@context": contexts, ...signed },
      { ...signed, proof: { "@context": contexts, ...signed.proof } },
      { ...credentialToJsonLd(signed), proof: signed.proof },
      { ...signed, evidence: undefined, proof: { ...signed.proof, expires: undefined } },
    ]) {
      expect(await verify(vc)).toMatchObject({ verified: true, errors: [] });
    }
  });

  it("with extra absolute-IRI terms, nested objects and falsy values among the claims", async () => {
    const vc = await sign({
      type: ["AgentAuthorizationCredential", "urn:example:Type", "BareName"],
      credentialSubject: [
        { type: "https://vocab.example/Person", ok: false, count: 0, note: "", empty: {} },
        { "https://vocab.example/loan": { amount: 1.5, parties: [{ name: "A" }, { name: "B" }] } },
      ],
    });
    expect((await verify(JSON.parse(JSON.stringify(vc)))).verified).toBe(true);
  });

  it("with several status entries, named or not", async () => {
    const credentialStatus = [
      entry("1"),
      entry("2"),
      { ...entry("3"), id: "https://alice.example/e/3" },
      { ...entry("4"), id: "https://alice.example/e/4" },
    ];
    expect((await verify(await sign({ credentialStatus }))).verified).toBe(true);
  });

  it("signed by a suite that covers more proof members than the bundled ones", async () => {
    const base = new DataIntegritySuite();
    const suite = {
      cryptosuite: base.cryptosuite,
      sign: base.sign.bind(base),
      verify: base.verify.bind(base),
    };
    const vc = { ...signed, proof: { ...signed.proof, commitment: "c" } };
    const withSuite = (signedMembers?: string[]) =>
      verify(vc, {
        registry: new SuiteRegistry().register({
          ...suite,
          ...(signedMembers && { signedMembers }),
        }),
      });
    expect((await withSuite()).errors.map((e) => e.code)).toEqual(["MALFORMED"]);
    expect((await withSuite(["other"])).errors.map((e) => e.code)).toEqual(["MALFORMED"]);
    expect((await withSuite(["commitment"])).verified).toBe(true);
  });
});

describe("issue returns only what it signed", () => {
  it("leaves out null and empty lists, at any depth", async () => {
    const vc = await sign({
      relatedResource: [],
      credentialStatus: [],
      evidence: undefined,
      credentialSubject: {
        id: AGENT,
        none: null,
        empty: [],
        deep: [[], [null]],
        mixed: ["x", null, []],
        nested: { keep: 1, none: null, list: [null] },
      },
    });
    expect(vc.credentialSubject).toEqual({ id: AGENT, mixed: ["x"], nested: { keep: 1 } });
    expect(vc).not.toHaveProperty("relatedResource");
    expect(vc).not.toHaveProperty("credentialStatus");
    expect((await verify(vc)).verified).toBe(true);
  });

  it.each([
    ["an unknown member", { evidence: "text" }],
    ["a type that is no IRI", { type: ["https://a.example:99999/P"] }],
    ["a type that is no list", { type: "Diploma" }],
    ["an unknown status member", { credentialStatus: { ...entryLiteral(), note: "x" } }],
    ["no subject", { credentialSubject: [] }],
  ])("refuses %s", async (_name, extra) => {
    await expect(sign(extra)).rejects.toThrow("refusing to issue");
  });

  it("re-issues a credential read from JSON-LD, contexts and old proof included", async () => {
    const vc = await issue({
      credential: { "@context": ["https://www.w3.org/ns/credentials/v2"], ...signed } as Credential,
      key,
    });
    expect((await verify(vc)).verified).toBe(true);
  });

  it("does not countersign a member no signature covers", async () => {
    await expect(
      countersign({ ...signed, evidence: "text" } as VerifiableCredential, key),
    ).rejects.toThrow("refusing to countersign");
  });
});

function entryLiteral() {
  return {
    type: "BitstringStatusListEntry",
    statusPurpose: "revocation",
    statusListIndex: "1",
    statusListCredential: LIST,
  };
}

describe("verifyCredential never throws", () => {
  it.each([
    ["null", null],
    ["text", "signature"],
    ["a list of null", [null]],
    ["a nested list", [[]]],
    ["an empty object", {}],
  ])("on a proof that is %s", async (_name, value) => {
    expect(await codes({ ...signed, proof: value })).toEqual(["MALFORMED"]);
  });

  it.each([
    ["type"],
    ["cryptosuite"],
    ["verificationMethod"],
    ["proofPurpose"],
    ["proofValue"],
  ])("on a proof whose %s is missing or not text", async (member) => {
    for (const value of [undefined, null, 5, "", {}, ["x"]]) {
      expect(await codes({ ...signed, proof: { ...signed.proof, [member]: value } })).toEqual([
        "MALFORMED",
      ]);
    }
  });

  it("on a proof whose creation time is not text", async () => {
    for (const created of [null, 5, ""]) {
      expect(await codes({ ...signed, proof: { ...signed.proof, created } })).toEqual([
        "MALFORMED",
      ]);
    }
  });

  it("on claims nested too deep to read", async () => {
    let deep: unknown = "x";
    for (let i = 0; i < 100_000; i++) deep = { a: deep };
    expect(await codes({ ...signed, credentialSubject: { id: AGENT, deep } })).toEqual([
      "MALFORMED",
    ]);
  });

  it("keeps its own code for a credential without a proof", async () => {
    const { proof: _proof, ...unsigned } = signed;
    expect(await codes(unsigned)).toEqual(["NO_PROOF"]);
    expect(await codes({ ...unsigned, proof: [] })).toEqual(["NO_PROOF"]);
  });
});

describe("a status entry nobody checked", () => {
  const strict = () => ({ resolveKey: options.resolveKey });

  it("does not verify unless the caller says it is checked elsewhere", async () => {
    const vc = await verifyCredential(signed, strict());
    expect(vc.verified).toBe(false);
    expect(vc.errors.map((e) => e.code)).toEqual(["STATUS_UNREACHABLE"]);
    expect(
      (await verifyCredential(signed, { ...strict(), allowUncheckedStatus: true })).verified,
    ).toBe(true);
    expect(
      (await verifyCredential(signed, { ...strict(), allowUncheckedStatus: false })).verified,
    ).toBe(false);
  });

  it("verifies when the resolver finds it valid, and the opt-out never overrides a resolver", async () => {
    const withStatus = (state: "valid" | "revoked" | "unreachable") =>
      verifyCredential(signed, {
        ...strict(),
        allowUncheckedStatus: true,
        resolveStatus: () => ({ status: state, reason: "test" }),
      });
    expect((await withStatus("valid")).verified).toBe(true);
    expect((await withStatus("revoked")).errors.map((e) => e.code)).toEqual(["STATUS_REVOKED"]);
    expect((await withStatus("unreachable")).errors.map((e) => e.code)).toEqual([
      "STATUS_UNREACHABLE",
    ]);
  });

  it("does not concern a credential that names no list", async () => {
    expect((await verifyCredential(await sign(), strict())).verified).toBe(true);
  });
});

describe("validity bounds that cannot be read", () => {
  const unreadable = [
    "31/12/2020",
    "2020-01-01",
    "2020-13-01T00:00:00Z",
    "2020-02-30T00:00:00Z",
    "2020-01-01T25:00:00Z",
    "2020-01-01T00:00:00+0000Z",
    "2020-01-01T00:00:00+15:00",
    "2020-01-01 00:00:00Z",
    " 2020-01-01T00:00:00Z",
    "",
    "never",
  ];

  /** A credential signed with the bound as it stands, as an issuer without the check would. */
  async function signedWith(bound: Json): Promise<VerifiableCredential> {
    const { credentialToRdf } = await import("../src/index.js");
    const credential = {
      id: "https://alice.example/credentials/2",
      issuer: ISSUER,
      credentialSubject: { id: AGENT },
      ...bound,
    } as unknown as Credential;
    const proof = await new DataIntegritySuite().sign(credentialToRdf(credential), {
      key,
      proofPurpose: "assertionMethod",
      created: new Date(),
    });
    return { ...credential, proof };
  }

  it.each(unreadable)("neither verify nor issue: %j", async (value) => {
    for (const bound of ["validFrom", "validUntil"]) {
      expect(await codes(await signedWith({ [bound]: value }))).toEqual(["MALFORMED"]);
      await expect(sign({ [bound]: value })).rejects.toThrow("is not an xsd:dateTime");
    }
  });

  it("are refused when they are not text", async () => {
    for (const value of [null, 1767225600000, ["2020-01-01T00:00:00Z"]]) {
      expect(await codes({ ...signed, validUntil: value })).toEqual(["MALFORMED"]);
    }
  });

  it.each([
    "2099-12-31T23:59:59Z",
    "2099-12-31T23:59:59.123Z",
    "2099-12-31T23:59:59.123456Z",
    "2099-12-31T23:59:59+05:30",
    "2099-12-31T23:59:59-14:00",
    "2099-12-31T23:59:59",
    "2096-02-29T00:00:00Z",
  ])("leave the forms issuers use alone: %s", async (validUntil) => {
    const vc = await sign({ validUntil });
    expect((await verify(vc)).verified).toBe(true);
    const after = await verify(vc, { now: new Date("2100-06-01T00:00:00Z") });
    expect(after.errors.map((e) => e.code)).toEqual(["EXPIRED"]);
  });

  it("nor does a time to check against that is no date", async () => {
    const vc = await sign({ validUntil: "2026-02-01T00:00:00Z" });
    const at = async (now: Date) => (await verify(vc, { now })).errors.map((e) => e.code);
    expect(await at(new Date("nonsense"))).toEqual(["MALFORMED"]);
    expect(await at(new Date("2026-01-15T00:00:00Z"))).toEqual([]);
    expect(await at(new Date("2025-01-15T00:00:00Z"))).toEqual(["NOT_YET_VALID"]);
  });
});

describe("a presented policy with relative references", () => {
  const PolicyUrl = "https://pod.example/m/policy.ttl";
  const policy = (target: string) =>
    `@prefix o: <http://www.w3.org/ns/odrl/2/>.
<${PolicyUrl}> a o:Set ; o:prohibition [ o:action o:read ; o:target <${target}> ].`;

  it("matches its digest only in the fragment form it was signed in", async () => {
    const { verifyRelatedResources } = await import("../src/index.js");
    const vc = await issueAgentAuthorization(
      {
        principal: ISSUER,
        agent: AGENT,
        action: "http://www.w3.org/ns/odrl/2/read",
        policy: PolicyUrl,
        policyContent: policy("#x"),
      },
      key,
    );
    const both = async (content: string) => {
      const presentedResources = { [PolicyUrl]: { content } };
      const alone = await verifyRelatedResources(vc, presentedResources);
      const whole = await verify(vc, { presentedResources });
      expect(whole).toEqual(alone);
      return whole.errors.map((e) => e.code);
    };
    expect(await both(policy("#x"))).toEqual([]);
    expect(await both(`# the same graph\n${policy("#x")}`)).toEqual([]);
    for (const target of [".#x", "./x", "?#x", "../m/policy.ttl#x", "x", "/x", "", "#y"]) {
      expect(await both(policy(target)), target).toEqual(["RELATED_RESOURCE_MISMATCH"]);
    }
  });
});
