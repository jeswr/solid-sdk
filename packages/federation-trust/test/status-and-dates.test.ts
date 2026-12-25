// AUTHORED-BY Claude Opus 5.6
//
// A membership or delegation that names a status list counts only once the list was checked,
// and one whose dates cannot be read never counts.

import {
  bitstringStatusListEntry,
  type Credential,
  type CredentialStatusCheck,
  credentialToRdf,
  DataIntegritySuite,
  issue,
  type VerifiableCredential,
} from "@jeswr/solid-vc";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildMembershipCredential,
  generateKeyPairForSuite,
  issueDelegation,
  issueMembershipCredential,
  type KeyPair,
  type TrustAnchor,
  type VerifyMembershipOptions,
  verifyMembershipCredential,
} from "../src/index.js";

const ROOT = "https://root.example/card#me";
const SUB = "https://regional.example/card#me";
const FEDERATION = "https://root.example/federation";
const APP = "https://music.example/clientid.jsonld";
const credentialStatus = bitstringStatusListEntry({
  statusPurpose: "revocation",
  statusListIndex: 3,
  statusListCredential: "https://root.example/status",
});

let rootKey: KeyPair;
let subKey: KeyPair;
let anchor: TrustAnchor;

beforeAll(async () => {
  rootKey = await generateKeyPairForSuite(ROOT, "Ed25519");
  subKey = await generateKeyPairForSuite(SUB, "Ed25519");
  anchor = { authority: ROOT, publicKey: rootKey.publicKey };
});

const claim = (assertedBy = ROOT) =>
  ({ federation: FEDERATION, app: APP, status: "Active", assertedBy }) as const;

const verify = async (
  vc: VerifiableCredential,
  options: Partial<VerifyMembershipOptions> = {},
): Promise<string[]> => {
  const result = await verifyMembershipCredential(vc, { trustAnchors: [anchor], ...options });
  expect(result.verified).toBe(result.errors.length === 0);
  return result.errors.map((error) => error.code);
};

describe("a membership that names a status list", () => {
  const withEntry = () =>
    issue({
      credential: {
        ...buildMembershipCredential({ claim: claim(), key: rootKey }),
        credentialStatus,
      },
      key: rootKey,
    });

  it("does not verify when nobody checked the list", async () => {
    expect(await verify(await withEntry())).toEqual(["STATUS_UNREACHABLE"]);
  });

  it.each<[CredentialStatusCheck, string[]]>([
    [{ status: "valid" }, []],
    [{ status: "revoked", reason: "bit set" }, ["STATUS_REVOKED"]],
    [{ status: "suspended", reason: "bit set" }, ["STATUS_SUSPENDED"]],
    [{ status: "unreachable", reason: "offline" }, ["STATUS_UNREACHABLE"]],
  ])("follows the resolver: %j", async (check, expected) => {
    expect(await verify(await withEntry(), { resolveStatus: () => check })).toEqual(expected);
  });

  it("does not verify when the resolver fails", async () => {
    const resolveStatus = () => Promise.reject(new Error("offline"));
    expect(await verify(await withEntry(), { resolveStatus })).toEqual(["STATUS_UNREACHABLE"]);
  });

  it("does not change a membership that names none", async () => {
    const vc = await issueMembershipCredential({ claim: claim(), key: rootKey });
    expect(await verify(vc)).toEqual([]);
    expect(await verify(vc, { resolveStatus: () => ({ status: "absent" }) })).toEqual([]);
  });
});

describe("a delegation that names a status list", () => {
  it("breaks the chain unless the resolver finds it valid", async () => {
    const { proof: _proof, ...delegation } = await issueDelegation({
      delegator: ROOT,
      authority: SUB,
      delegateKey: subKey.publicKey,
      federation: FEDERATION,
      key: rootKey,
    });
    const link = await issue({
      credential: { ...delegation, credentialStatus } as Credential,
      key: rootKey,
    });
    const vc = await issueMembershipCredential({ claim: claim(SUB), key: subKey });
    const chain = [{ credential: link }];
    expect(await verify(vc, { chain })).toContain("BROKEN_CHAIN");
    const resolveStatus = vi.fn(
      (asked: VerifiableCredential): CredentialStatusCheck => ({
        status: asked.credentialStatus === undefined ? "absent" : "valid",
      }),
    );
    expect(await verify(vc, { chain, resolveStatus })).toEqual([]);
    expect(resolveStatus).toHaveBeenCalledTimes(2);
    const revoked = () => ({ status: "revoked", reason: "bit set" }) as const;
    expect(await verify(vc, { chain, resolveStatus: revoked })).toContain("BROKEN_CHAIN");
  });
});

describe("dates and members", () => {
  it.each([
    "31/12/2020",
    "2020-01-01T00:00:00+0000Z",
    "2020-13-01T00:00:00Z",
    "",
  ])("a membership valid until %j is refused, and is not issued", async (validUntil) => {
    const credential: Credential = {
      ...buildMembershipCredential({ claim: claim(), key: rootKey }),
      id: "https://root.example/m1",
      validUntil,
    };
    const proof = await new DataIntegritySuite().sign(credentialToRdf(credential), {
      key: rootKey,
      proofPurpose: "assertionMethod",
      created: new Date(),
    });
    expect(await verify({ ...credential, proof })).toEqual(["MALFORMED"]);
    await expect(
      issueMembershipCredential({ claim: { ...claim(), validUntil }, key: rootKey }),
    ).rejects.toThrow("xsd:dateTime");
  });

  it("a member the signature does not cover is refused", async () => {
    const vc = await issueMembershipCredential({ claim: claim(), key: rootKey });
    const extended = { ...vc, expirationDate: "2099-01-01T00:00:00Z" } as VerifiableCredential;
    expect(await verify(extended)).toEqual(["MALFORMED"]);
  });

  it("a key named under the authority's path still counts, because the key itself is pinned", async () => {
    const authority = "https://root.example/registry";
    const key = await generateKeyPairForSuite(`${authority}/keys/1`, "Ed25519");
    const vc = await issueMembershipCredential({ claim: claim(authority), key });
    const trustAnchors = [{ authority, publicKey: key.publicKey }];
    expect(await verify(vc, { trustAnchors })).toEqual([]);
    expect(
      await verify(vc, { trustAnchors: [{ authority, publicKey: subKey.publicKey }] }),
    ).toEqual(["INVALID_SIGNATURE"]);
  });
});
