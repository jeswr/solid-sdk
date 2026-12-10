// AUTHORED-BY GPT 6.2 Astra (Codex)
import { readFile } from "node:fs/promises";

import { parseProjectDocumentTtl, serializeProjectDocument } from "@jeswr/solid-creative-assets";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import {
  allResources,
  harness,
  lwsTypeIndex,
  must,
  type Protocol,
  ROOT,
  serverNames,
  sha256Of,
  withoutResponseEtags,
} from "../test/support.js";
import { openProjectDocumentStore, type ProjectDocumentOptions } from "./documents.js";

const board = {
  localId: "../private board?token#秘密",
  name: "A mood board",
  hasPart: [`${ROOT}assets/picture#it`],
  dateCreated: new Date("2026-11-01T00:00:00Z"),
  dateModified: new Date("2026-12-01T12:00:00Z"),
  json: '{"sections":[]}',
};

const rejected = (kind: string, reason?: string) => ({
  ok: false,
  error: { kind, ...(reason && { reason }) },
});
async function setup(
  protocol: Protocol = "solid",
  wrap?: (storage: StorageClient) => StorageClient,
) {
  const h = await harness(protocol, {}, wrap, 2);
  const libraryUrl = must(await h.store.ensureLibrary()).url as string;
  const options = { ...h.options, libraryUrl };
  const open = (extra: Partial<ProjectDocumentOptions> = {}) =>
    must(openProjectDocumentStore({ ...options, ...extra }));
  return { ...h, libraryUrl, options, open, docs: open() };
}
describe.each(["solid", "lws"] as const)("%s project documents", (protocol) => {
  it("creates, reopens, lists, conditionally replaces and deletes a board", async () => {
    const { open, storage } = await setup(protocol, protocol === "lws" ? serverNames : undefined);
    const store = open();
    expect(must(await store.list())).toEqual([]);
    const created = must(await store.put(board));
    const reopened = open();
    const read = must(await reopened.get(board.localId));
    expect(read).toMatchObject({
      descriptionUrl: created.descriptionUrl,
      content: { sections: [] },
      description: {
        name: board.name,
        hasPart: board.hasPart,
        dateCreated: board.dateCreated,
        dateModified: board.dateModified,
        encodingFormat: "application/json",
        contentUrl: created.contentUrl,
      },
    });
    expect(created.key).toBe(
      await sha256Of(new TextEncoder().encode(JSON.stringify([ROOT, board.localId]))),
    );
    expect(await allResources(storage)).toEqual(
      expect.arrayContaining([created.contentUrl, created.descriptionUrl]),
    );
    expect((await allResources(storage)).join(" ")).not.toContain("private");
    if (protocol === "solid")
      expect(created.descriptionUrl).toBe(`${ROOT}media/projects/${created.key}.ttl`);
    expect(await reopened.put(board)).toMatchObject({ ok: false, error: { kind: "conflict" } });
    const updated = must(
      await reopened.put({ ...board, name: "New", json: '{"edited":true}', ifMatch: read.version }),
    );
    expect(updated).toMatchObject({
      descriptionUrl: created.descriptionUrl,
      contentUrl: created.contentUrl,
    });
    expect(await store.put({ ...board, ifMatch: read.version })).toMatchObject({
      ok: false,
      error: { kind: "conflict" },
    });
    const listed = must(await store.list());
    expect(listed).toHaveLength(1);
    expect(must(await store.get(listed[0] as typeof created))).toMatchObject({
      content: { edited: true },
      description: { name: "New" },
    });
    must(await store.delete(board.localId));
    must(await store.delete(board.localId));
    expect(must(await store.list())).toEqual([]);
  });
});

describe.each(["solid", "lws"] as const)("%s pod boundaries", (protocol) => {
  it("rejects invalid input before any storage access, including invalid member IRIs", async () => {
    const { docs, storage } = await setup(protocol);
    const list = vi.spyOn(storage, "listAll");
    const read = vi.spyOn(storage, "read");
    for (const member of [
      "../x",
      ROOT,
      "//foreign/p",
      "https://other.example/a",
      ROOT.replace("/alice/", "/alice2/board"),
      `${ROOT}../outside`,
      `${ROOT}%252e%252e/x`,
      `${ROOT}%2fescape`,
      `${ROOT}x?q=secret`,
      `${ROOT}a.acl#me`,
      `${ROOT}.acl`,
      `${ROOT}a#bad\nfrag`,
      `${ROOT}file\\evil`,
      ROOT.replace("pod.", "user:pass@pod."),
      42,
    ]) {
      expect(await docs.put({ ...board, hasPart: [member as string] })).toMatchObject(
        rejected("failed", "out-of-scope"),
      );
    }
    for (const json of ["", "{", "null", "true", "1", '"a"', "[]"]) {
      expect(await docs.put({ ...board, json })).toMatchObject(rejected("failed", "invalid-input"));
    }
    for (const patch of [
      { localId: "" },
      { localId: "\uD800" },
      { localId: 42 },
      { json: null },
      { hasPart: null },
      { name: " " },
      { name: 5 },
      { dateCreated: "today" },
      { schemaVersion: {} },
      { dateCreated: new Date(NaN) },
      { dateModified: new Date(NaN) },
    ]) {
      expect(await docs.put({ ...board, ...patch } as typeof board)).toMatchObject(
        rejected("failed", "invalid-input"),
      );
    }
    for (const bad of ["*", 'W/"weak"', '"one","two"', '"line\nbreak"', null]) {
      expect(
        await docs.put({
          ...board,
          ifMatch: { descriptionEtag: bad as string, contentEtag: '"ok"' },
        }),
      ).toMatchObject(rejected("failed", "no-validator"));
    }
    for (const key of ["../bad", "a".repeat(63), 4])
      expect(await docs.get({ key: key as string })).toMatchObject(
        rejected("failed", "invalid-input"),
      );
    expect(list).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("enforces the exact UTF-8 byte limit on both sides and rejects corrupted JSON", async () => {
    const { docs, storage } = await setup(protocol);
    const limit = 2 * 1024 * 1024;
    const body = `{"x":"${"é".repeat((limit - 8) / 2)}"}`;
    expect(Buffer.byteLength(body)).toBe(limit);
    const a = must(await docs.put({ ...board, json: body, hasPart: [] }));
    expect(must(await docs.get(a)).content.x).toHaveLength((limit - 8) / 2);
    for (const json of [`${body} `, "x".repeat(limit + 1)])
      expect(await docs.put({ ...board, json })).toMatchObject(rejected("too-large"));
    for (const [json, type, kind] of [
      [`${body} `, "application/json", "too-large"],
      ["{}", "application/ld+json", "unsupported"],
      ["{}", "text/html", "unsupported"],
      ["null", "application/json", "failed"],
      ["[]", "application/json", "failed"],
      ["{", "application/json", "failed"],
    ] as const) {
      await storage.write(a.contentUrl, json, { contentType: type, ifMatch: "*" });
      expect(await docs.get(a)).toMatchObject(rejected(kind));
    }
    await storage.write(a.contentUrl, new Uint8Array([0xff]), {
      contentType: "application/json",
      ifMatch: "*",
    });
    expect(await docs.get(a)).toMatchObject(rejected("failed"));
    await storage.write(a.contentUrl, "{}", {
      contentType: "Application/JSON; charset=utf-8",
      ifMatch: "*",
    });
    expect(must(await docs.get(a)).content).toEqual({});
  });

  it("refuses redirected content and foreign members from the model without dereferencing them", async () => {
    const { docs, storage } = await setup(protocol);
    const a = must(await docs.put(board));
    const b = must(await docs.put({ ...board, localId: "another" }));
    const read = vi.spyOn(storage, "read");
    for (const patch of [
      { contentUrl: b.contentUrl },
      { contentUrl: `${ROOT}elsewhere` },
      { contentUrl: "https://foreign.example/leak" },
      { hasPart: ["https://foreign.example/item#it"] },
      { encodingFormat: "text/html" },
      { name: undefined },
    ]) {
      await storage.write(
        a.descriptionUrl,
        await serializeProjectDocument(a.descriptionUrl, { ...a.description, ...patch }),
        { contentType: "text/turtle", ifMatch: "*" },
      );
      read.mockClear();
      expect(await docs.get(a)).toMatchObject(rejected("failed"));
      expect(must(await docs.list())).toContainEqual({ state: "damaged", key: a.key });
      expect(await docs.delete(a)).toMatchObject(rejected("failed"));
      expect(read.mock.calls.map(([url]) => url)).not.toContain("https://foreign.example/leak");
      expect(read.mock.calls.map(([url]) => url)).not.toContain(`${ROOT}elsewhere`);
      expect(read.mock.calls.map(([url]) => url)).not.toContain(a.contentUrl);
    }
    expect(must(await docs.get(b)).content).toEqual({ sections: [] });
    await storage.write(a.descriptionUrl, "", { contentType: "text/turtle", ifMatch: "*" });
    expect(await docs.get(a)).toMatchObject(rejected("failed"));
    await storage.write(a.descriptionUrl, "{}", { contentType: "application/json", ifMatch: "*" });
    expect(await docs.get(a)).toMatchObject(rejected("unsupported"));
    await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
    expect(await docs.get(a)).toMatchObject(rejected("failed", "description-invalid"));
  });

  it("does not create a container on read or delete, and requires private exposure on both containers", async () => {
    const { docs, open, libraryUrl, storage } = await setup(protocol);
    const write = vi.spyOn(storage, "create");
    expect(await docs.get("missing")).toMatchObject(rejected("not-found"));
    expect(
      await docs.put({ ...board, ifMatch: { descriptionEtag: '"d"', contentEtag: '"c"' } }),
    ).toMatchObject(rejected("conflict"));
    must(await docs.delete("missing"));
    expect(await open({ exposure: async () => "exposed" }).put(board)).toMatchObject(
      rejected("exposed"),
    );
    expect(
      await open({ exposure: undefined, allowUnknownExposureFor: () => true }).put(board),
    ).toMatchObject(rejected("exposed"));
    expect(write).not.toHaveBeenCalled();
    const gated = open({
      exposure: async () => "unknown",
      allowUnknownExposureFor: (url) => url === libraryUrl,
    });
    expect(await gated.put(board)).toMatchObject(rejected("exposed"));
    expect(await allResources(storage)).toEqual([]);
    expect(
      await open({ exposure: async () => "unknown", allowUnknownExposureFor: () => true }).put(
        board,
      ),
    ).toMatchObject({ ok: true });
    must(await gated.delete(board.localId));
    const signal = AbortSignal.abort();
    for (const outcome of await Promise.all([
      docs.list(signal),
      docs.get("x", signal),
      docs.delete("x", { signal }),
      docs.put({ ...board, signal }),
    ])) {
      expect(outcome).toMatchObject(rejected("failed", "aborted"));
    }
  });

  it("resumes an interrupted update from its original validators without exposing a half-written pair", async () => {
    const { docs, open, storage } = await setup(protocol, withoutResponseEtags);
    const created = must(await docs.put(board));
    const change = { ...board, json: '{"changed":1}', name: "updated", ifMatch: created.version };
    const write = storage.write.bind(storage);
    const spy = vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
      if (url === created.descriptionUrl) throw new StorageError("network", { method: "PUT", url });
      return write(url, body, opts);
    });
    expect(await docs.put(change)).toMatchObject(rejected("offline"));
    spy.mockRestore();
    expect(await docs.get(created)).toMatchObject(rejected("conflict", "description-pending"));
    expect(must(await docs.list())).toEqual([{ state: "pending", key: created.key }]);
    expect(await docs.put({ ...change, name: "different" })).toMatchObject(rejected("conflict"));
    expect(await docs.delete(created)).toMatchObject(rejected("conflict"));
    const updated = must(await open().put(change));
    expect(updated.version).not.toEqual(created.version);
    expect(must(await docs.get(created)).content).toEqual({ changed: 1 });
  });

  it("resumes deletion after either response is lost, content first, with the original validators", async () => {
    const { docs, open, storage } = await setup(protocol);
    for (const phase of ["contentUrl", "descriptionUrl"] as const) {
      const a = must(await docs.put(board));
      const del = storage.delete.bind(storage);
      const calls: string[] = [];
      const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, options) => {
        calls.push(url);
        await del(url, options);
        if (url === a[phase]) throw new StorageError("network", { method: "DELETE", url });
      });
      expect(await docs.delete(a, { ifMatch: a.version })).toMatchObject(rejected("offline"));
      spy.mockRestore();
      expect(calls[0]).toBe(a.contentUrl);
      expect(
        await open().delete(a, { ifMatch: { ...a.version, contentEtag: '"stale"' } }),
      ).toMatchObject(rejected("conflict"));
      must(await open().delete(a, { ifMatch: a.version }));
      expect(await allResources(storage)).toEqual([]);
    }
  });

  it("makes competing writers from independent clients conflict and preserves the winner", async () => {
    const { docs, open } = await setup(protocol);
    const a = must(await docs.put(board));
    const store2 = open();
    const results = await Promise.all([
      docs.put({ ...board, ifMatch: a.version, json: '{"n":1}', name: "one" }),
      store2.put({ ...board, ifMatch: a.version, json: '{"n":2}', name: "two" }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject(rejected("conflict"));
    const winner = must(await docs.get(a));
    expect(winner.description.name).toBe(winner.content.n === 1 ? "one" : "two");
    expect(await store2.delete(a, { ifMatch: a.version })).toMatchObject(rejected("conflict"));
  });
});

describe("project preconditions and recovery", () => {
  it("rejects unusable options and refuses to locate a missing description", async () => {
    const { options, docs, storage } = await setup();
    for (const override of [
      { libraryUrl: ROOT },
      { libraryUrl: "https://outside.example/" },
      { libraryUrl: `${ROOT}non-container` },
      { typeIndex: null },
    ]) {
      expect(
        openProjectDocumentStore({ ...options, ...override } as ProjectDocumentOptions),
      ).toMatchObject({ ok: false });
    }
    for (const json of ['{"a":"\ud800"}'])
      expect(await docs.put({ ...board, json })).toMatchObject(rejected("failed", "invalid-input"));
    const a = must(await docs.put(board));
    expect(await docs.get("missing")).toMatchObject(rejected("not-found"));
    expect(await docs.put({ ...board, localId: "missing", ifMatch: a.version })).toMatchObject(
      rejected("conflict"),
    );
    await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
    expect(await docs.put(board)).toMatchObject(rejected("conflict"));
  });

  it.each([
    "adopt",
    "missing",
    "offline",
  ] as const)("handles a projects container creation race (%s)", async (mode) => {
    const { docs, storage } = await setup();
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementationOnce(async (...args) => {
      if (mode === "adopt") await create(...args);
      throw new StorageError(mode === "offline" ? "network" : "conflict", {
        method: "PUT",
        url: ROOT,
      });
    });
    const r = await docs.put(board);
    if (mode === "adopt") expect(r.ok).toBe(true);
    else expect(r).toMatchObject(rejected(mode === "offline" ? "offline" : "conflict"));
  });

  it("refuses missing MIME types and detects concurrent changes during get", async () => {
    const { docs, storage } = await setup();
    const a = must(await docs.put(board));
    const read = storage.read.bind(storage);
    const stub = vi
      .spyOn(storage, "read")
      .mockImplementation(async (url, opts) => ({ ...(await read(url, opts)), contentType: null }));
    expect(await docs.get(a)).toMatchObject(rejected("unsupported"));
    stub.mockImplementation(async (url, opts) => {
      const body = await read(url, opts);
      if (url === a.contentUrl)
        await storage.write(
          a.descriptionUrl,
          await serializeProjectDocument(a.descriptionUrl, { ...a.description, name: "elsewhere" }),
          { contentType: "text/turtle", ifMatch: a.version.descriptionEtag },
        );
      return body;
    });
    expect(await docs.get(a)).toMatchObject(rejected("conflict"));
  });

  it.each([
    "discarded",
    "follow-up",
    "no-etag",
  ] as const)("reports a conditional update that created a resource (%s)", async (mode) => {
    const { docs, storage } = await setup();
    const a = must(await docs.put(board));
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
      const r = await write(url, body, opts);
      if (url !== a.contentUrl) return r;
      return {
        ...r,
        created: true,
        etagSource: mode === "follow-up" ? "follow-up" : "response",
        etag: mode === "no-etag" ? null : r.etag,
      };
    });
    expect(await docs.put({ ...board, json: "{}", ifMatch: a.version })).toMatchObject(
      rejected("conflict"),
    );
    expect(await allResources(storage)).toEqual(
      mode === "discarded"
        ? expect.not.arrayContaining([a.contentUrl])
        : expect.arrayContaining([a.contentUrl]),
    );
  });

  it.each([
    "initial-nonce",
    "activation",
    "json",
    "rdf",
  ] as const)("refuses a competing writer at %s", async (mode) => {
    const { docs, storage } = await setup();
    const write = storage.write.bind(storage);
    const create = storage.create.bind(storage);
    vi.spyOn(storage, "create").mockImplementation(async (parent, body, opts) => {
      const name = opts?.name ?? "";
      if (mode === "initial-nonce" && name.endsWith(".txn"))
        body = JSON.stringify({ ...JSON.parse(body as string), nonce: "someone-else" });
      if (mode === "json" && name.endsWith(".json")) body = '{"foreign":true}';
      if (mode === "rdf" && name.endsWith(".ttl"))
        body = await serializeProjectDocument(parent + name, {
          ...board,
          name: "foreign",
          encodingFormat: "application/json",
          contentUrl: parent + name.replace(/\.ttl$/, ".json"),
        });
      return create(parent, body, opts);
    });
    vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
      if (mode === "activation" && url.endsWith(".txn"))
        body = JSON.stringify({ ...JSON.parse(body as string), nonce: "another-reservation" });
      return write(url, body, opts);
    });
    expect(await docs.put(board)).toMatchObject(
      rejected(
        "conflict",
        ["rdf", "json"].includes(mode) ? "verification-failed" : "description-mismatch",
      ),
    );
  });

  it.each([
    "missing-json",
    "foreign-json",
    "foreign-rdf",
    "equivalent-rdf",
  ] as const)("resumes only the reserved bytes and model after an interrupted write (%s)", async (mode) => {
    const { docs, storage, open } = await setup();
    const a = must(await docs.put(board));
    const change = { ...board, ifMatch: a.version, name: "edited", json: "{}" };
    const write = storage.write.bind(storage);
    const spy = vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
      if (url === a.descriptionUrl) throw new StorageError("network", { method: "PUT", url });
      return write(url, body, opts);
    });
    expect(await docs.put(change)).toMatchObject(rejected("offline"));
    spy.mockRestore();
    const etag = (await storage.head(a.contentUrl)).etag as string;
    if (mode === "missing-json") await storage.delete(a.contentUrl, { ifMatch: etag });
    if (mode === "foreign-json")
      await write(a.contentUrl, '{"foreign":1}', {
        contentType: "application/json",
        ifMatch: etag,
      });
    if (mode === "foreign-rdf")
      await write(a.descriptionUrl, "", {
        contentType: "text/turtle",
        ifMatch: a.version.descriptionEtag,
      });
    if (mode === "equivalent-rdf") {
      const expected = await serializeProjectDocument(a.descriptionUrl, {
        ...a.description,
        name: "edited",
      });
      await write(a.descriptionUrl, `${expected}\n`, {
        contentType: "text/turtle",
        ifMatch: a.version.descriptionEtag,
      });
    }
    const result = await open().put(change);
    if (mode === "equivalent-rdf") expect(result.ok).toBe(true);
    else expect(result).toMatchObject(rejected("conflict"));
  });

  it("does not use untrusted delete intents to bypass pointer, type or validator checks", async () => {
    const { docs, storage } = await setup();
    const a = must(await docs.put(board));
    const url = a.descriptionUrl.replace(/\.ttl$/, ".txn");
    const intent = {
      nonce: "test",
      prepared: true,
      target: "delete",
      base: a.version,
      contentUrl: a.contentUrl,
    };
    const write = (body: unknown) =>
      storage.write(url, JSON.stringify(body), { contentType: "application/json", ifMatch: "*" });
    for (const body of [
      {},
      { ...intent, contentUrl: "https://outside.example/foreign" },
      { ...intent, base: { ...a.version, contentEtag: '"old"' } },
      { ...intent, base: { ...a.version, descriptionEtag: '"old"' } },
      { ...intent, base: null },
      { ...intent, base: { ...a.version, contentEtag: "*" } },
    ]) {
      await write(body);
      expect(await docs.delete(a)).toMatchObject({ ok: false });
      expect(await allResources(storage)).toEqual(
        expect.arrayContaining([a.contentUrl, a.descriptionUrl]),
      );
    }
    await write(intent);
    await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
    expect(await docs.delete(a)).toMatchObject(rejected("conflict"));
    expect((await storage.head(a.contentUrl)).etag).toBe(a.version.contentEtag);
  });
});

it.each([
  "json",
  "rdf",
  "no-response-tag",
] as const)("preserves a competing editor's version when the server rejects the %s update", async (phase) => {
  const { docs, storage } = await setup(
    "solid",
    phase === "no-response-tag" ? withoutResponseEtags : undefined,
  );
  const a = must(await docs.put(board));
  const change = { ...board, ifMatch: a.version, name: "mine", json: '{"mine":1}' };
  const write = storage.write.bind(storage);
  const spy = vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
    if (url === (phase === "json" ? a.contentUrl : a.descriptionUrl)) {
      if (phase === "json") await write(url, '{"competing":true}', opts);
      else if (phase === "rdf")
        await write(
          url,
          await serializeProjectDocument(url, { ...a.description, name: "Competing" }),
          opts,
        );
      throw new StorageError("precondition-failed", { method: "PUT", url });
    }
    return write(url, body, opts);
  });
  expect(await docs.put(change)).toMatchObject(rejected("conflict"));
  spy.mockRestore();
  if (phase === "no-response-tag") {
    expect(await docs.get(a)).toMatchObject(rejected("conflict"));
    expect(must(await docs.put(change)).description.name).toBe("mine");
  } else {
    const current = must(await docs.get(a));
    expect(current.content).toEqual(phase === "json" ? { competing: true } : { sections: [] });
    expect(current.description.name).toBe(phase === "rdf" ? "Competing" : board.name);
    expect(must(await docs.put({ ...change, ifMatch: current.version })).description.name).toBe(
      "mine",
    );
  }
});

it("stops an old writer whose intent has been withdrawn before its create", async () => {
  const { docs, storage } = await setup();
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
    const r = await head(url, opts);
    if (url.endsWith(".txn")) return { ...r, etag: '"replaced"' };
    return r;
  });
  expect(await docs.put(board)).toMatchObject(rejected("conflict"));
  expect((await allResources(storage)).some((url) => url.endsWith(".json"))).toBe(false);
});

it("refuses LWS resources moved outside the projects container between listing and read", async () => {
  const { docs, storage } = await setup("lws");
  const a = must(await docs.put(board));
  const up = storage.parentOf.bind(storage);
  const wrong = vi
    .spyOn(storage, "parentOf")
    .mockImplementation((url, opts) =>
      url === a.descriptionUrl ? Promise.resolve(ROOT) : up(url, opts),
    );
  const read = storage.read.bind(storage);
  const seen = vi.spyOn(storage, "read");
  expect(await docs.get(a)).toMatchObject(rejected("failed", "out-of-scope"));
  expect(seen).not.toHaveBeenCalled();
  wrong.mockRestore();
  seen.mockImplementation(async (url, opts) => {
    const r = await read(url, opts);
    return url === a.contentUrl ? { ...r, parent: ROOT } : r;
  });
  expect(await docs.get(a)).toMatchObject(rejected("failed", "out-of-scope"));
});

it.each([
  "solid",
  "lws",
] as const)("sends each %s PUT and DELETE with the validator for that specific file", async (protocol) => {
  const { docs, storage } = await setup(protocol);
  const a = must(await docs.put({ ...board, schemaVersion: "1" }));
  const write = vi.spyOn(storage, "write");
  const b = must(
    await docs.put({
      ...board,
      name: "seasonal",
      json: '{"__proto__":{"private":true}}',
      schemaVersion: "2",
      ifMatch: a.version,
    }),
  );
  expect(
    write.mock.calls
      .filter(([url]) => url === a.contentUrl || url === a.descriptionUrl)
      .map(([url, , opts]) => [url, opts.ifMatch]),
  ).toEqual([
    [a.contentUrl, a.version.contentEtag],
    [a.descriptionUrl, a.version.descriptionEtag],
  ]);
  const read = must(await docs.get(b));
  expect(Object.hasOwn(read.content, "__proto__")).toBe(true);
  expect(read.description.schemaVersion).toBe("2");
  const del = vi.spyOn(storage, "delete");
  must(await docs.delete(b, { ifMatch: b.version }));
  expect(del.mock.calls.slice(0, 2).map(([url, opts]) => [url, opts?.ifMatch])).toEqual([
    [b.contentUrl, b.version.contentEtag],
    [b.descriptionUrl, b.version.descriptionEtag],
  ]);
});

it("cannot complete a forged delete journal pointing outside the project after the JSON is gone", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
  for (const unsafe of ["https://outside.example/token", `${ROOT}another.json`]) {
    const body = await serializeProjectDocument(a.descriptionUrl, {
      ...a.description,
      contentUrl: unsafe,
    });
    const rdf = await storage.write(a.descriptionUrl, body, {
      contentType: "text/turtle",
      ifMatch: "*",
    });
    await storage.write(
      a.descriptionUrl.replace(/\.ttl$/, ".txn"),
      JSON.stringify({
        target: "delete",
        prepared: true,
        nonce: "forged",
        base: { ...a.version, descriptionEtag: rdf.etag },
        contentUrl: unsafe,
      }),
      { contentType: "application/json", ifMatch: "*" },
    );
    expect(await docs.delete(a)).toMatchObject(rejected("failed", "out-of-scope"));
    expect((await storage.head(a.descriptionUrl)).etag).toBe(rdf.etag);
  }
});

describe.each(["solid", "lws"] as const)("%s journal recovery", (protocol) => {
  it("abandons an interrupted create without the original input, including a JSON-only pair", async () => {
    const { docs, open, storage } = await setup(protocol);
    must(await docs.recover(board.localId));
    const create = storage.create.bind(storage);
    const spy = vi.spyOn(storage, "create").mockImplementation(async (parent, body, options) => {
      if (options?.name?.endsWith(".ttl"))
        throw new StorageError("network", { method: "PUT", url: parent });
      return create(parent, body, options);
    });
    expect(await docs.put(board)).toMatchObject(rejected("offline"));
    spy.mockRestore();
    const [entry] = must(await docs.list());
    expect.assert(entry);
    expect(entry).toMatchObject({ state: "pending" });
    expect(await docs.get(entry)).toMatchObject(rejected("conflict", "description-pending"));
    must(await open().recover(entry));
    expect(must(await docs.list())).toEqual([]);
    must(await docs.put({ ...board, name: "Still editing" }));
    must(await docs.recover(board.localId));
  });

  it.each([
    "keep",
    "bad-json",
    "missing-rdf",
    "missing-json",
    "bad-rdf",
  ] as const)("recovers an interrupted update (%s)", async (damage) => {
    const { docs, open, storage } = await setup(protocol);
    const a = must(await docs.put(board));
    const write = storage.write.bind(storage);
    const spy = vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
      const result = await write(url, body, opts);
      if (url === a.descriptionUrl) throw new StorageError("network", { method: "PUT", url });
      return result;
    });
    expect(
      await docs.put({ ...board, name: "New", json: '{"new":true}', ifMatch: a.version }),
    ).toMatchObject(rejected("offline"));
    spy.mockRestore();
    if (damage === "bad-json")
      await write(a.contentUrl, "[]", { contentType: "application/json", ifMatch: "*" });
    if (damage === "bad-rdf")
      await write(a.descriptionUrl, "broken Turtle!", { contentType: "text/turtle", ifMatch: "*" });
    if (damage === "missing-json")
      await storage.delete(a.contentUrl, {
        ifMatch: (await storage.head(a.contentUrl)).etag as string,
      });
    if (damage === "missing-rdf")
      await storage.delete(a.descriptionUrl, {
        ifMatch: (await storage.head(a.descriptionUrl)).etag as string,
      });
    must(await open().recover(a));
    const result = must(await docs.get(a));
    expect(result.description.name).toBe(damage === "keep" ? "New" : board.name);
    expect(result.content).toEqual(damage === "keep" ? { new: true } : { sections: [] });
    expect(result.description.contentUrl).toBe(result.contentUrl);
    must(await docs.put({ ...board, ifMatch: result.version }));
  });

  it.each([
    "recover",
    "delete",
  ] as const)("removes an unjournalled JSON sibling with %s", async (operation) => {
    const { docs, storage } = await setup(protocol);
    const a = must(await docs.put(board));
    await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
    expect(must(await docs.list())).toEqual([{ state: "damaged", key: a.key }]);
    expect(await docs.delete(a, { ifMatch: a.version })).toMatchObject(rejected("conflict"));
    must(await docs[operation](a));
    expect(must(await docs.list())).toEqual([]);
    must(await docs.put(board));
  });
});

it("isolates pending and damaged listings, listing projects once and never reading JSON payloads", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const b = must(await docs.put({ ...board, localId: "b" }));
  const c = must(await docs.put({ ...board, localId: "c" }));
  await storage.write(b.descriptionUrl, "invalid!", { ifMatch: "*", contentType: "text/turtle" });
  await storage.write(c.descriptionUrl.replace(/\.ttl$/, ".txn"), "{}", {
    ifMatch: "*",
    contentType: "application/json",
  });
  await storage.create(`${ROOT}media/projects/`, "foreign", {
    name: "other",
    contentType: "text/plain",
  });
  const list = vi.spyOn(storage, "listAll");
  const read = vi.spyOn(storage, "read");
  const head = vi.spyOn(storage, "head");
  expect(must(await docs.list())).toEqual(
    expect.arrayContaining([
      { state: "ok", ...a },
      { state: "damaged", key: b.key },
      { state: "pending", key: c.key },
    ]),
  );
  expect(list.mock.calls.map(([url]) => url)).toEqual([`${ROOT}media/`, `${ROOT}media/projects/`]);
  expect(read.mock.calls.map(([url]) => url).sort()).toEqual(
    [a.descriptionUrl, b.descriptionUrl].sort(),
  );
  expect(head.mock.calls.map(([url]) => url)).toEqual([a.contentUrl]);
});

it("always writes the SDK model in Turtle, ignoring obsolete caller codecs", async () => {
  const { options, storage } = await setup();
  const injected = vi.fn(async () => "<#unrelated> <#predicate> <#target>.");
  const untrusted = {
    ...options,
    serializeProjectDocument: injected,
    parseProjectDocumentTtl: vi.fn(),
  };
  const docs = must(openProjectDocumentStore(untrusted));
  const a = must(await docs.put(board));
  const response = await storage.read(a.descriptionUrl);
  expect(response.contentType).toBe("text/turtle");
  const text = await response.text();
  expect(text).not.toContain("unrelated");
  expect(await parseProjectDocumentTtl(a.descriptionUrl, text)).toMatchObject({
    name: board.name,
    contentUrl: a.contentUrl,
  });
  expect(injected).not.toHaveBeenCalled();
  expect(untrusted.parseProjectDocumentTtl).not.toHaveBeenCalled();
});

it("preserves creator and additionalType set by another application across an update", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const other = { creator: `${ROOT}profile/card#me`, additionalType: "https://example.org/Board" };
  await storage.write(
    a.descriptionUrl,
    await serializeProjectDocument(a.descriptionUrl, { ...a.description, ...other }),
    { ifMatch: a.version.descriptionEtag, contentType: "text/turtle" },
  );
  const changed = must(await docs.get(a));
  const result = must(await docs.put({ ...board, name: "New name", ifMatch: changed.version }));
  expect(result.description).toMatchObject({ ...other, name: "New name" });
  expect(must(await docs.get(a)).description).toEqual(result.description);
});

it("accepts reordered RDF sets on read-back and retries with reordered and repeated hasPart members", async () => {
  const { docs, storage } = await setup();
  const x = `${ROOT}x#it`,
    y = `${ROOT}y#it`;
  const create = storage.create.bind(storage);
  let first = true;
  vi.spyOn(storage, "create").mockImplementation(async (parent, body, opts) => {
    if (opts?.name?.endsWith(".ttl")) {
      const url = parent + opts.name;
      const parsed = await parseProjectDocumentTtl(url, String(body));
      expect(parsed?.hasPart).toEqual([x, y]);
      body = await serializeProjectDocument(url, { ...parsed, hasPart: [y, x] });
      const result = await create(parent, body, opts);
      if (first) {
        first = false;
        throw new StorageError("network", { method: "PUT", url });
      }
      return result;
    }
    return create(parent, body, opts);
  });
  expect(await docs.put({ ...board, hasPart: [y, x, y] })).toMatchObject(rejected("offline"));
  const a = must(await docs.put({ ...board, hasPart: [x, y] }));
  expect(a.description.hasPart).toEqual([x, y]);
  expect(
    must(await docs.put({ ...board, localId: "two", hasPart: [y, x] })).description.hasPart,
  ).toEqual([x, y]);
});

it("revalidates the same RDF representation even when wildcard HEAD has another validator", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "head").mockImplementation(async (url, opts) => {
    const r = await head(url, opts);
    return url === a.descriptionUrl ? { ...r, etag: '"wildcard"' } : r;
  });
  const read = vi.spyOn(storage, "read");
  expect(must(await docs.get(a)).version).toEqual(a.version);
  const requests = read.mock.calls.filter(([url]) => url === a.descriptionUrl);
  expect(requests[1]?.[1]).toMatchObject({
    accept: requests[0]?.[1]?.accept,
    ifNoneMatch: a.version.descriptionEtag,
  });
});

it("registers projects privately once across multiple creates and reopened stores", async () => {
  const { docs, open, options } = await setup();
  const register = vi.spyOn(options.typeIndex, "register");
  await docs.put(board);
  must(await open().put({ ...board, localId: "second" }));
  expect(register.mock.calls).toEqual([
    [
      "https://schema.org/CreativeWork",
      { container: `${ROOT}media/projects/` },
      expect.objectContaining({ index: "private" }),
    ],
  ]);
});

it("probes only the library and projects on writes and permits deletion after exposure changes", async () => {
  const { open, libraryUrl } = await setup();
  const exposure = vi.fn(async (_url: string): Promise<"private" | "exposed"> => "private");
  const docs = open({ exposure });
  const a = must(await docs.put(board));
  expect(exposure.mock.calls.map(([url]) => url)).toEqual([libraryUrl, `${libraryUrl}projects/`]);
  exposure.mockResolvedValue("exposed");
  expect(await docs.put({ ...board, ifMatch: a.version })).toMatchObject(rejected("exposed"));
  must(await docs.delete(a));
  expect(await docs.get(a)).toMatchObject(rejected("not-found"));
});

it("rejects a missing journal base as invalid input and abandons unchecked reservations without touching the pair", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const journal = a.descriptionUrl.replace(/\.ttl$/, ".txn");
  for (const fields of [{}, { base: a.version }, { base: a.version, snapshot: { rdf: "test" } }]) {
    await storage.write(
      journal,
      JSON.stringify({ target: "delete", nonce: "old", prepared: false, ...fields }),
      { ifMatch: "*", contentType: "application/json" },
    );
    if (!("base" in fields))
      expect(await docs.delete(a)).toMatchObject(rejected("failed", "invalid-input"));
    must(await docs.recover(a));
    expect(must(await docs.get(a)).version).toEqual(a.version);
  }
});

async function plantIntent(
  storage: StorageClient,
  descriptionUrl: string,
  fields: Record<string, unknown>,
) {
  const url = descriptionUrl.replace(/\.ttl$/, ".txn");
  const result = await storage.write(
    url,
    JSON.stringify({
      nonce: "original",
      target: "0".repeat(64),
      prepared: true,
      base: null,
      ...fields,
    }),
    { ifMatch: "*", contentType: "application/json" },
  );
  return { ...result, url };
}

it("derives distinct keys for the same copy ID in different storage roots", async () => {
  const { docs, options } = await setup();
  const secondRoot = "https://pod.example/bob/";
  const storage = createMemoryStorage({ protocol: "solid", root: secondRoot });
  const lib = await storage.create(secondRoot, null, { name: "media", kind: "container" });
  const second = must(
    openProjectDocumentStore({
      ...options,
      storage,
      libraryUrl: lib.url,
      typeIndex: lwsTypeIndex(storage),
    }),
  );
  const a = must(await docs.put({ ...board, hasPart: [] }));
  const b = must(await second.put({ ...board, hasPart: [] }));
  expect(a.key).not.toBe(b.key);
  expect(must(await second.get(board.localId)).key).toBe(b.key);
});

it("checks the whole input and the model's text and size constraints before I/O", async () => {
  const { docs, storage } = await setup();
  const writes = vi.spyOn(storage, "create");
  expect(await docs.put(null as unknown as typeof board)).toMatchObject(
    rejected("failed", "invalid-input"),
  );
  expect(await docs.put({ ...board, name: "\u0000" })).toMatchObject(
    rejected("failed", "invalid-input"),
  );
  expect(await docs.put({ ...board, name: "x".repeat(1024 * 1024) })).toMatchObject(
    rejected("too-large", "description-too-large"),
  );
  expect(writes).not.toHaveBeenCalled();
});

it.each([
  "journal",
  "rdf",
  "json",
] as const)("detects a %s membership change during get", async (phase) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, opts) => {
    const response = await read(url, opts);
    if (url === a.contentUrl) {
      if (phase === "journal") await plantIntent(storage, a.descriptionUrl, {});
      else if (phase === "rdf")
        await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
      else await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
    }
    return response;
  });
  expect(await docs.get(a)).toMatchObject(
    rejected("conflict", phase === "journal" ? "description-pending" : "description-mismatch"),
  );
});

it("rejects a resource read that was redirected within the storage root", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, opts) => ({
    ...(await read(url, opts)),
    url: `${ROOT}other`,
  }));
  expect(await docs.get(a)).toMatchObject(rejected("failed", "out-of-scope"));
});

it("reports malformed RDF returned after a successful create as a verification failure", async () => {
  const { docs, storage } = await setup();
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation((parent, body, opts) =>
    create(parent, opts?.name?.endsWith(".ttl") ? "bad Turtle." : body, opts),
  );
  expect(await docs.put(board)).toMatchObject(rejected("conflict", "verification-failed"));
  expect(await docs.put(board)).toMatchObject(rejected("conflict"));
});

it.each([
  "invalid-snapshot",
  "older-journal",
  "incomplete-create",
  "empty-create",
] as const)("abandons %s without writing untrusted backup text", async (mode) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
  if (mode === "empty-create")
    await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
  await plantIntent(
    storage,
    a.descriptionUrl,
    mode === "invalid-snapshot"
      ? { base: a.version, snapshot: { rdf: "not Turtle!", json: "{}" } }
      : mode === "older-journal"
        ? { base: a.version }
        : {},
  );
  must(await docs.abandon(a));
  if (mode === "older-journal" || mode === "invalid-snapshot")
    expect((await storage.head(a.descriptionUrl)).etag).toBe(a.version.descriptionEtag);
  else expect(must(await docs.list())).toEqual([]);
});

it.each([
  "json",
  "rdf",
] as const)("recovers a delete with a lost %s acknowledgement from its private backup", async (phase) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const del = storage.delete.bind(storage);
  const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, opts) => {
    await del(url, opts);
    if (url === (phase === "json" ? a.contentUrl : a.descriptionUrl))
      throw new StorageError("network", { method: "DELETE", url });
  });
  expect(await docs.delete(a)).toMatchObject(rejected("offline"));
  spy.mockRestore();
  must(await docs.recover(a));
  if (phase === "json")
    expect(must(await docs.get(a))).toMatchObject({
      description: { name: board.name },
      content: { sections: [] },
    });
  else expect(must(await docs.list())).toEqual([]);
});

it("finishes a partial exposed delete without copying the payload into its journal", async () => {
  const { docs, open, storage } = await setup();
  const a = must(await docs.put(board));
  const del = storage.delete.bind(storage);
  const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, opts) => {
    await del(url, opts);
    if (url === a.contentUrl) throw new StorageError("network", { method: "DELETE", url });
  });
  expect(await open({ exposure: async () => "exposed" }).delete(a)).toMatchObject(
    rejected("offline"),
  );
  spy.mockRestore();
  const journal = a.descriptionUrl.replace(/\.ttl$/, ".txn");
  expect(JSON.parse(await (await storage.read(journal)).text())).not.toHaveProperty("snapshot");
  must(await open({ exposure: async () => "exposed" }).recover(a));
  expect(must(await docs.list())).toEqual([]);
});

it("propagates an abort while deciding whether a delete may save its backup", async () => {
  const { docs, open } = await setup();
  const a = must(await docs.put(board));
  const cancel = new AbortController();
  const store = open({
    exposure: async () => {
      cancel.abort();
      return "unknown";
    },
  });
  expect(await store.delete(a, { signal: cancel.signal })).toMatchObject(
    rejected("failed", "aborted"),
  );
});

it.each([
  "journal",
  "pair",
] as const)("preserves the reservation on an offline %s recovery read", async (phase) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const journal = await plantIntent(storage, a.descriptionUrl, {});
  const read = storage.read.bind(storage);
  const spy = vi.spyOn(storage, "read").mockImplementation(async (url, opts) => {
    if (url === (phase === "journal" ? journal.url : a.contentUrl))
      throw new StorageError("network", { method: "GET", url });
    return read(url, opts);
  });
  expect(await docs.recover(a)).toMatchObject(rejected("offline"));
  spy.mockRestore();
  expect(await docs.get(a)).toMatchObject(rejected("conflict", "description-pending"));
  must(await docs.recover(a));
  expect(must(await docs.get(a)).version).toEqual(a.version);
});

it("preserves a replacement journal when reclaiming unchecked intent loses its precondition", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const old = await plantIntent(storage, a.descriptionUrl, { prepared: false });
  const del = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementation(async (url, opts) => {
    await plantIntent(storage, a.descriptionUrl, { prepared: false, nonce: "new" });
    expect(opts?.ifMatch).toBe(old.etag);
    return del(url, opts);
  });
  expect(await docs.recover(a)).toMatchObject(rejected("conflict"));
  expect(await (await storage.read(old.url)).text()).toContain('"new"');
});

it.each([
  "before-json",
  "after-json",
] as const)("resumes an interrupted orphan delete %s", async (phase) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
  const del = storage.delete.bind(storage);
  const spy = vi.spyOn(storage, "delete").mockImplementation(async (url, opts) => {
    if (phase === "after-json") await del(url, opts);
    throw new StorageError("network", { method: "DELETE", url });
  });
  expect(await docs.delete(a)).toMatchObject(rejected("offline"));
  spy.mockRestore();
  must(await docs.delete(a));
  expect(must(await docs.list())).toEqual([]);
});

it("refuses a replaced orphan reservation", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.delete(a.descriptionUrl, { ifMatch: a.version.descriptionEtag });
  const create = storage.create.bind(storage);
  vi.spyOn(storage, "create").mockImplementation((parent, body, opts) =>
    create(parent, JSON.stringify({ ...JSON.parse(String(body)), nonce: "another" }), opts),
  );
  expect(await docs.delete(a)).toMatchObject(rejected("conflict"));
  expect((await storage.head(a.contentUrl)).etag).toBe(a.version.contentEtag);
});

it("detects a lost sibling binding before rollback", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const snap = {
    json: board.json,
    rdf: await serializeProjectDocument(ROOT, { ...a.description, contentUrl: ROOT }),
  };
  await plantIntent(storage, a.descriptionUrl, { base: a.version, snapshot: snap });
  await storage.write(a.contentUrl, "null", {
    ifMatch: a.version.contentEtag,
    contentType: "application/json",
  });
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, opts) => {
    const reply = await read(url, opts);
    if (url === a.contentUrl) await storage.delete(url, { ifMatch: reply.etag as string });
    return reply;
  });
  expect(await docs.recover(a)).toMatchObject(rejected("conflict"));
  expect((await storage.head(a.descriptionUrl)).etag).toBe(a.version.descriptionEtag);
});

it("propagates an offline listing failure from a summary", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  vi.spyOn(storage, "head").mockRejectedValue(
    new StorageError("network", { method: "HEAD", url: a.contentUrl }),
  );
  expect(await docs.list()).toMatchObject(rejected("offline"));
});

it("isolates ambiguous LWS bindings and moved children from healthy summaries", async () => {
  const { docs, storage, libraryUrl } = await setup("lws");
  const a = must(await docs.put(board)),
    b = must(await docs.put({ ...board, localId: "other" })),
    c = must(await docs.put({ ...board, localId: "third" }));
  const parent = (await storage.parentOf(a.descriptionUrl)) as string;
  const up = storage.parentOf.bind(storage);
  vi.spyOn(storage, "parentOf").mockImplementation((url, opts) =>
    url === a.descriptionUrl ? Promise.resolve(libraryUrl) : up(url, opts),
  );
  const shadow = await storage.create(parent, "{}", {
    name: "foreign",
    contentType: "application/json",
  });
  const meta = await storage.metadata(parent);
  await storage.setMetadata(
    parent,
    [
      {
        op: "add",
        rel: "related",
        href: shadow.url,
        title: `project-document-store/${b.key}.json`,
      },
    ],
    { ifMatch: meta.etag as string },
  );
  expect(must(await docs.list())).toEqual(
    expect.arrayContaining([
      { state: "damaged", key: a.key },
      { state: "damaged", key: b.key },
      { state: "ok", ...c },
    ]),
  );
});

it("finishes the saved rollback if its first write made the pair parse before recovery stopped", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.write(
    a.descriptionUrl,
    await serializeProjectDocument(a.descriptionUrl, {
      ...a.description,
      name: "interrupted edit",
    }),
    { ifMatch: a.version.descriptionEtag, contentType: "text/turtle" },
  );
  await storage.write(a.contentUrl, "null", {
    ifMatch: a.version.contentEtag,
    contentType: "application/json",
  });
  await plantIntent(storage, a.descriptionUrl, {
    base: a.version,
    snapshot: {
      rdf: await serializeProjectDocument(ROOT, { ...a.description, contentUrl: ROOT }),
      json: board.json,
    },
  });
  const write = storage.write.bind(storage);
  const spy = vi.spyOn(storage, "write").mockImplementation(async (url, body, opts) => {
    if (url === a.descriptionUrl) throw new StorageError("network", { method: "PUT", url });
    return write(url, body, opts);
  });
  expect(await docs.recover(a)).toMatchObject(rejected("offline"));
  spy.mockRestore();
  expect(await docs.get(a)).toMatchObject(rejected("conflict", "description-pending"));
  must(await docs.recover(a));
  expect(must(await docs.get(a))).toMatchObject({
    description: a.description,
    content: JSON.parse(board.json),
  });
});

it("retains the rollback intent if the repaired JSON differs from the base", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.write(a.contentUrl, "null", {
    ifMatch: a.version.contentEtag,
    contentType: "application/json",
  });
  await plantIntent(storage, a.descriptionUrl, {
    base: a.version,
    snapshot: {
      rdf: await serializeProjectDocument(ROOT, { ...a.description, contentUrl: ROOT }),
      json: board.json,
    },
  });
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementation((url, body, opts) =>
    write(url, url === a.contentUrl ? "{}" : body, opts),
  );
  expect(await docs.recover(a)).toMatchObject(rejected("conflict", "verification-failed"));
  expect(await docs.get(a)).toMatchObject(rejected("conflict", "description-pending"));
});

it("marks every project that shares an ambiguous LWS URL as damaged", async () => {
  const { docs, storage } = await setup("lws");
  const a = must(await docs.put(board)),
    b = must(await docs.put({ ...board, localId: "b" }));
  const meta = storage.metadata.bind(storage);
  const projects = (await storage.parentOf(a.contentUrl)) as string;
  vi.spyOn(storage, "metadata").mockImplementation(async (url, opts) => {
    const m = await meta(url, opts);
    if (url !== projects) return m;
    const existing = m.links.get(projects)?.get("related") ?? [];
    const related = [
      ...existing,
      { href: a.contentUrl, params: { title: `project-document-store/${b.key}.json` } },
    ];
    return { ...m, links: new Map([[projects, new Map([["related", related]])]]) };
  });
  expect(must(await docs.list())).toEqual(
    expect.arrayContaining([
      { state: "damaged", key: a.key },
      { state: "damaged", key: b.key },
    ]),
  );
});

it("marks known oversized JSON damaged using its HEAD metadata", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "head").mockImplementation(async (url, opts) => ({
    ...(await head(url, opts)),
    contentLength: 2 * 1024 * 1024 + 1,
  }));
  expect(must(await docs.list())).toEqual([{ state: "damaged", key: a.key }]);
});

it.each([
  "stale",
  "foreign",
  "invalid-rdf",
] as const)("reclaims a %s metadata-only delete journal without removing its surviving description", async (damage) => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await storage.delete(a.contentUrl, { ifMatch: a.version.contentEtag });
  if (damage === "invalid-rdf")
    await storage.write(a.descriptionUrl, "broken Turtle!", {
      ifMatch: a.version.descriptionEtag,
      contentType: "text/turtle",
    });
  const etag = (await storage.head(a.descriptionUrl)).etag;
  await plantIntent(storage, a.descriptionUrl, {
    target: "delete",
    base: { ...a.version, descriptionEtag: damage === "stale" ? '"old"' : etag },
    contentUrl: damage === "foreign" ? `${ROOT}elsewhere` : a.contentUrl,
  });
  must(await docs.recover(a));
  expect((await storage.head(a.descriptionUrl)).etag).toBe(etag);
  expect(must(await docs.list())).toEqual([{ state: "damaged", key: a.key }]);
});

it("keeps a different healthy JSON and description pair during rollback recovery", async () => {
  const { docs, storage } = await setup();
  const a = must(await docs.put(board));
  await plantIntent(storage, a.descriptionUrl, {
    target: "rollback",
    base: a.version,
    snapshot: {
      json: "{}",
      rdf: await serializeProjectDocument(ROOT, {
        ...a.description,
        name: "obsolete",
        contentUrl: ROOT,
      }),
    },
  });
  must(await docs.recover(a));
  expect(must(await docs.get(a))).toMatchObject({
    version: a.version,
    description: a.description,
    content: JSON.parse(board.json),
  });
});

it("declares the project model as a runtime workspace dependency", async () => {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest.dependencies["@jeswr/solid-creative-assets"]).toBe("workspace:*");
});

it("documents the per-file ACL boundary and deletion policy for project callers", async () => {
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const guide = readme.split("## Project documents")[1];
  expect(guide).toMatch(/individual [^.]*own ACL/is);
  expect(guide).toMatch(/delete remains available[^.]*exposed[^.]*unknown/is);
});
