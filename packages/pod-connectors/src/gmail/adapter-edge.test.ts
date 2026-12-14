// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it, vi } from "vitest";
import { RunBudgetExceededError } from "../core/budget.js";
import { runImport } from "../core/import-runner.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  fixtureFetch,
  ownerOnlyFixtureChecks,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import type { ConnectorState, FixtureRoute, ImportContext } from "../core/types.js";
import { gmailAdapter } from "./adapter.js";
import { GMAIL_API, GMAIL_FIXTURES } from "./fixtures.js";
import { FullSyncJournal } from "./full-sync.js";

const ROOT = `${TEST_POD_ROOT}integrations/gmail/`;
const ACCOUNT = `${ROOT}mail/alex~40example.test/`;
const LUNCH_1 = `${ACCOUNT}messages/gmail-m1.ttl`;
const RECEIPT = `${ACCOUNT}messages/gmail-m3.ttl`;

function setup() {
  const pod = createMemoryPod();
  let transport = pod.fetch;
  const podWriter = createFetchPodWriter({
    ...ownerOnlyFixtureChecks,
    adapterId: "gmail",
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: (input, init) => transport(input, init),
  });
  const run = (routes: readonly FixtureRoute[], state?: ConnectorState) => {
    const api = vi.fn(fixtureFetch("gmail", routes));
    return {
      api,
      result: runImport({
        adapter: gmailAdapter,
        mode: "live",
        sourceAuth: { fetch: api },
        podWriter,
        state,
      }),
    };
  };
  return { pod, run, transport: (fetch: typeof globalThis.fetch) => (transport = fetch) };
}

const without = (...parts: string[]) =>
  GMAIL_FIXTURES.filter((r) => !parts.some((part) => r.url.endsWith(part)));

describe("Gmail sparse list responses", () => {
  it("imports mail when the label list is absent, keeping messages out of user folders", async () => {
    const { pod, run } = setup();
    const report = await run([...without("/labels"), { url: `${GMAIL_API}/labels`, json: {} }])
      .result;
    expect(report.cursor).toBe("1000");
    expect(pod.get(LUNCH_1)).toBeDefined();
    expect(pod.get(RECEIPT)).toBeDefined();
    expect(pod.urls().filter((url) => url.includes("/folders/Label_1"))).toEqual([]);
  });

  it("ignores null and unsafe label rows", async () => {
    const { pod, run } = setup();
    const report = await run([
      ...without("/labels"),
      {
        url: `${GMAIL_API}/labels`,
        json: { labels: [null, { id: "../escape", name: "Escape", type: "user" }] },
      },
    ]).result;
    expect(report.cursor).toBe("1000");
    expect(pod.get(LUNCH_1)).toBeDefined();
    expect(pod.urls().filter((url) => /escape/i.test(url))).toEqual([]);
  });

  it("treats a message page without a messages array as empty", async () => {
    const { pod, run } = setup();
    const report = await run([...without("/messages"), { url: `${GMAIL_API}/messages`, json: {} }])
      .result;
    expect(report.cursor).toBe("1000");
    expect(pod.urls().filter((url) => url.includes("/messages/gmail-"))).toEqual([]);
  });
});

describe("Gmail full-resync sweep", () => {
  it("never follows a container member outside the account's messages container", async () => {
    const { pod, run, transport } = setup();
    await run(GMAIL_FIXTURES).result;
    const container = `${ACCOUNT}messages/`;
    const foreign = `${TEST_POD_ROOT}private/diary.ttl`;
    const requested: string[] = [];
    transport(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      requested.push(`${method} ${url}`);
      if (url === container && method === "GET")
        return new Response(`<${container}> <http://www.w3.org/ns/ldp#contains> <${foreign}> .`, {
          status: 200,
          headers: { "content-type": "text/turtle" },
        });
      return pod.fetch(input, init);
    });
    const report = await run([
      ...without("/messages"),
      { url: `${GMAIL_API}/messages`, json: { messages: [] } },
    ]).result;
    expect(report.cursor).toBe("1000");
    expect(requested).toContain(`GET ${container}`);
    expect(requested.filter((entry) => entry.includes("private/diary"))).toEqual([]);
    // The tampered listing names no stored message, so nothing is swept.
    expect(pod.get(LUNCH_1)).toBeDefined();
  });
});

describe("Gmail history pages with missing members", () => {
  async function imported() {
    const ctx = setup();
    const first = await ctx.run(GMAIL_FIXTURES).result;
    return { ...ctx, state: first.state };
  }
  const base = GMAIL_FIXTURES.filter((r) => !r.url.includes("/messages"));

  it("keeps the stored cursor when a history page carries neither records nor a history id", async () => {
    const { pod, run, state } = await imported();
    const report = await run([...base, { url: `${GMAIL_API}/history`, json: {} }], state).result;
    expect(report.cursor).toBe("1000");
    expect(pod.get(LUNCH_1)).toBeDefined();
  });

  it("ignores a deletion record whose message id is unusable", async () => {
    const { pod, run, state } = await imported();
    const before = pod.urls();
    const report = await run(
      [
        ...base,
        {
          url: `${GMAIL_API}/history`,
          json: {
            history: [{ id: "1001", messagesDeleted: [{ message: { id: "../m1" } }, {}] }],
            historyId: "1001",
          },
        },
      ],
      state,
    ).result;
    expect(report.cursor).toBe("1001");
    expect(pod.urls()).toEqual(before);
  });
});

describe("Gmail full-sync journal validation", () => {
  const AccountSlug = "mail/alex~40example.test/";
  const Journal = `${ROOT}${AccountSlug}_full-sync.ttl`;
  function context() {
    const pod = createMemoryPod();
    const writer = createFetchPodWriter({
      adapterId: "gmail",
      webId: TEST_WEBID,
      profileDocumentUrl: TEST_PROFILE_DOC,
      podRoot: TEST_POD_ROOT,
      fetch: pod.fetch,
    });
    const ctx = {
      resolve: writer.resolve,
      read: async (slug: string) => (await writer.read(slug))?.dataset,
      write: (doc: Parameters<ImportContext["write"]>[0]) => writer.write(doc),
      remove: (slug: string) => writer.remove?.(slug) ?? Promise.resolve(),
    } as unknown as ImportContext;
    return { pod, ctx };
  }
  const member = `${AccountSlug}messages/gmail-000001.ttl`;

  it("rejects a stored page token longer than Gmail issues", async () => {
    const { ctx } = context();
    const journal = await FullSyncJournal.load(ctx, AccountSlug, "1000");
    journal.pageToken = "p".repeat(4097);
    await journal.save();
    await expect(FullSyncJournal.load(ctx, AccountSlug, "1000")).rejects.toThrow(
      "Invalid Gmail full-sync journal.",
    );
    journal.pageToken = "p".repeat(4096);
    await journal.save();
    expect((await FullSyncJournal.load(ctx, AccountSlug, "1000")).pageToken).toHaveLength(4096);
  });

  it("rejects a stored member outside the account root", async () => {
    const { pod, ctx } = context();
    const journal = await FullSyncJournal.load(ctx, AccountSlug, "1000");
    journal.remember(member);
    await journal.save();
    const stored = pod.get(Journal) ?? "";
    const tampered = stored.split("mail/alex~40example.test/messages/").join("other/messages/");
    expect(tampered).not.toBe(stored);
    const put = await pod.fetch(Journal, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: tampered,
    });
    expect(put.ok).toBe(true);
    await expect(FullSyncJournal.load(ctx, AccountSlug, "1000")).rejects.toThrow(
      "Invalid Gmail full-sync journal member.",
    );
  });

  it("refuses a member that alone exceeds the retained-byte bound", async () => {
    const { ctx } = context();
    const journal = await FullSyncJournal.load(ctx, AccountSlug, "1000");
    journal.remember(member);
    const error = (() => {
      try {
        journal.remember("m".repeat(16 * 1024 * 1024));
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(RunBudgetExceededError);
    expect(error).toMatchObject({ resource: "bytes", limit: 16 * 1024 * 1024 });
    expect([...journal.seen]).toEqual([member]);
  });

  it("refuses more retained members than a run may count", { timeout: 120_000 }, async () => {
    const { ctx } = context();
    const journal = await FullSyncJournal.load(ctx, AccountSlug, "1000");
    // Short unique names stay under the byte bound, so the member count is what trips.
    for (let i = 0; i < 2_000_000; i++) journal.remember(i.toString(36));
    expect(journal.seen.size).toBe(2_000_000);
    expect(journal.persistable).toBe(false);
    const error = (() => {
      try {
        journal.remember("overflow");
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(RunBudgetExceededError);
    expect(error).toMatchObject({ resource: "items", limit: 2_000_000 });
    expect(journal.seen.has("overflow")).toBe(false);
    // A member already retained is still accepted.
    expect(() => journal.complete("0")).not.toThrow();
  });
});
