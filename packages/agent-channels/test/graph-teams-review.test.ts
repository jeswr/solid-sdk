// AUTHORED-BY Claude Opus 5.5 (sst-688 review fixes: H1 follow-through, M1, M2, M3, L1)
import { expect, it } from "vitest";
import { collection, nextLink } from "../src/graph-teams/rest.js";
import { account } from "./fixtures/signed.js";
import {
  base,
  bounds,
  channelKey,
  channelPath,
  chat,
  chatKey,
  cursor,
  page,
  path,
  reader,
  row,
  watermarked,
} from "./fixtures/teams.js";

const at = (minute: number) => `2026-10-26T12:${String(minute).padStart(2, "0")}:00.000Z`;
const ids = (items: { id: string }[]) => items.map((i) => i.id.split(":").at(-1));
const state = (next: string) => JSON.parse(next);
const chatJob = (top = 50) =>
  `${base}${path}?$top=${top}&$orderby=lastModifiedDateTime%20desc&$filter=lastModifiedDateTime%20gt%20${at(10)}`;
const channelJob = (top = 20) => `${base}${channelPath}?$top=${top}&$expand=replies`;
/** A 200 page above the 1 MiB response cap (review repro R4: 50 rows of 22 kB). */
const huge = () =>
  page(
    Array.from({ length: 50 }, (_, i) =>
      row({ id: `h${i}`, body: { contentType: "text", content: "x".repeat(22_000) } }),
    ),
  );

it("keeps the watermark when a channel continuation is refused with 403 (review M1, repro R2)", async () => {
  const next = `${base}${channelPath}?$skiptoken=2`;
  const r = reader([
    page([row({ id: "13", lastModifiedDateTime: at(13), replies: [] })], next),
    new Response("private", { status: 403 }),
  ]);
  const start = watermarked({ jobs: [channelJob()], seen: { [channelKey]: at(10) } });
  const result = await r.binding.ingest.list(account, start, bounds);
  expect(ids(result.items)).toEqual(["13"]);
  expect(state(result.next)).toMatchObject({ jobs: [], seen: { [channelKey]: at(10) }, scan: {} });
  expect(r.binding.describe("connected").description).toContain("unavailable (HTTP 403");
});

it("retries an over-size message page with half the rows instead of stalling (review M2, repro R4)", async () => {
  const r = reader([huge(), page([row({ id: "a", lastModifiedDateTime: at(12) })])]);
  const start = watermarked({ jobs: [chatJob()], seen: { [chatKey]: at(10) } });
  const result = await r.binding.ingest.list(account, start, bounds);
  expect(ids(result.items)).toEqual(["a"]);
  expect(r.requests.map((request) => request.url.searchParams.get("$top"))).toEqual(["50", "25"]);
  expect(r.requests[1]?.url.searchParams.get("$filter")).toBe(`lastModifiedDateTime gt ${at(10)}`);
  expect(state(result.next).seen).toEqual({ [chatKey]: at(12) });
});

it.each([
  ["a followed conversation", { [chatKey]: at(10) }],
  ["a new conversation", {}],
])("reads a page again with fewer rows when its rows outgrow the cursor once escaped: %s", async (_name, seen) => {
  // Quotes double when a row is quoted, and double again inside the cursor.
  const rows = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      row({
        id: `q${from + i}`,
        lastModifiedDateTime: at(59 - from - i),
        body: { contentType: "text", content: '"'.repeat(8_000) },
      }),
    );
  const next = `${base}${path}?$skiptoken=2&$top=25`;
  const full = page(rows(0, 40));
  expect(Buffer.byteLength(JSON.stringify(full))).toBeLessThan(1024 * 1024);
  const r = reader([full, page(rows(0, 25), next), page(rows(25, 15))]);
  const start = watermarked({ jobs: [chatJob()], seen });
  const items = [];
  let saved = start;
  do {
    const result = await r.binding.ingest.list(account, saved, { ...bounds, maxItems: 7 });
    expect(result.refusals).toBeUndefined();
    items.push(...result.items);
    saved = result.next;
  } while (state(saved).jobs.length || state(saved).pending.length);
  expect(ids(items)).toEqual(Array.from({ length: 40 }, (_, i) => `q${i}`));
  expect(r.requests.map((request) => request.url.searchParams.get("$top"))).toEqual([
    "50",
    "25",
    "25",
  ]);
  expect(state(saved).seen).toEqual({ [chatKey]: at(59) });
});

it.each([
  ["chat, continuations of the smaller size", path, chatKey, 50, 12, "&$top=12"],
  ["chat, continuations that name no size", path, chatKey, 50, 12, ""],
  ["channel, continuations of the smaller size", channelPath, channelKey, 20, 5, "&$top=5"],
  ["channel, larger continuations", channelPath, channelKey, 20, 9, ""],
])("reads the rows of one full page of a new conversation when it is made smaller: %s", async (_name, source, key, full, part, size) => {
  const stamp = (index: number) => new Date(Date.parse(at(59)) - index * 1000).toISOString();
  const some = (from: number) =>
    page(
      Array.from({ length: part }, (_, i) =>
        row({ id: `r${from + i}`, lastModifiedDateTime: stamp(from + i), replies: [] }),
      ),
      `${base}${source}?$skiptoken=${from + part}${size}`,
    );
  const parts = Array.from({ length: Math.ceil(full / part) }, (_, i) => some(i * part));
  const r = reader([huge(), ...parts]);
  const query = source === path ? "&$orderby=lastModifiedDateTime%20desc" : "&$expand=replies";
  let saved = watermarked({ jobs: [`${base}${source}?$top=${full}${query}`], seen: {} });
  const items = [];
  // A small item bound, so that the count is kept in the saved cursor.
  do {
    const result = await r.binding.ingest.list(account, saved, { ...bounds, maxItems: 7 });
    expect(result.refusals).toBeUndefined();
    items.push(...result.items);
    saved = result.next;
  } while (state(saved).jobs.length || state(saved).pending.length);
  expect(ids(items)).toEqual(Array.from({ length: full }, (_, i) => `r${i}`));
  expect(r.requests).toHaveLength(1 + parts.length);
  expect(state(saved)).toMatchObject({ scan: {}, seen: { [key]: at(59) } });
});

it.each([
  ["a followed conversation", { [chatKey]: at(10) }, at(10)],
  ["a new conversation", {}, "baseline"],
])("keeps a row that fills the cursor when its continuation does not fit: %s", async (_name, seen, mark) => {
  const link = (letter: string) => `${base}${path}?$skiptoken=${letter.repeat(7_800)}`;
  const jobs = [chatJob(2), ...Array.from({ length: 127 }, (_, i) => `${link("j")}${i}`)];
  const start = watermarked({ jobs, seen });
  const filled = (size: number) =>
    row({
      id: "fits",
      lastModifiedDateTime: at(12),
      body: { contentType: "text", content: "x".repeat(size) },
    });
  // The cursor that holds the row and nothing about the rest: not even the gap has room.
  const held = watermarked({
    jobs: jobs.slice(1),
    seen,
    pending: [{ id: `${chatKey}:fits`, raw: JSON.stringify({ path, message: filled(0) }) }],
    scan: { [chatKey]: { pages: 1, mark: at(12) } },
  });
  const room = 1024 * 1024 - Buffer.byteLength(held);
  const list = async (size: number, maxItems: number) => {
    const r = reader(Array.from({ length: 2 }, () => page([filled(size)], link("s"))));
    const result = await r.binding.ingest.list(account, start, { ...bounds, maxItems });
    expect(r.requests.map((request) => request.url.searchParams.get("$top"))).toEqual(["2", "1"]);
    expect(result.refusals).toMatchObject([
      { id: `${chatKey}:gap:${mark}`, reason: "bounds-exceeded" },
    ]);
    return result;
  };
  const both = await list(room, 2);
  expect(ids(both.items)).toEqual(["fits"]);
  expect(state(both.next).jobs).toEqual(jobs.slice(1));
  // Returned one at a time, the row waits in a cursor of exactly the largest size.
  const first = await list(room, 1);
  expect(first.items).toEqual([]);
  expect(Buffer.byteLength(first.next)).toBe(1024 * 1024);
  const second = await reader([]).binding.ingest.list(account, first.next, {
    ...bounds,
    maxItems: 1,
  });
  expect(ids(second.items)).toEqual(["fits"]);
  // One byte more and the row itself does not fit.
  expect(state((await list(room + 1, 1)).next).pending).toEqual([]);
});

it("resumes from a cursor that holds a row its page bounds allowed", async () => {
  const long = row({
    id: "long",
    lastModifiedDateTime: at(12),
    mentions: Array.from({ length: 600 }, () => 0),
  });
  const r = reader([page([row({ id: "first", lastModifiedDateTime: at(13) }), long])]);
  const start = watermarked({ jobs: [chatJob()], seen: { [chatKey]: at(10) } });
  const one = { ...bounds, maxItems: 1 };
  const first = await r.binding.ingest.list(account, start, one);
  const second = await r.binding.ingest.list(account, first.next, one);
  expect(ids([...first.items, ...second.items])).toEqual(["first", "long"]);
  expect(state(second.next)).toMatchObject({ pending: [], jobs: [] });
});

it("adds a $top to a continuation that carried none, and treats an unparseable page as over-size", async () => {
  const r = reader([
    huge(),
    new Response("{ not json", { headers: { "content-type": "application/json" } }),
    page([]),
    huge(),
    page([]),
    huge(),
    page([]),
  ]);
  const legacy = await r.binding.ingest.list(
    account,
    cursor({
      jobs: [`${base}${path}`, `${base}${path}?$skiptoken=t`, `${base}${channelPath}?$skiptoken=c`],
    }),
    bounds,
  );
  expect(legacy.items).toEqual([]);
  expect(r.requests.map((request) => request.url.href)).toEqual([
    `${base}${path}`,
    `${base}${path}?$top=25`,
    `${base}${path}?$top=12`,
    `${base}${path}?$skiptoken=t`,
    `${base}${path}?$skiptoken=t&$top=25`,
    `${base}${channelPath}?$skiptoken=c`,
    `${base}${channelPath}?$skiptoken=c&$top=10`,
  ]);
});

it("drops channel reply expansion at one row, then refuses a still over-size row as an explicit gap", async () => {
  const r = reader([huge(), huge(), huge()]);
  const first = await r.binding.ingest.list(
    account,
    watermarked({
      jobs: [`${base}${channelPath}?$expand=replies&$top=2`],
      seen: { [channelKey]: at(10) },
    }),
    bounds,
  );
  expect(r.requests.map((request) => request.url.href)).toEqual([
    `${base}${channelPath}?$expand=replies&$top=2`,
    `${base}${channelPath}?$expand=replies&$top=1`,
    `${base}${channelPath}?$top=1`,
  ]);
  expect(first.items).toEqual([]);
  expect(first.refusals).toEqual([
    expect.objectContaining({ id: `${channelKey}:gap:${at(10)}`, reason: "bounds-exceeded" }),
  ]);
  expect(state(first.next)).toMatchObject({ jobs: [], seen: { [channelKey]: at(10) } });
  // A baseline gap is named as such; the expansion is removed from the end of the query too.
  const baseline = reader([huge(), huge()]);
  const second = await baseline.binding.ingest.list(
    account,
    watermarked({ jobs: [channelJob(1)], seen: {} }),
    bounds,
  );
  expect(baseline.requests[1]?.url.href).toBe(`${base}${channelPath}?$top=1`);
  expect(second.refusals?.[0]?.id).toBe(`${channelKey}:gap:baseline`);
  // A listing page over the cap still refuses the call: it has no smaller form.
  const listing = reader([page(Array.from({ length: 50 }, () => ({ id: "x".repeat(22_000) })))]);
  await expect(listing.binding.ingest.list(account, undefined, bounds)).rejects.toThrow(
    "exceeds size cap",
  );
});

it("follows Graph's documented /chats/{id}/messages continuation for the same chat only (review M3, repro R5)", async () => {
  const documented = `${base}/chats/${encodeURIComponent(chat)}/messages?$top=50&$orderby=lastModifiedDateTime%20desc&$filter=lastModifiedDateTime%20gt%20${at(10)}&$skiptoken=2`;
  const r = reader([
    page([row({ id: "12", lastModifiedDateTime: at(12) })], documented),
    page([row({ id: "11", lastModifiedDateTime: at(11) })]),
  ]);
  const start = watermarked({ jobs: [chatJob()], seen: { [chatKey]: at(10) } });
  const first = await r.binding.ingest.list(account, start, bounds);
  expect(ids(first.items)).toEqual(["12", "11"]);
  expect(r.requests[1]?.url.href).toBe(documented);
  const parsed = first.items.map(r.binding.ingest.parse);
  expect(parsed.map((m) => m.signals["teams-conversation"])).toEqual([chatKey, chatKey]);
  expect(parsed[1]?.threadId).toBe(chatKey);
  // A 403 on the documented chat path is a chat failure, never a channel consent gap.
  await expect(
    reader([new Response("private", { status: 403 })]).binding.ingest.list(
      account,
      watermarked({ jobs: [documented] }),
      bounds,
    ),
  ).rejects.toThrow("HTTP 403");
  const current = collection(chatJob());
  for (const next of [
    `${base}/chats/other/messages?$skiptoken=2`,
    `${base}/chats/${encodeURIComponent(chat)}/messages?$skiptoken=2&$orderby=createdDateTime%20desc`,
    `${base}/chats/${encodeURIComponent(chat)}?$skiptoken=2`,
    `${base}/chats?$skiptoken=2`,
    `${base}/teams/team/channels/channel/messages?$skiptoken=2`,
  ])
    expect(() => nextLink(next, current)).toThrow(/invalid Teams/);
  expect(nextLink(`${base}${path}?$skiptoken=2`, collection(documented))).toContain("/me/chats/");
  // Channel continuations may drop the reply expansion into the token, never change it.
  expect(() =>
    nextLink(`${base}${channelPath}?$expand=replies&$top=5&$skiptoken=1`, collection(channelJob())),
  ).not.toThrow();
  expect(() =>
    nextLink(`${base}${channelPath}?$expand=hostedContents&$skiptoken=1`, collection(channelJob())),
  ).toThrow(/invalid Teams/);
});

it("never sets a watermark past the reader clock (review L1, repro R3)", async () => {
  const far = "9999-12-31T00:00:00Z";
  const r = reader(
    [
      page([
        row({ id: "future", lastModifiedDateTime: far }),
        row({ id: "15", lastModifiedDateTime: at(15) }),
      ]),
      page([
        row({ id: "future", lastModifiedDateTime: far }),
        row({ id: "21", lastModifiedDateTime: at(21) }),
      ]),
    ],
    { now: () => Date.parse(at(20)) },
  );
  const start = watermarked({ jobs: [chatJob()], seen: { [chatKey]: at(10) } });
  const first = await r.binding.ingest.list(account, start, bounds);
  expect(ids(first.items)).toEqual(["future", "15"]);
  expect(state(first.next).seen).toEqual({ [chatKey]: at(20) });
  const second = await r.binding.ingest.list(
    account,
    watermarked({ ...state(first.next), jobs: [chatJob().replace(at(10), at(20))] }),
    bounds,
  );
  expect(ids(second.items)).toEqual(["future", "21"]);
});
