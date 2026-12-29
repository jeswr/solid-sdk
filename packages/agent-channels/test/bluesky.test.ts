// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson, digestBytes } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { createBlueskySend } from "../src/bluesky/send.js";
import { createBlueskyReader } from "../src/bluesky.js";
import { ChannelParseError } from "../src/errors.js";
import { AGENT_FOOTER, BLUESKY_FOOTER } from "../src/profiles.js";
import { fixtureTransport, required } from "./fixtures/matrix.js";
import { account, limits, message, options, signed } from "./fixtures/signed.js";

const card = required(AGENT_FOOTER.split(" ").find((part) => part.startsWith("https:")));
const pds = "https://pds.example";
const ownerDid = "did:plc:owner";
const conversations = ["conv-1", "conv-2"];
const proxy = "did:web:api.bsky.chat#bsky_chat";
const author = { did: "did:plc:alice", handle: "alice.example" };
const date = "2026-10-26T10:00:00.000Z";
const notification = {
  uri: "at://did:plc:alice/app.bsky.feed.post/rkey",
  author,
  reason: "mention",
  record: { text: "Look\u202e!" },
  indexedAt: date,
};
const lexiconType = "$type";
const chat = {
  [lexiconType]: "chat.bsky.convo.defs#messageView",
  id: "msg1",
  sender: author,
  text: "hi\u0000",
  sentAt: date,
};
const read = (...replies: unknown[]) => {
  const fake = fixtureTransport(replies);
  const config = {
    ...options(),
    pds,
    account,
    ownerDid,
    conversations: [...conversations],
    transport: fake.options,
  };
  return { ...fake, config, binding: createBlueskyReader(config) };
};
const send = (...replies: unknown[]) => {
  const fake = fixtureTransport(replies);
  const config = {
    ...options(),
    pds,
    account,
    recipients: new Map([[required(message.to).actor, "conv-1"]]),
    verifyApproval: vi.fn(async () => true),
    transport: fake.options,
  };
  return { ...fake, config, binding: createBlueskySend(config) };
};

it("keeps notification and chat reads at the configured PDS and pages one conversation at a time", async () => {
  const r = read(
    {
      notifications: [notification, { ...notification, reason: "follow", record: {} }],
      cursor: "more+/=",
    },
    { notifications: [] },
    {
      messages: [chat, { [lexiconType]: "chat.bsky.convo.defs#deletedMessageView" }],
      cursor: "older",
    },
    { messages: [] },
    { messages: [] },
    { notifications: [] },
  );
  r.config.pds = "https://wrong.example";
  r.config.conversations[0] = "other";
  expect([...r.binding.origins]).toEqual([pds]);
  const { list, parse, threadKey } = r.binding.ingest;
  const first = await list(account, undefined, { ...limits, maxItems: 1 });
  const next = await list(account, first.next, limits);
  expect(r.requests).toHaveLength(1);
  const item = required(first.items[0]);
  expect(item.id).not.toBe(required(next.items[0]).id);
  expect(parse({ ...item, native: { text: "fake" } })).toMatchObject({
    channel: "bluesky",
    textBody: "Look!",
    date,
    sender: { handle: author.did, displayName: "alice.example" },
    signals: { reason: "mention" },
    rawSha256: digestBytes(item.raw).slice(8),
  });
  expect(parse(required(next.items[0])).textBody).toBe("follow");
  const empty = await list(account, next.next, limits);
  const messages = await list(account, empty.next, limits);
  expect(messages.items).toHaveLength(1);
  const dm = parse(required(messages.items[0]));
  expect(dm).toMatchObject({ threadId: "conv-1", textBody: "hi", messageId: "conv-1:msg1", date });
  expect(threadKey?.(dm)).toBe("conv-1");
  expect(dm.jsonLdBlocks).toBeUndefined();
  const end = await list(account, messages.next, limits);
  const last = await list(account, end.next, limits);
  await list(account, last.next, limits);
  expect(
    r.requests.map((req) => [
      req.url.origin,
      req.url.pathname,
      req.url.searchParams.get("cursor"),
      req.url.searchParams.get("convoId"),
      req.headers.get("atproto-proxy"),
    ]),
  ).toEqual([
    [pds, "/xrpc/app.bsky.notification.listNotifications", null, null, null],
    [pds, "/xrpc/app.bsky.notification.listNotifications", "more+/=", null, null],
    [pds, "/xrpc/chat.bsky.convo.getMessages", null, "conv-1", proxy],
    [pds, "/xrpc/chat.bsky.convo.getMessages", "older", "conv-1", proxy],
    [pds, "/xrpc/chat.bsky.convo.getMessages", null, "conv-2", proxy],
    [pds, "/xrpc/app.bsky.notification.listNotifications", null, null, null],
  ]);
  expect(r.config.tokens.calls.map((c) => c.access)).toEqual(Array(6).fill("read"));
  for (const req of r.requests)
    expect(req.headers.get("authorization")).toBe("Bearer test-read-token-0123456789");
});

it("stops each newest-first stream at its own previous head across pages and restarts", async () => {
  const recent = { ...notification, uri: `${notification.uri}-recent` };
  const newest = { ...notification, uri: `${notification.uri}-newest` };
  const msg2 = { ...chat, id: "msg2" };
  const msg3 = { ...chat, id: "msg3" };
  const older = { ...chat, id: "older" };
  const r = read(
    { notifications: [notification] },
    { messages: [chat] },
    { messages: [chat] },
    // All three notifications share an indexedAt. Persist the first ID through
    // the pending queue and the continuation, then ignore the older tail.
    { notifications: [newest, recent], cursor: "next-notifications" },
    { notifications: [notification], cursor: "stale" },
    { messages: [msg3], cursor: "next-messages" },
    { messages: [msg2, chat, older], cursor: "stale" },
    { messages: [msg2, chat], cursor: "stale" },
    { notifications: [newest, recent], cursor: "stale" },
    { messages: [msg3, msg2], cursor: "stale" },
    { messages: [msg3, msg2], cursor: "stale" },
  );
  let cursor: string | undefined;
  async function poll() {
    const page = await createBlueskyReader(r.config).ingest.list(account, cursor, {
      ...limits,
      maxItems: 1,
    });
    cursor = page.next;
    expect(page.refusals).toEqual([]);
    return page.items.map((item) => item.id);
  }
  expect(await poll()).toEqual([`mention:${notification.uri}`]);
  expect(await poll()).toEqual(["conv-1:msg1"]);
  expect(await poll()).toEqual(["conv-2:msg1"]);
  expect(await poll()).toEqual([`mention:${newest.uri}`]);
  expect(await poll()).toEqual([`mention:${recent.uri}`]);
  expect(r.requests).toHaveLength(4);
  expect(await poll()).toEqual([]);
  expect(await poll()).toEqual(["conv-1:msg3"]);
  expect(await poll()).toEqual(["conv-1:msg2"]);
  expect(await poll()).toEqual(["conv-2:msg2"]);
  expect(await poll()).toEqual([]);
  expect(await poll()).toEqual([]);
  expect(await poll()).toEqual(["conv-2:msg3"]);
  expect(r.requests.map(({ url }) => url.searchParams.get("cursor")).filter(Boolean)).toEqual([
    "next-notifications",
    "next-messages",
  ]);
});

it("advances past owner-only pages, including the owner's latest chat message", async () => {
  const own = { ...chat, sender: { did: ownerDid }, id: "mine", text: "outbound" };
  const ownNotification = { ...notification, author: { did: ownerDid } };
  const r = read(
    { notifications: [ownNotification] },
    { messages: [own], cursor: "older" },
    { messages: [chat] },
    { messages: [] },
    { notifications: [ownNotification], cursor: "stale" },
    { messages: [{ ...chat, id: "new" }, own, chat], cursor: "stale" },
  );
  const { list, parse } = r.binding.ingest;
  r.config.ownerDid = author.did;
  const first = await list(account, undefined, limits);
  expect(first.items).toEqual([]);
  const sent = await list(account, first.next, limits);
  expect(sent.items).toEqual([]);
  expect(sent.next).not.toContain(own.text);
  const reply = await list(account, sent.next, limits);
  expect(reply.items.map((item) => item.id)).toEqual(["conv-1:msg1"]);
  expect(r.requests[2]?.url.searchParams.get("cursor")).toBe("older");
  const second = await list(account, reply.next, limits);
  const again = await list(account, second.next, limits);
  expect(again.items).toEqual([]);
  const next = await list(account, again.next, limits);
  expect(next.items.map((item) => item.id)).toEqual(["conv-1:new"]);
  expect(r.requests[5]?.url.searchParams.get("convoId")).toBe("conv-1");
  expect(() =>
    parse({ id: "conv-1:mine", raw: JSON.stringify({ conversation: "conv-1", row: own }) }),
  ).toThrow(ChannelParseError);
  await expect(
    createBlueskyReader(r.config).ingest.list(account, first.next, limits),
  ).rejects.toThrow(ChannelParseError);
  expect(r.requests).toHaveLength(6);
});

it("recognizes a deleted chat head and ignores its older continuation", async () => {
  const deleted = { [lexiconType]: "chat.bsky.convo.defs#deletedMessageView", id: chat.id };
  const r = read(
    { notifications: [] },
    { messages: [chat] },
    { messages: [] },
    { notifications: [] },
    { messages: [deleted, { ...chat, id: "older" }], cursor: "stale" },
    { messages: [{ ...chat, id: "other" }] },
  );
  const { list } = r.binding.ingest;
  const first = await list(account, undefined, limits);
  const original = await list(account, first.next, limits);
  expect(original.items.map((item) => item.id)).toEqual(["conv-1:msg1"]);
  const last = await list(account, original.next, limits);
  const again = await list(account, last.next, limits);
  const removed = await list(account, again.next, limits);
  expect(removed.items).toEqual([]);
  const next = await list(account, removed.next, limits);
  expect(next.items.map((item) => item.id)).toEqual(["conv-2:other"]);
  expect(r.requests[5]?.url.searchParams.has("cursor")).toBe(false);
});

it("pins conversation, sender origin, pagination and hostile raw data", async () => {
  const r = read(
    { notifications: [], cursor: "page2" },
    { notifications: [], cursor: "page2" },
    new Response("", { status: 403 }),
  );
  const { list, parse } = r.binding.ingest;
  const first = await list(account, undefined, limits);
  for (const change of [{ heads: { 0: "bad" } }, { high: "bad" }]) {
    const bad = JSON.stringify({ ...JSON.parse(first.next), ...change });
    await expect(list(account, bad, limits)).rejects.toThrow(ChannelParseError);
  }
  expect(r.requests).toHaveLength(1);
  await expect(list(account, first.next, limits)).rejects.toThrow(ChannelParseError);
  await expect(list(account, undefined, limits)).rejects.toThrow(ChannelParseError);
  await expect(list({ id: "other" }, undefined, limits)).rejects.toThrow(ChannelParseError);
  for (const invalid of ["http://pds.example", "https://user@pds.example", `${pds}/other`, "!!!"])
    expect(() => createBlueskyReader({ ...r.config, pds: invalid })).toThrow(ChannelParseError);
  expect(() => createBlueskyReader({ ...r.config, ownerDid: "owner.example" })).toThrow(
    ChannelParseError,
  );
  const other = createBlueskyReader({ ...r.config, pds: "https://other.example" });
  await expect(other.ingest.list(account, first.next, limits)).rejects.toThrow(ChannelParseError);
  for (const data of [
    { conversation: "other", row: chat },
    { conversation: "conv-1", row: { ...chat, sentAt: "bad" } },
    { conversation: "conv-1", row: { ...chat, [lexiconType]: "wrong" } },
    { conversation: "conv-1", row: { ...chat, sender: null } },
  ])
    expect(() => parse({ id: "conv-1:msg1", raw: JSON.stringify(data) })).toThrow(
      ChannelParseError,
    );
  expect(() =>
    parse({ id: "wrong", raw: JSON.stringify({ conversation: "conv-1", row: chat }) }),
  ).toThrow(ChannelParseError);
});
it("sends only the reviewed chat request and locates the footer with UTF-8 byte offsets", async () => {
  const r = send(chat);
  const proposal = signed({ ...message, body: { want: [`😄 café ${card}`] } });
  const wire = await r.binding.render(proposal, BLUESKY_FOOTER);
  r.config.recipients.clear();
  expect(
    await r.binding.transmit(wire, {
      account,
      tokens: r.config.tokens,
      assertAuthority: vi.fn(),
      dryRun: false,
    }),
  ).toEqual({ outcome: "accepted", providerRef: "msg1" });
  const req = required(r.requests[0]);
  expect(req.url.href).toBe(`${pds}/xrpc/chat.bsky.convo.sendMessage`);
  expect(req.headers.get("atproto-proxy")).toBe(proxy);
  expect(req.headers.get("authorization")).toBe("Bearer test-send-token-0123456789");
  expect(req.body).toBe(canonicalJson(JSON.parse(wire.bytes).request));
  expect(req.body).not.toContain("compactJws");
  const {
    convoId,
    message: { text, facets },
  } = JSON.parse(req.body);
  expect(convoId).toBe("conv-1");
  const start = text.indexOf("https:", text.indexOf("\n"));
  const byteStart = Buffer.byteLength(text.slice(0, start));
  expect(byteStart).toBeGreaterThan(start);
  expect(facets).toEqual([
    {
      index: { byteStart, byteEnd: byteStart + 23 },
      features: [{ [lexiconType]: "app.bsky.richtext.facet#link", uri: card }],
    },
  ]);
  expect(
    Buffer.from(text)
      .subarray(byteStart, byteStart + 23)
      .toString(),
  ).toBe(card);
});

it("drains a valid notification before a body-free refusal and parses unlabelled chat senders", async () => {
  const r = read(
    {
      notifications: [
        notification,
        { ...notification, uri: `${notification.uri}2`, record: { text: "x".repeat(65536) } },
      ],
    },
    { messages: [{ ...chat, text: "hi\n\tthere", sender: { did: author.did } }] },
  );
  const first = await r.binding.ingest.list(account, undefined, { ...limits, maxItems: 1 });
  expect(first.items).toHaveLength(1);
  const next = await r.binding.ingest.list(account, first.next, limits);
  expect(next.items).toHaveLength(0);
  expect(next.refusals).toEqual([
    {
      id: `mention:${notification.uri}2`,
      reason: "bounds-exceeded",
      digest: expect.stringMatching(/^sha-256:/),
    },
  ]);
  const last = await r.binding.ingest.list(account, next.next, limits);
  const m = r.binding.ingest.parse(required(last.items[0]));
  expect(m.textBody).toBe("hi\n\tthere");
  expect(m.sender).toEqual({ handle: author.did });
  expect(() => r.binding.ingest.parse({ id: "invalid", raw: new Uint8Array([0xff]) })).toThrow(
    ChannelParseError,
  );
});
