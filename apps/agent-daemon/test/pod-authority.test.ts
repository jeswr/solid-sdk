// AUTHORED-BY Claude Opus 5.6
import { issueApproval, issueControlStatement } from "@jeswr/agent-mandate";
import { defaultMandate, issueMandate, mandateToTurtle } from "@jeswr/agent-mandate/issue";
import { recordToTurtle } from "@jeswr/agent-model";
import { serialize } from "@jeswr/rdf-serialize";
import {
  buildBitstringStatusListCredential,
  credentialToRdf,
  DataIntegritySuite,
  digestQuads,
  issue,
  type KeyPair,
  publishVerificationMethod,
  statusListCredentialToTurtle,
  withStatusBit,
} from "@jeswr/solid-vc";
import { createAt } from "@jeswr/storage-client/helpers";
import { beforeAll, expect, it } from "vitest";
import { createPodAuthority } from "../src/pod-authority.js";
import { createMemoryPod } from "../src/testing.js";
import { PodWorkspace } from "../src/workspace.js";

const ROOT = "https://pod.example/";
const OWNER = `${ROOT}profile/card#me`;
const AGENT = `${ROOT}agent/descriptors/agent.ttl#agent`;
const NOW = new Date("2026-11-01T12:00:00.000Z");
const later = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
const TERMS = `sha-256:${"a".repeat(64)}`;
let ownerKey: KeyPair;
let strangerKey: KeyPair;

async function newKey(verificationMethod: string): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  return { ...pair, verificationMethod };
}
beforeAll(async () => {
  ownerKey = await newKey(`${ROOT}profile/card#key`);
  strangerKey = await newKey(`${ROOT}profile/card#removed`);
});

function harness() {
  const pod = createMemoryPod(ROOT);
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root: ROOT,
    ownerWebId: OWNER,
    privateTypeIndex: `${ROOT}settings/privateTypeIndex.ttl`,
  });
  const profile = { status: 200 };
  const authority = createPodAuthority({
    workspace,
    ownerWebId: OWNER,
    agentWebId: AGENT,
    now: () => later(60),
    profileFetch: async () => {
      const published = await publishVerificationMethod({ controller: OWNER, key: ownerKey });
      const body = await serialize([...published.quads], { format: "text/turtle" });
      return new Response(profile.status === 200 ? body : null, {
        status: profile.status,
        headers: { "content-type": "text/turtle" },
      });
    },
  });
  const put = (url: string, body: string, contentType = "application/trig") =>
    createAt(pod.storage, url, body, { contentType });
  async function control(
    kind: "Halt" | "Resume",
    at: Date,
    key = ownerKey,
    expires = later(86_400),
  ) {
    const id = workspace.url(`control/${at.getTime()}-${kind}.trig`);
    const claims = {
      id,
      kind,
      attributedTo: OWNER,
      createdAt: at.toISOString(),
      expires: expires.toISOString(),
    };
    await put(id, await issueControlStatement(claims, key, at));
  }
  const kinds = async () =>
    (await authority.controls.listVerified(OWNER)).map(({ kind }) => kind).sort();
  return { pod, workspace, profile, authority, put, control, kinds };
}

it("has no authority in an empty pod", async () => {
  const h = harness();
  expect(await h.kinds()).toEqual([]);
  expect(await h.authority.mandates.load()).toBeUndefined();
});

it("lists the owner's signed stop and resume, and leaves out what has expired", async () => {
  const h = harness();
  await h.control("Halt", later(0));
  await h.control("Resume", later(10));
  await h.control("Halt", later(20), ownerKey, later(30));
  expect(await h.kinds()).toEqual(["Halt", "Resume"]);
});

it("keeps an account the owner switched off, after the statement that did it expires", async () => {
  const h = harness();
  const settings = { target: h.workspace.url("accounts/mail.ttl"), binding: "gmail" };
  for (const [index, bindingState] of (["disabled", "connected"] as const).entries()) {
    const id = h.workspace.url(`control/${index}-SetBindingState.trig`);
    const claims = {
      ...settings,
      id,
      kind: "SetBindingState" as const,
      bindingState,
      attributedTo: OWNER,
      createdAt: later(index).toISOString(),
      expires: later(30).toISOString(),
    };
    await h.put(id, await issueControlStatement(claims, ownerKey, later(index)));
  }
  // Only the limit outlives its date. The permission does not.
  expect(await h.authority.controls.listVerified(OWNER)).toMatchObject([
    { ...settings, bindingState: "disabled" },
  ]);
});

it("never accepts a resume signed by a key that isn't in the owner's profile", async () => {
  const h = harness();
  await h.control("Halt", later(0));
  await h.control("Resume", later(10), strangerKey);
  expect(await h.kinds()).toEqual(["Halt"]);
});

it("refuses to go on past a stop it cannot verify, until a later verified resume", async () => {
  const h = harness();
  await h.control("Resume", later(0));
  await h.control("Halt", later(10), strangerKey);
  await expect(h.kinds()).rejects.toThrow("could not be verified");
  await h.control("Resume", later(20));
  expect(await h.kinds()).toEqual(["Resume", "Resume"]);
});

it("throws, rather than reporting no controls, when the profile or folder can't be read", async () => {
  const h = harness();
  await h.control("Resume", later(0));
  h.profile.status = 503;
  await expect(h.kinds()).rejects.toThrow("could not be read");
  await expect(h.authority.controls.listVerified(`${ROOT}other#me`)).rejects.toThrow("owner");
});

it("finds an approval only for the exact terms it was signed for", async () => {
  const h = harness();
  const proposal = h.workspace.url("proposals/one.ttl");
  const id = h.workspace.url("approvals/one.trig");
  const approve = (key: KeyPair, url: string) =>
    issueApproval(
      {
        id: url,
        approves: proposal,
        termsDigest: TERMS,
        expires: later(3_600).toISOString(),
        decision: "approve",
      },
      key,
      NOW,
    );
  await h.put(id, await approve(ownerKey, id));
  const forged = h.workspace.url("approvals/two.trig");
  await h.put(forged, await approve(strangerKey, forged));
  const find = (changes = {}) =>
    h.authority.approvals.findVerified({
      ownerWebId: OWNER,
      proposal,
      termsDigest: TERMS,
      now: later(60),
      ...changes,
    });
  expect((await find()).map((approval) => approval.id)).toEqual([id]);
  expect(await find({ termsDigest: `sha-256:${"b".repeat(64)}` })).toEqual([]);
  expect(await find({ now: later(7_200) })).toEqual([]);
  h.profile.status = 503;
  await expect(find()).rejects.toThrow("could not be read");
});

it("lists the memories the owner refused, and throws when it can't check them", async () => {
  const h = harness();
  const digest = (letter: string) => `sha-256:${letter.repeat(64)}`;
  const write = async (
    name: string,
    letter: string,
    decision: "approve" | "deny",
    key = ownerKey,
    folder = "memory/pending/",
  ) => {
    const id = h.workspace.url(`approvals/${name}.trig`);
    const claims = {
      id,
      approves: h.workspace.url(`${folder}${name}.ttl`),
      termsDigest: digest(letter),
      expires: later(3_600).toISOString(),
      decision,
    };
    await h.put(id, await issueApproval(claims, key, NOW));
  };
  expect((await h.authority.refusedMemories()).size).toBe(0);
  await write("forgotten", "a", "deny");
  await write("kept", "b", "approve");
  await write("message", "c", "deny", ownerKey, "proposals/");
  await write("removed-device", "d", "deny", strangerKey);
  expect(await h.authority.refusedMemories()).toEqual(
    new Map([
      [h.workspace.url("memory/pending/forgotten.ttl"), { verified: true }],
      [digest("a"), { verified: true }],
      [h.workspace.url("memory/pending/removed-device.ttl"), { verified: false }],
      [digest("d"), { verified: false }],
    ]),
  );
  // One huge file is no decision, and doesn't hide the others. A huge file among the stops does.
  await h.put(h.workspace.url("approvals/junk.trig"), "#".repeat(300_000));
  expect((await h.authority.refusedMemories()).has(digest("a"))).toBe(true);
  await h.put(h.workspace.url("control/junk.trig"), "#".repeat(300_000));
  await expect(h.authority.controls.listVerified(OWNER)).rejects.toThrow("exceeds");
  h.profile.status = 503;
  await expect(h.authority.refusedMemories()).rejects.toThrow("could not be read");
});

it("loads the signed permissions, and none once they are swapped, revoked or unreadable", async () => {
  const setup = async (options: { digest?: string; revoked?: boolean } = {}) => {
    const h = harness();
    const status = h.workspace.url("mandates/status.ttl");
    const mandate = defaultMandate({
      id: h.workspace.url("mandates/one.trig"),
      ownerWebId: OWNER,
      agentWebId: AGENT,
      recipientHashes: [`sha256:${"1".repeat(64)}`],
      now: NOW,
    });
    const suite = { cryptosuite: "ecdsa-rdfc-2019" as const };
    const vc = await issueMandate(
      mandate,
      ownerKey,
      { statusListCredential: status, statusListIndex: "1" },
      suite,
    );
    await h.put(mandate.id, await mandateToTurtle(vc));
    const list = await buildBitstringStatusListCredential({
      id: status,
      issuer: OWNER,
      statusPurpose: "revocation",
      validFrom: NOW.toISOString(),
      validUntil: later(86_400).toISOString(),
    });
    const signed = await issue({
      credential: await withStatusBit(list, 1, options.revoked ?? false),
      key: ownerKey,
      suite: new DataIntegritySuite("ecdsa-rdfc-2019"),
      options: { created: NOW },
    });
    await h.put(status, await statusListCredentialToTurtle(signed));
    const current = h.workspace.url("mandates/current.ttl");
    await h.put(
      current,
      await recordToTurtle({
        type: "mandate-reference",
        id: current,
        credential: mandate.id,
        credentialStatus: status,
        digest: options.digest ?? (await digestQuads(credentialToRdf(vc))),
        validFrom: mandate.validFrom,
        validUntil: mandate.validUntil,
      }),
      "text/turtle",
    );
    return { ...h, id: mandate.id };
  };
  const good = await setup();
  expect((await good.authority.mandates.load())?.id).toBe(good.id);
  good.profile.status = 503;
  expect(await good.authority.mandates.load()).toBeUndefined();
  expect(
    await (await setup({ digest: `sha-256:${"0".repeat(64)}` })).authority.mandates.load(),
  ).toBeUndefined();
  expect(await (await setup({ revoked: true })).authority.mandates.load()).toBeUndefined();
});
