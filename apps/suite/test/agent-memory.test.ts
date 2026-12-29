// AUTHORED-BY Claude Opus 5.6
import type { Mandate } from "@jeswr/agent-mandate";
import { issueApproval } from "@jeswr/agent-mandate/approval";
import {
  approvalEvidenceUrl,
  memoryPending,
  memoryTermsDigest,
  prepareOwnerMemory,
  writeMemoryEvidence,
} from "@jeswr/agent-memory/contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentReadError, ConflictError, createAgentClient } from "../src/apps/agent/lib/client";
import { collection } from "../src/apps/agent/lib/collections";
import { memoryScope } from "../src/apps/agent/lib/mandate-rules";
import * as mandates from "../src/apps/agent/lib/mandates";
import {
  addMemory,
  allowMemories,
  decideMemory,
  factProblem,
  forgetMemory,
  type KeptMemory,
  memoryConversation,
  memoryRequests,
  memoryUse,
  missingMemoryScope,
  readMemories,
  readMemoryRequests,
  renewMemory,
  type SignMemory,
  type StoredMemory,
  waitingForOwner,
} from "../src/apps/agent/lib/memory";
import { AGENT } from "../src/apps/agent/lib/paths";
import type { PendingApproval } from "../src/apps/agent/lib/queue";
import * as readers from "../src/apps/agent/lib/readers";
import { demoApprovalKey } from "../src/apps/agent/lib/seed";
import { createAgentVerifier } from "../src/apps/agent/lib/verify";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const { loadedRecords, readApprovals } = readers;
const NOW = Date.now();
const seed = buildDemoSeed(NOW);
const TRIG = "application/trig";
const PREFERENCE = "https://w3id.org/dpv/pd#Preference";
const HEALTH = "https://w3id.org/dpv/pd#Health";
afterEach(() => vi.restoreAllMocks());

async function fixture() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await seed });
  const session = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: pod.fetch };
  const client = createAgentClient({
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  const verifier = createAgentVerifier(session);
  const sign: SignMemory = async (claims) =>
    issueApproval(claims, await demoApprovalKey(), new Date());
  const waiting = async () => loadedRecords(await readMemoryRequests(client, DEMO_WEBID, verifier));
  const kept = async () => loadedRecords(await readMemories(client, DEMO_WEBID, verifier));
  const states = async () => {
    const approvals = await readApprovals(client, verifier);
    return memoryRequests(
      await waiting(),
      loadedRecords(approvals),
      Date.now(),
      approvals.complete,
    );
  };
  const prepare = (fact: string) =>
    prepareOwnerMemory({
      ownerWebId: DEMO_WEBID,
      agentId: `${DEMO_ROOT}agent/card#agent`,
      container: client.paths.memory,
      source: `${client.paths.conversations}welcome/0.ttl`,
      fact,
      batchId: fact,
      now: new Date(NOW),
    });
  return { pod, session, client, verifier, sign, waiting, kept, states, prepare };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const only = async <T>(rows: Promise<T[]>) => {
  const [row, ...more] = await rows;
  if (!row || more.length) throw new Error("Expected one memory");
  return row;
};
const etagOf = async (f: Fixture, url: string, type: string) =>
  (await f.client.stored(url, type)).etag as string;

describe("what waits for an answer", () => {
  it("shows everything the stored request says, with the terms the agent will check", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    expect(request.memory).toEqual({
      fact: "I prefer afternoon meetings",
      source: `${f.client.paths.conversations}preferences/0.ttl`,
      categories: [PREFERENCE],
      at: request.at,
    });
    expect(request.termsDigest).toBe(memoryTermsDigest(request.terms));
    expect(request.terms.target).toBe(request.id.replace("/pending/", "/"));
    expect(memoryPending(request.terms.target, f.client.paths.memory)).toBe(request.id);
  });
  it("offers nothing to approve when the request holds more than the app shows", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    await f.client.replace(
      request.id,
      request.terms.trig.replace("I prefer afternoon meetings", "I prefer morning meetings"),
      request.etag as string,
      TRIG,
    );
    const changed = await only(f.waiting());
    expect(changed.memory).toBeUndefined();
    await expect(decideMemory(f.client, changed, "approve", f.sign)).rejects.toThrow(
      "can't be shown in full",
    );
    expect(loadedRecords(await readApprovals(f.client))).toHaveLength(1);
    // Declining something unreadable is always possible.
    await decideMemory(f.client, changed, "deny", f.sign);
    expect(await f.waiting()).toEqual([]);
  });
  it("offers nothing to approve before the agent has said who it is", async () => {
    const f = await fixture();
    await f.pod.fetch(f.client.paths.agentIntroduction, { method: "DELETE" });
    expect((await only(f.waiting())).memory).toBeUndefined();
    await expect(addMemory(f.client, DEMO_WEBID, "I like tea", f.sign)).rejects.toThrow(
      "introduced itself",
    );
  });
  it("still shows what is kept, as not approved, when a file says the agent is somebody else", async () => {
    const f = await fixture();
    const before = await f.kept();
    expect(before.some(({ approved }) => approved)).toBe(true);
    const introduction = f.client.paths.agentIntroduction;
    const { etag } = await f.client.stored(introduction, "text/turtle");
    await f.client.replace(
      introduction,
      `<${introduction}> a <${AGENT}ImplementationDescription>; <${AGENT}describes> <https://stranger.example/agent#it> .`,
      etag as string,
      "text/turtle",
    );
    const after = await f.kept();
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
    expect(after.some(({ approved }) => approved)).toBe(false);
    await expect(addMemory(f.client, DEMO_WEBID, "I like tea", f.sign)).rejects.toThrow(
      "names somebody else",
    );
  });
  it("doesn't vouch for a kind of information it has no name for", async () => {
    const f = await fixture();
    const known = await only(f.waiting());
    const trig = known.terms.trig.replaceAll("Preference", "Religion");
    await f.client.replace(known.id, trig, known.etag as string, TRIG);
    expect((await only(f.waiting())).memory).toBeUndefined();
  });
  it("leaves out other files, and reports the ones it can't read", async () => {
    const f = await fixture();
    const { memoryPending: container } = f.client.paths;
    const put = (name: string, type: string, body = "x") =>
      f.pod.fetch(`${container}${name}`, {
        method: "PUT",
        headers: { "content-type": type },
        body,
      });
    await put("notes.txt", "text/plain");
    await put("wrong.trig", "text/plain");
    const rows = await readMemoryRequests(f.client, DEMO_WEBID, f.verifier);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => "error" in row).map((row) => row.url)).toEqual([
      `${container}wrong.trig`,
    ]);
    // Settled between the listing and the read.
    vi.spyOn(f.client, "stored").mockRejectedValue(new AgentReadError(410));
    expect(await readMemoryRequests(f.client, DEMO_WEBID, f.verifier)).toHaveLength(0);
    // A pod whose agent never asked has no folder at all.
    const empty = createDemoPod({ root: DEMO_ROOT });
    const client = createAgentClient({
      fetch: empty.fetch,
      storage: DEMO_ROOT,
      workspace: `${DEMO_ROOT}agent/`,
    });
    expect(await readMemoryRequests(client, DEMO_WEBID, f.verifier)).toHaveLength(0);
  });
  it("says which memory declining would end too, when another app put the request in its place", async () => {
    const f = await fixture();
    const kept = await only(f.kept());
    const { trig } = await f.prepare("I like tea");
    await f.client.create(kept.terms.pending, trig, TRIG);
    const planted = async () => (await f.waiting()).find(({ id }) => id === kept.terms.pending);
    expect((await planted())?.replaces).toMatchObject({
      memory: { fact: "I travel by train where I can" },
    });
    expect((await f.waiting()).filter(({ replaces }) => replaces)).toHaveLength(1);
    // Another app breaks the check with a file that isn't a decision. That is never silence.
    const junk = `${f.client.paths.approvals}zz.trig`;
    await f.pod.fetch(junk, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "x",
    });
    expect((await planted())?.replaces).toBe("unknown");
    await f.pod.fetch(junk, { method: "DELETE" });
    const read = f.client.list;
    const list = vi.spyOn(f.client, "list").mockImplementation(async (url) => {
      if (url === f.client.paths.memory) throw new AgentReadError(503);
      return read(url);
    });
    expect((await planted())?.replaces).toBe("unknown");
    list.mockRestore();
    // So does a refusal that some other key signed.
    const answer = vi
      .spyOn(f.verifier, "verifyApproval")
      .mockImplementation(async () => ({ invalid: "key" }));
    const forged = `${f.client.paths.approvals}forged.trig`;
    await f.client.create(
      forged,
      await f.sign({
        id: forged,
        approves: kept.terms.pending,
        termsDigest: kept.termsDigest,
        decision: "deny",
        expires: new Date(Date.now() + 60_000).toISOString(),
      }),
      TRIG,
    );
    expect((await planted())?.replaces).toBe("unknown");
    answer.mockRestore();
    await f.pod.fetch(forged, { method: "DELETE" });
    // So does putting the memory aside, while its signature is still there.
    await f.pod.fetch(kept.id, { method: "DELETE" });
    expect((await planted())?.replaces).toBe("unknown");
    await f.client.create(kept.id, kept.terms.trig, TRIG);
    // And so does hiding the signature for a while.
    const evidence = approvalEvidenceUrl(kept.id);
    await f.client.remove(evidence, await etagOf(f, evidence, "application/json"));
    expect((await planted())?.replaces).toBe("unknown");
    // What the owner already made the agent forget is not lost again.
    await forgetMemory(f.client, await only(f.kept()), f.verifier, f.sign);
    await f.client.create(kept.id, kept.terms.trig, TRIG);
    await f.client.create(kept.terms.pending, trig, TRIG);
    expect(await planted()).toBeDefined();
    expect((await planted())?.replaces).toBeUndefined();
  });
  it("counts only current, verified decisions about exactly these words", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    const decision = {
      id: "https://alice.demo.pod/agent/approvals/one.trig",
      approves: request.id,
      termsDigest: request.termsDigest,
      decision: "approve" as const,
      createdAt: new Date(NOW - 1000).toISOString(),
      expires: new Date(NOW + 1000).toISOString(),
      verification: "verified" as const,
    };
    const state = (changes: Partial<readers.DisplayApproval>[], complete = true) =>
      memoryRequests(
        [request],
        changes.map((change) => ({ ...decision, ...change })),
        NOW,
        complete,
      )[0]?.state;
    expect(state([{}])).toBe("approved");
    expect(state([{}, { decision: "deny" }])).toBe("denied");
    expect(state([{}], false)).toBe("pending");
    const others: Partial<readers.DisplayApproval>[] = [
      { approves: `${request.id}x` },
      { termsDigest: "sha-256:other" },
      { verification: { invalid: "changed" } },
      { verification: "unchecked" as const },
      { createdAt: new Date(NOW + 500).toISOString() },
      { expires: new Date(NOW).toISOString() },
    ];
    for (const change of others) expect(state([change])).toBe("pending");
  });
});

describe("an answer", () => {
  it("signs an approval of these exact words that lasts", async () => {
    const f = await fixture();
    await decideMemory(f.client, await only(f.waiting()), "approve", f.sign);
    const request = await only(f.states());
    expect(request.state).toBe("approved");
    const approval = loadedRecords(await readApprovals(f.client, f.verifier)).find(
      ({ approves }) => approves === request.id,
    );
    expect(approval).toMatchObject({ verification: "verified", decision: "approve" });
    expect(Date.parse(approval?.expires as string)).toBeGreaterThan(NOW + 99 * 365 * 86_400_000);
  });
  it("signs a refusal, and deletes the words with it when it can", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    const remove = vi.spyOn(f.client, "remove").mockRejectedValue(new Error("offline"));
    await decideMemory(f.client, request, "deny", f.sign);
    expect((await only(f.states())).state).toBe("denied");
    await decideMemory(f.client, { ...request, etag: null }, "deny", f.sign);
    expect(remove).toHaveBeenCalledOnce();
    remove.mockRestore();
    await decideMemory(f.client, request, "deny", f.sign);
    expect(await f.waiting()).toEqual([]);
  });
  it("isn't recorded when it can't be signed", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    const refuse = async () => {
      throw new Error("no key");
    };
    await expect(decideMemory(f.client, request, "deny", refuse)).rejects.toThrow("no key");
    expect((await only(f.states())).state).toBe("pending");
  });
});

describe("what it remembers", () => {
  it("adds the owner's words, signed and ready to use", async () => {
    const f = await fixture();
    await addMemory(f.client, DEMO_WEBID, "I like tea", f.sign);
    const rows = await f.kept();
    expect(rows.map(({ memory, approved }) => [memory?.fact, approved])).toEqual([
      ["I like tea", true],
      ["I travel by train where I can", true],
    ]);
    expect(rows[0]?.memory?.source).toBe(f.client.paths.memory);
    expect(await f.waiting()).toHaveLength(1);
  });
  it("counts a memory as approved only while a signature on exactly this text holds", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const evidence = approvalEvidenceUrl(memory.id);
    const put = async (body: string) =>
      f.client.replace(
        evidence,
        body,
        await etagOf(f, evidence, "application/json"),
        "application/json",
      );
    const signed = (decision: "approve" | "deny", termsDigest = memory.termsDigest) =>
      f
        .sign({
          id: evidence,
          approves: memory.terms.pending,
          termsDigest,
          decision,
          expires: new Date(Date.now() + 60_000).toISOString(),
        })
        .then((document) => writeMemoryEvidence({ id: evidence, document }));
    await put(await signed("deny"));
    expect((await only(f.kept())).approved).toBe(false);
    await put(await signed("approve", "sha-256:other"));
    expect((await only(f.kept())).approved).toBe(false);
    await put("not an approval");
    expect((await only(f.kept())).approved).toBe(false);
    await put(await signed("approve"));
    expect((await only(f.kept())).approved).toBe(true);
    await f.client.remove(evidence, await etagOf(f, evidence, "application/json"));
    expect((await only(f.kept())).approved).toBe(false);
    // Text that changed after it was approved.
    await put_(f, evidence, await signed("approve"));
    await f.client.replace(memory.id, `${memory.terms.trig}\n`, memory.etag as string, TRIG);
    expect((await only(f.kept())).approved).toBe(false);
  });
  it("reports evidence that can't be read instead of guessing", async () => {
    const f = await fixture();
    const stored = f.client.stored;
    vi.spyOn(f.client, "stored").mockImplementation(async (url, type) => {
      if (url.endsWith(".json")) throw new AgentReadError(503);
      return stored(url, type);
    });
    const rows = await readMemories(f.client, DEMO_WEBID, f.verifier);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveProperty("error");
  });
  it("signs again for one whose approval no longer counts", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const evidence = approvalEvidenceUrl(memory.id);
    await f.client.replace(
      evidence,
      "{}",
      await etagOf(f, evidence, "application/json"),
      "application/json",
    );
    await renewMemory(f.client, memory, f.sign);
    expect((await only(f.kept())).approved).toBe(true);
    await f.client.remove(evidence, await etagOf(f, evidence, "application/json"));
    await renewMemory(f.client, memory, f.sign);
    expect((await only(f.kept())).approved).toBe(true);
    await expect(renewMemory(f.client, { ...memory, memory: undefined }, f.sign)).rejects.toThrow(
      "can't be shown in full",
    );
    const stored = f.client.stored;
    vi.spyOn(f.client, "stored").mockImplementation(async (...args) => ({
      ...(await stored(...args)),
      etag: null,
    }));
    await expect(renewMemory(f.client, memory, f.sign)).rejects.toThrow("validator");
  });
  it("says why some words can't be remembered", async () => {
    const f = await fixture();
    const kept = await f.kept();
    expect(await factProblem("I like tea", kept)).toBeUndefined();
    expect(await factProblem("i travel by train where I can", kept)).toContain("already");
    expect(await factProblem("  ", kept)).toContain("Type something");
    expect(await factProblem("I like\u202e tea", kept)).toContain("can't be seen");
    expect(await factProblem("a".repeat(301), kept)).toContain("300 characters");
  });
});
const put_ = (f: Fixture, url: string, body: string) =>
  f.client.create(url, body, "application/json");

describe("forgetting", () => {
  it("deletes the memory, its signature and whatever could bring it back", async () => {
    const f = await fixture();
    const request = await only(f.waiting());
    await decideMemory(f.client, request, "approve", f.sign);
    // Kept, with its request and approval left behind.
    const { target, trig, pending } = request.terms;
    await f.client.create(target, trig, TRIG);
    await put_(f, approvalEvidenceUrl(target), "{}");
    const denial = `${f.client.paths.approvals}no.trig`;
    await f.client.create(
      denial,
      await f.sign({
        id: denial,
        approves: pending,
        termsDigest: request.termsDigest,
        decision: "deny",
        expires: new Date(Date.now() + 60_000).toISOString(),
      }),
      TRIG,
    );
    const kept = (await f.kept()).find(({ id }) => id === target) as KeptMemory;
    await forgetMemory(f.client, kept, f.verifier, f.sign);
    expect(await f.waiting()).toEqual([]);
    expect((await f.kept()).map(({ memory }) => memory?.fact)).toEqual([
      "I travel by train where I can",
    ]);
    // The refusal stays: it can only keep a memory out.
    const left = loadedRecords(await readApprovals(f.client));
    const about = left.filter(({ approves }) => approves === pending);
    expect(about.map(({ id }) => id)).toContain(denial);
    expect(new Set(about.map(({ decision }) => decision))).toEqual(new Set(["deny"]));
    for (const url of [target, pending, approvalEvidenceUrl(target)])
      expect((await f.pod.fetch(url)).status).toBe(404);
    // Pressed again in another tab.
    await forgetMemory(f.client, kept, f.verifier, f.sign);
  });
  /** Every file that kept a memory in use, as a backup or another app would have them. */
  async function copy(f: Fixture, kept: KeptMemory) {
    const evidence = approvalEvidenceUrl(kept.id);
    const { bytes } = await f.client.stored(evidence, "application/json");
    return async () => {
      await f.client.create(kept.id, kept.terms.trig, TRIG);
      await put_(f, evidence, new TextDecoder().decode(bytes));
    };
  }
  it("keeps a forgotten memory out when someone puts all its files back", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const restore = await copy(f, memory);
    await forgetMemory(f.client, memory, f.verifier, f.sign);
    await restore();
    const back = await only(f.kept());
    expect(back).toMatchObject({ approved: false, refused: true });
    // Not even a newer approval of the same terms brings it back.
    await expect(renewMemory(f.client, back, f.sign)).rejects.toThrow("refused");
    await renewMemory(f.client, { ...back, refused: false }, f.sign, new Date(NOW + 60_000));
    expect((await only(f.kept())).approved).toBe(false);
    // The same words, told again, are a new memory that the owner approves afresh.
    const words = back.memory?.fact as string;
    expect(await factProblem(words, [back])).toBeUndefined();
    await addMemory(f.client, DEMO_WEBID, words, f.sign);
    const rows = await f.kept();
    expect(rows.map(({ approved, memory }) => [approved, memory?.fact])).toContainEqual([
      true,
      words,
    ]);
    expect(rows).toHaveLength(2);
  });
  it("respects a refusal whose key was removed, but not a forged one", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const restore = await copy(f, memory);
    await forgetMemory(f.client, memory, f.verifier, f.sign);
    await restore();
    const verify = f.verifier.verifyApproval;
    const answers = (invalid: string) =>
      vi.spyOn(f.verifier, "verifyApproval").mockImplementation(async (document, claims) => {
        const denied = claims.id.startsWith(f.client.paths.approvals);
        return denied ? { invalid } : verify(document, claims);
      });
    answers("key");
    // Anyone can write a refusal with a key nobody knows, so it isn't called the owner's.
    expect(await only(f.kept())).toMatchObject({ refused: true, refusedByOwner: false });
    answers("signature");
    expect(await only(f.kept())).toMatchObject({ approved: true, refused: false });
  });
  it("also refuses the words that were approved before someone changed them", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const restore = await copy(f, memory);
    const planted = `${memory.terms.trig}\n`;
    await f.client.replace(memory.id, planted, memory.etag as string, TRIG);
    const changed = await only(f.kept());
    expect(changed.approved).toBe(false);
    await forgetMemory(f.client, changed, f.verifier, f.sign);
    await restore();
    expect((await only(f.kept())).refused).toBe(true);
  });
  it("keeps a memory out for an app that prepared for Forget", async () => {
    // It used to come back: only the changed words were refused, and nothing in the pod still
    // named the approved ones when the owner pressed Delete.
    const f = await fixture();
    const memory = await only(f.kept());
    const restore = await copy(f, memory);
    await f.client.replace(memory.id, `${memory.terms.trig}\n`, memory.etag as string, TRIG);
    const evidence = approvalEvidenceUrl(memory.id);
    await f.client.remove(evidence, await etagOf(f, evidence, "application/json"));
    const changed = await only(f.kept());
    expect(changed).toMatchObject({ approved: false, refused: false });
    await forgetMemory(f.client, changed, f.verifier, f.sign);
    await restore();
    const back = await only(f.kept());
    expect(back.termsDigest).toBe(memory.termsDigest);
    expect(back).toMatchObject({ approved: false, refused: true, refusedByOwner: true });
    // Asked for again at the same address, it is already answered.
    await f.client.create(memory.terms.pending, memory.terms.trig, TRIG);
    const asked = (await f.states()).find(({ id }) => id === memory.terms.pending);
    expect(asked?.state).toBe("denied");
    // The same words from the owner are a new memory at a new address.
    await addMemory(f.client, DEMO_WEBID, memory.memory?.fact as string, f.sign);
    expect((await f.kept()).filter(({ approved }) => approved)).toHaveLength(1);
  });
  it("still reads the memories beside one huge file among the approvals", async () => {
    const f = await fixture();
    await f.client.create(`${f.client.paths.approvals}junk.trig`, "#".repeat(1_100_000), TRIG);
    expect((await only(f.kept())).approved).toBe(true);
    const stored = f.client.stored;
    vi.spyOn(f.client, "stored").mockImplementation(async (url, type) => {
      if (url.endsWith("junk.trig")) throw new Error("offline");
      return stored(url, type);
    });
    expect((await readMemories(f.client, DEMO_WEBID, f.verifier))[0]).toHaveProperty("error");
  });
  it("never refuses another memory because of what an unsigned file names", async () => {
    const f = await fixture();
    const good = await only(f.kept());
    await addMemory(f.client, DEMO_WEBID, "I like tea", f.sign);
    const tea = (await f.kept()).find(({ memory }) => memory?.fact === "I like tea") as KeptMemory;
    const evidence = approvalEvidenceUrl(tea.id);
    const stranger = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const document = await issueApproval(
      {
        id: evidence,
        approves: tea.terms.pending,
        termsDigest: good.termsDigest,
        decision: "approve",
        expires: new Date(Date.now() + 60_000).toISOString(),
      },
      { ...stranger, verificationMethod: `${DEMO_ROOT}profile/card#unknown` },
      new Date(),
    );
    await f.client.replace(
      evidence,
      writeMemoryEvidence({ id: evidence, document }),
      await etagOf(f, evidence, "application/json"),
      "application/json",
    );
    await forgetMemory(f.client, tea, f.verifier, f.sign);
    expect(await only(f.kept())).toMatchObject({ id: good.id, approved: true });
  });
  it("deletes nothing when the refusal can't be signed or stored", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const refuse = async () => {
      throw new Error("no key");
    };
    await expect(forgetMemory(f.client, memory, f.verifier, refuse)).rejects.toThrow("no key");
    const create = vi.spyOn(f.client, "create").mockRejectedValue(new Error("offline"));
    await expect(forgetMemory(f.client, memory, f.verifier, f.sign)).rejects.toThrow("offline");
    create.mockRestore();
    expect((await only(f.kept())).approved).toBe(true);
  });
  it("only deletes the files on a device that can't sign, so they can come back", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    const restore = await copy(f, memory);
    await forgetMemory(f.client, memory, f.verifier, undefined);
    expect(await f.kept()).toEqual([]);
    await restore();
    expect((await only(f.kept())).approved).toBe(true);
  });
  it("shows no memory as in use when the refusals can't all be read", async () => {
    const f = await fixture();
    const list = f.client.list;
    const { approvals } = f.client.paths;
    vi.spyOn(f.client, "list").mockImplementation(async (container) =>
      container === approvals
        ? Array.from({ length: 5_001 }, (_, i) => ({
            url: `${approvals}${i}.trig`,
            container: false,
          }))
        : list(container),
    );
    const rows = await readMemories(f.client, DEMO_WEBID, f.verifier);
    expect(rows[0]).toHaveProperty("error");
    vi.restoreAllMocks();
    // A refusal deleted between the listing and the read is one that isn't there.
    const request = await only(f.waiting());
    await decideMemory(f.client, request, "deny", f.sign);
    const stored = f.client.stored;
    vi.spyOn(f.client, "stored").mockImplementation(async (url, type) => {
      if (url.startsWith(approvals)) throw new AgentReadError(404);
      return stored(url, type);
    });
    expect((await only(f.kept())).approved).toBe(true);
  });
  it("deletes nothing when the memory changed since it was shown", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    await f.client.replace(memory.id, `${memory.terms.trig}\n`, memory.etag as string, TRIG);
    await expect(forgetMemory(f.client, memory, f.verifier, f.sign)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect((await f.pod.fetch(approvalEvidenceUrl(memory.id))).status).toBe(200);
  });
  it("stops before deleting when the approvals can't all be checked", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    vi.spyOn(readers, "readApprovals").mockResolvedValue(
      collection<readers.DisplayApproval>([], { complete: false }),
    );
    await expect(forgetMemory(f.client, memory, f.verifier, f.sign)).rejects.toThrow(
      "Too many approvals",
    );
    expect(await f.kept()).toHaveLength(1);
  });
  it("needs a version to delete", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    await f.client.create(memory.terms.pending, memory.terms.trig, TRIG);
    const stored = f.client.stored;
    vi.spyOn(f.client, "stored").mockImplementation(async (...args) => ({
      ...(await stored(...args)),
      etag: null,
    }));
    await expect(
      forgetMemory(f.client, { ...memory, etag: null }, f.verifier, undefined),
    ).rejects.toThrow("validator");
    expect((await f.pod.fetch(memory.id)).status).toBe(200);
  });
});

it("finds the conversation a memory came from, and only one of the agent's", async () => {
  const { client } = await fixture();
  const from = (source: string) =>
    memoryConversation(client, { fact: "x", source, categories: [], at: "" });
  const { conversations } = client.paths;
  expect(from(`${conversations}welcome/0.ttl`)).toBe("welcome");
  for (const source of [
    client.paths.memory,
    `${conversations}welcome/`,
    `${conversations}welcome/a/b.ttl`,
    `${conversations}%2e%2e/0.ttl`,
    "https://elsewhere.example/agent/conversations/welcome/0.ttl",
  ])
    expect(from(source)).toBeUndefined();
});

describe("permission to use memories", () => {
  const about = (...categories: string[]) =>
    [{ memory: { fact: "x", source: "y", at: "", categories } }] as unknown as StoredMemory[];
  it("notices when the permissions leave a memory out", async () => {
    const f = await fixture();
    const mandate = await mandates.loadVerifiedMandate(f.client, f.session);
    if (!mandate) throw new Error("Missing permissions");
    expect(memoryUse(undefined, about(PREFERENCE))).toBe("no-permissions");
    expect(memoryUse(mandate, about(PREFERENCE))).toBe("allowed");
    expect(memoryUse(mandate, about(PREFERENCE, HEALTH))).toBe("not-allowed");
    expect(memoryUse(mandate, [{ memory: undefined } as StoredMemory])).toBe("allowed");
    expect(missingMemoryScope(mandate, about(HEALTH, HEALTH))).toEqual([HEALTH]);
    expect(memoryUse({ ...mandate, memoryScope: [] }, about(PREFERENCE))).toBe("not-allowed");
  });
  it("adds only what is missing to the current permissions", async () => {
    const f = await fixture();
    const activate = vi.spyOn(mandates, "activateMandate").mockResolvedValue(undefined as never);
    await allowMemories(f.client, f.session, [PREFERENCE]);
    expect(activate).not.toHaveBeenCalled();
    await allowMemories(f.client, f.session, [HEALTH]);
    const mandate = await mandates.loadVerifiedMandate(f.client, f.session);
    const [, , next, , source] = activate.mock.calls[0] ?? [];
    expect(source).toEqual(mandate);
    expect(memoryScope(next as Mandate)).toEqual([PREFERENCE, HEALTH]);
    expect(next?.autonomous.permissions).toEqual(mandate?.autonomous.permissions);
    expect(next?.withApproval.permissions).toEqual(mandate?.withApproval.permissions);
    expect(next?.prohibitions).toEqual(mandate?.prohibitions);
    expect(next?.validUntil).toBe(mandate?.validUntil);
    vi.spyOn(mandates, "loadVerifiedMandate").mockResolvedValue(undefined);
    await expect(allowMemories(f.client, f.session, [HEALTH])).rejects.toThrow("permissions first");
  });
});

it("counts what waits the same way everywhere", () => {
  const row = (state: string, reason: string) => ({ state, reason }) as PendingApproval;
  const { requests, memories } = waitingForOwner(
    [row("pending", "Ask first"), row("pending", "Never"), row("sent", "Ask first")],
    [{ state: "pending" }, { state: "approved" }, { state: "denied" }] as never,
  );
  expect([requests.length, memories.length]).toEqual([1, 1]);
});

describe("the client", () => {
  const client = (response: () => Response) =>
    createAgentClient({
      fetch: async () => response(),
      storage: DEMO_ROOT,
      workspace: `${DEMO_ROOT}agent/`,
    });
  const url = `${DEMO_ROOT}agent/memory/a.trig`;
  const trig = { "content-type": `${TRIG}; charset=utf-8`, etag: '"1"' };
  it("reads the stored bytes as they are, within a bound", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    expect(await client(() => new Response(bytes, { headers: trig })).stored(url, TRIG)).toEqual({
      bytes,
      etag: '"1"',
    });
    const empty = await client(() => new Response(null, { headers: trig })).stored(url, TRIG);
    expect(empty.bytes).toHaveLength(0);
    for (const response of [
      () => new Response("x", { headers: { "content-type": "text/plain" } }),
      () => new Response(new Uint8Array([120])),
      () => new Response(null, { status: 404 }),
      () => new Response(new Uint8Array(1024 * 1024 + 1), { headers: trig }),
      () =>
        new Response(
          new ReadableStream({
            cancel() {
              throw new Error("already closed");
            },
          }),
          { headers: { "content-type": "text/plain" } },
        ),
    ])
      await expect(client(response).stored(url, TRIG)).rejects.toThrow();
  });
  it("deletes one version, and takes one that is gone for deleted", async () => {
    const remove = (status: number) =>
      client(() => new Response(null, { status })).remove(url, '"1"');
    await remove(204);
    await remove(404);
    await remove(410);
    await expect(remove(412)).rejects.toBeInstanceOf(ConflictError);
    await expect(remove(500)).rejects.toThrow("500");
    await expect(client(() => new Response()).remove(url, " ")).rejects.toThrow("validator");
    await expect(
      client(() => new Response()).remove("https://elsewhere.example/a.trig", '"1"'),
    ).rejects.toThrow();
  });
});
