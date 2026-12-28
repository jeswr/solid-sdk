// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { expect, it, vi } from "vitest";
import {
  type CommentAnchor,
  commentDisabledReason,
  commentError,
  commentGone,
  commentsLoadError,
  DocumentCommentStore,
} from "../../src/apps/docs/lib/model/comments";
import { ResourceDeleteError, ResourceWriteError } from "../../src/apps/docs/lib/model/errors";
import { readRdf } from "../../src/apps/docs/lib/model/rdf-io";
import { OA, PD } from "../../src/apps/docs/lib/model/vocab";
import { createDemoPod } from "../../src/lib/demo-pod/pod";

const document = "https://pod.example/docs/plan.ttl";
const container = "https://pod.example/docs/plan/comments/";
const actor = "https://pod.example/profile#me";
const other = "https://bob.example/#me";
const anchor: CommentAnchor = {
  exact: "word",
  prefix: "before ",
  suffix: " after",
  start: "AA==",
  end: "AQ==",
};
function setup() {
  const pod = createDemoPod({ root: "https://pod.example/", seed: [] });
  const http = vi.fn<typeof fetch>(pod.fetch);
  const store = new DocumentCommentStore(container, document, http);
  return { pod, http, store };
}
it("creates Web Annotations with create-only validators, groups replies, and orders anchored roots first", async () => {
  const { store, http } = setup();
  const root = await store.create(' Check "word" ', actor, anchor, new Date("2026-01-01"));
  const unanchored = await store.create("Lost", actor, anchor, new Date("2025-01-01"));
  const first = await store.reply(root, "First", other, new Date("2026-02-01"));
  const second = await store.reply(root, "Second", actor, new Date("2026-03-01"));
  const third = await store.reply(root, "Same time", actor, new Date("2026-03-01"));
  const rows = await store.list((comment) => (comment.url === root.url ? 5 : undefined));
  expect(rows.map(({ root }) => root.url)).toEqual([root.url, unanchored.url]);
  expect(rows[0]?.replies.map((reply) => reply.url)).toEqual([
    first.url,
    ...[second, third].sort((a, b) => a.url.localeCompare(b.url)).map((entry) => entry.url),
  ]);
  expect(rows[0]?.root).toEqual({ ...root, text: 'Check "word"' });
  expect(
    http.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .every(([, init]) => new Headers(init?.headers).get("if-none-match") === "*"),
  ).toBe(true);
  const rdf = await readRdf(root.url, http);
  expect(
    [...rdf.dataset].some(
      (quad) => quad.predicate.value === OA.hasSource && quad.object.value === document,
    ),
  ).toBe(true);
  await expect(store.reply(first, "invalid", actor)).rejects.toThrow("Invalid reply target");
  await expect(store.create(" ", actor, anchor)).rejects.toThrow("Enter a comment");
  await expect(store.reply(root, " ", actor)).rejects.toThrow("Enter a comment");
  expect(await store.list()).toHaveLength(2);
});
it("returns an empty absent container but propagates container permission errors", async () => {
  const { store, http } = setup();
  expect(await store.list()).toEqual([]);
  http.mockImplementation(async () => new Response(null, { status: 403 }));
  await expect(store.list()).rejects.toBeInstanceOf(RdfFetchError);
});
it("skips malformed resources, wrong documents, nested children, orphan replies and foreign links independently", async () => {
  const { store, pod, http } = setup();
  const root = await store.create("Valid", actor, anchor);
  const raw = await (await pod.fetch(root.url)).text();
  const cases = [
    raw
      .replaceAll(root.url, `${container}foreign.ttl`)
      .replaceAll(document, "https://other.example/doc.ttl"),
    raw
      .replaceAll(root.url, `${container}missing-text.ttl`)
      .replace(/<http:\/\/www.w3.org\/ns\/oa#bodyValue>[^;]+;/, ""),
    raw.replaceAll(root.url, `${container}bad-date.ttl`).replace(root.created, "bad date"),
    raw
      .replaceAll(root.url, `${container}bad-motivation.ttl`)
      .replace(OA.commenting, `${OA.replying}bogus`),
    raw.replaceAll(root.url, `${container}bad-anchor.ttl`).replace(anchor.start, ""),
    raw
      .replaceAll(root.url, `${container}missing-prefix.ttl`)
      .replace(/<http:\/\/www.w3.org\/ns\/oa#prefix>[^;]+;/, ""),
    raw
      .replaceAll(root.url, `${container}wrong-type.ttl`)
      .replace(OA.Annotation, OA.TextQuoteSelector),
    "malformed",
  ];
  const names = [
    "foreign",
    "missing-text",
    "bad-date",
    "bad-motivation",
    "bad-anchor",
    "missing-prefix",
    "wrong-type",
    "garbage",
  ];
  for (const [i, body] of cases.entries())
    await pod.fetch(`${container}${names[i]}.ttl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body,
    });
  await pod.fetch(`${container}nested/child.ttl`, { method: "PUT", body: raw });
  await pod.fetch(`${container}note.txt`, { method: "PUT", body: "text" });
  const reply = await store.reply(root, "Orphan", actor);
  await pod.fetch(reply.url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: (await (await pod.fetch(reply.url)).text()).replaceAll(
      root.url,
      `${container}missing.ttl`,
    ),
  });
  expect((await store.list()).map(({ root }) => root.url)).toEqual([root.url]);
  const base = http.getMockImplementation() as typeof fetch;
  http.mockImplementation((input, init) =>
    String(input) === root.url && !init?.method
      ? Promise.resolve(new Response(null, { status: 404 }))
      : base(input, init),
  );
  expect(await store.list()).toEqual([]);
});
it("conditionally resolves, retries a 412 once on fresh data, removes resolution metadata on reopen", async () => {
  const { store, http, pod } = setup();
  const root = await store.create("Discuss", actor, anchor);
  let conflicts = 1;
  http.mockImplementation((input, init) => {
    if (String(input) === root.url && init?.method === "PUT" && conflicts-- > 0)
      return Promise.resolve(new Response(null, { status: 412 }));
    return pod.fetch(input, init);
  });
  await store.setResolved(root, true, actor, new Date("2026-05-01"));
  const resolved = (await store.list())[0]?.root;
  expect(resolved?.resolved).toBe(true);
  const rdf = await readRdf(root.url, http);
  expect(
    [...rdf.dataset].find((quad) => quad.predicate.value === PD.resolvedBy)?.object.value,
  ).toBe(actor);
  await store.setResolved(root, false, actor);
  expect((await store.list())[0]?.root.resolved).toBe(false);
  expect(
    [...(await readRdf(root.url, http)).dataset].some((quad) =>
      [PD.resolved, PD.resolvedBy, PD.resolvedAt].includes(
        quad.predicate.value as typeof PD.resolved,
      ),
    ),
  ).toBe(false);
  conflicts = 2;
  await expect(store.setResolved(root, true, actor)).rejects.toThrow(
    "This comment changed; try again.",
  );
  http.mockImplementation((input, init) =>
    init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 403 }))
      : pod.fetch(input, init),
  );
  await expect(store.setResolved(root, true, actor)).rejects.toMatchObject({ status: 403 });
  http.mockImplementation(pod.fetch);
  const reply = await store.reply(root, "reply", actor);
  await expect(store.setResolved(reply, true, actor)).rejects.toThrow("Invalid comment target");
});
it("edits and deletes only the stored author, uses ETags, and tombstones a root with replies conditionally", async () => {
  const { store, http, pod } = setup();
  const root = await store.create("Root", actor, anchor);
  const first = await store.reply(root, "Own", actor);
  const second = await store.reply(root, "Other", other);
  await expect(store.edit(root, "Forged", other)).rejects.toThrow("your own");
  await expect(store.delete({ ...root, creator: other }, other)).rejects.toThrow("your own");
  await expect(store.edit(root, " ", actor)).rejects.toThrow("Enter a comment");
  await store.edit(first, " Updated ", actor);
  const fresh = (await store.list())[0]?.replies.find((reply) => reply.url === first.url);
  expect(fresh?.text).toBe("Updated");
  await expect(store.edit(first, "Stale", actor)).rejects.toMatchObject({ status: 412 });

  await expect(store.delete(first, actor)).rejects.toThrow("This comment changed");
  await store.delete(fresh as NonNullable<typeof fresh>, actor);
  http.mockImplementation((input, init) =>
    String(input) === second.url && init?.method === "DELETE"
      ? Promise.resolve(new Response(null, { status: 403 }))
      : pod.fetch(input, init),
  );
  await store.delete(root, actor);
  const deleted = http.mock.calls
    .filter(([, init]) => init?.method === "DELETE")
    .map(([url]) => String(url));
  expect(deleted).toEqual([first.url]);
  const thread = (await store.list())[0];
  expect(thread?.root.text).toBe("[Comment deleted]");
  expect(thread?.replies).toEqual([second]);
  await pod.fetch(second.url, { method: "DELETE" });
  await pod.fetch(root.url, { method: "DELETE" });
  // A root that changed after the read keeps every reply: nothing is deleted.
  const kept = await store.create("Kept", actor, anchor);
  const keptReply = await store.reply(kept, "Reply", other);
  http.mockImplementation((input, init) =>
    String(input) === kept.url && init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 412 }))
      : pod.fetch(input, init),
  );
  http.mockClear();
  await expect(store.delete(kept, actor)).rejects.toMatchObject({ status: 412 });
  expect(
    http.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => String(url)),
  ).toEqual([]);
  expect((await store.list())[0]?.replies.map(({ url }) => url)).toEqual([keptReply.url]);
  for (const url of [keptReply.url, kept.url]) await pod.fetch(url, { method: "DELETE" });
  const vanished = await store.create("Gone", actor, anchor);
  http.mockImplementation((input, init) =>
    init?.method === "DELETE"
      ? Promise.resolve(new Response(null, { status: 410 }))
      : pod.fetch(input, init),
  );
  await store.delete(vanished, actor);
  http.mockImplementation((input, init) =>
    init?.method === "DELETE"
      ? Promise.resolve(new Response(null, { status: 404 }))
      : pod.fetch(input, init),
  );
  await store.delete(vanished, actor);
});
it("rejects foreign URLs before I/O, surfaces conditional and permission errors", async () => {
  const { store, http } = setup();
  const root = await store.create("Root", actor, anchor);
  http.mockClear();
  await expect(
    store.edit({ ...root, url: "https://evil.example/a.ttl" }, "x", actor),
  ).rejects.toThrow("Invalid comment location");
  expect(http).not.toHaveBeenCalled();
  for (const status of [401, 403]) {
    http.mockResolvedValue(new Response(null, { status }));
    await expect(store.create("test", actor, anchor)).rejects.toMatchObject({ status });
    expect(commentError(new ResourceWriteError(container, status))).toBe(
      "You don't have permission to comment on this document.",
    );
  }
  expect(commentError(new ResourceDeleteError(container, 412))).toBe(
    "This comment changed; try again.",
  );
  expect(commentError(new Error("network"))).toBe("network");
  expect(commentError(null)).toContain("connected");
  // A second try finds the comment already deleted when only the first answer was lost.
  expect(
    [404, 410, 412].map((status) => commentGone(new ResourceDeleteError(container, status))),
  ).toEqual([true, true, false]);
  expect([new Error("network"), null].map(commentGone)).toEqual([false, false]);
  expect(commentDisabledReason(false, true)).toContain("Save this document");
  expect(commentDisabledReason(true, false)).toContain("Reconnect");
  expect(commentDisabledReason(true, true)).toBeUndefined();
});

it("orders same-time roots by IRI, propagates a retry failure, and deletes when a root disappears from listing", async () => {
  const { store, http, pod } = setup();
  const a = await store.create("A", actor, anchor, new Date("2026-01-01"));
  const b = await store.create("B", actor, anchor, new Date("2026-01-01"));
  expect((await store.list()).map(({ root }) => root.url)).toEqual([a.url, b.url].sort());
  expect((await store.list((root) => (root.url === a.url ? undefined : 1)))[0]?.root.url).toBe(
    b.url,
  );
  let puts = 0;
  http.mockImplementation((input, init) =>
    init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: ++puts === 1 ? 412 : 500 }))
      : pod.fetch(input, init),
  );
  await expect(store.setResolved(a, true, actor)).rejects.toMatchObject({ status: 500 });
  http.mockImplementation(pod.fetch);
  const list = vi.spyOn(store, "list").mockResolvedValue([]);
  await store.delete(a, actor);
  list.mockRestore();
  const weak: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!init?.method && String(input) === b.url) response.headers.set("etag", 'W/"weak"');
    return response;
  };
  const weakStore = new DocumentCommentStore(container, document, weak);
  await expect(weakStore.delete({ ...b, etag: 'W/"weak"' }, actor)).rejects.toThrow("strong ETag");
  const noTag: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (!init?.method && String(input) === b.url) response.headers.delete("etag");
    return response;
  };
  await expect(
    new DocumentCommentStore(container, document, noTag).delete({ ...b, etag: null }, actor),
  ).rejects.toThrow("strong ETag");
  expect(commentError(new ResourceWriteError(container, 500))).toContain("500");
});

// AUTHORED-BY Claude Opus 5.5
it("bounds untrusted quote selectors and rejects oversized anchors", async () => {
  const { store, pod } = setup();
  const root = await store.create("Root", actor, {
    ...anchor,
    prefix: "p".repeat(5_000),
    suffix: "s".repeat(5_000),
  });
  const [thread] = await store.list();
  expect(thread?.root.anchor?.prefix).toBe("p".repeat(32));
  expect(thread?.root.anchor?.suffix).toBe("s".repeat(32));
  await pod.fetch(root.url, { method: "DELETE" });
  for (const oversized of [
    { exact: "x".repeat(10_001) },
    { start: "A".repeat(1_025) },
    { end: "A".repeat(1_025) },
  ]) {
    const entry = await store.create("Big", actor, { ...anchor, ...oversized });
    expect(await store.list()).toEqual([]);
    await pod.fetch(entry.url, { method: "DELETE" });
  }
});
it("publishes with POST and a Slug so commenters need only Append on the container", async () => {
  const { store, http } = setup();
  const root = await store.create("First", actor, anchor);
  const writes = http.mock.calls.filter(
    ([, init]) => init?.method && !["GET", "HEAD"].includes(init.method),
  );
  // The first comment creates the missing container (an owner's Write), then POSTs.
  expect(writes.map(([url, init]) => [String(url), init?.method])).toEqual([
    [container, "POST"],
    [container, "PUT"],
    [container, "POST"],
  ]);
  expect(new Headers(writes[2]?.[1]?.headers).get("slug")).toBe(root.url.slice(container.length));
  http.mockClear();
  const reply = await store.reply(root, "Second", other);
  expect(
    http.mock.calls
      .filter(([, init]) => init?.method && !["GET", "HEAD"].includes(init.method))
      .map(([url, init]) => [String(url), init?.method]),
  ).toEqual([[container, "POST"]]);
  expect((await store.list())[0]?.replies.map((entry) => entry.url)).toEqual([reply.url]);
});
it("refuses a POST the server stored under another name, and surfaces other failures", async () => {
  const { store, http } = setup();
  await store.create("Seed the container", actor, anchor);
  http.mockResolvedValueOnce(new Response(null)); // HEAD
  http.mockImplementationOnce(
    async () =>
      new Response(null, { status: 201, headers: { location: `${container}renamed.ttl` } }),
  );
  await expect(store.create("Renamed", actor, anchor)).rejects.toMatchObject({ status: 502 });
  http.mockResolvedValueOnce(new Response(null)); // HEAD
  http.mockImplementationOnce(async () => new Response(null, { status: 201 }));
  await expect(store.create("No location", actor, anchor)).rejects.toMatchObject({ status: 502 });
  http.mockResolvedValueOnce(new Response(null)); // HEAD
  http.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  await expect(store.create("Denied", actor, anchor)).rejects.toMatchObject({ status: 403 });
  http.mockResolvedValueOnce(new Response(null)); // HEAD
  // A container another client created between the 404 and our PUT is fine.
  http.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  http.mockImplementationOnce(async () => new Response(null, { status: 412 }));
  await expect(store.create("Raced", actor, anchor)).resolves.toMatchObject({ text: "Raced" });
  http.mockResolvedValueOnce(new Response(null)); // HEAD
  http.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  http.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  await expect(store.create("No write", actor, anchor)).rejects.toMatchObject({ status: 403 });
});

it.each([
  ["malformed", ["not a URL"]],
  ["non-HTTP", ["mailto:bob@example.org"]],
  ["credentialed", ["https://user@pod.example/profile#me"]],
  ["too many distinct", Array.from({ length: 21 }, (_, i) => `https://pod.example/${i}#me`)],
] as const)("rejects %s mention WebIDs before writing a comment", async (_, mentions) => {
  const { store, http } = setup();
  await expect(store.create("Review", actor, anchor, undefined, mentions)).rejects.toThrow(
    "Choose up to 20 people with valid WebIDs.",
  );
  expect(http.mock.calls.map(([, init]) => init?.method)).toEqual(["HEAD"]);
});

it("rejects read-only comments before POST and round trips deduplicated mentions and tombstones", async () => {
  const { store, pod, http } = setup();
  http.mockImplementation(
    async () => new Response(null, { headers: { "WAC-Allow": 'user="read",public=""' } }),
  );
  await expect(store.create("No", actor, anchor)).rejects.toMatchObject({ status: 403 });
  expect(http.mock.calls.map(([, init]) => init?.method)).toEqual(["HEAD"]);
  http.mockImplementation(pod.fetch);
  const root = await store.create("Question", actor, anchor, undefined, [other, other]);
  await store.reply(root, "Answer", other, undefined, [actor]);
  const reload = new DocumentCommentStore(container, document, http);
  expect(await reload.list()).toMatchObject([
    { root: { mentions: [other] }, replies: [{ mentions: [actor] }] },
  ]);
  await store.delete(root, actor);
  const [kept] = await reload.list();
  expect(kept?.root.text).toBe("[Comment deleted]");
  expect(kept?.root.mentions).toBeUndefined();
  expect(kept?.replies[0]?.text).toBe("Answer");
});
it("allows an explicit Append-only commenter even when HEAD denies reading the listing", async () => {
  const { store, http } = setup();
  await store.create("First", actor, anchor);
  http.mockResolvedValueOnce(
    new Response(null, { status: 403, headers: { "WAC-Allow": 'user="append",public=""' } }),
  );
  await expect(store.create("Second", other, anchor)).resolves.toMatchObject({ creator: other });
  expect(http.mock.calls.at(-1)?.[1]?.method).toBe("POST");
});
it("allows a freshly verified owner to delete another person's comment but not edit their text", async () => {
  const { store, http } = setup();
  const comment = await store.create("Keep", other, anchor);
  const canManage = vi.fn(async () => false);
  const manager = new DocumentCommentStore(container, document, http, canManage);
  await expect(manager.delete(comment, actor)).rejects.toThrow("your own");
  canManage.mockResolvedValue(true);
  await expect(manager.edit(comment, "Tampered", actor)).rejects.toThrow("your own");
  await manager.delete(comment, actor);
  expect(await store.list()).toEqual([]);
  expect(canManage).toHaveBeenCalledTimes(2);
});

// Commenters on documents shared under older rules may add a comment but not see the others. The
// check before it was refused, so nothing they wrote was ever sent.
it("lets the server decide when the check before a comment says nothing about rights", async () => {
  const { store, http, pod } = setup();
  await store.create("First", actor, anchor);
  http.mockImplementation(async (input, init) =>
    (init?.method ?? "GET") === "POST"
      ? pod.fetch(input, init)
      : new Response(null, { status: 403 }),
  );
  await store.create("Second", other, anchor);
  expect(await new DocumentCommentStore(container, document, pod.fetch).list()).toHaveLength(2);
  expect(commentsLoadError(new RdfFetchError("Forbidden", { status: 403 }))).toContain(
    "Ask its owner",
  );
  expect(commentsLoadError(new Error("Offline"))).toBe(commentError(new Error("Offline")));
});
it.each([
  200, 403,
])("sends nothing when a %d says that the reader may only read", async (status) => {
  const { store, http } = setup();
  http.mockImplementation(
    async () => new Response(null, { status, headers: { "WAC-Allow": 'user="read",public=""' } }),
  );
  await expect(store.create("No", actor, anchor)).rejects.toMatchObject({ status: 403 });
  expect(http.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

it("addresses a reply only to the conversation that was open when it was written", async () => {
  const { http, store } = setup();
  const root = await store.create("Original", actor, anchor);
  http.mockClear();
  await expect(store.reply({ ...root, creator: other }, "Reply", actor)).rejects.toThrow(
    "This comment changed",
  );
  await expect(
    store.reply({ ...root, created: "2025-01-01T12:00:00.000Z" }, "Reply", actor),
  ).rejects.toThrow("This comment changed");
  expect(http.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

it("keeps a cancelled post cancelled and a missing answer unconfirmed", async () => {
  const { http, pod, store } = setup();
  const abort = new DOMException("Closed", "AbortError");
  for (const failure of [abort, new TypeError("Offline"), "No connection"]) {
    http.mockClear();
    http.mockImplementation((url, init) =>
      init?.method === "POST" ? Promise.reject(failure) : pod.fetch(url, init),
    );
    await expect(store.create("Waiting", actor, anchor)).rejects.toBe(failure);
    expect(http.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(http.mock.calls.some(([url]) => String(url).endsWith(".ttl"))).toBe(failure !== abort);
  }
});
