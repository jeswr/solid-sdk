// AUTHORED-BY Claude Opus 5.6
import { issueApproval } from "@jeswr/agent-mandate/approval";
import { issueControlStatement } from "@jeswr/agent-mandate/control";
import {
  type ActionProposal,
  digestOf,
  recordToTurtle,
  shownProposalDigest,
} from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { afterEach, expect, it, vi } from "vitest";
import { GENESIS, readAuditHead } from "../src/apps/agent/lib/audit";
import { ConflictError, createAgentClient } from "../src/apps/agent/lib/client";
import { appendOwnerTurn, newConversation } from "../src/apps/agent/lib/conversation";
import { appendLedger, ledgerFor, syncLedgerHead } from "../src/apps/agent/lib/demo-ledger";
import { demoAccountHash } from "../src/apps/agent/lib/demo-mandate";
import { personNamed } from "../src/apps/agent/lib/demo-people";
import { createDemoRuntime, type DemoSources } from "../src/apps/agent/lib/demo-runtime";
import {
  decideMemory,
  forgetMemory,
  type KeptMemory,
  readMemories,
  readMemoryRequests,
  type SignMemory,
  type StoredMemory,
} from "../src/apps/agent/lib/memory";
import { AGENT } from "../src/apps/agent/lib/paths";
import {
  loadedRecords,
  readAudit,
  readOutbox,
  readProposals,
  readTurns,
} from "../src/apps/agent/lib/readers";
import { saveRepeat, WEEKDAYS } from "../src/apps/agent/lib/repeats";
import { demoApprovalKey } from "../src/apps/agent/lib/seed";
import { createAgentVerifier } from "../src/apps/agent/lib/verify";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const policy = vi.hoisted(() => ({ decision: undefined as string | undefined }));
vi.mock("@jeswr/agent-mandate/verify", async (original) => {
  const actual = await original<typeof import("@jeswr/agent-mandate/verify")>();
  return {
    ...actual,
    evaluateIntent: async (...args: Parameters<typeof actual.evaluateIntent>) => {
      const result = await actual.evaluateIntent(...args);
      return policy.decision ? { ...result, decision: policy.decision } : result;
    },
  };
});

const NOW = Date.parse("2026-12-23T12:00:00Z");
const seed = buildDemoSeed(NOW);
const NOTHING: DemoSources = {
  items: async () => [],
  answer: () => ({ kind: "not-found", text: "", sources: [] }),
};
afterEach(() => {
  policy.decision = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function fixture(sources: DemoSources = NOTHING) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await seed });
  const io = vi.fn(pod.fetch);
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Alice",
    fetch: io,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const client = createAgentClient({
    fetch: io,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  // Each record gets its own second, as in life.
  let clock = NOW;
  const now = () => {
    clock += 1000;
    vi.setSystemTime(clock);
    return new Date(clock);
  };
  const runtime = createDemoRuntime({ session, client, sources, now });
  const id = await newConversation(client, "talk");
  const say = async (text: string, about: string[] = []) => {
    const turn = await appendOwnerTurn(client, id, DEMO_WEBID, text, now, about);
    await runtime.pass();
    return turn;
  };
  /** Oldest first. */
  const talk = async (slug = id) =>
    loadedRecords(await readTurns(client, slug))
      .toReversed()
      .map(({ role, text }) => `${role}: ${text}`);
  const proposals = async () => loadedRecords(await readProposals(client));
  const newest = async () =>
    (await proposals()).find((row) => row.id.includes("/demo-")) as ActionProposal;
  const decide = async (
    proposal: ActionProposal,
    decision: "approve" | "deny",
    terms = proposal.intent.termsDigest,
  ) => {
    const url = `${client.paths.approvals}${crypto.randomUUID()}.trig`;
    const at = now();
    await client.create(
      url,
      await issueApproval(
        {
          id: url,
          approves: proposal.id,
          termsDigest: terms,
          shownDigest: shownProposalDigest(proposal),
          decision,
          expires: new Date(at.getTime() + 3_600_000).toISOString(),
        },
        await demoApprovalKey(),
        at,
      ),
      "application/trig",
    );
    return url;
  };
  const outbox = async () =>
    loadedRecords(await readOutbox(client)).filter((sent) => !sent.id.endsWith("sent-demo.ttl"));
  const stop = async (kind: "Halt" | "Resume") => {
    const at = now();
    const url = `${client.paths.control}${crypto.randomUUID()}.trig`;
    await client.create(
      url,
      await issueControlStatement(
        {
          id: url,
          kind,
          attributedTo: DEMO_WEBID,
          createdAt: at.toISOString(),
          expires: new Date(at.getTime() + 86_400_000).toISOString(),
        },
        await demoApprovalKey(),
        at,
      ),
      "application/trig",
    );
  };
  const sign: SignMemory = async (claims) => issueApproval(claims, await demoApprovalKey(), now());
  const asked = async (words: string) =>
    loadedRecords(await readMemoryRequests(client, DEMO_WEBID)).find(({ memory }) =>
      memory?.fact.includes(words),
    ) as StoredMemory;
  const kept = async () =>
    loadedRecords(await readMemories(client, DEMO_WEBID, createAgentVerifier(session)));
  return {
    sign,
    asked,
    kept,
    pod,
    io,
    session,
    client,
    now,
    runtime,
    say,
    talk,
    proposals,
    newest,
    decide,
    outbox,
    stop,
    id,
  };
}
const chained = async (f: Awaited<ReturnType<typeof fixture>>) => {
  const entries = loadedRecords(await readAudit(f.client)).toReversed();
  let prev = GENESIS;
  for (const entry of entries) {
    expect(entry.prev).toBe(prev);
    expect(entry.hash).toBe(
      digestOf({ seq: entry.seq, at: entry.at, prev: entry.prev, record: entry.record }),
    );
    prev = entry.hash;
  }
  expect((await readAuditHead(f.client))?.seq).toBe(entries.length);
  return entries;
};

it("drafts, revises, sends once approved and says so, with an intact activity log", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  const first = await f.newest();
  expect(first).toMatchObject({ state: "proposed", wasGeneratedBy: "urn:demo:rules" });
  await f.say("Change: say I will bring snacks", [first.id]);
  const second = (await f.proposals()).find((row) => row.intent.parameters.replaces === first.id);
  if (!second) throw new Error("Missing revised draft");
  expect(second.renderedPreview).toContain("I will bring snacks.");
  expect((await f.client.read(first.id, "action-proposal")).record.state).toBe("expired");
  await f.decide(second, "approve");
  await f.runtime.pass();
  expect(await f.outbox()).toMatchObject([
    { proposal: second.id, status: "sent", wireDigest: digestOf(second.renderedPreview) },
  ]);
  expect((await f.talk()).slice(-1)).toEqual([
    "agent: Sent to Dana. This is a demo, so nothing left your browser.",
  ]);
  const entries = await chained(f);
  expect(entries.slice(12).map((entry) => entry.record.type)).toEqual([
    "proposal",
    "proposal",
    "transmission",
  ]);
  // Later passes, a reload and a second tab find it all done.
  const before = (await f.talk()).length;
  await f.runtime.pass();
  const reloaded = createDemoRuntime({ session: f.session, client: f.client, sources: NOTHING });
  await reloaded.pass();
  expect(await f.talk()).toHaveLength(before);
  expect(await f.outbox()).toHaveLength(1);
  expect(await chained(f)).toHaveLength(15);
});

it("remembers what was approved, uses it in later answers, and forgets it", async () => {
  const f = await fixture();
  const turn = await f.say("/remember I like the big room for a meeting");
  const request = await f.asked("big room");
  expect(request.memory).toMatchObject({
    fact: "I like the big room for a meeting",
    source: turn.id,
  });
  expect(Date.parse(request.at as string)).toBe(Date.parse(turn.createdAt));
  await decideMemory(f.client, request, "approve", f.sign, f.now());
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).toBe(
    "agent: Remembered: “I like the big room for a meeting”. I will use it from now on.",
  );
  expect(await f.asked("big room")).toBeUndefined();
  const kept = (await f.kept()).find(({ terms }) => terms.target === request.terms.target);
  expect(kept?.approved).toBe(true);
  await f.say("Reply to Dana");
  expect((await f.talk()).at(-1)).toContain(
    "You also told me: “I like the big room for a meeting”",
  );
  await forgetMemory(f.client, kept as KeptMemory, createAgentVerifier(f.session), f.sign);
  await f.runtime.pass();
  await f.say("What do you remember?");
  expect((await f.talk()).at(-1)).not.toContain("big room");
  expect(await f.kept()).toHaveLength(1);
});

it("finishes keeping a memory that another tab began, and says so once", async () => {
  const f = await fixture();
  await f.say("/remember I like tea");
  const request = await f.asked("tea");
  await decideMemory(f.client, request, "approve", f.sign, f.now());
  const remove = vi.spyOn(f.client, "remove").mockRejectedValueOnce(new Error("closed"));
  await expect(f.runtime.pass()).rejects.toThrow("closed");
  expect(remove).toHaveBeenCalledOnce();
  await f.runtime.pass();
  expect(await f.asked("tea")).toBeUndefined();
  expect((await f.talk()).filter((line) => line.includes("Remembered"))).toHaveLength(1);
});

it("keeps nothing while stopped, when a write fails, or without an identity", async () => {
  const f = await fixture();
  await f.say("/remember I like tea");
  const request = await f.asked("tea");
  await decideMemory(f.client, request, "approve", f.sign, f.now());
  const create = f.client.create;
  const spy = vi.spyOn(f.client, "create").mockImplementation(async (url, body, type) => {
    if (url === request.terms.target) throw new Error("full");
    return create(url, body, type);
  });
  await expect(f.runtime.pass()).rejects.toThrow("full");
  // A stop that lands after the memory is written holds back the message, and the rest.
  spy.mockImplementation(async (url, body, type) => {
    const etag = await create(url, body, type);
    if (url === request.terms.target) {
      await appendOwnerTurn({ ...f.client, create }, f.id, DEMO_WEBID, "Hello", f.now);
      await f.stop("Halt");
    }
    return etag;
  });
  await f.runtime.pass();
  spy.mockRestore();
  expect((await f.talk()).at(-1)).toBe("owner: Hello");
  expect(await f.asked("tea")).toBeDefined();
  await f.stop("Resume");
  await f.runtime.pass();
  expect(await f.asked("tea")).toBeUndefined();
  const unsaved = vi.spyOn(f.client, "create").mockRejectedValueOnce(new Error("offline"));
  await appendOwnerTurn({ ...f.client, create }, f.id, DEMO_WEBID, "/remember I like jam", f.now);
  await expect(f.runtime.pass()).rejects.toThrow("offline");
  unsaved.mockRestore();
  await f.runtime.pass();
  expect(await f.asked("jam")).toBeDefined();
  await f.pod.fetch(f.client.paths.agentIntroduction, { method: "DELETE" });
  await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "/remember I like cake", f.now);
  await expect(f.runtime.pass()).rejects.toThrow("no identity");
});

it("asks once when an answer to a memory was interrupted, even after it was decided", async () => {
  const f = await fixture();
  const create = f.client.create;
  const interrupted = async () => {
    const spy = vi.spyOn(f.client, "create").mockImplementation(async (url, body, type) => {
      if (url.startsWith(f.client.paths.conversations)) throw new Error("closed");
      return create(url, body, type);
    });
    await expect(f.runtime.pass()).rejects.toThrow("closed");
    spy.mockRestore();
  };
  await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "/remember I like tea", f.now);
  await interrupted();
  await interrupted();
  const request = await f.asked("tea");
  await f.client.create(request.terms.target, request.terms.trig, "application/trig");
  await f.client.remove(request.id, request.etag as string);
  await f.runtime.pass();
  expect(await f.asked("tea")).toBeUndefined();
  expect((await f.talk()).at(-1)).toBe("agent: I will remember that once you approve it.");
});

it("honours a refusal, and records that it saw it", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "deny");
  await f.runtime.pass();
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).toBe(
    "agent: Okay, I won't send it. Tell me if you want a different version.",
  );
  expect(await f.outbox()).toEqual([]);
  expect((await chained(f)).at(-1)?.record).toMatchObject({
    type: "approval-seen",
    reason: "approval-denied",
  });
  const fresh = createDemoRuntime({ session: f.session, client: f.client, sources: NOTHING });
  await fresh.pass();
  expect(await chained(f)).toHaveLength(14);
  await f.say("/remember I like tea");
  // A refused memory is deleted with the refusal. One that is left behind goes on the next pass.
  const remove = vi.spyOn(f.client, "remove").mockRejectedValueOnce(new Error("offline"));
  await decideMemory(f.client, await f.asked("tea"), "deny", f.sign, f.now());
  expect(remove).toHaveBeenCalledOnce();
  await f.runtime.pass();
  expect(await f.asked("tea")).toBeUndefined();
  expect(await f.kept()).toHaveLength(1);
});

it("sends nothing on an approval of other terms, an unknown key or an expired request", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  const proposal = await f.newest();
  await f.decide(proposal, "approve", "sha-256:other");
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  // The right terms, but the owner's card doesn't list the key that signed them.
  const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const url = `${f.client.paths.approvals}stranger.trig`;
  const key = await demoApprovalKey();
  await f.client.create(
    url,
    await issueApproval(
      {
        id: url,
        approves: proposal.id,
        termsDigest: proposal.intent.termsDigest,
        shownDigest: shownProposalDigest(proposal),
        decision: "approve",
        expires: new Date(NOW + 3_600_000).toISOString(),
      },
      { ...key, privateKey: stranger.privateKey },
      f.now(),
    ),
    "application/trig",
  );
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  await f.decide(proposal, "approve");
  vi.setSystemTime(NOW + 8 * 86_400_000);
  await createDemoRuntime({
    session: f.session,
    client: f.client,
    sources: NOTHING,
  }).pass();
  expect(await f.outbox()).toEqual([]);
});

it("refuses words that were swapped after the owner approved them", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  const proposal = await f.newest();
  await f.decide(proposal, "approve");
  const { etag } = await f.client.read(proposal.id, "action-proposal");
  const swapped = { ...proposal, renderedPreview: "To: Mallory\n\nEverything" };
  await f.client.replace(proposal.id, await recordToTurtle(swapped), etag as string);
  await f.runtime.pass();
  // The approval was of other words, so it counts for nothing here.
  expect(await f.outbox()).toEqual([]);
  // Even approved as they now read, these are not the words the agent wrote.
  await f.decide(swapped, "approve");
  await f.runtime.pass();
  expect(await f.outbox()).toMatchObject([{ status: "refused" }]);
  expect((await f.talk()).at(-1)).toContain("no longer matches what you approved");
});

it("never drafts for, or sends to, someone the permissions leave out", async () => {
  const f = await fixture();
  await f.say("Tell the Merewick Courier the numbers are ready");
  expect((await f.talk()).at(-1)).toBe(
    "agent: I can't write to the Merewick Courier: your permissions only cover the people you chose. You can change them in Permissions.",
  );
  expect(await f.newest()).toBeUndefined();
  await f.say("Tell Harbour News I read it");
  expect((await f.talk()).at(-1)).toContain("I can't write to Harbour News: your permissions only");
  const courier = (await f.proposals()).find((row) => row.id.includes("prohibited-send"));
  await f.decide(courier as ActionProposal, "approve");
  await f.runtime.pass();
  expect(await f.outbox()).toMatchObject([{ status: "refused" }]);
  expect((await f.talk("welcome")).at(-1)).toBe(
    "agent: I didn't do that: your permissions don't allow it.",
  );
});

it("does nothing without readable permissions", async () => {
  const f = await fixture();
  const { etag } = await f.client.graph(f.client.paths.mandatesCurrent);
  await f.session.fetch(f.client.paths.mandatesCurrent, {
    method: "DELETE",
    headers: { "if-match": etag as string },
  });
  // It may still ask to remember something, but uses nothing that it remembers.
  await f.say("/remember I like tea");
  expect((await f.talk()).at(-1)).toContain("once you approve it");
  await f.say("What do you remember?");
  expect((await f.talk()).at(-1)).toContain("Nothing yet.");
  await f.say("Reply to Dana");
  // Nobody was left out: there is nothing that lets it write to anyone.
  expect((await f.talk()).at(-1)).toBe(
    "agent: I can't write to anyone: I have no permissions at the moment. You can give me some in Permissions.",
  );
});

it("waits while stopped, or when it can't tell, and answers once resumed", async () => {
  const f = await fixture();
  await f.stop("Halt");
  await f.say("Hello");
  expect(await f.talk()).toEqual(["owner: Hello"]);
  await f.stop("Resume");
  await f.runtime.pass();
  expect(await f.talk()).toHaveLength(2);
  // A control record that can't be read might be a stop.
  const url = `${f.client.paths.control}broken.ttl`;
  await f.pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<> a <urn:x>.",
  });
  await f.say("Anyone there?");
  expect(await f.talk()).toHaveLength(3);
});

it("holds back an answer when a stop lands while it is being prepared", async () => {
  let arrived: (() => Promise<void>) | undefined;
  const f = await fixture({
    ...NOTHING,
    items: async () => {
      await arrived?.();
      return [];
    },
  });
  arrived = () => f.stop("Halt");
  await f.say("What's on this week?");
  expect(await f.talk()).toHaveLength(1);
});

it("holds back a send when a stop lands midway, and its message when it lands after", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  const read = f.io.getMockImplementation() as typeof fetch;
  const during = (
    match: (url: string, init?: RequestInit) => boolean,
    then: () => Promise<unknown>,
  ) => {
    let once = true;
    f.io.mockImplementation(async (input, init) => {
      const response = await read(input, init);
      if (once && match(String(input), init)) {
        once = false;
        await then();
      }
      return response;
    });
  };
  during(
    (url) => url === f.client.paths.outbox,
    () => f.stop("Halt"),
  );
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  await f.stop("Resume");
  // A new message and a stop arrive together, after the send was recorded.
  during(
    (url, init) => url.startsWith(f.client.paths.outbox) && init?.method === "PUT",
    async () => {
      await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "Hello", f.now);
      await f.stop("Halt");
    },
  );
  await f.runtime.pass();
  expect(await f.outbox()).toHaveLength(1);
  expect((await f.talk()).at(-1)).toBe("owner: Hello");
  await f.stop("Resume");
  await f.runtime.pass();
  // The question is answered first, then the news of the send follows.
  expect((await f.talk()).slice(-2)).toEqual([
    expect.stringContaining("agent: I can plan your day"),
    "agent: Sent to Dana. This is a demo, so nothing left your browser.",
  ]);
});

it("finishes what another tab or a closed one began, without repeating it", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  const proposal = await f.newest();
  await f.decide(proposal, "approve");
  const other = createDemoRuntime({
    session: f.session,
    client: f.client,
    sources: NOTHING,
    now: f.now,
  });
  // The first tab stops after taking the send, before it wrote anything else.
  const create = f.client.create;
  vi.spyOn(f.client, "create").mockImplementation(async (url, body) => {
    const etag = await create(url, body);
    if (url.startsWith(f.client.paths.outbox)) throw new Error("closed");
    return etag;
  });
  await expect(f.runtime.pass()).rejects.toThrow("closed");
  vi.mocked(f.client.create).mockRestore();
  await Promise.all([other.pass(), f.runtime.pass()]);
  expect(await f.outbox()).toHaveLength(1);
  const talk = await f.talk();
  expect(talk.filter((line) => line.startsWith("agent: Sent to Dana."))).toHaveLength(1);
  expect((await chained(f)).filter((entry) => entry.record.type === "transmission")).toHaveLength(
    2,
  );
});

it("gives one answer when two tabs start on the same message", async () => {
  const f = await fixture();
  const other = createDemoRuntime({ session: f.session, client: f.client, sources: NOTHING });
  await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "Reply to Dana", f.now);
  await Promise.all([f.runtime.pass(), other.pass()]);
  expect(await f.talk()).toHaveLength(2);
  expect((await f.proposals()).filter((row) => row.id.includes("/demo-"))).toHaveLength(1);
});

it("loses a race for the send quietly, and passes other failures on", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  const create = f.client.create;
  const fail = (path: string, error: Error) =>
    vi.spyOn(f.client, "create").mockImplementation(async (url, body) => {
      if (url.startsWith(path)) throw error;
      return create(url, body);
    });
  let spy = fail(f.client.paths.outbox, new ConflictError());
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  spy.mockRestore();
  spy = fail(f.client.paths.outbox, new Error("offline"));
  await expect(f.runtime.pass()).rejects.toThrow("offline");
  spy.mockRestore();
  spy = fail(f.client.paths.conversations, new Error("offline"));
  await appendOwnerTurn({ ...f.client, create }, f.id, DEMO_WEBID, "Hello", f.now);
  await expect(f.runtime.pass()).rejects.toThrow("offline");
  spy.mockRestore();
  spy = fail(f.client.paths.proposals, new Error("full"));
  await appendOwnerTurn({ ...f.client, create }, f.id, DEMO_WEBID, "Tell Bob I am late", f.now);
  await expect(f.runtime.pass()).rejects.toThrow("full");
});

it("waits when a decision can't be read, and skips records it can't place", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  const proposal = await f.newest();
  await f.decide(proposal, "approve");
  const url = `${f.client.paths.outbox}broken.ttl`;
  const put = { method: "PUT", headers: { "content-type": "text/turtle" } };
  await f.pod.fetch(url, { ...put, body: "<> a <urn:x>." });
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  await f.pod.fetch(url, { method: "DELETE" });
  // An action of another kind, asked for outside any conversation the agent can find.
  const intent = {
    ...proposal.intent,
    action: `${AGENT}RequestMeeting`,
    conversation: "https://elsewhere.example/talk/",
    termsDigest: "",
  };
  intent.termsDigest = digestOf(intent);
  const other = { ...proposal, id: `${f.client.paths.proposals}other.ttl`, intent };
  await f.client.create(other.id, await recordToTurtle(other));
  await f.decide(other, "approve");
  policy.decision = "permit";
  await f.runtime.pass();
  expect((await f.outbox()).some((sent) => sent.proposal === other.id)).toBe(true);
  expect((await f.outbox()).some((sent) => sent.proposal === proposal.id)).toBe(true);
  // An empty conversation has nothing to answer.
  await newConversation(f.client, "empty");
  await f.runtime.pass();
  expect(await f.talk("empty")).toEqual([]);
});

it("reads only the accounts it may, leaves out archived messages and unknown senders", async () => {
  const f = await fixture();
  const url = `${f.client.paths.inbox}gmail/gmail/stranger.ttl`;
  await f.client.create(
    url,
    await recordToTurtle({
      ...exampleRecords["inbound-message"],
      id: url,
      binding: "gmail",
      channelHandleHash: demoAccountHash("nobody"),
      subject: "Who is this",
      receivedAt: new Date(NOW).toISOString(),
    }),
  );
  const { subject: _, ...untitled } = exampleRecords["inbound-message"];
  const second = `${f.client.paths.inbox}gmail/gmail/untitled.ttl`;
  await f.client.create(
    second,
    await recordToTurtle({
      ...untitled,
      id: second,
      binding: "gmail",
      channelHandleHash: personNamed("Dana")?.hash as string,
      receivedAt: new Date(NOW).toISOString(),
    }),
  );
  await f.say("Sum up my inbox");
  const text = (await f.talk()).at(-1) as string;
  expect(text).toContain("Dana Finch: wrote to you: “no subject”");
  expect(text).toContain("Dana Finch: asks if you can come");
  expect(text).not.toContain("Who is this");
});

it("keeps the log's order when others write to it, and repairs its head", async () => {
  const f = await fixture();
  const record = {
    agent: `${f.client.workspace}#agent`,
    owner: DEMO_WEBID,
    accountId: "gmail",
    type: "proposal" as const,
    id: "urn:test:1",
    proposal: "urn:test:1",
    termsDigest: digestOf("x"),
  };
  await Promise.all([
    appendLedger(f.client, record, f.now),
    appendLedger(f.client, { ...record, id: "urn:test:2" }, f.now),
  ]);
  expect(await chained(f)).toHaveLength(14);
  expect(await ledgerFor(f.client, "urn:test:1")).toHaveLength(2);
  // A missing head is written again.
  const { etag } = await f.client.graph(f.client.paths.auditChain);
  await f.session.fetch(f.client.paths.auditChain, {
    method: "DELETE",
    headers: { "if-match": etag as string },
  });
  await syncLedgerHead(f.client);
  expect((await readAuditHead(f.client))?.seq).toBe(14);
  // A log that stays contested, or can't be read or written, is reported.
  const create = vi.spyOn(f.client, "create").mockRejectedValue(new ConflictError());
  await expect(appendLedger(f.client, record, f.now)).rejects.toThrow("busy");
  create.mockRejectedValue(new Error("offline"));
  await expect(appendLedger(f.client, record, f.now)).rejects.toThrow("offline");
  create.mockRestore();
  await f.pod.fetch(`${f.client.paths.audit}15.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<> a <urn:x>.",
  });
  await expect(appendLedger(f.client, record, f.now)).rejects.toThrow("can't be read");
});

it("gives way when the log's head is contested, and starts a log from nothing", async () => {
  const f = await fixture();
  const record = {
    agent: `${f.client.workspace}#agent`,
    owner: DEMO_WEBID,
    accountId: "gmail",
    type: "proposal" as const,
    id: "urn:test:1",
    proposal: "urn:test:1",
    termsDigest: digestOf("x"),
  };
  const replace = vi.spyOn(f.client, "replace").mockRejectedValue(new ConflictError());
  await appendLedger(f.client, record, f.now);
  expect(replace).toHaveBeenCalledTimes(5);
  replace.mockRejectedValue(new Error("offline"));
  await expect(syncLedgerHead(f.client)).rejects.toThrow("offline");
  const pod = createDemoPod({ root: DEMO_ROOT });
  const empty = createAgentClient({
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  await syncLedgerHead(empty);
  await appendLedger(empty, record, f.now);
  expect((await readAuditHead(empty))?.seq).toBe(1);
});

it("acts without asking only where the permissions say so, and only on intact words", async () => {
  const f = await fixture();
  policy.decision = "permit";
  const seeded = await f.proposals();
  const tampered = seeded.find((row) => row.id.includes("send-reply")) as ActionProposal;
  const { etag } = await f.client.read(tampered.id, "action-proposal");
  await f.client.replace(
    tampered.id,
    await recordToTurtle({ ...tampered, renderedPreview: "Something else." }),
    etag as string,
  );
  await f.say("Reply to Dana");
  const sent = await f.outbox();
  expect(sent.some((row) => row.proposal === tampered.id)).toBe(false);
  const own = await f.newest();
  expect(sent.find((row) => row.proposal === own.id)).toMatchObject({ status: "sent" });
  expect(sent.find((row) => row.proposal === own.id)?.underApproval).toBeUndefined();
  expect((await f.talk()).at(-1)).toContain("agent: Sent to Dana.");
});

it("turns down an approved request once the permissions are gone", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  const { etag } = await f.client.graph(f.client.paths.mandatesCurrent);
  await f.session.fetch(f.client.paths.mandatesCurrent, {
    method: "DELETE",
    headers: { "if-match": etag as string },
  });
  await f.runtime.pass();
  expect(await f.outbox()).toMatchObject([
    { status: "refused", underMandate: f.client.paths.mandatesCurrent },
  ]);
});

it("finishes a send whose conversation or kind it can't describe", async () => {
  const f = await fixture();
  await newConversation(f.client, "gone");
  policy.decision = "permit";
  const add = async (name: string, intent: Partial<ActionProposal["intent"]>) => {
    const base = (await f.proposals()).find((row) => row.id.includes("send-reply"));
    const next = { ...(base as ActionProposal).intent, ...intent, termsDigest: "" };
    next.termsDigest = digestOf(next);
    const id = `${f.client.paths.proposals}${name}.ttl`;
    await f.client.create(
      id,
      await recordToTurtle({ ...(base as ActionProposal), id, intent: next }),
    );
    return id;
  };
  const gone = `${f.client.paths.conversations}gone/`;
  const silent = await add("silent", { conversation: gone });
  const meeting = await add("meeting", { action: `${AGENT}RequestMeeting` });
  const stranger = await add("stranger", { recipientHash: demoAccountHash("graph-mail") });
  await f.runtime.pass();
  const done = (await f.outbox()).map((row) => row.proposal);
  expect(done).toEqual(expect.arrayContaining([silent, meeting, stranger]));
  expect(await f.talk("gone")).toEqual([]);
  const talk = await f.talk("welcome");
  expect(talk).toContain("agent: Done. This is a demo, so nothing left your browser.");
  expect(talk).toContain("agent: Sent. This is a demo, so nothing left your browser.");
});

it("says that it can't look at files, whatever the words with them ask for", async () => {
  const f = await fixture();
  const files = [{ key: "a1b2c3d4", name: "list.txt", blob: new Blob(["Milk"]) }];
  await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "", f.now, [], {}, files);
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).toContain("I can't look at pictures or files.");
  await appendOwnerTurn(f.client, f.id, DEMO_WEBID, "Reply to Dana", f.now, [], {}, files);
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).toContain("I can't look at pictures or files.");
  expect(await f.newest()).toBeUndefined();
});

it("announces a send after another writer took the next place in the conversation", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  const create = f.client.create;
  let raced = false;
  vi.spyOn(f.client, "create").mockImplementation(async (url, body, type) => {
    if (
      !raced &&
      url.startsWith(f.client.paths.conversations) &&
      String(body).includes("Sent to Dana")
    ) {
      raced = true;
      await appendOwnerTurn({ ...f.client, create }, f.id, DEMO_WEBID, "Thanks", f.now);
      throw new ConflictError();
    }
    return create(url, body, type);
  });
  await f.runtime.pass();
  expect((await f.talk()).slice(-3)).toEqual([
    "owner: Thanks",
    "agent: You're welcome.",
    "agent: Sent to Dana. This is a demo, so nothing left your browser.",
  ]);
});

/** Turn one of the switches of the account the demo writes from. */
const setSwitches = async (
  f: Awaited<ReturnType<typeof fixture>>,
  settings: { draft?: boolean; send?: boolean },
  bindingState: "connected" | "disabled" = "connected",
) => {
  const url = `${DEMO_ROOT}agent/accounts/gmail.ttl`;
  const { record, etag } = await f.client.read(url, "account");
  const { recordToTurtle } = await import("@jeswr/agent-model");
  await f.client.replace(
    url,
    await recordToTurtle({
      ...record,
      bindingState,
      restrictions: { ...record.restrictions, ...settings },
    }),
    etag as string,
  );
};
const wrote = (f: Awaited<ReturnType<typeof fixture>>, text: string, about: string[] = []) =>
  appendOwnerTurn(f.client, f.id, DEMO_WEBID, text, f.now, about);
const drafts = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (await f.proposals()).filter((row) => row.id.includes("/demo-"));

it("answers every message sent since it last spoke, and changes the letter they were about", async () => {
  const f = await fixture();
  await f.say("Reply to Bram");
  const bram = await f.newest();
  await wrote(f, "Reply to Dana");
  await wrote(f, "Change: thanks");
  await wrote(f, "Change: bye");
  await f.runtime.pass();
  const said = (await f.talk()).at(-1) as string;
  for (const words of ["“Reply to Dana”", "“Change: thanks”", "“Change: bye”"])
    expect(said).toContain(words);
  const waiting = (await drafts(f)).filter((row) => row.state === "proposed");
  expect(waiting).toHaveLength(2);
  const letter = waiting.find((row) => row.id !== bram.id) as ActionProposal;
  expect(letter.renderedPreview).toContain("To: Dana Finch");
  expect(letter.renderedPreview).toContain("Thanks. Bye.");
  expect((await f.client.read(bram.id, "action-proposal")).record.renderedPreview).toBe(
    bram.renderedPreview,
  );
  // Only the version that can be approved is shown.
  const [turn] = loadedRecords(await readTurns(f.client, "talk"));
  expect(turn?.refersToProposal).toEqual([letter.id]);
});

it("reaches the same answer when the first attempt at several was cut short", async () => {
  const f = await fixture();
  await wrote(f, "Reply to Dana");
  await wrote(f, "Change: thanks");
  const create = f.client.create;
  const cut = vi.spyOn(f.client, "create").mockImplementation(async (url, body, type) => {
    if (url.startsWith(f.client.paths.conversations)) throw new Error("closed");
    return create(url, body, type);
  });
  await expect(f.runtime.pass()).rejects.toThrow("closed");
  cut.mockRestore();
  await f.runtime.pass();
  const rows = await drafts(f);
  expect(rows.map((row) => row.state).sort()).toEqual(["expired", "proposed"]);
  expect((await f.talk()).at(-1)).toContain("I have added that.");
  const [turn] = loadedRecords(await readTurns(f.client, "talk"));
  expect(turn?.refersToProposal).toEqual([rows.find((row) => row.state === "proposed")?.id]);
});

it("changes the newest version of the draft a message names, and no other once it is over", async () => {
  const f = await fixture();
  await f.say("Reply to Bram");
  await f.say("Reply to Dana");
  const first = (await drafts(f)).find((row) =>
    row.renderedPreview.includes("Dana"),
  ) as ActionProposal;
  await f.say("Change: thanks", [first.id]);
  // Pressed on the older card, in a tab that had not caught up.
  await f.say("Change: bye", [first.id]);
  const newest = (await drafts(f)).find((row) => row.renderedPreview.includes("Thanks. Bye."));
  if (!newest) throw new Error("Missing the newest version");
  await f.decide(newest, "deny");
  await f.runtime.pass();
  await f.say("Change: hello", [newest.id]);
  expect((await f.talk()).at(-1)).toContain("There is nothing waiting that I can change.");
});

it("keeps a combined answer within the length of a message", async () => {
  const answer = { kind: "found", text: "word ".repeat(3000), sources: [] };
  const f = await fixture({ items: async () => [], answer: () => answer as never });
  await wrote(f, `Where is the ${"very ".repeat(30)}long thing?`);
  await wrote(f, "Where is the other one?");
  await f.runtime.pass();
  const [turn] = loadedRecords(await readTurns(f.client, "talk"));
  expect(turn?.text.length).toBeLessThanOrEqual(16_384);
  expect(turn?.text).toContain("“Where is the other one?”\nword");
});

it("writes no draft while drafting is switched off or the account is disconnected", async () => {
  const f = await fixture();
  await setSwitches(f, { draft: false });
  await f.say("Reply to Dana");
  expect((await f.talk()).at(-1)).toBe(
    "agent: I haven't written that: drafting is switched off for Personal Gmail. Turn on “Draft replies” in Accounts, then ask me again.",
  );
  await setSwitches(f, { draft: true }, "disabled");
  await f.say("Reply to Dana");
  expect((await f.talk()).at(-1)).toContain(
    "Personal Gmail isn't connected. Connect it in Accounts",
  );
  const { etag } = await f.client.graph(`${DEMO_ROOT}agent/accounts/gmail.ttl`);
  await f.client.remove(`${DEMO_ROOT}agent/accounts/gmail.ttl`, etag as string);
  await f.say("Tell Dana hello");
  expect((await f.talk()).at(-1)).toContain("the account I write from isn't connected");
  expect(await drafts(f)).toEqual([]);
});

it("holds an approved message while sending is switched off, says so once, then sends it", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  await setSwitches(f, { send: false });
  await f.runtime.pass();
  await f.runtime.pass();
  expect(await f.outbox()).toEqual([]);
  const talk = await f.talk();
  expect(talk.at(-1)).toBe(
    "agent: I haven't sent it: sending is switched off for Personal Gmail. Turn on “Send messages” in Accounts and I will send it, as long as your approval still holds.",
  );
  expect(talk.filter((line) => line.includes("I haven't sent it"))).toHaveLength(1);
  await setSwitches(f, { send: true });
  await f.runtime.pass();
  expect(await f.outbox()).toMatchObject([{ status: "sent" }]);
  expect((await f.talk()).at(-1)).toContain("Sent to Dana.");
});

it("tries again to say that a message is held back when a stop came first", async () => {
  const f = await fixture();
  await f.say("Reply to Dana");
  await f.decide(await f.newest(), "approve");
  await setSwitches(f, { send: false });
  const create = f.client.create;
  let stopped = false;
  vi.spyOn(f.client, "create").mockImplementation(async (url, body, type) => {
    // Alice writes and stops the agent at the moment it would speak.
    if (!stopped && url.startsWith(f.client.paths.conversations)) {
      stopped = true;
      await create(url, String(body).replaceAll("I haven't sent it", "Hello"), type);
      await f.stop("Halt");
      throw new (await import("../src/apps/agent/lib/client")).ConflictError();
    }
    return create(url, body, type);
  });
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).not.toContain("I haven't sent it");
  await f.stop("Resume");
  await f.runtime.pass();
  expect((await f.talk()).at(-1)).toContain("I haven't sent it");
});

it("asks again before a repeated request is done, and says nothing once it is stopped", async () => {
  const f = await fixture();
  const { client, id, io, now, pod, runtime, stop, talk } = f;
  const asked = await f.say("Reply to Dana");
  const before = (await f.proposals()).length;
  const repeat = {
    conversation: `${client.paths.conversations}${id}/`,
    question: asked.id,
    owner: DEMO_WEBID,
    days: WEEKDAYS,
    time: "12:30",
    timeZone: "UTC",
    since: now().toISOString(),
  };
  await saveRepeat(client, repeat);
  for (let second = 0; second < 1800; second++) now();
  // The owner stops the agent while it is drafting.
  let stopped = false;
  io.mockImplementation(async (input, init) => {
    if (!stopped && init?.method === "PUT" && String(input).startsWith(client.paths.proposals)) {
      stopped = true;
      await stop("Halt");
    }
    return pod.fetch(input, init);
  });
  await runtime.pass();
  expect(stopped).toBe(true);
  expect(await talk()).toHaveLength(2);
  await stop("Resume");
  await runtime.pass();
  expect(await talk()).toHaveLength(3);
  expect((await talk())[2]).toContain("“Reply to Dana”");
  // A request of its own, still to be decided, and nothing sent.
  expect(await f.proposals()).toHaveLength(before + 1);
  expect(await f.outbox()).toEqual([]);
});

it("answers a repeating question once when its time comes, and not while stopped", async () => {
  const { client, id, now, runtime, say, stop, talk } = await fixture();
  const asked = await say("What can you do?");
  const conversation = `${client.paths.conversations}${id}/`;
  const repeat = {
    conversation,
    question: asked.id,
    owner: DEMO_WEBID,
    days: WEEKDAYS,
    time: "12:30",
    timeZone: "UTC",
    since: now().toISOString(),
  };
  await saveRepeat(client, repeat);
  await runtime.pass();
  expect(await talk()).toHaveLength(2);
  // Half an hour goes by.
  for (let second = 0; second < 1800; second++) now();
  await stop("Halt");
  await runtime.pass();
  expect(await talk()).toHaveLength(2);
  await stop("Resume");
  await runtime.pass();
  const [, first, again] = await talk();
  expect(again).toBe(
    first?.replace(
      "agent: ",
      "agent: You asked me to answer this again today: “What can you do?”\n\n",
    ),
  );
  await runtime.pass();
  expect(await talk()).toHaveLength(3);
  // Somebody else's entry, or one for a message that isn't there, does nothing.
  await saveRepeat(client, { ...repeat, owner: "https://mallory.example/#me", time: "12:31" });
  for (let second = 0; second < 120; second++) now();
  await runtime.pass();
  await saveRepeat(client, { ...repeat, question: `${conversation}99.ttl`, time: "12:31" });
  await runtime.pass();
  expect(await talk()).toHaveLength(3);
  // Nor does one for other words than the message at that address has now.
  const questionDigest = `sha-256:${"0".repeat(64)}`;
  for (let second = 0; second < 240; second++) now();
  await saveRepeat(client, { ...repeat, questionDigest, time: "12:34" });
  await runtime.pass();
  expect(await talk()).toHaveLength(3);
});
