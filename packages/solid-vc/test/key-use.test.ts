// AUTHORED-BY Claude Opus 5.6
//
// A key counts only while its owner lets it be used, for the purpose the owner lists it
// under, and only for an issuer it belongs to.

import { beforeAll, describe, expect, it } from "vitest";
import {
  createWebIdKeyResolver,
  generateKeyPairForSuite,
  issue,
  type KeyPair,
  publishVerificationMethod,
  resolveWebIdKey,
  type VerifyCredentialOptions,
  verifyCredential,
} from "../src/index.js";

const WEBID = "https://issuer.example/card#me";
const KEY = "https://issuer.example/card#key-1";
const SEC = "https://w3id.org/security#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const NOW = new Date("2026-06-01T00:00:00Z");
let key: KeyPair;
let published: string;

beforeAll(async () => {
  key = await generateKeyPairForSuite(KEY, "Ed25519");
  published = (await publishVerificationMethod({ controller: WEBID, key })).turtle;
});

const serve =
  (documents: Record<string, string>): typeof globalThis.fetch =>
  async (input) => {
    const body = documents[String(input)];
    return new Response(body ?? "", {
      status: body === undefined ? 404 : 200,
      headers: { "content-type": "text/turtle" },
    });
  };
const profile = (extra = "", base = published) =>
  serve({ "https://issuer.example/card": `${base}\n${extra}` });
const at = (property: string, ...values: string[]) =>
  `<${KEY}> <${SEC}${property}> ${values.join(", ")} .`;
const dateTime = (value: string) => `"${value}"^^<${XSD}dateTime>`;

/** What all three ways to ask about the key say; they must agree. */
async function usable(
  fetch: typeof globalThis.fetch,
  now: Date | undefined = NOW,
  proofPurpose?: string,
): Promise<boolean> {
  const options = { fetch, ...(now !== undefined && { now }) };
  const resolver = createWebIdKeyResolver(options);
  const answers = [
    (await resolver.resolveKey(KEY, proofPurpose)) !== undefined,
    await resolver.isControlledBy(KEY, WEBID, proofPurpose),
    (await resolveWebIdKey(WEBID, KEY, {
      ...options,
      ...(proofPurpose !== undefined && { proofPurpose }),
    })) !== undefined,
  ];
  expect(new Set(answers).size).toBe(1);
  return answers[0] as boolean;
}

describe.each(["revoked", "expiration"])("a key with sec:%s", (property) => {
  it.each([
    ["in the past", [dateTime("2025-01-01T00:00:00Z")], false],
    ["now", [dateTime("2026-06-01T00:00:00Z")], false],
    ["now, in another offset", [dateTime("2026-06-01T02:00:00+02:00")], false],
    ["in the future", [dateTime("2027-01-01T00:00:00Z")], true],
    ["in the future, as a stamp", [`"2027-01-01T00:00:00Z"^^<${XSD}dateTimeStamp>`], true],
    ["repeated", [dateTime("2027-01-01T00:00:00Z"), dateTime("2028-01-01T00:00:00Z")], false],
    ["unreadable", [dateTime("next year")], false],
    ["empty", [dateTime("")], false],
    ["of another type", ['"2027-01-01T00:00:00Z"'], false],
    ["a date without a time", [`"2027-01-01"^^<${XSD}date>`], false],
    ["true", ["true"], false],
    ["an IRI", ["<https://issuer.example/later>"], false],
    ["a blank node", ["[]"], false],
  ])("%s", async (_name, values, expected) => {
    expect(await usable(profile(at(property, ...values)))).toBe(expected);
  });

  it("is judged at the time of the call unless told otherwise", async () => {
    const past = profile(at(property, dateTime("2020-01-01T00:00:00Z")));
    expect(await usable(past, undefined)).toBe(false);
    expect(await usable(past, new Date("2019-01-01T00:00:00Z"))).toBe(true);
    expect(await usable(past, new Date("nonsense"))).toBe(false);
    expect(await usable(profile(at(property, dateTime("2999-01-01T00:00:00Z"))), undefined)).toBe(
      true,
    );
  });

  it("does not affect another key", async () => {
    const other = at(property, dateTime("2020-01-01T00:00:00Z")).replace("#key-1", "#key-2");
    expect(await usable(profile(other))).toBe(true);
  });
});

describe("a key kept in a document of its own", () => {
  const Separate = "https://keys.example/k#1";
  const revoked = `<${Separate}> <${SEC}revoked> ${dateTime("2025-01-01T00:00:00Z")} .`;

  it("is ended by its own document or by its controller's", async () => {
    const separate = await generateKeyPairForSuite(Separate, "Ed25519");
    const { turtle } = await publishVerificationMethod({ controller: WEBID, key: separate });
    const answer = async (inProfile: string, inKey: string) => {
      const resolver = createWebIdKeyResolver({
        now: NOW,
        fetch: serve({
          "https://issuer.example/card": `<${WEBID}> <${SEC}assertionMethod> <${Separate}> .\n${inProfile}`,
          "https://keys.example/k": `${turtle}\n${inKey}`,
        }),
      });
      const controlled = await resolver.isControlledBy(Separate, WEBID);
      expect((await resolver.resolveKey(Separate)) !== undefined).toBe(controlled);
      return controlled;
    };
    expect(await answer("", "")).toBe(true);
    expect(await answer(revoked, "")).toBe(false);
    expect(await answer("", revoked)).toBe(false);
  });
});

describe("a key listed for one purpose", () => {
  const listedAs = (purpose: string) =>
    profile("", published.replaceAll("assertionMethod", purpose));

  it.each([
    "assertionMethod",
    "authentication",
    "capabilityInvocation",
    "capabilityDelegation",
  ])("%s, counts for that purpose alone", async (purpose) => {
    // Turtle may abbreviate; the replacement below must have found the listing.
    expect(published).toContain("assertionMethod");
    for (const asked of [
      "assertionMethod",
      "authentication",
      "capabilityInvocation",
      "capabilityDelegation",
    ]) {
      const expected = asked === purpose;
      expect(await usable(listedAs(purpose), NOW, asked), asked).toBe(expected);
      expect(await usable(listedAs(purpose), NOW, `${SEC}${asked}`), asked).toBe(expected);
    }
    expect(await usable(listedAs(purpose))).toBe(purpose === "assertionMethod");
  });

  it("does not count for a relationship that is not about signing", async () => {
    for (const purpose of ["keyAgreement", "verificationMethod", "https://other.example/p", ""]) {
      expect(await usable(profile(), NOW, purpose)).toBe(false);
    }
  });
});

describe("verifyCredential", () => {
  const credential = { issuer: WEBID, credentialSubject: { id: WEBID } };
  const codes = async (options: VerifyCredentialOptions, proofPurpose?: string) => {
    const vc = await issue({
      credential,
      key,
      ...(proofPurpose !== undefined && { options: { proofPurpose } }),
    });
    return (await verifyCredential(vc, options)).errors.map((e) => e.code);
  };

  it("refuses a signature by a key its owner has ended", async () => {
    expect(await codes(createWebIdKeyResolver({ fetch: profile() }))).toEqual([]);
    const ended = profile(at("revoked", dateTime("2025-01-01T00:00:00Z")));
    expect(await codes(createWebIdKeyResolver({ fetch: ended }))).toEqual([
      "ISSUER_MISMATCH",
      "INVALID_SIGNATURE",
    ]);
  });

  it("asks both seams about the purpose it expects", async () => {
    const assertionOnly = createWebIdKeyResolver({ fetch: profile() });
    const expectedProofPurpose = "authentication";
    expect(await codes({ ...assertionOnly, expectedProofPurpose }, "authentication")).toEqual([
      "ISSUER_MISMATCH",
      "INVALID_SIGNATURE",
    ]);
    const fetch = profile(`<${WEBID}> <${SEC}authentication> <${KEY}> .`);
    const listed = createWebIdKeyResolver({ fetch });
    expect(await codes({ ...listed, expectedProofPurpose }, "authentication")).toEqual([]);
  });

  it("compares the whole purpose, not the part after its #", async () => {
    const options = { resolveKey: () => key.publicKey, isControlledBy: () => true };
    const foreign = "https://other.example/ns#assertionMethod";
    expect(await codes(options, foreign)).toEqual(["PROOF_PURPOSE_MISMATCH"]);
    expect(await codes({ ...options, expectedProofPurpose: foreign })).toEqual([
      "PROOF_PURPOSE_MISMATCH",
    ]);
    expect(await codes({ ...options, expectedProofPurpose: foreign }, foreign)).toEqual([]);
    expect(await codes(options, `${SEC}assertionMethod`)).toEqual([]);
    expect(await codes({ ...options, expectedProofPurpose: `${SEC}assertionMethod` })).toEqual([]);
  });

  it.each([
    ["https://pods.example", "https://pods.example/mallory/card#key", false],
    ["https://pods.example/alice", "https://pods.example/alice/key", false],
    ["https://pods.example/alice", "https://pods.example/alice2#key", false],
    ["https://pods.example/alice", "https://pods.example/alice#key", true],
    ["https://pods.example/alice#me", "https://pods.example/alice#me", true],
    ["https://pods.example/alice#me", "https://pods.example/alice#me#key", true],
    ["https://pods.example/alice#me", "https://pods.example/alice#key", false],
  ])("without isControlledBy, lets %s sign with %s: %s", async (issuer, method, expected) => {
    const signer = await generateKeyPairForSuite(method, "Ed25519");
    const vc = await issue({ credential: { ...credential, issuer }, key: signer });
    const result = await verifyCredential(vc, { resolveKey: () => signer.publicKey });
    expect(result.errors.map((e) => e.code)).toEqual(expected ? [] : ["ISSUER_MISMATCH"]);
  });
});
