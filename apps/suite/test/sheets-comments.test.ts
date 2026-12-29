// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol

import { parseRdf } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { readRdf, serializeTurtle, writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { DCT, OA, PD, RDF_TYPE } from "../src/apps/docs/lib/model/vocab";
import {
  type CellAnchor,
  commentStructuralEdit,
  formatCellSelector,
  parseCellSelector,
  shiftCellAnchor,
} from "../src/apps/sheets/lib/comments/selector";
import {
  type CellComment,
  CellCommentStore,
  type CellThread,
  MAX_COMMENT_LENGTH,
  MAX_COMMENTS,
} from "../src/apps/sheets/lib/comments/store";
import { SheetResource } from "../src/apps/sheets/lib/model/rdf";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const container = "https://pod.example/sheets/book/";
const author = "https://pod.example/profile#me";
const other = "https://other.example/profile#me";
const anchor: CellAnchor = { sheetId: "stable ID/!", cell: "B3", deleted: false };
const now = new Date("2026-11-11T10:00:00Z");
const VALUE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#value";
const O = "http://www.w3.org/ns/oa#";
let pod: ReturnType<typeof createDemoPod>;
let store: CellCommentStore;
beforeEach(() => {
  pod = createDemoPod({ root: "https://pod.example/", seed: [] });
  store = new CellCommentStore(container, pod.fetch);
});
async function mutate(
  url: string,
  change: (node: SheetResource, dataset: Awaited<ReturnType<typeof readRdf>>["dataset"]) => void,
) {
  const { dataset, etag } = await readRdf(url, pod.fetch);
  change(new SheetResource(url, dataset, DataFactory), dataset);
  await writeRdf(url, dataset, { fetchImpl: pod.fetch, etag });
}

it("round-trips cell selectors and rejects noncanonical, enormous and hostile values", () => {
  const value = formatCellSelector(anchor);
  expect(value).toBe("sheet=stable%20ID%2F!&cell=B3");
  expect(parseCellSelector(value)).toEqual(anchor);
  for (const a of [
    { ...anchor, sheetId: "" },
    { ...anchor, sheetId: "x".repeat(257) },
    { ...anchor, cell: "A".repeat(33) },
    { ...anchor, cell: "Sheet!B3" },
    { ...anchor, cell: "A1:B3" },
    { ...anchor, cell: "A:A" },
    { ...anchor, cell: "1:1" },
    { ...anchor, cell: "$A$1" },
    { ...anchor, cell: "$A1" },
    { ...anchor, cell: "A$1" },
    { ...anchor, cell: "a1" },
  ])
    expect(() => formatCellSelector(a)).toThrow();
  for (const text of [
    "",
    "sheet=x&cell=A0",
    "sheet=%ZZ&cell=A1",
    "sheet=%61&cell=A1",
    "sheet=x&cell=A1\n",
    "sheet=x&cell=A1&x=1",
  ])
    expect(() => parseCellSelector(text)).toThrow();
});
it("shifts using the refs helpers and preserves a deleted cell's last address", () => {
  const edit = {
    sheet: anchor.sheetId,
    axis: "row" as const,
    kind: "insert" as const,
    index: 3,
    count: 2,
  };
  expect(shiftCellAnchor(anchor, edit).cell).toBe("B5");
  expect(shiftCellAnchor(anchor, { ...edit, index: 4 }).cell).toBe("B3");
  expect(shiftCellAnchor(anchor, { ...edit, axis: "column", index: 1 }).cell).toBe("D3");
  expect(shiftCellAnchor(anchor, { ...edit, kind: "delete", index: 1, count: 1 }).cell).toBe("B2");
  const deleted = shiftCellAnchor(anchor, { ...edit, kind: "delete" });
  expect(deleted).toEqual({ ...anchor, deleted: true });
  expect(shiftCellAnchor(deleted, edit)).toBe(deleted);
  expect(shiftCellAnchor(anchor, { ...edit, sheet: "STABLE ID/!" })).toBe(anchor);
});
it("decodes the engine's row/column insert/delete mutations and rejects malformed payloads", () => {
  const range = { startRow: 2, endRow: 4, startColumn: 1, endColumn: 2 };
  for (const [op, axis, kind, index, count] of [
    ["insert-row", "row", "insert", 3, 3],
    ["remove-rows", "row", "delete", 3, 3],
    ["insert-col", "column", "insert", 2, 2],
    ["remove-col", "column", "delete", 2, 2],
  ])
    expect(commentStructuralEdit(`sheet.mutation.${op}`, { subUnitId: "s", range })).toEqual({
      sheet: "s",
      axis,
      kind,
      index,
      count,
    });
  for (const params of [
    undefined,
    null,
    1,
    {},
    { subUnitId: "s" },
    { range },
    { subUnitId: "s", range: { ...range, startRow: -1 } },
    { subUnitId: "s", range: { ...range, endRow: 1 } },
    { subUnitId: "s", range: { ...range, startRow: 0.5 } },
    { subUnitId: "s", range: { ...range, endRow: NaN } },
  ])
    expect(commentStructuralEdit("sheet.mutation.insert-row", params)).toBeUndefined();
  expect(commentStructuralEdit("sheet.other", { subUnitId: "s", range })).toBeUndefined();
  for (const operation of ["move-rows", "move-columns"]) {
    for (const params of [
      null,
      undefined,
      1,
      {},
      { subUnitId: "s" },
      { subUnitId: "s", sourceRange: range },
      { subUnitId: "s", sourceRange: { ...range, endRow: -1, endColumn: -1 }, targetRange: range },
      { subUnitId: "s", sourceRange: range, targetRange: { startRow: NaN, startColumn: -1 } },
    ]) {
      expect(commentStructuralEdit(`sheet.mutation.${operation}`, params)).toBeUndefined();
    }
  }
});
it("round-trips threads, replies, TextualBody, dates and hostile plain text through real RDF I/O", async () => {
  expect(await store.list()).toEqual([]);
  const root = await store.create(' <script>alert("x")</script>\n" \\ ', author, anchor, now);
  const reply = await store.reply(root, " Reply ", other, now);
  const raw = await (await pod.fetch(root.url)).text();
  const rdf = await parseRdf(raw, "text/turtle", { baseIRI: root.url });
  const node = new SheetResource(`${root.url}#body`, rdf, DataFactory);
  expect(node.iri(RDF_TYPE)).toBe(`${O}TextualBody`);
  expect(node.text(VALUE)).toBe(root.text);
  expect(await store.list()).toEqual([
    { root: { ...root, writable: true }, replies: [{ ...reply, writable: true }] },
  ]);
  await store.edit(reply, "Updated", other, now);
  let thread = (await store.list())[0];
  expect(thread?.replies[0]?.text).toBe("Updated");
  await store.resolve(root, true, now);
  thread = (await store.list())[0];
  expect(thread?.root.resolved).toBe(true);
  const updated = (thread as CellThread).root;
  await store.resolve(updated, false);
  expect((await store.list())[0]?.root.resolved).toBe(false);
  const latest = (await store.list())[0] as CellThread;
  await store.delete(latest.replies[0] as CellComment, other);
  expect((await store.list())[0]?.replies).toEqual([]);
  await store.delete(latest.root, author);
  expect(await store.list()).toEqual([]);
});
it("sorts equal-time entries by URL and replies by time, hides orphan replies", async () => {
  const a = await store.create("A", author, anchor, now);
  await store.create("B", author, anchor, now);
  const r1 = await store.reply(a, "later", other, new Date(now.getTime() + 1000));
  const r2 = await store.reply(a, "same", other, now);
  const r3 = await store.reply(a, "also same", other, now);
  const threads = await store.list();
  expect(threads.map(({ root }) => root.url)).toEqual(threads.map(({ root }) => root.url).sort());
  expect(threads.find(({ root }) => root.url === a.url)?.replies.map(({ url }) => url)).toEqual(
    [r2.url, r3.url].sort().concat(r1.url),
  );
  await store.delete(a, author);
  expect((await store.list()).flatMap(({ replies }) => replies)).toEqual([]);
});
it("enforces ownership, root reply targets, body bounds and concurrency validators", async () => {
  const root = await store.create("First", author, anchor);
  const reply = await store.reply(root, "Reply", author);
  await expect(store.reply(reply, "Nested", author)).rejects.toThrow("Invalid reply target");
  await expect(store.resolve(reply, true)).rejects.toThrow("Invalid thread");
  await expect(store.edit(root, "Hijack", other)).rejects.toThrow("own comments");
  await expect(store.delete(root, other)).rejects.toThrow("own comments");
  for (const text of [" ", "x".repeat(MAX_COMMENT_LENGTH + 1)])
    await expect(store.create(text, author, anchor)).rejects.toThrow("1–10,000");
  await expect(store.edit(root, " ", author)).rejects.toThrow("1–10,000");
  await store.edit(root, "Changed", author);
  await expect(store.edit(root, "Stale", author)).rejects.toMatchObject({ status: 412 });
  await expect(store.delete(root, author)).rejects.toMatchObject({ status: 412 });
  await expect(store.resolve({ ...root, etag: null }, true)).rejects.toThrow("ETag");
  await expect(
    store.delete({ ...root, url: "https://evil.example/comment.ttl" }, author),
  ).rejects.toThrow("location");
});
it.each([
  ["type", (node: SheetResource) => node.setIri(RDF_TYPE, `${O}TextualBody`)],
  ["motivation", (node: SheetResource) => node.setIri(OA.motivatedBy, `${O}tagging`)],
  [
    "creator",
    (node: SheetResource) => OptionalAs.object(node, DCT.creator, undefined, LiteralFrom.string),
  ],
  [
    "target",
    (node: SheetResource) => OptionalAs.object(node, OA.hasTarget, undefined, LiteralFrom.string),
  ],
  ["body link", (node: SheetResource) => node.setIri(`${O}hasBody`, "https://evil.example/body")],
  [
    "body type",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#body`, ds, DataFactory).setIri(RDF_TYPE, OA.Annotation),
  ],
  [
    "body missing",
    (node: SheetResource, ds: DatasetCore) =>
      OptionalAs.object(
        new SheetResource(`${node.value}#body`, ds, DataFactory),
        VALUE,
        undefined,
        LiteralFrom.string,
      ),
  ],
  [
    "body huge",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#body`, ds, DataFactory).setText(
        VALUE,
        "x".repeat(MAX_COMMENT_LENGTH + 1),
      ),
  ],
  [
    "target foreign",
    (node: SheetResource) => node.setIri(OA.hasTarget, "https://evil.example/target"),
  ],
  [
    "source foreign",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#target`, ds, DataFactory).setIri(
        OA.hasSource,
        "https://evil.example/workbook",
      ),
  ],
  [
    "selector foreign",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#target`, ds, DataFactory).setIri(
        OA.hasSelector,
        "https://evil.example/cell",
      ),
  ],
  [
    "selector type",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#cell`, ds, DataFactory).setIri(RDF_TYPE, OA.Annotation),
  ],
  [
    "selector value",
    (node: SheetResource, ds: DatasetCore) =>
      new SheetResource(`${node.value}#cell`, ds, DataFactory).setText(VALUE, "bad"),
  ],
  [
    "created",
    (node: SheetResource) => OptionalAs.object(node, DCT.created, undefined, LiteralFrom.string),
  ],
  ["modified", (node: SheetResource) => node.setText(DCT.modified, "invalid")],
])("isolates malformed RDF: %s", async (_name, change) => {
  const root = await store.create("Broken", author, anchor, now);
  await mutate(root.url, change as Parameters<typeof mutate>[1]);
  expect(await store.list()).toEqual([]);
});
it("rejects foreign reply targets and ignores external/nested/non-Turtle listing members", async () => {
  const root = await store.create("Root", author, anchor, now);
  const reply = await store.reply(root, "Reply", author, now);
  await mutate(reply.url, (node) => node.setIri(OA.hasTarget, "https://evil.example/root.ttl"));
  const ds = new Store();
  const node = new SheetResource(store.container, ds, DataFactory);
  for (const url of [
    root.url,
    reply.url,
    "https://evil.example/x.ttl",
    `${store.container}nested/x.ttl`,
    `${store.container}file.txt`,
    `${store.container}missing.ttl`,
  ])
    node.links("http://www.w3.org/ns/ldp#contains").add(url);
  const listing = await import("../src/apps/docs/lib/model/rdf-io").then(({ serializeTurtle }) =>
    serializeTurtle(ds),
  );
  const transport = vi.fn<typeof fetch>((url, init) =>
    String(url) === store.container
      ? Promise.resolve(new Response(listing, { headers: { "content-type": "text/turtle" } }))
      : pod.fetch(url, init),
  );
  const safe = new CellCommentStore(container, transport);
  expect(await safe.list()).toEqual([{ root: { ...root, writable: true }, replies: [] }]);
  expect(transport.mock.calls.some(([url]) => String(url).includes("evil.example"))).toBe(false);
});
it("fails closed on permissions and reads inherited Append/Write hints", async () => {
  for (const [header, expected] of [
    ['user="read append",public=""', { append: true, write: false }],
    ['public="read", user = "read write"', { append: true, write: true }],
    ["", { append: false, write: false }],
    ['public="read append"', { append: false, write: false }],
  ] as const) {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { headers: { "wac-allow": header } }));
    expect(await new CellCommentStore(container, http).permissions()).toEqual(expected);
  }
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { headers: { "wac-allow": 'user="append"' } }));
  expect(await new CellCommentStore(container, http).permissions()).toEqual({
    append: true,
    write: false,
  });
  expect(http.mock.calls[1]?.[0]).toBe(container);
  expect(
    await new CellCommentStore(
      container,
      async () => new Response(null, { status: 403 }),
    ).permissions(),
  ).toEqual({ append: false, write: false });
});
it("propagates listing errors and guards container creation, including concurrent creation", async () => {
  await expect(
    new CellCommentStore(container, async () => new Response(null, { status: 403 })).list(),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    new CellCommentStore(container, async () => new Response(null, { status: 403 })).create(
      "X",
      author,
      anchor,
    ),
  ).rejects.toThrow("access comments");
  for (const status of [412, 403]) {
    const http = vi.fn<typeof fetch>((url, init) => {
      if (String(url) === store.container)
        return Promise.resolve(
          new Response(null, { status: init?.method === "HEAD" ? 404 : status }),
        );
      return pod.fetch(url, init);
    });
    const attempt = new CellCommentStore(container, http).create("Race", author, anchor);
    if (status === 412) expect((await attempt).text).toBe("Race");
    else await expect(attempt).rejects.toMatchObject({ status });
  }
});
it("retains typed boolean and modified timestamps", async () => {
  const root = await store.create("Root", author, anchor, now);
  await store.resolve(root, true, now);
  const { dataset } = await readRdf(root.url, pod.fetch);
  const node = new SheetResource(root.url, dataset, DataFactory);
  expect(OptionalFrom.subjectPredicate(node, PD.resolved, LiteralAs.boolean)).toBe(true);
  expect(node.date?.toISOString()).toBe(now.toISOString());
});

it("treats missing permission headers as no comment access", async () => {
  expect(
    await new CellCommentStore(container, async () => new Response(null)).permissions(),
  ).toEqual({ append: false, write: false });
});

it("requires resource Write for a claimed matching creator even when the container grants Write", async () => {
  const root = await store.create("Claimed owner", author, anchor);
  // A third-party appender can supply this creator claim. It never substitutes for WAC.
  for (const hint of [
    null,
    'user="read append"',
    'user="read",public=""',
    'user="read append",public="read write"',
  ]) {
    const limited = new CellCommentStore(container, async (url, init) => {
      const response = await pod.fetch(url, init);
      if (String(url) === root.url) {
        if (hint === null) response.headers.delete("wac-allow");
        else response.headers.set("wac-allow", hint);
      }
      return response;
    });
    expect((await limited.permissions()).write).toBe(true);
    expect((await limited.list())[0]?.root).toMatchObject({ creator: author, writable: false });
    await expect(limited.edit(root, "Spoof", author)).rejects.toThrow("Write access");
    await expect(limited.delete(root, author)).rejects.toThrow("Write access");
    await expect(limited.resolve(root, true)).rejects.toThrow("Write access");
  }
  expect((await store.list())[0]?.root.text).toBe("Claimed owner");
  await expect(store.create("Deleted", author, { ...anchor, deleted: true })).rejects.toThrow(
    "Cell deleted",
  );
});

it("offers an anonymous-looking comment to its owner and lets the server refuse the write", async () => {
  const root = await store.create("Public comment", author, anchor);
  const writes: string[] = [];
  const anonymous = new CellCommentStore(container, async (url, init) => {
    const method = init?.method ?? "GET";
    if (String(url) === root.url && !["GET", "HEAD"].includes(method)) {
      writes.push(method);
      return new Response(null, { status: 403 });
    }
    const response = await pod.fetch(url, init);
    if (String(url) === root.url) response.headers.set("wac-allow", 'user="read",public="read"');
    return response;
  });
  expect((await anonymous.list())[0]?.root).toMatchObject({ creator: author, writable: true });
  await expect(anonymous.edit(root, "Changed", author)).rejects.toMatchObject({ status: 403 });
  await expect(anonymous.delete(root, author)).rejects.toMatchObject({ status: 403 });
  await expect(anonymous.resolve(root, true)).rejects.toMatchObject({ status: 403 });
  expect(writes.length).toBeGreaterThanOrEqual(3);
  expect((await store.list())[0]?.root).toMatchObject({ text: "Public comment", resolved: false });
});

it("round-trips selector revision provenance and preserves it through text and resolution updates", async () => {
  const revision = '"opaque-etag\\"escaped"';
  const root = await store.create("Revision", author, anchor, now, revision);
  expect(root.workbookRevision).toBe(revision);
  const read = (await store.list())[0]?.root as CellComment;
  expect(read.workbookRevision).toBe(revision);
  const { dataset } = await readRdf(root.url, pod.fetch);
  expect(
    new SheetResource(root.url, dataset, DataFactory).text(
      "https://jeswr.org/ns/sheets#workbookRevision",
    ),
  ).toBe(revision);
  await store.edit(read, "Edited", author);
  const edited = (await store.list())[0]?.root as CellComment;
  await store.resolve(edited, true);
  expect((await store.list())[0]?.root.workbookRevision).toBe(revision);
  const legacy = await store.create("Legacy", author, anchor, now);
  expect(
    (await store.list()).find(({ root }) => root.url === legacy.url)?.root.workbookRevision,
  ).toBeUndefined();
});

it("reads a limited number of comments, a few at a time, and no oversized one", async () => {
  await store.create("One", author, anchor, now);
  const listing = await pod.fetch(`${container}comments/`).then((response) => response.text());
  let open = 0;
  let busiest = 0;
  const read: string[] = [];
  const crowded = new CellCommentStore(container, async (input, init) => {
    const url = String(input);
    if (url.endsWith("/")) {
      const more = Array.from({ length: MAX_COMMENTS + 5 }, (_, i) => `<${url}more-${i}.ttl>`);
      return new Response(
        `${listing}\n<${url}> <http://www.w3.org/ns/ldp#contains> ${more.join(", ")} .`,
        { headers: { "content-type": "text/turtle" } },
      );
    }
    read.push(url);
    busiest = Math.max(busiest, ++open);
    await Promise.resolve();
    --open;
    return url.includes("more-")
      ? new Response(null, { status: 404 })
      : pod.fetch(input as string, init);
  });
  await crowded.list();
  expect(read).toHaveLength(MAX_COMMENTS);
  expect(crowded.partial).toBe(true);
  expect(busiest).toBeLessThanOrEqual(8);

  const huge = new CellCommentStore(container, async (input, init) => {
    const response = await pod.fetch(input as string, init);
    return String(input).endsWith("/")
      ? response
      : new Response(`${await response.text()}\n# ${"x".repeat(200_000)}`, response);
  });
  expect(await huge.list()).toEqual([]);
  expect(huge.partial).toBe(false);
  expect(await store.list()).toHaveLength(1);
});

it.each([
  true,
  false,
])("notices a resolved comment in a names-only folder (ETags %s)", async (tags) => {
  const root = await store.create("Root", author, anchor, now);
  const reply = await store.reply(root, "Reply", other, now);
  const graph = new Store();
  const names = new SheetResource(store.container, graph, DataFactory).links(
    "http://www.w3.org/ns/ldp#contains",
  );
  names.add(root.url);
  names.add(reply.url);
  const listing = await serializeTurtle(graph);
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input) === store.container)
      return new Response(listing, { headers: { "content-type": "text/turtle" } });
    const response = await pod.fetch(input, init);
    if (!tags) response.headers.delete("etag");
    return response;
  });
  const reading = new CellCommentStore(container, transport);
  expect((await reading.list())[0]?.root.resolved).toBe(false);
  expect(await reading.changed()).toBe(false);
  await store.resolve(root, true, now);
  expect(await reading.changed()).toBe(true);
  const resolved = (await reading.list())[0]?.root;
  expect(resolved?.resolved).toBe(true);
  expect(await reading.changed()).toBe(false);
  if (tags)
    expect(transport).toHaveBeenCalledWith(
      root.url,
      expect.objectContaining({ method: "HEAD", cache: "no-store" }),
    );
  // A stale listing can still name a comment whose contents are now private.
  transport.mockImplementation(async (input) =>
    String(input) === store.container
      ? new Response(listing, { headers: { "content-type": "text/turtle" } })
      : new Response(null, {
          status: 403,
          headers: { etag: (String(input) === root.url ? resolved?.etag : reply.etag) as string },
        }),
  );
  expect(await reading.changed()).toBe(true);
  expect(await reading.list()).toEqual([]);
});

it("checks a few undated comments at a time and reaches the whole list", async () => {
  const graph = new Store();
  const names = new SheetResource(store.container, graph, DataFactory).links(
    "http://www.w3.org/ns/ldp#contains",
  );
  for (let i = 0; i < 12; i++) names.add((await store.create(String(i), author, anchor, now)).url);
  const listing = await serializeTurtle(graph);
  const checked = new Set<string>();
  const reading = new CellCommentStore(container, async (input, init) => {
    if (String(input) === store.container)
      return new Response(listing, { headers: { "content-type": "text/turtle" } });
    if (init?.method === "HEAD") checked.add(String(input));
    return pod.fetch(input, init);
  });
  await reading.list();
  expect(await reading.changed()).toBe(false);
  expect(checked.size).toBeLessThan(12);
  for (let i = 0; i < 3; i++) expect(await reading.changed()).toBe(false);
  expect(checked.size).toBe(12);
});

it("tells whether a listing changed, however the server writes its sizes and dates", async () => {
  // Community Solid Server writes sizes as plain text, which once made every comment unreadable.
  const folder = "https://pod.example/sheets/book/comments/";
  let listing: string | undefined = `<> <http://www.w3.org/ns/ldp#contains> <a.ttl>, <b.ttl>.
    <a.ttl> <http://purl.org/dc/terms/modified> "2026-12-24"; <http://www.w3.org/ns/posix/stat#size> "12".
    <b.ttl> <http://www.w3.org/ns/posix/stat#size> 14.`;
  const store = new CellCommentStore("https://pod.example/sheets/book/", async (input) =>
    String(input) === folder && listing !== undefined
      ? new Response(listing, { headers: { "content-type": "text/turtle" } })
      : new Response(null, { status: 404 }),
  );
  expect(await store.changed()).toBe(true);
  expect(await store.list()).toEqual([]);
  expect(await store.changed()).toBe(false);
  listing = listing.replace("14", "15");
  expect(await store.changed()).toBe(true);
  await store.list();
  listing = undefined;
  expect(await store.changed()).toBe(true);
  await store.list();
  expect(await store.changed()).toBe(false);
});
