// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// Limited timelines (sst-dpn gap 1): first-sync baseline, bounded /messages backfill,
// explicit acceptGap, and never a silent skip.

import { digestBytes, digestOf } from "@jeswr/agent-model";
import { describe, expect, it } from "vitest";
import { MatrixRoomError } from "../src/matrix.js";
import {
  cursor,
  direct,
  event,
  homeserver,
  reader,
  required,
  roomId,
  sync,
} from "./fixtures/matrix.js";
import { account, limits } from "./fixtures/signed.js";

const room2 = "!dm2:example.org";
const limited = (
  events: unknown[],
  timeline: Record<string, unknown> = { prev_batch: "p1" },
  id = roomId,
) =>
  sync([], {
    rooms: { join: { [id]: { timeline: { events, limited: true, ...timeline } } } },
  });
/** /messages answers newest first (dir=b). */
const page = (events: unknown[], end: string | null = "next") => ({
  start: "from",
  chunk: events,
  ...(end === null ? {} : { end }),
});
const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
const messages = (r: ReturnType<typeof reader>) =>
  r.requests.filter((request) => request.url.pathname.endsWith("/messages"));

describe("Matrix limited timelines", () => {
  it.each([
    200, 20_000,
  ])("refuses a %i-deep backfilled event and advances beyond the gap", async (depth) => {
    const bad = event("$bad", { deep: "DEEP" });
    const deep = `${'{"a":'.repeat(depth)}0${"}".repeat(depth)}`;
    const raw = JSON.stringify(bad).replace('"DEEP"', deep);
    const r = reader([
      direct,
      limited([event("$after")]),
      new Response(JSON.stringify(page([bad, event("$before")], null)).replace('"DEEP"', deep)),
      direct,
      sync([], { next_batch: "s2" }),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$before", "$after"]);
    for (const item of result.items)
      expect(r.binding.ingest.parse(item).textBody).toBe("Hello fixture");
    expect(result.refusals).toEqual([
      {
        id: "$bad",
        digest: depth === 200 ? digestBytes(raw) : digestOf([roomId, "$bad"]),
        reason: "bounds-exceeded",
      },
    ]);
    expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
    expect(result.next).not.toContain("deep");
    const next = await r.binding.ingest.list(account, result.next, limits);
    expect(next.items).toEqual([]);
    expect(next.refusals ?? []).toEqual([]);
    expect(JSON.parse(next.next).since).toBe("s2");
    expect(messages(r)).toHaveLength(1);
  });

  it.each([
    ["deep", { deep: JSON.parse(`${'{"a":'.repeat(20)}0${"}".repeat(20)}`) }],
    ["wide", { wide: Array.from({ length: 100 }, () => Array(512).fill(0)) }],
    ["oversized", { padding: "x".repeat(65537) }],
  ])("refuses one %s backfilled event and advances beyond the gap", async (_name, content) => {
    const bad = event("$bad", content);
    const r = reader([
      direct,
      limited([event("$after")]),
      page([bad, event("$before")], null),
      direct,
      sync([], { next_batch: "s2" }),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$before", "$after"]);
    expect(result.refusals).toEqual([
      { id: "$bad", digest: digestBytes(JSON.stringify(bad)), reason: "bounds-exceeded" },
    ]);
    expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
    const next = await r.binding.ingest.list(account, result.next, limits);
    expect(next.items).toEqual([]);
    expect(next.refusals ?? []).toEqual([]);
    expect(JSON.parse(next.next).since).toBe("s2");
    expect(messages(r)).toHaveLength(1);
    expect(required(r.requests[4]).url.searchParams.get("since")).toBe("s1");
  });

  it("accepts a limited first sync as the baseline, delivering it without backfill", async () => {
    const r = reader([direct, limited([event(), event("$two")])]);
    const first = await r.binding.ingest.list(account, undefined, limits);
    expect(ids(first.items)).toEqual(["$one", "$two"]);
    expect(JSON.parse(first.next)).toMatchObject({ since: "s1", pending: [] });
    expect(messages(r)).toHaveLength(0);
    expect(r.binding.describe("connected").historyWindow).toBe("P0D");
  });

  it("backfills a limited incremental sync in order, without duplicates, using read grants only", async () => {
    const r = reader([
      direct,
      limited([event("$four"), event("$five")]),
      page([event("$four"), event("$three"), event("$two")], "p2"),
      page([event("$one")], "p3"),
      page([], null),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$one", "$two", "$three", "$four", "$five"]);
    expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
    const [first, second, third] = messages(r).map((request) => request.url);
    expect(required(first).origin).toBe(homeserver);
    expect(required(first).pathname).toBe(
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages`,
    );
    expect(Object.fromEntries(required(first).searchParams)).toEqual({
      dir: "b",
      from: "p1",
      to: "s0",
      limit: "100",
      filter: JSON.stringify({
        types: ["m.room.message", "m.room.encrypted", "m.bridge", "uk.half-shot.bridge"],
      }),
    });
    expect(required(second).searchParams.get("from")).toBe("p2");
    expect(required(third).searchParams.get("from")).toBe("p3");
    expect(r.requests.every((request) => request.method === "GET")).toBe(true);
    expect(r.tokens.calls.every((call) => call.access === "read")).toBe(true);
  });

  it("stops at a chunk without an end token and applies backfilled bridge state in order", async () => {
    const bridge = {
      type: "m.bridge",
      state_key: "signal",
      content: { protocol: { id: "signal" } },
      event_id: "$bridge",
    };
    const peer = { ...event("$peer"), sender: "@peer:example.org" };
    const r = reader([
      direct,
      limited([event("$last")]),
      page([peer, bridge, event("$early")], null),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$early", "$peer", "$last"]);
    expect(r.binding.ingest.parse(required(result.items[0])).channel).toBe("matrix");
    expect(r.binding.ingest.parse(required(result.items[1])).channel).toBe("signal");
    expect(messages(r)).toHaveLength(1);
  });

  it("keeps unreadable backfilled bridge state unresolved for later events", async () => {
    const bridge = {
      type: "m.bridge",
      state_key: "signal",
      content: {
        protocol: { id: "signal" },
        deep: JSON.parse(`${'{"a":'.repeat(20)}0${"}".repeat(20)}`),
      },
    };
    const r = reader([direct, limited([event("$after")]), page([bridge, event("$before")], null)]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$before", "$after"]);
    expect(r.binding.ingest.parse(required(result.items[0])).channel).toBe("matrix");
    expect(() => r.binding.ingest.parse(required(result.items[1]))).toThrow();
    expect(result.refusals ?? []).toEqual([]);
    expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
  });

  it("recovers on retry when the server repeats the same limited answer", async () => {
    const answer = limited([event("$two")]);
    const r = reader([
      direct,
      answer,
      new Response(null, { status: 500 }),
      direct,
      answer,
      page([event("$one")], null),
    ]);
    const previous = cursor();
    const failure = await r.binding.ingest.list(account, previous, limits).catch((e) => e);
    expect(failure).toBeInstanceOf(MatrixRoomError);
    expect(failure).toMatchObject({ roomId, failure: "gap-too-large", reason: "bounds-exceeded" });
    const retry = await r.binding.ingest.list(account, previous, limits);
    expect(ids(retry.items)).toEqual(["$one", "$two"]);
    expect(r.requests[1]?.url.searchParams.get("since")).toBe("s0");
    expect(r.requests[4]?.url.searchParams.get("since")).toBe("s0");
  });

  it("refuses a gap over the page bound, keeping the cursor, and makes no further requests", async () => {
    const pages = Array.from({ length: 20 }, (_, i) => page([event(`$gap${i}`)], `p${i + 2}`));
    const r = reader([direct, limited([event()]), ...pages, page([])]);
    const previous = cursor();
    await expect(r.binding.ingest.list(account, previous, limits)).rejects.toMatchObject({
      roomId,
      failure: "gap-too-large",
    });
    expect(messages(r)).toHaveLength(20);
    expect(r.queue).toHaveLength(1);
    expect(JSON.parse(previous)).toMatchObject({ since: "s0", pending: [] });
  });

  it("refuses a gap that would exceed the pending cap, counting the sync timeline", async () => {
    const full = (prefix: string) =>
      page(
        Array.from({ length: 100 }, (_, i) => event(`$${prefix}${i}`)),
        `${prefix}-next`,
      );
    const r = reader([
      direct,
      limited(Array.from({ length: 13 }, (_, i) => event(`$t${i}`))),
      full("a"),
      full("b"),
      full("c"),
      full("d"),
      full("e"),
    ]);
    await expect(r.binding.ingest.list(account, cursor(), limits)).rejects.toMatchObject({
      failure: "gap-too-large",
    });
    expect(messages(r)).toHaveLength(5);
    // Exactly at the cap is accepted.
    const exact = reader([
      direct,
      limited(Array.from({ length: 12 }, (_, i) => event(`$t${i}`))),
      full("a"),
      full("b"),
      full("c"),
      full("d"),
      full("e"),
      page([], null),
    ]);
    const all = await exact.binding.ingest.list(account, cursor(), {
      maxItems: 1,
      maxBytes: 65536,
    });
    expect(JSON.parse(all.next).pending).toHaveLength(511);
  });

  it.each([
    ["missing prev_batch", limited([event()], {}), []],
    ["empty prev_batch", limited([event()], { prev_batch: "" }), []],
    ["control prev_batch", limited([event()], { prev_batch: "p\n1" }), []],
    ["empty end", limited([event()]), [page([event("$zero")], "")]],
    ["non-string end", limited([event()]), [{ chunk: [event("$zero")], end: 7 }]],
    ["missing chunk", limited([event()]), [{ end: "p2" }]],
    ["object chunk", limited([event()]), [{ chunk: {}, end: "p2" }]],
    ["oversized chunk", limited([event()]), [page(Array.from({ length: 101 }, () => event()))]],
    ["non-object chunk event", limited([event()]), [page([null], null)]],
    ["redirect", limited([event()]), [new Response(null, { status: 302 })]],
    ["transport error", limited([event()]), [new Error("synthetic transport failure")]],
  ] as const)("refuses %s as a gap-too-large room failure", async (_name, answer, replies) => {
    const r = reader([direct, answer, ...replies]);
    await expect(r.binding.ingest.list(account, cursor(), limits)).rejects.toMatchObject({
      roomId,
      failure: "gap-too-large",
    });
  });

  it("refuses backfilled events from another room or with invalid identifiers", async () => {
    for (const bad of [{ ...event("$x"), room_id: "!other:example.org" }, event("bad")]) {
      const r = reader([direct, limited([event()]), page([bad], null)]);
      const failure = await r.binding.ingest.list(account, cursor(), limits).catch((e) => e);
      expect(failure).toBeInstanceOf(MatrixRoomError);
      expect(failure.roomId).toBe(roomId);
      expect(failure.failure).toBeUndefined();
    }
  });

  it("skips exactly the operator-accepted room's gap and still refuses other rooms", async () => {
    const asked: string[] = [];
    const acceptGap = (id: string) => {
      asked.push(id);
      return id === roomId;
    };
    const accepted = reader(
      [direct, limited([event("$after")]), new Response(null, { status: 500 })],
      { acceptGap },
    );
    const result = await accepted.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$after"]);
    expect(JSON.parse(result.next)).toMatchObject({ since: "s1", pending: [] });
    expect(asked).toEqual([roomId]);

    const other = reader(
      [
        { "@peer:example.org": [roomId, room2] },
        limited([{ ...event("$b"), room_id: room2 }], { prev_batch: "p1" }, room2),
        new Response(null, { status: 500 }),
      ],
      { acceptGap },
    );
    await expect(other.binding.ingest.list(account, cursor(), limits)).rejects.toMatchObject({
      roomId: room2,
      failure: "gap-too-large",
    });
    expect(asked).toEqual([roomId, room2]);
  });

  it("does not consult acceptGap when backfill succeeds, and refuses unless it returns true", async () => {
    let calls = 0;
    const counting = () => {
      calls++;
      return true;
    };
    const ok = reader([direct, limited([event("$two")]), page([event("$one")], null)], {
      acceptGap: counting,
    });
    expect(ids((await ok.binding.ingest.list(account, cursor(), limits)).items)).toEqual([
      "$one",
      "$two",
    ]);
    expect(calls).toBe(0);
    for (const acceptGap of [
      () => "yes",
      () => 1,
      () => {
        throw new Error("operator hook failed");
      },
    ]) {
      const r = reader([direct, limited([event()]), new Response(null, { status: 500 })], {
        acceptGap,
      });
      await expect(r.binding.ingest.list(account, cursor(), limits)).rejects.toMatchObject({
        failure: "gap-too-large",
      });
    }
  });

  it("keeps paginating past an empty chunk that still carries end (spec: only an absent end stops)", async () => {
    const r = reader([
      direct,
      limited([event("$three")]),
      page([], "p2"),
      page([event("$two"), event("$one")], "p3"),
      page([], null),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$one", "$two", "$three"]);
    expect(messages(r).map((request) => request.url.searchParams.get("from"))).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("stops when end repeats from instead of requesting the same page again", async () => {
    const r = reader([direct, limited([event("$two")]), page([event("$one")], "p1")]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$one", "$two"]);
    expect(messages(r)).toHaveLength(1);
  });

  it("does not classify gap events with post-gap bridge state when the gap changes it", async () => {
    const bridge = {
      type: "m.bridge",
      state_key: "signal",
      content: { protocol: { id: "signal" } },
      event_id: "$bridge",
    };
    const peer = (id: string) => ({ ...event(id), sender: "@peer:example.org" });
    const r = reader([
      direct,
      sync([], {
        rooms: {
          join: {
            [roomId]: {
              state: { events: [bridge] },
              timeline: { events: [peer("$after")], limited: true, prev_batch: "p1" },
            },
          },
        },
      }),
      page([peer("$bridged"), bridge, peer("$before")], null),
    ]);
    const result = await r.binding.ingest.list(account, cursor(), limits);
    expect(ids(result.items)).toEqual(["$before", "$bridged", "$after"]);
    const channels = result.items.map((item) => r.binding.ingest.parse(item).channel);
    expect(channels).toEqual(["matrix", "signal", "signal"]);

    // Without a bridge change in the gap, the state block still applies to the gap.
    const steady = reader([
      direct,
      sync([], {
        rooms: {
          join: {
            [roomId]: {
              state: { events: [bridge] },
              timeline: { events: [peer("$after")], limited: true, prev_batch: "p1" },
            },
          },
        },
      }),
      page([peer("$before")], null),
    ]);
    const steadyResult = await steady.binding.ingest.list(account, cursor(), limits);
    expect(steadyResult.items.map((item) => steady.binding.ingest.parse(item).channel)).toEqual([
      "signal",
      "signal",
    ]);
  });
});
