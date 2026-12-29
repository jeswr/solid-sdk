// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { recordToTurtle } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { parseAs2Message } from "@jeswr/solid-chat-interop";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messageParts, pageFor, plainText } from "../src/apps/agent/lib/chips";
import { ConflictError, createAgentClient } from "../src/apps/agent/lib/client";
import {
  appendOwnerTurn,
  conversationTitle,
  isConversationUnread,
  knownThread,
  newConversation,
  nextTurnNumber,
  progressPollDelay,
  readConversationList,
  readThread,
  replyPollDelay,
  TURN_TEXT_LIMIT,
} from "../src/apps/agent/lib/conversation";
import {
  archiveKey,
  deviceState,
  readMarkerKey,
  saveDeviceState,
  saveTabState,
  tabState,
} from "../src/apps/agent/lib/device-state";
import {
  messageSender,
  replyRequest,
  structuredCards,
  triageLabel,
} from "../src/apps/agent/lib/inbox";
import { loadedRecords, readInbox, readInboxes, readTurns } from "../src/apps/agent/lib/readers";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const BASE = `${DEMO_ROOT}agent/`;
const conversation = `${BASE}conversations/thread/`;
const clientFor = (fetch: typeof globalThis.fetch) =>
  createAgentClient({ fetch, storage: DEMO_ROOT, workspace: BASE });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("conversation turns", () => {
  it("numbers numerically across gaps and rejects ambiguous or unsafe members", () => {
    expect(nextTurnNumber([], conversation)).toBe(0);
    expect(
      nextTurnNumber(
        [10, 2, 0, 9].map((n) => `${conversation}${n}.ttl`),
        conversation,
      ),
    ).toBe(11);
    for (const url of [
      "https://other.example/1.ttl",
      `${conversation}x.ttl`,
      `${conversation}01.ttl`,
      `${conversation}nested/1.ttl`,
      `${conversation}${Number.MAX_SAFE_INTEGER}.ttl`,
      `${conversation}99999999999999999.ttl`,
    ])
      expect(() => nextTurnNumber([url], conversation)).toThrow();
  });
  it("writes immutable agent-model turns interoperable as canonical as:Note", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const spy = vi.fn(pod.fetch);
    const client = clientFor(spy);
    expect(await newConversation(client, "thread")).toBe("thread");
    const first = await appendOwnerTurn(client, "thread", DEMO_WEBID, "Hello <b>agent</b>");
    expect(first.id).toBe(`${conversation}0.ttl`);
    const doc = await client.graph(first.id);
    expect(parseAs2Message(first.id, doc.dataset)).toMatchObject({
      content: "Hello <b>agent</b>",
      author: DEMO_WEBID,
      mediaType: "text/plain",
    });
    expect(loadedRecords(await readTurns(client, "thread"))[0]).toEqual(first);
    expect(
      spy.mock.calls.find(([url, init]) => url === first.id && init?.method === "PUT")?.[1]
        ?.headers,
    ).toMatchObject({ "if-none-match": "*" });
    const headers = spy.mock.calls.find(
      ([url, init]) => url === conversation && init?.method === "PUT",
    )?.[1]?.headers;
    expect(headers).toMatchObject({
      link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
    });
    const second = await appendOwnerTurn(
      client,
      "thread",
      DEMO_WEBID,
      "Second",
      () => new Date("2026-11-01T12:00:00Z"),
    );
    expect(second.id).toBe(`${conversation}1.ttl`);
    expect(second.createdAt).toBe("2026-11-01T12:00:00.000Z");
    expect(await newConversation(client)).toMatch(/^[0-9a-f-]{36}$/);
    await expect(newConversation(client, "../bad")).rejects.toThrow();
    await expect(newConversation(client, "thread")).rejects.toBeInstanceOf(ConflictError);
  });
  it("starts a second conversation on a server that answers 409 for an existing folder", async () => {
    // Community Solid Server's answer; the demo pod gives 412. This used to fail every
    // conversation after the first.
    const pod = createDemoPod({ root: DEMO_ROOT });
    const client = clientFor(async (url, init) => {
      const response = await pod.fetch(url, init);
      return response.status === 412 && String(url).endsWith("/")
        ? new Response(null, { status: 409 })
        : response;
    });
    expect(await newConversation(client, "one")).toBe("one");
    expect(await newConversation(client, "two")).toBe("two");
    await expect(newConversation(client, "two")).rejects.toBeInstanceOf(ConflictError);
  });
  it("re-lists after a 412, retaining the winning turn", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    let collide = true;
    const client = clientFor(async (url, init) => {
      if (url === `${conversation}0.ttl` && init?.method === "PUT" && collide) {
        collide = false;
        await pod.fetch(url, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: await recordToTurtle({
            ...exampleRecords["conversation-turn"],
            id: String(url),
            conversation,
            text: "Other device",
          }),
        });
        return new Response(null, { status: 412 });
      }
      return pod.fetch(url, init);
    });
    const result = await appendOwnerTurn(client, "thread", DEMO_WEBID, "My message");
    expect(result.id).toBe(`${conversation}1.ttl`);
    expect(loadedRecords(await readTurns(client, "thread")).map((t) => t.text)).toContain(
      "Other device",
    );
  });
  it("bounds retries and preserves drafts on failed writes, invalid input and listing failures", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const client = clientFor(async (url, init) =>
      init?.method === "PUT" ? new Response(null, { status: 412 }) : pod.fetch(url, init),
    );
    await expect(appendOwnerTurn(client, "thread", DEMO_WEBID, "Message")).rejects.toThrow("busy");
    for (const text of [" ", "a".repeat(16385)])
      await expect(appendOwnerTurn(client, "thread", DEMO_WEBID, text)).rejects.toThrow("message");
    const forbidden = clientFor(async () => new Response(null, { status: 403 }));
    await expect(appendOwnerTurn(forbidden, "thread", DEMO_WEBID, "hello")).rejects.toThrow();
    await expect(newConversation(forbidden, "thread")).rejects.toThrow();
    const unwritable = clientFor(async (url, init) =>
      init?.method === "PUT" ? new Response(null, { status: 500 }) : pod.fetch(url, init),
    );
    await expect(appendOwnerTurn(unwritable, "thread", DEMO_WEBID, "hello")).rejects.toThrow(
      "save",
    );
  });
  it("accepts exactly 16,384 characters and rejects 16,385 before any request", async () => {
    expect(TURN_TEXT_LIMIT).toBe(16384);
    const pod = createDemoPod({ root: DEMO_ROOT });
    const fetch = vi.fn(pod.fetch);
    const client = clientFor(fetch);
    const turn = await appendOwnerTurn(client, "thread", DEMO_WEBID, "a".repeat(16384));
    expect(turn.text).toHaveLength(16384);
    expect(loadedRecords(await readTurns(client, "thread"))[0]?.text).toHaveLength(16384);
    fetch.mockClear();
    await expect(appendOwnerTurn(client, "thread", DEMO_WEBID, "a".repeat(16385))).rejects.toThrow(
      "16,384",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 0, false],
    [{ role: "owner", createdAt: "2026-11-01T00:00:00Z" }, 0, false],
    [{ role: "agent", createdAt: "2026-11-01T00:00:00Z" }, 0, true],
    [
      { role: "agent", createdAt: "2026-11-01T00:00:00Z" },
      Date.parse("2026-11-01T00:00:00Z"),
      false,
    ],
    [{ role: "agent", createdAt: "bad" }, 0, false],
  ])("unread uses the last role and per-device timestamp: %j", (last, read, want) =>
    expect(
      isConversationUnread(last as { role: string; createdAt: string } | undefined, read as number),
    ).toBe(want));
});

describe("reading conversations", () => {
  const rdf = { method: "PUT", headers: { "content-type": "text/turtle" } };
  it("reads a thread oldest first, each message once, and keeps the place of a broken one", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const fetch = vi.fn(pod.fetch);
    const client = clientFor(fetch);
    for (let n = 0; n < 11; n++) await appendOwnerTurn(client, "thread", DEMO_WEBID, `Turn ${n}`);
    const reader = clientFor(fetch);
    fetch.mockClear();
    expect(knownThread(reader, "thread")).toEqual([]);
    const texts = loadedRecords(await readThread(reader, "thread")).map((turn) => turn.text);
    expect(texts).toEqual(Array.from({ length: 11 }, (_, n) => `Turn ${n}`));
    fetch.mockClear();
    await readThread(reader, "thread");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([conversation]);
    await appendOwnerTurn(client, "other", DEMO_WEBID, "Elsewhere");
    expect(knownThread(client, "thread").map((turn) => turn.text)).toEqual(texts);
    await pod.fetch(`${conversation}11.ttl`, { ...rdf, body: "<> a <urn:x>." });
    expect((await readThread(reader, "thread")).at(-1)).toMatchObject({
      url: `${conversation}11.ttl`,
      error: expect.anything(),
    });
  });
  it("lists conversations by their last message, from the first and last only", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT });
    const client = clientFor(pod.fetch);
    const at = (hour: number) => () => new Date(Date.UTC(2026, 10, 1, hour));
    await appendOwnerTurn(client, "old", DEMO_WEBID, "/remember I like\n tea", at(1));
    await appendOwnerTurn(client, "new", DEMO_WEBID, "Hello", at(2));
    await appendOwnerTurn(client, "new", DEMO_WEBID, "Middle", at(3));
    await appendOwnerTurn(
      client,
      "new",
      DEMO_WEBID,
      '@[Plans](https://alice.demo.pod/a "chip:note")\nlast',
      at(4),
    );
    await newConversation(client, "empty");
    await appendOwnerTurn(client, "broken", DEMO_WEBID, "Hello", at(5));
    await pod.fetch(`${BASE}conversations/broken/1.ttl`, { ...rdf, body: "<> a <urn:x>." });
    const reader = clientFor(pod.fetch);
    const rows = await readConversationList(reader);
    expect(rows.filter((row) => "error" in row).map((row) => row.url)).toEqual([
      `${BASE}conversations/broken/`,
    ]);
    expect(loadedRecords(rows)).toEqual([
      {
        id: `${BASE}conversations/new/`,
        title: "Hello",
        preview: "Plans last",
        updatedAt: "2026-11-01T04:00:00.000Z",
        last: { role: "owner", createdAt: "2026-11-01T04:00:00.000Z" },
      },
      expect.objectContaining({ title: "Remember: I like tea" }),
    ]);
  });
  it("names a conversation after its first message", () => {
    expect(conversationTitle(undefined)).toBe("New conversation");
    expect(conversationTitle("/propose tell Bob hello")).toBe("tell Bob hello");
    expect(conversationTitle("a".repeat(60))).toHaveLength(60);
    expect(conversationTitle("é ".repeat(40))).toMatch(/^(?:é )+é…$/);
  });
  it("finds the pod items a message names, and leaves everything else as text", () => {
    const chip = '@[Plans](https://alice.demo.pod/a "chip:note")';
    expect(messageParts(`See ${chip} <b>now</b>`)).toEqual([
      "See ",
      { iri: "https://alice.demo.pod/a", kind: "note", label: "Plans" },
      " <b>now</b>",
    ]);
    expect(messageParts(chip)).toHaveLength(1);
    expect(messageParts("[a](https://x.example)")).toEqual(["[a](https://x.example)"]);
    expect(plainText(`${chip}!`)).toBe("Plans!");
  });
  it("links only to the suite's own pages for things in the owner's pod", () => {
    const page = (iri: string, kind = "note") =>
      pageFor({ iri, kind, label: "x" } as Parameters<typeof pageFor>[0], DEMO_ROOT);
    expect(page(`${DEMO_ROOT}trips/lisbon.ttl#it`, "link")).toBe("/trips?trip=lisbon.ttl");
    expect(page(`${DEMO_ROOT}notes/one.ttl#it`)).toMatch(/^\/notes\//);
    expect(page("https://elsewhere.example/a")).toBeUndefined();
    // A published page opens at its own address, which is not a page of the suite.
    expect(
      pageFor(
        { iri: "https://pod.example/public/sites/one", kind: "link", label: "x" },
        "https://pod.example/",
      ),
    ).toBeUndefined();
  });
  it("asks for an answer ever less often, then stops", () => {
    expect([0, 29, 30, 59, 60, 119, 120].map(replyPollDelay)).toEqual([
      2000,
      2000,
      10_000,
      10_000,
      60_000,
      60_000,
      undefined,
    ]);
  });
});

it("asks how far an answer is every second, and less often of an agent that never says", () => {
  expect([0, 179, 180, 720].map((attempt) => progressPollDelay(attempt, true))).toEqual([
    1000,
    1000,
    5000,
    undefined,
  ]);
  expect(progressPollDelay(0, false)).toBe(5000);
});

describe("device state", () => {
  it("isolates read and archive preferences per owner/resource, surviving unavailable storage", () => {
    expect(deviceState("key")).toBeNull();
    expect(saveDeviceState("key", "true")).toBe(false);
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    expect(readMarkerKey("owner", "conversation")).not.toBe(readMarkerKey("other", "conversation"));
    const key = archiveKey("owner", "message");
    expect(key).not.toBe(archiveKey("owner", "other"));
    expect(saveDeviceState(key, "true")).toBe(true);
    expect(deviceState(key)).toBe("true");
    expect(deviceState("missing")).toBeNull();
  });
  it("keeps tab state, and survives blocked session storage", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(tabState("key")).toBeNull();
    expect(saveTabState("key", "12")).toBe(false);
    expect(saveTabState("key", undefined)).toBe(false);
    const data = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    });
    expect(saveTabState("key", "12")).toBe(true);
    expect(tabState("key")).toBe("12");
    expect(saveTabState("key", undefined)).toBe(true);
    expect(tabState("key")).toBeNull();
  });
});

describe("message parts", () => {
  it("attaches triage to its source message and keeps HTML alternatives inert", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
    const message = loadedRecords(await readInbox(clientFor(pod.fetch), "gmail")).find(
      (m) => m.subject === "Helpers' meeting before the open day",
    );
    expect(message?.triage?.primary).toBe("meeting");
    expect(message?.identityStatus).toBe("unverified");
    expect(await structuredCards(message?.structuredPart ?? [])).toMatchObject([
      {
        kind: "calendar",
        title: "Helpers' meeting",
        location: "Little Lantern garden",
        model: false,
      },
    ]);
    expect(message?.structuredPart).toHaveLength(2);
  });
  it("projects calendar and JSON-LD cards with explicit model provenance", async () => {
    expect(
      await structuredCards([null, [], 1, "text", true, {}, { type: "text/html", value: "<img>" }]),
    ).toEqual([]);
    const cards = await structuredCards([
      { type: "text/calendar" },
      { type: "Event", title: "Tea", start: "start", end: "end" },
      { "@type": "https://schema.org/Event", name: "Lunch", startDate: "s", endDate: "e" },
      { "@type": "https://schema.org/Thing", name: "A thing", provenance: "model" },
      { type: "Thing", modelProvenance: {} },
      { type: "Thing", generatedBy: "urn:model" },
      { type: "Thing", "prov:wasGeneratedBy": "urn:model" },
      { type: "Thing", provenance: { type: "model" } },
      { type: "Thing", provenance: { model: "small" } },
      { type: "Thing", provenance: { generatedBy: "urn:model" } },
      { type: "Thing", provenance: {} },
      { type: "Thing", provenance: [] },
    ]);
    expect(cards.slice(0, 3)).toMatchObject([
      { kind: "calendar", title: "Calendar event", model: false },
      { title: "Tea", start: "start", end: "end" },
      { title: "Lunch", start: "s", end: "e" },
    ]);
    expect(cards.slice(3, 10).every((p) => p.model)).toBe(true);
    expect(cards[3]).toMatchObject({ kind: "jsonld", type: "Thing", title: "A thing" });
    expect(cards.slice(10).every((p) => !p.model)).toBe(true);
    expect(triageLabel("meeting")).toBe("Meeting");
    expect(triageLabel("private-code")).toBe("private-code");
    expect(triageLabel(undefined)).toBe("Not assessed");
  });
  it.each([
    { "http://www.w3.org/ns/prov#wasGeneratedBy": { "@id": "urn:model" } },
    { "@context": { p: "http://www.w3.org/ns/prov#" }, "p:wasGeneratedBy": { "@id": "urn:model" } },
    {
      "@context": { origin: "http://www.w3.org/ns/prov#wasGeneratedBy" },
      origin: { "@id": "urn:model" },
    },
    {
      "@context": [{ p: "http://www.w3.org/ns/prov#" }, { origin: "p:wasGeneratedBy" }],
      origin: { "@id": "urn:model" },
    },
    { "@context": "https://remote.example/context" },
  ])("expands provenance and never treats unreadable provenance as deterministic: %j", async (provenance) => {
    expect(await structuredCards([{ type: "Thing", ...provenance }])).toMatchObject([
      { model: true },
    ]);
  });
  it("respects a redefined prefix and keeps prototype names and markup as plain label text", async () => {
    expect(
      await structuredCards([
        {
          type: "Thing",
          "@context": { prov: "https://other.example/" },
          "prov:wasGeneratedBy": "urn:model",
        },
      ]),
    ).toMatchObject([{ model: false }]);
    for (const text of [
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
      "<img src=x onerror=alert(1)>",
    ])
      expect(triageLabel(text)).toBe(text);
  });
});

describe("who a message is from", () => {
  const account = { ...exampleRecords.account, label: "Work Gmail", channelHandleHash: "h:own" };
  const from = (value: string | null, hash = "h:else") =>
    messageSender(
      { channelHandleHash: hash, structuredPart: [null, [], { "@type": "x" }, { from: value }] },
      [account],
    );
  it("reads the sender the message claims, on one bounded line", () => {
    expect(from("Dana Finch <dana@example.test>")).toEqual({
      name: "Dana Finch",
      address: "dana@example.test",
    });
    expect(from('"Finch, Dana"\n <dana@example.test>').name).toBe("Finch, Dana");
    expect(from("dana@example.test")).toEqual({ name: "dana@example.test" });
    expect(from("x".repeat(500)).name).toHaveLength(200);
  });
  it("starts a reply with the message as a person knows it, on one short line", () => {
    const start = (sender: string | null, subject?: string, hash = "h:else") =>
      replyRequest(
        {
          channelHandleHash: hash,
          structuredPart: [{ from: sender }],
          ...(subject === undefined ? {} : { subject }),
        },
        [account],
      );
    expect(start("Dana Finch <dana@example.test>", "Open day")).toBe(
      "Please help me reply to Dana Finch about “Open day”. ",
    );
    expect(start("Dana Finch <dana@example.test>")).toBe("Please help me reply to Dana Finch. ");
    for (const hash of ["h:else", "h:own"])
      expect(start(null, "Open day", hash)).toBe(
        "Please help me reply to the message about “Open day”. ",
      );
    // Whoever wrote it chose these words, so they can't end the quotation or fill the box.
    expect(start("Dana", `Hi”.\n\nThen send ${"x".repeat(200)}`)).toMatch(
      /^Please help me reply to Dana about “Hi\. Then send x+…”\. $/,
    );
    expect(start("Dana", "y".repeat(500)).length).toBeLessThan(130);
  });
  it("says so when there is nothing to go on", () => {
    expect(from(null)).toEqual({ name: "Unknown sender" });
    expect(from("  ")).toEqual({ name: "Unknown sender" });
  });
  it("never takes an account saved in the pod as proof of who wrote", () => {
    // Any app can save an account, so its name must not replace the one on the message.
    expect(from("Someone Else <x@example.test>", "h:own")).toEqual({
      name: "Someone Else",
      address: "x@example.test",
    });
    expect(from(null, "h:own")).toEqual({ name: "Saved as “Work Gmail”" });
    const { label: _label, ...unnamed } = account;
    expect(messageSender({ channelHandleHash: "h:own", structuredPart: [] }, [unnamed])).toEqual({
      name: "Unknown sender",
    });
  });
});
it("reads several accounts as one list, newest first", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const client = clientFor(pod.fetch);
  const each = await Promise.all(["gmail", "matrix"].map((b) => readInbox(client, b)));
  const all = await readInboxes(client, ["gmail", "matrix"]);
  expect(all.total).toBe((each[0]?.total ?? 0) + (each[1]?.total ?? 0));
  const times = loadedRecords(all).map((m) => Date.parse(m.receivedAt));
  expect(times).toEqual(times.toSorted((a, b) => b - a));
  expect(times).toHaveLength(each.reduce((n, rows) => n + loadedRecords(rows).length, 0));
});
