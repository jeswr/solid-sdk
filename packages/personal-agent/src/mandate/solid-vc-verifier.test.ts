// AUTHORED-BY Claude Opus 5.6
import { policyToTurtle } from "@jeswr/solid-odrl";
import {
  generateKeyPairForSuite,
  issueAgentAuthorization,
  type KeyPair,
  SVC,
  type VerifiableCredential,
} from "@jeswr/solid-vc";
import { beforeAll, describe, expect, it } from "vitest";
import { defaultAutonomyPolicy } from "./default-mandate.js";
import { createSolidVcMandateVerifier } from "./solid-vc-verifier.js";

const owner = "https://owner.example/profile#me";
const agent = "https://owner.example/agent#it";
const base = "https://owner.example/mandate/";
const mandateUrl = `${base}mandate.jsonld`;
const policyUrl = `${base}policy.ttl`;
const legacy = "https://w3id.org/jeswr/solid-vc#policy";

let key: KeyPair;
let policy: string;
let vc: VerifiableCredential;
beforeAll(async () => {
  key = await generateKeyPairForSuite("https://owner.example/profile#key");
  policy = await policyToTurtle(
    defaultAutonomyPolicy({ ownerWebId: owner, agentWebId: agent, policyId: policyUrl }),
  );
  vc = await issueAgentAuthorization(
    {
      principal: owner,
      agent,
      action: "https://www.w3.org/ns/odrl/2/distribute",
      policy: policyUrl,
      policyContent: policy,
    },
    key,
  );
});

function load(credential: unknown, options: { policyUrl?: string } = {}) {
  const fetched: string[] = [];
  const documents: Record<string, [string, string]> = {
    [mandateUrl]: [JSON.stringify(credential), "application/ld+json"],
    [policyUrl]: [policy, "text/turtle"],
  };
  const verifier = createSolidVcMandateVerifier({
    readFetch: (async (input: string | URL | Request) => {
      const url = String(input);
      fetched.push(url);
      const found = documents[url];
      return found
        ? new Response(found[0], { headers: { "content-type": found[1] } })
        : new Response(null, { status: 404 });
    }) as typeof fetch,
    mandateUrl,
    ownerWebId: owner,
    resolveKey: async () => key.publicKey,
    isControlledBy: () => true,
    ...options,
  });
  return verifier.load().then((mandate) => ({ mandate, fetched }));
}
/** The signed credential with its subject's policy rewritten, as a tampering host could. */
const withPolicy = (values: Record<string, unknown>) => {
  const { [legacy]: _signed, ...subject } = vc.credentialSubject as Record<string, unknown>;
  return { ...vc, credentialSubject: { ...subject, ...values } };
};

describe("the policy a signed mandate names", () => {
  // Our own issuer writes the expanded key. The verifier read only the compact one, so every
  // mandate it was given without a separate policy URL was refused.
  it("is read from a mandate issued by @jeswr/solid-vc", async () => {
    expect(Object.keys(vc.credentialSubject as object)).toContain(legacy);
    const { mandate, fetched } = await load(vc);
    expect(fetched).toEqual([mandateUrl, policyUrl]);
    expect(mandate?.issuer).toBe(owner);
    expect(mandate?.policy.permissions).toHaveLength(1);
  });

  it("is read from the compact term", async () => {
    expect((await load(withPolicy({ policy: policyUrl }))).mandate).toBeDefined();
  });

  it.each([
    ["a node object", { "@id": policyUrl }],
    ["a compacted node object in a list", [{ id: policyUrl }]],
  ])("is looked up from %s, where the signature decides", async (_name, value) => {
    const { mandate, fetched } = await load(withPolicy({ [legacy]: value }));
    expect(fetched).toEqual([mandateUrl, policyUrl]);
    // The owner signed the other form, so this rewritten document does not verify.
    expect(mandate).toBeUndefined();
  });

  it("is looked up under the canonical namespace, where the signature decides", async () => {
    const { mandate, fetched } = await load(withPolicy({ [`${SVC}policy`]: policyUrl }));
    expect(fetched).toEqual([mandateUrl, policyUrl]);
    // The signed document used the other name, so this rewritten one does not verify.
    expect(mandate).toBeUndefined();
  });

  it.each([
    ["absent", {}],
    ["empty", { [legacy]: "" }],
    ["not an IRI", { [legacy]: 7 }],
    ["two different policies", { [legacy]: [policyUrl, `${base}other.ttl`] }],
    ["different under its two names", { [legacy]: policyUrl, policy: `${base}other.ttl` }],
    ["outside the mandate's container", { [legacy]: "https://evil.example/policy.ttl" }],
    ["a URL with credentials", { [legacy]: "https://u:p@owner.example/mandate/policy.ttl" }],
  ])("refuses the mandate without fetching a policy when it is %s", async (_name, value) => {
    const { mandate, fetched } = await load(withPolicy(value));
    expect(mandate).toBeUndefined();
    expect(fetched).toEqual([mandateUrl]);
  });
});
