// AUTHORED-BY Codex GPT-6
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import {
  parseProjectDocumentTtl,
  serializeProjectDocument,
} from "../../solid-creative-assets/src/index.js";
import {
  allResources,
  harness,
  must,
  type Protocol,
  ROOT,
  serverNames,
  sha256Of,
  withoutResponseEtags,
} from "../test/support.js";
import { openProjectDocumentStore, type ProjectDocumentOptions } from "./documents.js";

const model = { parseProjectDocumentTtl, serializeProjectDocument };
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
  const options = { ...h.options, libraryUrl, ...model };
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
    expect(created.key).toBe(await sha256Of(new TextEncoder().encode(board.localId)));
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
      { dateCreated: new Date(NaN) },
      { dateModified: new Date(NaN) },
    ]) {
      expect(await docs.put({ ...board, ...patch } as typeof board)).toMatchObject({ ok: false });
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
      expect(await docs.list()).toMatchObject(rejected("failed"));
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
    expect(await gated.delete(board.localId)).toMatchObject(rejected("exposed"));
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
    expect(await docs.get(created)).toMatchObject(rejected("conflict"));
    expect(await docs.list()).toMatchObject(rejected("conflict"));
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
      { serializeProjectDocument: undefined },
      { parseProjectDocumentTtl: undefined },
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
    expect(await docs.put(board)).toMatchObject(rejected("conflict"));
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
