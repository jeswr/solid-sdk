// AUTHORED-BY Claude Opus 5.5 (sst-688 watermark cursor)
import { expect, it } from "vitest";
import { collection, modified, nextLink, watermark } from "../src/graph-teams/rest.js";
import { CONVERSATION_PAGES, WATERMARK_LIMIT } from "../src/graph-teams.js";
import { account } from "./fixtures/signed.js";
import {
  base,
  bounds,
  channelKey,
  channelPath,
  chat,
  chatKey,
  item,
  mark,
  page,
  path,
  reader,
  row,
  watermarked,
} from "./fixtures/teams.js";

const chatFirst = `${base}${path}?$top=50&$orderby=lastModifiedDateTime%20desc`;
const chatAfter = (at: string) => `${chatFirst}&$filter=lastModifiedDateTime%20gt%20${at}`;
const channelJob = `${base}${channelPath}?$top=20&$expand=replies`;
const at = (minute: number) => `2026-10-26T12:${String(minute).padStart(2, "0")}:00.000Z`;
const ids = (items: { id: string }[]) => items.map((i) => i.id.split(":").at(-1));
const state = (next: string) => JSON.parse(next);

it("baselines each conversation from one newest-first page, then reads only rows above the watermark", async () => {
  const older = `${base}${path}?$skiptoken=older`;
  const r = reader([
    page([{ id: chat }]),
    page(
      [
        row({ id: "3", lastModifiedDateTime: at(3) }),
        row({ id: "sys", messageType: "systemEventMessage", lastModifiedDateTime: at(4) }),
        row({ id: "2", lastModifiedDateTime: at(2) }),
      ],
      older,
    ),
    page([{ id: "team" }]),
    page([{ id: "channel" }]),
    page([row({ id: "c1", lastModifiedDateTime: at(1) })], `${base}${channelPath}?$skiptoken=x`),
  ]);
  const first = await r.binding.ingest.list(account, undefined, bounds);
  expect(ids(first.items)).toEqual(["3", "2", "c1"]);
  // A first-run continuation is neither validated nor followed (historyWindow PT0S).
  expect(r.requests.map((request) => request.url.href)).toEqual([
    `${base}/me/chats`,
    chatFirst,
    `${base}/me/joinedTeams`,
    `${base}/teams/team/channels`,
    channelJob,
  ]);
  expect(state(first.next)).toMatchObject({
    jobs: [],
    pending: [],
    scan: {},
    seen: { [chatKey]: at(4), [channelKey]: at(1) },
  });

  r.queue.push(
    page([{ id: chat }]),
    // A server that ignores the filter still never re-delivers rows at or below the watermark.
    page([
      row({ id: "5", lastModifiedDateTime: at(5) }),
      row({ id: "3", lastModifiedDateTime: at(3) }),
    ]),
    page([{ id: "team" }]),
    page([{ id: "channel" }]),
    page([]),
  );
  const second = await r.binding.ingest.list(account, first.next, bounds);
  expect(ids(second.items)).toEqual(["5"]);
  expect(r.requests[6]?.url.href).toBe(chatAfter(at(4)));
  expect(r.requests[6]?.url.searchParams.get("$filter")).toBe(`lastModifiedDateTime gt ${at(4)}`);
  expect(r.requests[9]?.url.href).toBe(channelJob);
  expect(state(second.next).seen).toEqual({ [chatKey]: at(5), [channelKey]: at(1) });
});

it("pages channel roots in reply-chain order and stops only at a fully visible chain at or below the watermark", async () => {
  const seen = { [channelKey]: at(10) };
  const start = watermarked({ jobs: [channelJob], seen });
  const page2 = `${base}${channelPath}?$skiptoken=2`;
  const page3 = `${base}${channelPath}?$skiptoken=3`;
  const reply = (minute: number) => ({ id: `r${minute}`, lastModifiedDateTime: at(minute) });
  const r = reader([
    page(
      [
        // An old root with a new reply sorts first; its own time is below the watermark.
        row({ id: "old", lastModifiedDateTime: at(5), replies: [reply(14)] }),
        row({ id: "13", lastModifiedDateTime: at(13), replies: [] }),
      ],
      page2,
    ),
    page(
      [
        row({ id: "12", lastModifiedDateTime: at(12), replies: [reply(11)] }),
        row({ id: "8", lastModifiedDateTime: at(8), replies: [reply(9)] }),
        row({ id: "7", lastModifiedDateTime: at(7), replies: [] }),
      ],
      page3,
    ),
  ]);
  const result = await r.binding.ingest.list(account, start, bounds);
  expect(ids(result.items)).toEqual(["13", "12"]);
  // Replies only make up the sort key; delivered roots never carry the expansion.
  expect(result.items.every((i) => !("replies" in JSON.parse(i.raw as string).message))).toBe(true);
  expect(r.requests.map((request) => request.url.href)).toEqual([channelJob, page2]);
  expect(r.tokens.calls.every((call) => call.access === "read")).toBe(true);
  expect(state(result.next)).toMatchObject({ jobs: [], seen: { [channelKey]: at(14) }, scan: {} });
});

it("keeps paging a channel past old roots whose reply chain is not fully visible", async () => {
  // Review repro R1: an old root first, a new root on the next page.
  const start = watermarked({ jobs: [channelJob], seen: { [channelKey]: at(10) } });
  const next = (n: number) => `${base}${channelPath}?$skiptoken=${n}`;
  const r = reader([
    // No expansion returned: no sort key, so no evidence that the channel is caught up.
    page([row({ id: "old", lastModifiedDateTime: at(5) })], next(2)),
    page(
      [row({ id: "t", lastModifiedDateTime: at(4), replies: [], "replies@odata.nextLink": "x" })],
      next(3),
    ),
    page([row({ id: "u", lastModifiedDateTime: at(3), replies: [{ id: "r" }] })], next(4)),
    page([row({ id: "new", lastModifiedDateTime: at(12), replies: [] })], next(5)),
    page([row({ id: "older", lastModifiedDateTime: at(2), replies: [] })], next(6)),
  ]);
  const result = await r.binding.ingest.list(account, start, bounds);
  expect(ids(result.items)).toEqual(["new"]);
  expect(r.requests).toHaveLength(5);
  expect(state(result.next).seen).toEqual({ [channelKey]: at(12) });
});

it("commits a watermark only once that conversation's pending items drain, and a replay repeats rows", async () => {
  const r = reader([
    page([
      row({ id: "3", lastModifiedDateTime: at(3) }),
      row({ id: "2", lastModifiedDateTime: at(2) }),
      row({ id: "1", lastModifiedDateTime: at(1) }),
    ]),
  ]);
  const start = watermarked({ jobs: [chatAfter(mark)], seen: { [chatKey]: at(0) } });
  const first = await r.binding.ingest.list(account, start, { ...bounds, maxItems: 1 });
  expect(ids(first.items)).toEqual(["3"]);
  expect(state(first.next)).toMatchObject({
    seen: { [chatKey]: at(0) },
    scan: { [chatKey]: { pages: 1, mark: at(3) } },
  });
  const restarted = reader([]);
  // Replaying the same uncommitted cursor yields the same rows.
  const replay = await restarted.binding.ingest.list(account, first.next, bounds);
  expect(ids(replay.items)).toEqual(["2", "1"]);
  const second = await restarted.binding.ingest.list(account, first.next, {
    ...bounds,
    maxItems: 1,
  });
  expect(state(second.next).seen).toEqual({ [chatKey]: at(0) });
  const third = await restarted.binding.ingest.list(account, second.next, bounds);
  expect(ids(third.items)).toEqual(["1"]);
  expect(state(third.next)).toMatchObject({ seen: { [chatKey]: at(3) }, scan: {} });
  expect(restarted.requests).toEqual([]);
});

it("never regresses a watermark and keeps none for an empty or timestamp-less conversation", async () => {
  const other = "teams:chat:other";
  const r = reader([page([]), page([row({ lastModifiedDateTime: "not a date" })])]);
  const result = await r.binding.ingest.list(
    account,
    watermarked({
      jobs: [`${base}/me/joinedTeams`, chatFirst.replace(encodeURIComponent(chat), "other")],
      seen: { [chatKey]: mark },
      scan: { [chatKey]: { pages: 1, mark: at(0) } },
    }),
    bounds,
  );
  expect(result.items).toHaveLength(1);
  expect(state(result.next)).toMatchObject({ seen: { [chatKey]: mark }, scan: {} });
  expect(state(result.next).seen[other]).toBeUndefined();
});

it("completes a 600-page account over several bounded calls without a throw, keeping at most 512 watermarks", async () => {
  const chats = Array.from({ length: 600 }, (_, index) => `chat-${index}`);
  const replies: unknown[] = [];
  for (let block = 0; block < 12; block++) {
    const next = block < 11 ? `${base}/me/chats?$skiptoken=${block + 1}` : undefined;
    replies.push(
      page(
        chats.slice(block * 50, block * 50 + 50).map((id) => ({ id })),
        next,
      ),
    );
    for (let index = block * 50; index < block * 50 + 50; index++) {
      const minute = new Date(Date.parse(mark) + index * 60_000).toISOString();
      replies.push(page([row({ id: `m${index}`, lastModifiedDateTime: minute })]));
    }
  }
  replies.push(page());
  const r = reader(replies);
  let cursor: string | undefined;
  let delivered = 0;
  let calls = 0;
  do {
    const result = await r.binding.ingest.list(account, cursor, bounds);
    delivered += result.items.length;
    cursor = result.next;
    calls++;
  } while (state(cursor).jobs.length);
  expect(r.queue).toEqual([]);
  expect(r.requests).toHaveLength(613);
  expect(calls).toBeGreaterThan(19);
  expect(delivered).toBe(600);
  const seen = state(cursor).seen;
  expect(Object.keys(seen)).toHaveLength(WATERMARK_LIMIT);
  // The least recently modified conversations are evicted first.
  expect(seen["teams:chat:chat-87"]).toBeUndefined();
  expect(seen["teams:chat:chat-88"]).toBeDefined();
  expect(seen["teams:chat:chat-599"]).toBeDefined();
  // 613 requests: half a second alone, over five on a busy shared runner.
}, 30_000);

it("refuses tampered $filter and $orderby in a saved cursor before any credential is used", async () => {
  const r = reader([]);
  for (const job of [
    `${chatFirst}&$filter=lastModifiedDateTime%20gt%202026-10-26T12:00:00Z`,
    `${chatFirst}&$filter=lastModifiedDateTime%20ge%20${mark}`,
    `${chatFirst}&$filter=from%2Fuser%2Fid%20eq%20'x'`,
    `${chatFirst}&$filter=lastModifiedDateTime%20gt%202026-02-30T00:00:00.000Z`,
    `${chatFirst}&$filter=lastModifiedDateTime%20gt%202026-13-01T00:00:00.000Z`,
    `${base}${path}?$top=50&$orderby=createdDateTime%20desc`,
    `${base}${path}?$top=50&$orderby=lastModifiedDateTime%20desc&$orderby=lastModifiedDateTime%20desc`,
    `${channelJob}&$orderby=lastModifiedDateTime%20desc`,
    `${channelJob}&$filter=lastModifiedDateTime%20gt%20${mark}`,
    `${base}/me/chats?$filter=lastModifiedDateTime%20gt%20${mark}`,
    `${chatFirst}&$expand=replies`,
    `${channelJob.replace("replies", "hostedContents")}`,
    `${base}/teams/team/channels?$expand=replies`,
  ])
    await expect(
      r.binding.ingest.list(account, watermarked({ jobs: [job] }), bounds),
    ).rejects.toThrow("invalid Teams collection link");
  expect(r.tokens.calls).toEqual([]);
  expect(collection(chatAfter(mark)).searchParams.get("$orderby")).toBe(
    "lastModifiedDateTime desc",
  );
});

it("refuses a continuation that changes the filter or order, and accepts one that keeps or drops it", async () => {
  const current = collection(chatAfter(mark));
  for (const next of [
    `${base}${path}?$skiptoken=1&$filter=lastModifiedDateTime%20gt%202000-01-01T00:00:00.000Z`,
    `${base}${path}?$skiptoken=1&$orderby=lastModifiedDateTime%20desc`.replace(
      "?$skiptoken=1&",
      "?$skiptoken=1&$filter=lastModifiedDateTime%20gt%202026-10-26T11:00:00.000Z&",
    ),
  ])
    expect(() => nextLink(next, current)).toThrow("continuation");
  expect(nextLink(`${chatFirst}&$skiptoken=1`, current)).toContain("$skiptoken=1");
  expect(nextLink(`${chatAfter(mark)}&$skiptoken=1`, current)).toContain("$skiptoken=1");
  expect(nextLink(`${base}${path}?$skiptoken=1`, current)).toContain("$skiptoken=1");
  const r = reader([
    page(
      [row({ id: "2", lastModifiedDateTime: at(2) })],
      `${base}${path}?$skiptoken=1&$filter=lastModifiedDateTime%20gt%202000-01-01T00:00:00.000Z`,
    ),
  ]);
  await expect(
    r.binding.ingest.list(account, watermarked({ jobs: [chatAfter(mark)] }), bounds),
  ).rejects.toThrow("continuation");
  expect(r.tokens.calls).toHaveLength(1);
});

it("validates saved watermarks and scan progress before credentials", async () => {
  const r = reader([]);
  const many = Object.fromEntries(
    Array.from({ length: WATERMARK_LIMIT + 1 }, (_, i) => [`teams:chat:c${i}`, mark]),
  );
  for (const bad of [
    watermarked({ seen: null }),
    watermarked({ seen: [] }),
    watermarked({ seen: many }),
    watermarked({ seen: { "teams:chat:%63hat": mark } }),
    watermarked({ seen: { "teams:chat:a:b": mark } }),
    watermarked({ seen: { "teams:channel:team": mark } }),
    watermarked({ seen: { "teams:channel:team:%ZZ": mark } }),
    watermarked({ seen: { "teams:chat:..": mark } }),
    watermarked({ seen: { [chatKey]: mark } }).replace(chatKey, "__proto__"),
    watermarked({ seen: { [chatKey]: "2026-10-26T12:00:00Z" } }),
    watermarked({ seen: { [chatKey]: 1 } }),
    watermarked({ scan: null }),
    watermarked({ scan: { [chatKey]: null } }),
    watermarked({ scan: { [chatKey]: {} } }),
    watermarked({ scan: { [chatKey]: { pages: 0 } } }),
    watermarked({ scan: { [chatKey]: { pages: CONVERSATION_PAGES + 1 } } }),
    watermarked({ scan: { [chatKey]: { pages: 1.5 } } }),
    watermarked({ scan: { [chatKey]: { pages: 1, mark: "later" } } }),
    watermarked({ scan: { [chatKey]: { pages: 1, extra: true } } }),
    watermarked({ scan: { "teams:other": { pages: 1 } } }),
    watermarked({ extra: true }),
    JSON.stringify({ ...JSON.parse(watermarked()), seen: undefined }),
  ])
    await expect(r.binding.ingest.list(account, bad, bounds)).rejects.toThrow();
  expect(r.tokens.calls).toEqual([]);
  const ok = reader([page([])]);
  const channel = watermarked({
    jobs: [channelJob],
    seen: { [channelKey]: mark },
    scan: { [channelKey]: { pages: 2 } },
  });
  expect(state((await ok.binding.ingest.list(account, channel, bounds)).next)).toMatchObject({
    scan: {},
    seen: { [channelKey]: mark },
  });
});

it("parses watermarks and provider timestamps strictly", () => {
  expect(watermark(mark)).toBe(mark);
  for (const bad of [null, "", "2026-10-26T12:00:00Z", "2026-10-26T12:00:00.000+00:00"])
    expect(() => watermark(bad)).toThrow("watermark");
  expect(modified("2026-10-26T12:00:00Z")).toBe(Date.parse(mark));
  expect(modified("2026-10-26T12:00:00.1234567Z")).toBe(Date.parse(mark) + 123);
  for (const bad of [undefined, 1, "Oct 26 2026", "2026-10-26T12:00:00", "2026-13-01T00:00:00Z"])
    expect(modified(bad)).toBeUndefined();
  expect(item().id.startsWith(`${chatKey}:`)).toBe(true);
});
