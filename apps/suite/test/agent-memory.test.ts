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
  const waiting = async () => loadedRecords(await readMemoryRequests(client, DEMO_WEBID));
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
    const rows = await readMemoryRequests(f.client, DEMO_WEBID);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => "error" in row).map((row) => row.url)).toEqual([
      `${container}wrong.trig`,
    ]);
    // Settled between the listing and the read.
    vi.spyOn(f.client, "stored").mockRejectedValue(new AgentReadError(410));
    expect(await readMemoryRequests(f.client, DEMO_WEBID)).toHaveLength(0);
    // A pod whose agent never asked has no folder at all.
    const empty = createDemoPod({ root: DEMO_ROOT });
    const client = createAgentClient({
      fetch: empty.fetch,
      storage: DEMO_ROOT,
      workspace: `${DEMO_ROOT}agent/`,
    });
    expect(await readMemoryRequests(client, DEMO_WEBID)).toHaveLength(0);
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
    await forgetMemory(f.client, kept);
    expect(await f.waiting()).toEqual([]);
    expect((await f.kept()).map(({ memory }) => memory?.fact)).toEqual([
      "I travel by train where I can",
    ]);
    // The refusal stays: it can only keep a memory out.
    const left = loadedRecords(await readApprovals(f.client));
    expect(left.filter(({ approves }) => approves === pending).map(({ id }) => id)).toEqual([
      denial,
    ]);
    for (const url of [target, pending, approvalEvidenceUrl(target)])
      expect((await f.pod.fetch(url)).status).toBe(404);
    // Pressed again in another tab.
    await forgetMemory(f.client, kept);
  });
  it("deletes nothing when the memory changed since it was shown", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    await f.client.replace(memory.id, `${memory.terms.trig}\n`, memory.etag as string, TRIG);
    await expect(forgetMemory(f.client, memory)).rejects.toBeInstanceOf(ConflictError);
    expect((await f.pod.fetch(approvalEvidenceUrl(memory.id))).status).toBe(200);
  });
  it("stops before deleting when the approvals can't all be checked", async () => {
    const f = await fixture();
    const memory = await only(f.kept());
    vi.spyOn(readers, "readApprovals").mockResolvedValue(
      collection<readers.DisplayApproval>([], { complete: false }),
    );
    await expect(forgetMemory(f.client, memory)).rejects.toThrow("Too many approvals");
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
    await expect(forgetMemory(f.client, { ...memory, etag: null })).rejects.toThrow("validator");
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
    await allowMemories(f.client, f.session, about(PREFERENCE));
    expect(activate).not.toHaveBeenCalled();
    await allowMemories(f.client, f.session, about(HEALTH));
    const mandate = await mandates.loadVerifiedMandate(f.client, f.session);
    const [, , next, , source] = activate.mock.calls[0] ?? [];
    expect(source).toEqual(mandate);
    expect(memoryScope(next as Mandate)).toEqual([PREFERENCE, HEALTH]);
    expect(next?.autonomous.permissions).toEqual(mandate?.autonomous.permissions);
    expect(next?.withApproval.permissions).toEqual(mandate?.withApproval.permissions);
    expect(next?.prohibitions).toEqual(mandate?.prohibitions);
    expect(next?.validUntil).toBe(mandate?.validUntil);
    vi.spyOn(mandates, "loadVerifiedMandate").mockResolvedValue(undefined);
    await expect(allowMemories(f.client, f.session, about(HEALTH))).rejects.toThrow(
      "permissions first",
    );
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
