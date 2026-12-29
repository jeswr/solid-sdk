// AUTHORED-BY Claude Fable 5.2
/** Bounds and malformed-input handling of the two-way sync building blocks. */
import type { DatasetCore, Quad } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { ResourceWriteError } from "../../pod/resource.js";
import { MAX_JSON_BYTES, RunBudget } from "../budget.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "../testing.js";
import { SCHEMA } from "../vocab.js";
import { scanWriteBack } from "./detection.js";
import { createFakeTwoWayAdapter, createMemorySyncPod } from "./fake-platform.js";
import { createFetchSyncPodWriter } from "./fetch-writer.js";
import { canonicalHash, datasetBytes, syncItemScope, syncItemSlug } from "./hash.js";
import { MAX_SYNC_LINKS } from "./link-store.js";
import { syncSourceFetch } from "./transport.js";
import type { SyncListingEntry, SyncPodWriter } from "./types.js";
import { LinkRecord, PendingItemRecord, SYNC } from "./vocab.js";

const { namedNode, blankNode, literal, quad, variable } = DataFactory;
const NAME = `${SCHEMA}name`;
const DOC = "https://pod.test/integrations/sync/items/a.ttl";

describe("sync hashing bounds", () => {
  it("validates item slug prefixes and remote identities", async () => {
    for (const prefix of ["", "../up", "a//b", "/abs", 7 as unknown as string])
      await expect(syncItemSlug(prefix, "id")).rejects.toThrow("Invalid sync item prefix.");
    for (const id of ["", "x".repeat(2049), 7 as unknown as string])
      await expect(syncItemSlug("account/items", id)).rejects.toThrow(
        "Invalid sync remote identity.",
      );
    expect(await syncItemSlug("account/items/", "id")).toMatch(
      /^account\/items\/[0-9a-f]{32}\.ttl$/,
    );
  });

  it("caps quads by reported size and by iteration for a dataset that misreports its size", () => {
    const one = quad(namedNode(DOC), namedNode(NAME), literal("x"));
    const lying = (size: number, count: number) =>
      ({
        size,
        *[Symbol.iterator]() {
          for (let i = 0; i < count; i++) yield one;
        },
      }) as unknown as DatasetCore;
    expect(() => datasetBytes(lying(10_001, 0))).toThrow("Sync document quad cap exceeded.");
    expect(() => datasetBytes(lying(0, 10_001))).toThrow("Sync document quad cap exceeded.");
    expect(datasetBytes(lying(0, 2))).toBeGreaterThan(0);
  });

  it("rejects literals with a non-IRI datatype, oversized terms and oversized documents", () => {
    const withObject = (object: unknown) =>
      new Set([
        {
          subject: namedNode(DOC),
          predicate: namedNode(NAME),
          object,
          graph: DataFactory.defaultGraph(),
        },
      ]) as unknown as DatasetCore;
    expect(() =>
      datasetBytes(
        withObject({ termType: "Literal", value: "x", language: "", datatype: blankNode("d") }),
      ),
    ).toThrow("Unsupported sync RDF term.");
    expect(() =>
      datasetBytes(
        withObject({
          termType: "Literal",
          value: "x",
          language: "x".repeat(65_537),
          datatype: namedNode(`${SCHEMA}Text`),
        }),
      ),
    ).toThrow("Sync term cap exceeded.");
    const big = new Store();
    const text = "x".repeat(65_536);
    for (let i = 0; i < 65; i++)
      big.addQuad(namedNode(`${DOC}#${i}`), namedNode(NAME), literal(text));
    expect(() => datasetBytes(big)).toThrow("Sync document byte cap exceeded.");
  });

  it("validates declared item subjects", () => {
    const empty = new Store();
    for (const declared of [
      "one" as unknown as string[],
      Array.from({ length: 33 }, (_, i) => `${DOC}#${i}`),
      [7 as unknown as string],
      ["not an iri"],
    ])
      expect(() => syncItemScope(empty, [NAME], DOC, declared)).toThrow(
        "Declare at most 32 item subject IRIs.",
      );
  });

  it("follows chains of blank nodes reached from an owned mapped quad, and only those", () => {
    const [a, b, c, d, stray] = ["a", "b", "c", "d", "stray"].map((label) => blankNode(label)) as [
      ReturnType<typeof blankNode>,
      ReturnType<typeof blankNode>,
      ReturnType<typeof blankNode>,
      ReturnType<typeof blankNode>,
      ReturnType<typeof blankNode>,
    ];
    const link = namedNode(`${SCHEMA}about`);
    const dataset = new Store([
      quad(namedNode(`${DOC}#item`), namedNode(NAME), a),
      quad(a, link, b),
      quad(a, link, c),
      quad(c, link, d),
      quad(stray, link, blankNode("elsewhere")),
    ]);
    const scope = syncItemScope(dataset, [NAME], DOC);
    expect([...scope.blanks].sort()).toEqual([a, b, c, d].map((term) => term.value).sort());
    expect(scope.ownsSubject(`${DOC}#item`)).toBe(true);
    expect(scope.ownsSubject("https://pod.test/other.ttl#item")).toBe(false);
  });

  it("fails closed when canonical labelling would exceed its work cap", async () => {
    const blanks = Array.from({ length: 6 }, (_, i) => blankNode(`n${i}`));
    const dataset = new Store();
    for (let i = 0; i < 139; i++)
      dataset.addQuad(blanks[i % 6] as Quad["subject"], namedNode(NAME), literal(String(i)));
    await expect(canonicalHash(dataset, [NAME])).rejects.toThrow(
      "Sync canonical work cap exceeded.",
    );
  });

  it("rejects a term a host dataset only yields after the bounds pass", async () => {
    const subject = namedNode("https://pod.test/item#it");
    const checked = quad(subject, namedNode(NAME), literal("a"));
    const later = quad(subject, namedNode(NAME), variable("x") as unknown as Quad["object"]);
    let passes = 0;
    const unstable = {
      size: 1,
      *[Symbol.iterator]() {
        yield passes++ === 0 ? checked : later;
      },
    } as unknown as Store;
    await expect(canonicalHash(unstable, [NAME])).rejects.toThrow("Unsupported sync RDF term.");
    expect(passes).toBe(2);
  });
});

describe("write-back scan", () => {
  const root = "https://pod.test/integrations/sync/";
  const container = `${root}items/`;
  function writer(entries: SyncListingEntry[]): SyncPodWriter {
    return {
      resolve: (slug: string) => new URL(slug, root).href,
      async *list() {
        yield* entries;
      },
    } as unknown as SyncPodWriter;
  }
  const hints = (...urls: unknown[]) => ({
    async *changes() {
      yield* urls as string[];
    },
  });
  const scan = (entries: SyncListingEntry[], notifications?: ReturnType<typeof hints>, cap = 10) =>
    scanWriteBack(writer(entries), ["items/"], cap, undefined, notifications);

  it.each([0, 1.5, MAX_SYNC_LINKS + 1])("rejects a scan cap of %s", async (cap) => {
    await expect(scan([], undefined, cap)).rejects.toThrow("Invalid sync scan cap.");
  });

  it.each([
    ["a non-string hint", 7],
    ["an oversized hint", `${container}${"a".repeat(2049)}`],
    ["a hint with a query", `${container}a.ttl?x=1`],
    ["a non-normalised hint", `${container}./a.ttl`],
    ["an ACL hint", `${container}a.ttl.acl`],
    ["a hint outside the containers", `${root}other/a.ttl`],
    ["an unparseable hint", "not a url"],
    ["a relative hint", "items/a.ttl"],
  ])("fails the scan on %s", async (_name, hint) => {
    await expect(scan([], hints(hint))).rejects.toThrow("Invalid or excessive sync notifications.");
  });

  it("bounds the number of hints and ignores hints for sub-containers", async () => {
    await expect(scan([], hints(`${container}a.ttl`, `${container}b.ttl`), 1)).rejects.toThrow(
      "Invalid or excessive sync notifications.",
    );
    const result = await scan(
      [
        { url: `${container}a.ttl`, etag: '"a"' },
        { url: `${container}b.ttl`, etag: '"b"' },
      ],
      hints(`${container}sub/`, `${container}a.ttl`),
    );
    // A hinted resource loses its (possibly stale) listed validator.
    expect([...result]).toEqual([
      [`${container}a.ttl`, undefined],
      [`${container}b.ttl`, '"b"'],
    ]);
  });

  it.each([
    ["a member outside the container", [{ url: `${root}other/a.ttl`, etag: '"a"' }]],
    ["an unparseable member", [{ url: "not a url", etag: '"a"' }]],
    [
      "a duplicated member",
      [
        { url: `${container}a.ttl`, etag: '"a"' },
        { url: `${container}a.ttl`, etag: '"a"' },
      ],
    ],
  ])("fails the scan on %s", async (_name, entries) => {
    await expect(scan(entries)).rejects.toThrow("Invalid or excessive sync listing.");
  });

  it("reports an unparseable URL with the fixed text and never carries the raw value", async () => {
    const raw = "private hint: not a url";
    const hint = await scan([], hints(raw)).catch((error: unknown) => error);
    const member = await scan([{ url: raw, etag: '"a"' }]).catch((error: unknown) => error);
    for (const error of [hint, member]) {
      expect(error).not.toBeInstanceOf(TypeError);
      expect(JSON.stringify(Object.entries(error as object))).not.toContain(raw);
      expect((error as Error).message).not.toContain(raw);
    }
    expect((hint as Error).message).toBe("Invalid or excessive sync notifications.");
    expect((member as Error).message).toBe("Invalid or excessive sync listing.");
  });
});

describe("stored link records", () => {
  const subject = "https://pod.test/integrations/sync/_links/0.ttl#l1";
  const valid = {
    podUrl: DOC,
    remoteId: "r1",
    pendingCreate: {
      key: "k",
      hash: "h",
      podEtag: '"e"',
      resourceUrl: `${DOC}.create`,
      attempts: 2,
    },
    deleteHeldRuns: 1,
    deletedAt: "2026-01-01T00:00:00.000Z",
  };
  function record(tamper?: (store: Store) => void) {
    const store = new Store();
    new LinkRecord(subject, store, DataFactory).record = valid;
    tamper?.(store);
    return new LinkRecord(subject, store, DataFactory);
  }
  const replace = (store: Store, predicate: string, value?: ReturnType<typeof literal>) => {
    store.removeQuads(store.getQuads(subject, predicate, null, null));
    if (value) store.addQuad(namedNode(subject), namedNode(predicate), value);
  };
  const integer = (value: string) =>
    literal(value, namedNode("http://www.w3.org/2001/XMLSchema#integer"));

  it("round-trips a complete record and reads a record without a pod URL as absent", () => {
    expect(record().record).toMatchObject(valid);
    expect(record((store) => replace(store, SYNC.podUrl)).record).toBeUndefined();
  });

  it.each([
    ["a negative counter", SYNC.createAttempts, integer("-1"), "Invalid sync counter."],
    [
      "a fractional counter",
      SYNC.deleteHeldRuns,
      literal("1.5", namedNode("http://www.w3.org/2001/XMLSchema#decimal")),
      "Invalid sync counter.",
    ],
    ["a counter above 1000", SYNC.deleteHeldRuns, integer("1001"), "Invalid sync counter."],
    ["a create intent without its hash", SYNC.createHash, undefined, "Incomplete create intent."],
    [
      "a conflict without its snapshot",
      SYNC.conflictVersion,
      literal("v1"),
      "Incomplete conflict record.",
    ],
    [
      "an unparseable deletion time",
      SYNC.deletedAt,
      literal("yesterday", namedNode("http://www.w3.org/2001/XMLSchema#dateTime")),
      "Invalid sync deletion time.",
    ],
  ])("rejects %s", (_name, predicate, value, message) => {
    expect(() => record((store) => replace(store, predicate, value)).record).toThrow(message);
  });

  it("rejects create attempts that belong to no create intent", () => {
    const tampered = record((store) => {
      for (const predicate of [
        SYNC.createKey,
        SYNC.createHash,
        SYNC.createEtag,
        SYNC.createResource,
      ])
        replace(store, predicate);
    });
    expect(() => tampered.record).toThrow("Incomplete create intent.");
  });

  it("reads a pending item without a direction or reason as absent", () => {
    const store = new Store();
    const pending = new PendingItemRecord(`${subject}-p`, store, DataFactory);
    expect(pending.item).toBeUndefined();
    pending.item = { direction: "inbound", reason: "invalid-item", remoteId: "r1" };
    expect(pending.item).toMatchObject({
      direction: "inbound",
      reason: "invalid-item",
      remoteId: "r1",
    });
    store.removeQuads(store.getQuads(null, SYNC.errorClass, null, null));
    expect(pending.item).toBeUndefined();
  });
});

describe("bounded sync source transport", () => {
  it("passes a complete body through unchanged and charges its bytes", async () => {
    const budget = new RunBudget("test", { maxRequests: 1, maxItems: 1, maxBytes: 5 });
    const api = syncSourceFetch(async () => new Response("hello"), "test", budget);
    expect(await (await api("https://fixture.test/")).text()).toBe("hello");
    expect(() => budget.bytes(1)).toThrow("budget");
  });

  it("stops an undeclared body at the JSON cap and cancels the source", async () => {
    const chunk = new Uint8Array(8 * 1024 * 1024);
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const api = syncSourceFetch(async () => new Response(body), "test", new RunBudget("test"));
    const reader = (await api("https://fixture.test/")).body?.getReader();
    let read = 0;
    const drain = async () => {
      for (;;) {
        const next = await reader?.read();
        if (!next || next.done) return;
        read += next.value.byteLength;
      }
    };
    await expect(drain()).rejects.toThrow("too large");
    expect(read).toBeLessThanOrEqual(MAX_JSON_BYTES);
    expect(cancelled).toBe(true);
  });
});

describe("fetch sync writer", () => {
  function fixture(respond: (url: string, init?: RequestInit) => Response | undefined) {
    const pod = createMemoryPod();
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input, init) => respond(String(input), init) ?? pod.fetch(input, init),
    );
    const writer = createFetchSyncPodWriter({
      adapterId: "sync-test",
      webId: TEST_WEBID,
      profileDocumentUrl: TEST_PROFILE_DOC,
      podRoot: TEST_POD_ROOT,
      fetch,
    });
    const puts = () => fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    return { writer, puts, pod };
  }
  const head =
    (headers: Record<string, string>, status = 200) =>
    (_url: string, init?: RequestInit) =>
      init?.method === "HEAD" ? new Response(null, { status, headers }) : undefined;

  it.each([
    ["a failing HEAD", head({}, 500), "Cannot discover sync ACL."],
    [
      "an oversized Link header",
      head({ link: `<${"a".repeat(8200)}>; rel="acl"` }),
      "cap exceeded",
    ],
    ["no Link header", head({}), "advertised owner-controlled WAC ACL"],
    [
      "a link without rel",
      head({ link: "<a.ttl.acl>; type=x" }),
      "advertised owner-controlled WAC ACL",
    ],
  ])("installs no ACL after %s", async (_name, respond, message) => {
    const { writer, puts } = fixture(respond);
    await expect(writer.ensureOwnerOnly("account/items/a.ttl")).rejects.toThrow(message);
    expect(puts()).toEqual([]);
  });

  it("accepts an unquoted rel=acl link and creates the owner-only ACL", async () => {
    const { writer, pod } = fixture(head({ link: "<a.ttl.acl>; rel=acl" }, 404));
    await writer.ensureOwnerOnly("account/items/a.ttl");
    const acl = pod.get(`${writer.resolve("account/items/a.ttl")}.acl`);
    expect(acl).toContain(TEST_WEBID);
  });

  it("lists nothing for a missing container, refuses a document, and surfaces other failures", async () => {
    const collect = async (writer: SyncPodWriter, slug: string) => {
      const out = [];
      for await (const entry of writer.list(slug)) out.push(entry);
      return out;
    };
    expect(await collect(fixture(() => undefined).writer, "account/items/")).toEqual([]);
    await expect(collect(fixture(() => undefined).writer, "account/items")).rejects.toThrow(
      "Sync listing requires a container.",
    );
    const failing = fixture(() => new Response(null, { status: 500 })).writer;
    await expect(collect(failing, "account/items/")).rejects.toThrow();
  });

  it("flags members the listing types as non-RDF", async () => {
    const container = `${TEST_POD_ROOT}integrations/sync-test/account/items/`;
    const listing = `@prefix ldp: <http://www.w3.org/ns/ldp#>.
<${container}> a ldp:Container; ldp:contains <${container}a.ttl>, <${container}photo.jpg>.
<${container}photo.jpg> a ldp:NonRDFSource.`;
    const { writer } = fixture((url) =>
      url === container
        ? new Response(listing, { headers: { "content-type": "text/turtle", etag: '"l"' } })
        : undefined,
    );
    const entries = [];
    for await (const entry of writer.list("account/items/")) entries.push(entry);
    expect(entries).toEqual([
      { url: `${container}a.ttl`, etag: undefined },
      { url: `${container}photo.jpg`, etag: undefined, nonRdf: true },
    ]);
  });
});

describe("reference sync fixtures", () => {
  it("confines the memory pod to its connector and cleans up only the exact version", async () => {
    const pod = createMemorySyncPod();
    expect(() => pod.name("../outside.ttl")).toThrow("Fixture URL escapes connector.");
    expect(() => pod.name("items/a.ttl#x")).toThrow("Fixture URL escapes connector.");
    await pod.put("items/a.ttl", "A", "2026-02-02T00:00:00Z");
    const url = pod.writer.resolve("items/a.ttl");
    expect(pod.documents.get(url)?.lastModified).toBe("2026-02-02T00:00:00Z");
    const signal = new AbortController().signal;
    expect(await pod.writer.cleanupPrivateWrite?.("items/a.ttl", { etag: '"stale"', signal })).toBe(
      false,
    );
    expect(pod.name("items/a.ttl")).toBe("A");
    const etag = pod.documents.get(url)?.etag as string;
    expect(await pod.writer.cleanupPrivateWrite?.("items/a.ttl", { etag, signal })).toBe(true);
    expect(pod.name("items/a.ttl")).toBeUndefined();
  });

  it("tolerates a replaced writer that stores nothing", async () => {
    const pod = createMemorySyncPod();
    pod.writer.write = async () => ({ etag: '"none"', created: false });
    await expect(pod.put("items/a.ttl", "A")).resolves.toBeUndefined();
    expect(pod.name("items/a.ttl")).toBeUndefined();
  });

  it("models provider create keys, conditional deletes and missing items", async () => {
    const { adapter, platform } = createFakeTwoWayAdapter();
    const api = vi.fn<typeof fetch>();
    await expect(adapter.applyRemote({ name: "new" }, { api })).rejects.toThrow(
      "Missing create key.",
    );
    const created = await adapter.applyRemote({ name: "new" }, { api, idempotencyKey: "key-1" });
    // A later provider-side edit keeps the create key the provider echoed.
    expect(platform.set("edited", created.remoteId).key).toBe("key-1");
    expect(() => platform.remove("unknown")).toThrow("Missing fixture item.");
    await expect(adapter.deleteRemote("unknown", { api, ifMatch: "x" })).resolves.toBeUndefined();
    await expect(
      adapter.deleteRemote(created.remoteId, { api, ifMatch: "stale" }),
    ).rejects.toBeInstanceOf(ResourceWriteError);
    const current = platform.items.get(created.remoteId)?.version as string;
    await adapter.deleteRemote(created.remoteId, { api, ifMatch: current });
    expect(platform.items.get(created.remoteId)?.deleted).toBe(true);
    await expect(
      adapter.deleteRemote(created.remoteId, { api, ifMatch: "x" }),
    ).resolves.toBeUndefined();
    expect(platform.calls.delete).toBe(4);
  });
});
