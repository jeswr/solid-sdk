// AUTHORED-BY Claude Opus 5.6
//
// The signed mandate, from the credential in the pod to the decision: a mandate that states
// a limit the evaluator cannot read or decide never permits, and a credential that says more
// than was signed, or whose status nobody checked, is no mandate at all.

import {
  bitstringStatusListEntry,
  type Credential,
  generateKeyPairForSuite,
  issue,
  issueAgentAuthorization,
  type KeyPair,
  SVC,
  type VerifiableCredential,
} from "@jeswr/solid-vc";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ActionProposal } from "../pod/proposals.js";
import { evaluateAutonomy } from "./evaluate.js";
import {
  createSolidVcMandateVerifier,
  type SolidVcMandateVerifierOptions,
} from "./solid-vc-verifier.js";

const OWNER = "https://alice.example/profile/card#me";
const AGENT = "https://alice.example/agent#it";
const MANDATE = "https://alice.example/agent/mandate.jsonld";
const POLICY = "https://alice.example/agent/policy.ttl";
const LEGACY = "https://w3id.org/jeswr/solid-vc#";
const NOW = new Date("2026-12-24T12:00:00Z");

let key: KeyPair;
beforeAll(async () => {
  key = await generateKeyPairForSuite(`${OWNER}#key-1`, "Ed25519");
});

const policy = (rest: string) => `@prefix odrl: <http://www.w3.org/ns/odrl/2/> .
<${POLICY}#p> a odrl:Agreement ; odrl:assigner <${OWNER}> ; odrl:assignee <${AGENT}> ; ${rest} .`;
const send = (limits = "") =>
  `odrl:permission [ odrl:action odrl:distribute ; odrl:target <https://alice.example/outbox> ${limits} ]`;
const sendAnything = (limits = "") => `odrl:permission [ odrl:action odrl:distribute ${limits} ]`;
const RECIPIENT_IS_BOB =
  "[ odrl:leftOperand odrl:recipient ; odrl:operator odrl:eq ; odrl:rightOperand <mailto:bob@x.example> ]";

const authorize = (content: string, extra = {}) =>
  issueAgentAuthorization(
    {
      principal: OWNER,
      agent: AGENT,
      action: "http://www.w3.org/ns/odrl/2/distribute",
      policy: POLICY,
      policyContent: content,
      validUntil: "2099-01-01T00:00:00.000Z",
      ...extra,
    },
    key,
  );

/** Load a mandate from a pod that serves `vc` and `content`. */
async function load(
  vc: unknown,
  content: string,
  options: Partial<SolidVcMandateVerifierOptions> = {},
) {
  const readFetch = vi.fn(async (url: string | URL | Request) => {
    const isPolicy = String(url) === POLICY;
    return new Response(isPolicy ? content : JSON.stringify(vc), {
      headers: { "content-type": isPolicy ? "text/turtle" : "application/ld+json" },
    });
  });
  const mandate = await createSolidVcMandateVerifier({
    readFetch,
    mandateUrl: MANDATE,
    ownerWebId: OWNER,
    resolveKey: (id) => (id === key.verificationMethod ? key.publicKey : undefined),
    ...options,
  }).load();
  return { mandate, urls: readFetch.mock.calls.map(([url]) => String(url)) };
}

async function decide(
  content: string,
  proposal: Partial<ActionProposal> & Record<string, unknown> = {},
): Promise<string> {
  const { mandate } = await load(await authorize(content), content);
  if (mandate === undefined) return "no mandate";
  return evaluateAutonomy(
    mandate.policy,
    {
      id: "https://alice.example/proposals/1",
      channel: "email",
      recipient: "mailto:eve@other.example",
      odrlAction: "distribute",
      status: "pending",
      friction: "low",
      proposedAt: NOW.toISOString(),
      ...proposal,
    } as unknown as ActionProposal,
    { agentWebId: AGENT, now: NOW },
  ).decision;
}

describe("a signed limit the evaluator cannot read or decide", () => {
  it("starts from a mandate that permits, and one that a readable limit stops", async () => {
    expect(await decide(policy(sendAnything()))).toBe("permit");
    const limited = policy(sendAnything(`; odrl:constraint ${RECIPIENT_IS_BOB}`));
    expect(await decide(limited)).not.toBe("permit");
    expect(await decide(limited, { recipient: "mailto:bob@x.example" })).toBe("permit");
  });

  it.each([
    [
      "a logical constraint",
      sendAnything(`; odrl:constraint [ odrl:and ( ${RECIPIENT_IS_BOB} ) ]`),
    ],
    [
      "an operand it does not know",
      sendAnything(
        "; odrl:constraint [ odrl:leftOperand odrl:payAmount ; odrl:operator odrl:lteq ; odrl:rightOperand 0 ]",
      ),
    ],
    ["a duty it does not know", sendAnything("; odrl:duty [ odrl:action odrl:obtainConsent ]")],
    ["a constraint with nothing in it", sendAnything("; odrl:constraint [ ]")],
    [
      "a refined action",
      `odrl:permission [ odrl:action [ a odrl:Action ; odrl:refinement ${RECIPIENT_IS_BOB} ] ]`,
    ],
    ["a target the send is not", send()],
  ])("never permits: %s", async (_name, rest) => {
    expect(await decide(policy(rest), { spend: 5000 })).not.toBe("permit");
  });

  const prohibitedUnless = (operand: string, value: string) =>
    policy(
      `${sendAnything()} ; odrl:prohibition [ odrl:action odrl:distribute ; odrl:constraint [ odrl:leftOperand ${operand} ; odrl:operator odrl:neq ; odrl:rightOperand ${value} ] ]`,
    );

  it("stays prohibited when the proposal leaves out the value the prohibition tests", async () => {
    const content = prohibitedUnless("odrl:purpose", "<https://x.example/scheduling>");
    expect(await decide(content, { purpose: "https://x.example/scheduling" })).toBe("permit");
    expect(await decide(content, { purpose: "https://x.example/ads" })).toBe("prohibited");
    expect(await decide(content)).not.toBe("permit");
  });

  it("stays prohibited for a value this agent never supplies", async () => {
    expect(await decide(prohibitedUnless("odrl:spatial", "<https://x.example/uk>"))).not.toBe(
      "permit",
    );
  });
});

describe("which policy a mandate names", () => {
  const content = policy(sendAnything());
  const signed = (credentialSubject: unknown) =>
    issue({ credential: { issuer: OWNER, credentialSubject } as Credential, key });

  it("reads it from an issued authorization without being told its URL", async () => {
    // It used to look only for a bare `policy` key, which no issued authorization has.
    const vc = await authorize(content);
    const { mandate, urls } = await load(vc, content);
    expect(mandate).toMatchObject({ issuer: OWNER, credentialId: vc.id });
    expect(urls).toEqual([MANDATE, POLICY]);
  });

  it.each([
    ["the bare key", "policy"],
    ["the issued key", `${LEGACY}policy`],
    ["its successor", `${SVC}policy`],
  ])("accepts %s", async (_name, claim) => {
    const { relatedResource } = await authorize(content);
    const vc = await issue({
      credential: {
        issuer: OWNER,
        credentialSubject: { id: OWNER, [claim]: POLICY },
        ...(relatedResource !== undefined && { relatedResource }),
      },
      key,
    });
    expect((await load(vc, content)).mandate).toBeDefined();
  });

  it.each([
    ["two different policies", { policy: POLICY, [`${LEGACY}policy`]: `${POLICY}2` }],
    ["a list", { policy: [POLICY] }],
    ["no policy", { id: OWNER }],
    ["an empty policy", { policy: "" }],
    ["two subjects that disagree", [{ policy: POLICY }, { policy: `${POLICY}2` }]],
  ])("fetches none for %s", async (_name, subject) => {
    const { mandate, urls } = await load(await signed(subject), content);
    expect(mandate).toBeUndefined();
    expect(urls).toEqual([MANDATE]);
  });

  it("does not fetch a policy outside the mandate's container", async () => {
    const vc = await authorize(content, { policy: "https://other.example/policy.ttl" });
    const { mandate, urls } = await load(vc, content);
    expect(mandate).toBeUndefined();
    expect(urls).toEqual([MANDATE]);
  });
});

describe("a credential that is not a mandate", () => {
  const content = policy(sendAnything());
  const credentialStatus = bitstringStatusListEntry({
    statusPurpose: "revocation",
    statusListIndex: 1,
    statusListCredential: "https://alice.example/status",
  });

  it("names a status list nobody checked, or one that revokes it", async () => {
    const vc = await authorize(content, { credentialStatus });
    expect((await load(vc, content)).mandate).toBeUndefined();
    const revoked = () => ({ status: "revoked", reason: "bit set" }) as const;
    expect((await load(vc, content, { resolveStatus: revoked })).mandate).toBeUndefined();
    const valid = () => ({ status: "valid" }) as const;
    expect((await load(vc, content, { resolveStatus: valid })).mandate).toBeDefined();
  });

  it("carries a member the signature does not cover", async () => {
    const vc = await authorize(content);
    for (const extra of [
      { evidence: "text" },
      { credentialSubject: { ...(vc.credentialSubject as object), note: null } },
      { proof: { ...vc.proof, challenge: "nonce" } },
    ]) {
      expect((await load({ ...vc, ...extra }, content)).mandate).toBeUndefined();
    }
  });

  it.each([[null], [[null]], [{}]])("has the proof %j, without a throw", async (proof) => {
    const vc: VerifiableCredential = await authorize(content);
    expect((await load({ ...vc, proof }, content)).mandate).toBeUndefined();
  });

  it("comes with a policy whose references moved", async () => {
    const at = (target: string) =>
      policy(
        `${sendAnything()} ; odrl:prohibition [ odrl:action odrl:distribute ; odrl:target <${target}> ]`,
      );
    const vc = await authorize(at("#secret"));
    expect((await load(vc, at("#secret"))).mandate).toBeDefined();
    expect((await load(vc, at(".#secret"))).mandate).toBeUndefined();
  });

  it("is signed by a key that only sits below the owner's address", async () => {
    const owner = "https://pods.example";
    const other = await generateKeyPairForSuite(`${owner}/mallory/card#key`, "Ed25519");
    const vc = await issueAgentAuthorization(
      { principal: owner, agent: AGENT, action: "urn:x:a", policy: POLICY, policyContent: content },
      other,
    );
    const options = { ownerWebId: owner, resolveKey: () => other.publicKey };
    expect((await load(vc, content, options)).mandate).toBeUndefined();
  });
});
