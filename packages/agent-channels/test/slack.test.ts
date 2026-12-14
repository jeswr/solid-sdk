// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { AGENT, canonicalJson, digestBytes } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { encodeEnvelope, encodeMetadataField } from "../src/envelope.js";
import { ChannelParseError, ProviderRejectedError } from "../src/errors.js";
import { AGENT_FOOTER, SLACK_METADATA } from "../src/profiles.js";
import { createSlackSend } from "../src/slack/send.js";
import {
  createSlackReader,
  type SlackReaderOptions,
  type SlackSocketSource,
} from "../src/slack.js";
import { fixtureTransport, required } from "./fixtures/matrix.js";
import { account, at, limits, message, options, signed } from "./fixtures/signed.js";

const channel = "C01";
const teamId = "T01";
const userId = "U01";
const row = {
  type: "message",
  user: "U21",
  ts: "1700000001.123456",
  thread_ts: "1700000000.000001",
  text: "hello\u202e!",
  channel,
};
const frame = (event: unknown, workspaceId = teamId) =>
  JSON.stringify({
    type: "events_api",
    payload: { type: "event_callback", team_id: workspaceId, event },
  });
const history = (messages: unknown[] = [], nextCursor = "") => ({
  ok: true,
  messages,
  response_metadata: { next_cursor: nextCursor },
});
const events = (...events: string[]) => ({ type: "events" as const, events, next: "checkpoint" });
const rate = (delay = "2") => new Response("", { status: 429, headers: { "retry-after": delay } });
const disconnect = { type: "disconnect" as const };

// Exercise the injected parser contract with raw fixture text. The legacy bridge
// depends on this package and tests its own parser separately.
const parseFixture: SlackReaderOptions["parseSlack"] = (raw, context) => {
  const event = JSON.parse(Buffer.from(raw).toString("utf8"));
  if (event.app_id && (!context.ownAppId || event.app_id === context.ownAppId))
    throw new Error("fixture app refused");
  return {
    channel: "slack",
    sender: {
      handle: `${context.teamId}:${event.user}`,
      displayName: event.user_profile?.display_name,
    },
    textBody: event.text,
    threadId: event.thread_ts && `${context.channelId}:${event.thread_ts}`,
    signals: {},
    warnings: [],
    rawMediaType: "application/json",
    rawSha256: digestBytes(raw).slice(8),
    rawByteLength: Buffer.byteLength(raw),
  };
};

function reader(frames: Awaited<ReturnType<SlackSocketSource["read"]>>[], ...replies: unknown[]) {
  const fake = fixtureTransport(replies);
  const base = options();
  const tokens = Object.assign(base.tokens, {
    socket: vi.fn(async () => ({ access: "read" as const, accessToken: "xapp-fixture" })),
  });
  const socket = { read: vi.fn<SlackSocketSource["read"]>(async () => required(frames.shift())) };
  let now = at;
  const sleep = vi.fn(async (ms: number) => {
    now += ms;
  });
  const config = {
    ...base,
    now: () => now,
    sleep,
    tokens,
    socket,
    account,
    teamId,
    userId,
    channels: [channel],
    transport: fake.options,
    parseSlack: vi.fn(parseFixture),
  };
  return { ...fake, config, socket, sleep, tokens, binding: createSlackReader(config) };
}

it("reopens Socket Mode and backfills gaps, deduplicating overlap without skipping pending history", async () => {
  const newest = { ...row, ts: "1700000004.123456" };
  const second = { ...row, channel: undefined, ts: "1700000002.123456" };
  const r = reader(
    [events(frame(newest)), disconnect, events(frame({ ...row, ts: "1700000008.123456" }))],
    rate(),
    history([newest, second], "page-2"),
    history([row]),
    history([{ ...row, ts: "1700000006.123456" }]),
  );
  const { list, parse, threadKey } = r.binding.ingest;
  const first = await list(account, undefined, { ...limits, maxItems: 1 });
  expect(first.items.map((i) => i.id)).toEqual(["T01:C01:1700000004.123456"]);
  const pending = await list(account, first.next, limits);
  expect(pending.items.map((i) => i.id)).toEqual(["T01:C01:1700000002.123456"]);
  expect(r.requests).toHaveLength(2);
  const backfill = await list(account, pending.next, limits);
  const parsed = parse(required(backfill.items[0]));
  expect(parsed).toMatchObject({
    sender: { handle: "T01:U21" },
    textBody: "hello!",
    threadId: "T01:C01:1700000000.000001",
    messageId: "T01:C01:1700000001.123456",
  });
  expect(threadKey?.(parsed)).toBe(parsed.threadId);
  expect(r.requests[2]?.url.searchParams.get("cursor")).toBe("page-2");
  const reconnected = await list(account, backfill.next, limits);
  expect(reconnected.items.map((i) => i.id)).toEqual([
    "T01:C01:1700000008.123456",
    "T01:C01:1700000006.123456",
  ]);
  expect(
    r.socket.read.mock.calls.map(([call]) => [call.reconnect, call.checkpoint, call.appToken]),
  ).toEqual([
    [false, undefined, "xapp-fixture"],
    [false, "checkpoint", "xapp-fixture"],
    [true, "checkpoint", "xapp-fixture"],
  ]);
  expect(r.requests[3]?.url.searchParams.get("oldest")).toBe(newest.ts);
  expect(r.sleep.mock.calls).toEqual([[2000], [1000]]);
  for (const req of r.requests) {
    expect(req.url.origin + req.url.pathname).toBe("https://slack.com/api/conversations.history");
    expect(req.url.searchParams.get("include_all_metadata")).toBe("true");
    expect(req.headers.get("authorization")).toBe("Bearer test-read-token-0123456789");
  }
  expect(r.tokens.calls.map((c) => c.access)).toEqual(Array(4).fill("read"));
});

it("pins five independent workspace cursors, including channel watermarks and socket positions", async () => {
  const instances = Array.from({ length: 5 }, (_, i) => {
    const teamId = `T${i + 1}`;
    const ref = { id: `test-${i}` };
    const r = reader(
      [{ ...events(), next: `ws-${i}` }, disconnect, events()],
      history([{ ...row, ts: `170000000${i}.000000` }]),
      history(),
    );
    return { ...r, ref, binding: createSlackReader({ ...r.config, teamId, account: ref }) };
  });
  const batch = await Promise.all(
    instances.map((r) => r.binding.ingest.list(r.ref, undefined, limits)),
  );
  expect(new Set(batch.map((b) => b.next)).size).toBe(5);
  for (const [i, r] of instances.entries()) {
    await expect(
      r.binding.ingest.list(r.ref, required(batch[(i + 1) % 5]).next, limits),
    ).rejects.toThrow(ChannelParseError);
    await r.binding.ingest.list(r.ref, required(batch[i]).next, limits);
    expect(r.requests[1]?.url.searchParams.get("oldest")).toBe(`170000000${i}.000000`);
    expect(r.socket.read.mock.calls[2]?.[0].checkpoint).toBe(`ws-${i}`);
    expect(r.tokens.calls.map((c) => c.account)).toEqual([r.ref, r.ref]);
  }
});
it("decodes message_metadata notifications and ordinary metadata, never granting authority", async () => {
  const { compactJws } = signed();
  const metadata = encodeMetadataField(compactJws);
  const r = reader(
    [
      events(
        frame({ ...row, metadata }),
        frame({
          type: "message_metadata_posted",
          metadata,
          channel_id: channel,
          user_id: "U22",
          message_ts: "1700000005.000001",
        }),
        frame({ type: "reaction_added" }),
        frame({ ...row, user: userId, ts: "1700000006.000001" }),
        frame({ ...row, channel: "C99" }),
      ),
    ],
    history(),
  );
  const batch = await r.binding.ingest.list(account, undefined, limits);
  expect(batch.items).toHaveLength(2);
  const parsed = batch.items.map(r.binding.ingest.parse);
  expect(parsed.map((m) => m.jsonLdBlocks)).toEqual([
    [encodeEnvelope(compactJws)],
    [encodeEnvelope(compactJws)],
  ]);
  expect(parsed[1]?.sender?.handle).toBe("T01:U22");
  expect(parsed[1]?.textBody).toBe("");
});
it("bounds retries, rejects gaps, and refuses cross-workspace input", async () => {
  for (const reply of [
    rate("31"),
    rate("bad"),
    new Response("", { status: 403 }),
    { ok: false },
    { ...history(), has_more: true },
    history([{ ...row, channel: "C99" }]),
  ]) {
    const r = reader([events()], reply);
    await expect(r.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
    expect(r.requests).toHaveLength(1);
  }
  const retry = reader([events()], rate(), rate(), rate());
  await expect(retry.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
  expect(retry.sleep.mock.calls).toEqual([[2000], [2000]]);
  const closed = reader([disconnect, disconnect]);
  await expect(closed.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
  expect(closed.sleep).toHaveBeenCalledTimes(1);
  const foreign = reader([events(frame(row, "T02"))]);
  await expect(foreign.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
});

it.each([
  ["Slack Connect history", { team: "T99" }],
  ["an edit during catch-up", { text: "changed" }],
  ["an edit clearing the text", { text: "", edited: { user: row.user } }],
  ["a different user", { user: "U88" }],
  ["a different app", { app_id: "A88" }],
  ["a different bot", { bot_id: "B88" }],
  ["an owner copy", { user: userId }],
] as const)("refuses only the conflicting ID for %s and advances both checkpoints", async (_, patch) => {
  const before = { ...row, ts: "1700000000.000002", text: "before" };
  const after = { ...row, ts: "1700000000.000001", text: "after" };
  const conflict = { ...row, ...patch };
  const r = reader(
    [events(frame(before), frame(row)), disconnect, events()],
    history([conflict, row, after]),
    history(),
  );
  const one = { ...limits, maxItems: 1 };
  const first = await r.binding.ingest.list(account, undefined, one);
  expect(first.items.map((i) => i.id)).toEqual([`T01:C01:${before.ts}`]);
  expect(first.refusals).toEqual([]);
  expect(first.next).not.toContain(row.text);
  expect(first.next).not.toContain("changed");
  const { list } = createSlackReader(r.config).ingest;
  const refused = await list(account, first.next, one);
  expect(refused.items).toEqual([]);
  expect(refused.refusals).toEqual([
    { id: `T01:C01:${row.ts}`, digest: digestBytes(JSON.stringify(conflict)), reason: "malformed" },
  ]);
  const last = await list(account, refused.next, limits);
  expect(last.items.map((i) => i.id)).toEqual([`T01:C01:${after.ts}`]);
  expect(last.refusals).toEqual([]);
  expect(r.requests).toHaveLength(1);
  expect(r.socket.read).toHaveBeenCalledOnce();
  await list(account, last.next, limits);
  expect(r.socket.read.mock.calls[2]?.[0].checkpoint).toBe("checkpoint");
  expect(r.requests[1]?.url.searchParams.get("oldest")).toBe(row.ts);
});

it("isolates foreign Slack Connect senders on either input and keeps the local team pin", async () => {
  const foreign = { ...row, team: "T99" };
  const other = { ...foreign, ts: "1700000002.123456" };
  const local = { ...row, team: teamId, ts: "1700000003.123456" };
  const r = reader([events(frame(foreign), frame(local)), events()], history([other]));
  const { list, parse } = r.binding.ingest;
  const result = await list(account, undefined, limits);
  expect(result.items.map((i) => i.id)).toEqual([`T01:C01:${local.ts}`]);
  expect(result.refusals).toEqual(
    [foreign, other].map((event) => ({
      id: `T01:C01:${event.ts}`,
      digest: digestBytes(JSON.stringify(event)),
      reason: "malformed",
    })),
  );
  expect(() => parse({ id: `T01:C01:${foreign.ts}`, raw: JSON.stringify(foreign) })).toThrow(
    ChannelParseError,
  );
  expect(r.config.parseSlack).not.toHaveBeenCalled();
  expect((await list(account, result.next, limits)).items).toEqual([]);
  expect(r.socket.read.mock.calls[1]?.[0].checkpoint).toBe("checkpoint");
});

it("validates a queued refusal before returning it from a saved cursor", async () => {
  const r = reader(
    [events(frame(row))],
    history([{ ...row, team: "T99", ts: "1700000002.123456" }]),
  );
  const { list } = r.binding.ingest;
  const first = await list(account, undefined, { ...limits, maxItems: 1 });
  for (const change of [{ channel: "C99" }, { ts: "bad" }, { digest: "bad" }]) {
    const cursor = JSON.parse(first.next);
    Object.assign(cursor.pending[0], change);
    await expect(list(account, JSON.stringify(cursor), limits)).rejects.toThrow(ChannelParseError);
  }
  expect(r.requests).toHaveLength(1);
});

function sender(...replies: unknown[]) {
  const fake = fixtureTransport(replies);
  const config = {
    ...options(),
    account,
    teamId,
    userId,
    transport: fake.options,
    sleep: vi.fn(async () => {}),
    recipients: new Map([[required(message.to).actor, channel]]),
    verifyApproval: vi.fn(async () => true),
  };
  return { ...fake, config, binding: createSlackSend(config) };
}
it("pins chat.postMessage metadata and context, reconciles exact history by stable client_msg_id after expiry", async () => {
  const proposal = signed();
  const r = sender({ ok: true, channel, ts: row.ts });
  const wire = await r.binding.render(proposal, SLACK_METADATA);
  expect(await sender().binding.render(proposal, SLACK_METADATA)).toEqual(wire);
  const { request } = JSON.parse(wire.bytes);
  expect(request.metadata).toEqual({
    event_type: "org.jeswr.agent.envelope",
    event_payload: {
      "@context": { agent: AGENT },
      "@type": "agent:SignedMessage",
      "agent:wireFormat": "jws-compact",
      "agent:compactJws": proposal.compactJws,
    },
  });
  expect(request.client_msg_id).toMatch(
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  expect(request.blocks).toEqual([
    { type: "section", text: { type: "plain_text", text: "Agent describe: {}" } },
    { type: "context", elements: [{ type: "plain_text", text: AGENT_FOOTER }] },
  ]);
  const io = { account, tokens: r.config.tokens, assertAuthority: vi.fn(), dryRun: false };
  expect(await r.binding.transmit(wire, io)).toEqual({ outcome: "accepted", providerRef: row.ts });
  const sent = required(r.requests[0]);
  expect(sent.url.href).toBe("https://slack.com/api/chat.postMessage");
  expect(sent.body).toBe(canonicalJson(request));
  expect(sent.headers.get("authorization")).toBe("Bearer test-send-token-0123456789");
  const copy = { ...request, type: "message", user: userId, ts: row.ts };
  const after = createSlackSend({ ...r.config, now: () => Date.parse(message.expiresAt) });
  r.queue.push(history([{ ...copy, client_msg_id: "other" }], "next"), history([copy]));
  expect(await after.lookup?.(wire)).toEqual({ outcome: "found", providerRef: row.ts });
  expect(r.requests[2]?.url.searchParams.get("cursor")).toBe("next");
  expect(r.requests[2]?.headers.get("authorization")).toBe("Bearer test-read-token-0123456789");
  r.queue.push(
    history([
      { ...copy, team: "T88" },
      { ...copy, team: teamId },
    ]),
  );
  expect(await after.lookup?.(wire)).toEqual({ outcome: "found", providerRef: row.ts });
  for (const patch of [
    { user: "U99" },
    { channel: "C99" },
    { team: "T88" },
    { text: "changed" },
    { blocks: [] },
    { metadata: {} },
    { type: "other" },
    { subtype: "message_deleted" },
    { ts: "bad" },
  ]) {
    r.queue.push(history([{ ...copy, ...patch }]));
    expect(await after.lookup?.(wire)).toMatchObject({ outcome: "unknown" });
  }
  expect(after.finalAbsence).toBeUndefined();
  expect(r.config.verifyApproval).toHaveBeenCalledOnce();
});
it("never retries a send on 429 or uncertain responses", async () => {
  const r = sender(
    rate(),
    { ok: false, error: "channel_not_found" },
    { ok: true, channel: "C99", ts: row.ts },
  );
  const wire = await r.binding.render(signed(), SLACK_METADATA);
  const io = { account, tokens: r.config.tokens, assertAuthority: vi.fn(), dryRun: false };
  await expect(r.binding.transmit(wire, io)).rejects.toBeInstanceOf(ProviderRejectedError);
  await expect(r.binding.transmit(wire, io)).rejects.toBeInstanceOf(ProviderRejectedError);
  await expect(r.binding.transmit(wire, io)).rejects.toBeInstanceOf(ChannelParseError);
  expect(r.requests).toHaveLength(3);
  expect(r.config.sleep).not.toHaveBeenCalled();
});

it("preserves the full message and refuses inconsistent identities or metadata in either order", async () => {
  const { compactJws } = signed();
  const metadata = encodeMetadataField(compactJws);
  const notice = frame({
    type: "message_metadata",
    channel_id: channel,
    message_ts: row.ts,
    user_id: row.user,
    metadata,
  });
  const full = frame({ ...row, metadata, user_profile: { display_name: "Alice\u202e" } });
  for (const frames of [
    [notice, full],
    [full, notice],
  ]) {
    const r = reader([events(...frames)], history());
    const result = await r.binding.ingest.list(account, undefined, limits);
    expect(result.items).toHaveLength(1);
    expect(r.binding.ingest.parse(required(result.items[0]))).toMatchObject({
      textBody: "hello!",
      sender: { handle: "T01:U21", displayName: "Alice" },
      jsonLdBlocks: [encodeEnvelope(compactJws)],
    });
  }
  for (const conflict of [
    { user: "U88" },
    { metadata: encodeMetadataField("aa.bb.cc") },
    { metadata: { value: "\ud800" } },
  ]) {
    const r = reader([events(notice, frame({ ...row, ...conflict }))], history());
    const result = await r.binding.ingest.list(account, undefined, limits);
    expect(result.items).toEqual([]);
    expect(result.refusals).toMatchObject([{ id: `T01:C01:${row.ts}`, reason: "malformed" }]);
  }
});
it("retains own app loop prevention, including on metadata events", async () => {
  const { compactJws } = signed();
  const metadata = encodeMetadataField(compactJws);
  const r = reader(
    [
      events(
        frame({
          type: "message_metadata_posted",
          channel_id: channel,
          message_ts: row.ts,
          user_id: row.user,
          app_id: "A22",
          metadata,
        }),
      ),
    ],
    history(),
  );
  const item = required((await r.binding.ingest.list(account, undefined, limits)).items[0]);
  const foreign = createSlackReader({ ...r.config, ownAppId: "A11", ownBotId: "B11" });
  const own = createSlackReader({ ...r.config, ownAppId: "A22" });
  expect(foreign.ingest.parse(item).jsonLdBlocks).toEqual([encodeEnvelope(compactJws)]);
  expect(r.config.parseSlack).toHaveBeenCalledWith(item.raw, {
    teamId,
    channelId: channel,
    ownAppId: "A11",
    ownBotId: "B11",
  });
  expect(() => own.ingest.parse(item)).toThrow(ChannelParseError);
  expect(() => r.binding.ingest.parse(item)).toThrow(ChannelParseError);
});

it("polls an established socket without a fresh scan and discards irrelevant control events", async () => {
  const r = reader(
    [
      events(JSON.stringify({ type: "hello" })),
      events(frame({ ...row, team: teamId, text: "" }), frame({ ...row, team: teamId })),
    ],
    { ok: true, messages: [{ type: "membership", ts: "1700000000.000001" }] },
  );
  const first = await r.binding.ingest.list(account, undefined, limits);
  expect(first.items).toEqual([]);
  const second = await r.binding.ingest.list(account, first.next, limits);
  expect(second.items).toHaveLength(1);
  expect(r.binding.ingest.parse(required(second.items[0])).textBody).toBe("hello!");
  expect(r.requests).toHaveLength(1);
  r.socket.read.mockRejectedValueOnce(new Error("xapp-fixture"));
  await expect(r.binding.ingest.list(account, second.next, limits)).rejects.toThrow(
    "Slack Socket Mode unavailable",
  );
});
it("isolates each channel's history and resumes each from its own completed high water mark", async () => {
  const r = reader(
    [events(), disconnect, events()],
    history([row]),
    history([{ ...row, channel: "C02", ts: "1700000002.000000" }]),
    history(),
    history(),
  );
  const reader2 = createSlackReader({ ...r.config, channels: [channel, "C02"] });
  let cursor: string | undefined;
  for (let i = 0; i < 4; i++) cursor = (await reader2.ingest.list(account, cursor, limits)).next;
  expect(
    r.requests.map(({ url }) => [url.searchParams.get("channel"), url.searchParams.get("oldest")]),
  ).toEqual([
    [channel, "0.000000"],
    ["C02", "0.000000"],
    [channel, row.ts],
    ["C02", "1700000002.000000"],
  ]);
});

it("retains two large, individually bounded socket and history batches across a restart", async () => {
  const large = (i: number) => ({
    ...row,
    text: "x".repeat(54000),
    ts: `17000000${String(i).padStart(2, "0")}.000000`,
  });
  const r = reader(
    [events(...Array.from({ length: 12 }, (_, i) => frame(large(i))))],
    history(Array.from({ length: 12 }, (_, i) => large(i + 12))),
  );
  const result = await r.binding.ingest.list(account, undefined, limits);
  expect(result.items).toHaveLength(1);
  expect(Buffer.byteLength(result.next)).toBeGreaterThan(1024 * 1024);
  const copy = createSlackReader(r.config);
  const pending = await copy.ingest.list(account, result.next, { maxItems: 24, maxBytes: 1500000 });
  expect(pending.items).toHaveLength(23);
  expect(new Set([...pending.items, ...result.items].map((i) => i.id)).size).toBe(24);
  expect(r.requests).toHaveLength(1);
});

it("honors elapsed time as well as cumulative retry delay", async () => {
  const r = reader([events()], rate("1"), history());
  const late = createSlackReader({
    ...r.config,
    now: vi
      .fn()
      .mockReturnValueOnce(at)
      .mockReturnValue(at + 30000),
  });
  await expect(late.ingest.list(account, undefined, limits)).rejects.toThrow("retry budget");
  expect(r.sleep).not.toHaveBeenCalled();
  expect(r.requests).toHaveLength(1);
});
