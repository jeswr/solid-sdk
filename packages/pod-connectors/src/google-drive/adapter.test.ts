// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
import { createHash } from "node:crypto";
import { Container, Resource } from "@solid/object";
import { DataFactory, Store, Writer } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunBudget, type RunLimits } from "../core/budget.js";
import { runImport } from "../core/import-runner.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import { Provenance } from "../core/provenance.js";
import {
  createMemoryPod,
  demoImport,
  fixtureFetch,
  ownerOnlyFixtureChecks,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import type { ConnectorState, FixtureRoute } from "../core/types.js";
import { SCHEMA } from "../core/vocab.js";
import {
  createGoogleDriveAdapter,
  DEFAULT_MAX_BYTES,
  googleDriveAdapter,
  MAX_RETRY_ATTEMPTS,
} from "./adapter.js";
import { DRIVE_API, type DriveFile, FILES, GOOGLE_APPS } from "./fixtures.js";
import { DRIVE_VOCAB, DriveContentRetry, DriveMetadata, DriveRetryEntry } from "./vocab.js";

afterEach(() => vi.restoreAllMocks());

const ROOT = `${TEST_POD_ROOT}integrations/google-drive/`;
const path = (id: string) =>
  `drive/files/${encodeURIComponent(id).replace(/~/g, "%7E").replace(/%/g, "~")}/`;
const metaUrl = (id: string) => `${ROOT}${path(id)}meta.ttl`;
const contentUrl = (file: DriveFile, extension = "", unversionedBody = file.id) =>
  `${ROOT}${path(file.id)}content-${createHash("sha256")
    .update(file.md5Checksum ?? file.modifiedTime ?? unversionedBody)
    .digest("hex")
    .slice(0, 24)}${extension}`;
const mediaUrl = (id: string) => `${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`;
const exportUrl = (id: string, mimeType: string) =>
  `${DRIVE_API}/files/${encodeURIComponent(id)}/export?${new URLSearchParams({ mimeType })}`;
const bytes =
  (value = "data") =>
  () =>
    new Response(value);
const BINARY: DriveFile = FILES[1] as DriveFile;
const DOC: DriveFile = FILES[2] as DriveFile;
const full = (files: unknown = FILES): FixtureRoute[] => [
  { url: `${DRIVE_API}/changes/startPageToken`, json: { startPageToken: "1000" } },
  { url: `${DRIVE_API}/files`, json: { files } },
];
const changes = (json: unknown, status = 200): FixtureRoute => ({
  url: `${DRIVE_API}/changes`,
  json,
  status,
});
type Media = Record<string, () => Response | Promise<Response>>;
const CONTENT: Media = {
  [mediaUrl(BINARY.id)]: bytes(),
  [exportUrl(DOC.id, "application/pdf")]: bytes("%PDF-synthetic"),
  [exportUrl(DOC.id, "text/plain")]: bytes("Synthetic document"),
};

/** fixtureFetch stays JSON-only; just the test's media/export routes serve bytes. */
function fixtureMediaFetch(routes: readonly FixtureRoute[], media: Media): typeof fetch {
  const json = fixtureFetch("google-drive", routes);
  return (async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.searchParams.get("alt") === "media" || url.pathname.endsWith("/export")) {
      const answer = media[url.href];
      if (!answer) throw new Error(`Missing synthetic bytes for ${url.href}`);
      return answer();
    }
    return json(input, init);
  }) as typeof fetch;
}
function setup(maxBytes?: number) {
  const adapter =
    maxBytes === undefined ? googleDriveAdapter : createGoogleDriveAdapter({ maxBytes });
  const pod = createMemoryPod();
  const podWriter = createFetchPodWriter({
    ...ownerOnlyFixtureChecks,
    adapterId: "google-drive",
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: pod.fetch,
  });
  const run = (
    routes: readonly FixtureRoute[],
    opts: {
      media?: Media;
      state?: ConnectorState;
      cursor?: string;
      onState?: (state: ConnectorState) => void;
      limits?: Partial<RunLimits>;
    } = {},
  ) => {
    const api = vi.fn(fixtureMediaFetch(routes, opts.media ?? {}));
    return {
      api,
      result: runImport({
        adapter,
        mode: "live",
        sourceAuth: { fetch: api },
        podWriter,
        state: opts.state,
        cursor: opts.cursor,
        onState: opts.onState,
        limits: opts.limits,
      }),
    };
  };
  const metadata = (id: string) =>
    new DriveMetadata(`${metaUrl(id)}#it`, pod.dataset(metaUrl(id)), DataFactory);
  return { pod, podWriter, run, metadata };
}

async function imported() {
  const ctx = setup();
  const report = await ctx.run(full(), { media: CONTENT }).result;
  return { ...ctx, state: report.state as ConnectorState };
}

describe("Drive full sync", () => {
  it("recognizes legacy copy-state predicates without redownloading and rewrites canonical metadata", async () => {
    const { pod, run, metadata } = setup();
    const initial = await run(full([BINARY]), { media: CONTENT }).result;
    const url = metaUrl(BINARY.id);
    const legacy = (pod.get(url) ?? "").replaceAll(
      "https://jeswr.org/ns/pod-drive#",
      "https://w3id.org/jeswr/pod-drive#",
    );
    expect(legacy).toContain("https://w3id.org/jeswr/pod-drive#md5Checksum");
    expect((await pod.fetch(url, { method: "PUT", body: legacy })).ok).toBe(true);
    const next = run(
      [
        changes({
          changes: [{ fileId: BINARY.id, file: { ...BINARY, name: "Renamed synthetic photo" } }],
          newStartPageToken: "canonical-cursor",
        }),
      ],
      { state: initial.state },
    );
    // No media responses are configured: an unnecessary download would fail this import.
    expect((await next.result).cursor).toBe("canonical-cursor");
    expect(next.api).toHaveBeenCalledTimes(1);
    expect(metadata(BINARY.id).name).toBe("Renamed synthetic photo");
    expect(metadata(BINARY.id).checksum).toBe(BINARY.md5Checksum);
    expect(pod.bytes(contentUrl(BINARY))).toEqual(new TextEncoder().encode("data"));
    expect(pod.get(url)).not.toContain("https://w3id.org/jeswr/");
    expect(pod.get(url)).toContain("https://jeswr.org/ns/pod-drive#md5Checksum");
  });

  it("maps metadata, hierarchy, binaries and exports, registering the drive root once", async () => {
    const { pod, run, metadata } = setup();
    const { api, result } = run(full(), { media: CONTENT });
    const report = await result;
    expect(report.cursor).toBe("1000");
    expect(report.categories).toEqual(["documents"]);
    expect(report.written).toHaveLength(3);
    expect(report.skipped).toBeUndefined();
    expect([...metadata("folder-1").types]).toEqual(["https://schema.org/Collection"]);
    const item = metadata(BINARY.id);
    expect([...item.types]).toEqual(["https://schema.org/DigitalDocument"]);
    expect(item.identifier).toBe(BINARY.id);
    expect(item.name).toBe(BINARY.name);
    expect(item.encodingFormat).toBe("image/png");
    expect(item.contentSize).toBe("4");
    expect(item.checksum).toBe(BINARY.md5Checksum);
    expect(item.sourceUrl).toBe(BINARY.webViewLink);
    expect(item.dateCreated?.toISOString()).toBe("2026-06-11T09:00:00.000Z");
    expect(item.dateModified?.toISOString()).toBe("2026-06-12T09:00:00.000Z");
    expect([...item.parents]).toEqual([`${metaUrl("folder-1")}#it`]);
    expect([...item.encodings]).toEqual([contentUrl(BINARY)]);
    expect(pod.contentType(contentUrl(BINARY))).toBe("image/png");
    expect(new TextDecoder().decode(pod.bytes(contentUrl(BINARY)))).toBe("data");
    expect([...metadata(DOC.id).encodings]).toEqual([
      contentUrl(DOC, ".pdf"),
      contentUrl(DOC, ".txt"),
    ]);
    expect(pod.contentType(contentUrl(DOC, ".pdf"))).toBe("application/pdf");
    expect(pod.contentType(contentUrl(DOC, ".txt"))).toBe("text/plain");
    const index = pod.dataset(report.indexUrl);
    expect(
      index
        .getQuads(null, "http://www.w3.org/ns/solid/terms#instanceContainer", null, null)
        .map((q) => q.object.value),
    ).toEqual([`${ROOT}drive/`]);
    expect(pod.get(metaUrl(BINARY.id))).toContain("http://www.w3.org/ns/prov#wasDerivedFrom");
    const requests = api.mock.calls.map(([input]) => new URL(String(input)));
    expect(requests[0]?.pathname).toBe("/drive/v3/changes/startPageToken");
    expect(Object.fromEntries(requests[1]?.searchParams ?? [])).toMatchObject({
      q: "trashed = false",
      pageSize: "1000",
      spaces: "drive",
    });
    expect(requests[1]?.searchParams.get("fields")).toContain(
      "md5Checksum,modifiedTime,createdTime,ownedByMe,webViewLink,trashed",
    );
    const quads = [...pod.dataset(metaUrl(BINARY.id))].filter(
      (q) => !q.predicate.value.startsWith("http://www.w3.org/ns/prov#"),
    );
    quads.sort((a, b) =>
      `${a.subject.value} ${a.predicate.value} ${a.object.value}`.localeCompare(
        `${b.subject.value} ${b.predicate.value} ${b.object.value}`,
      ),
    );
    await expect(
      `# AUTHORED-BY Codex GPT-6.1-Sol\n${new Writer({ format: "N-Triples" }).quadsToString(quads)}`,
    ).toMatchFileSnapshot("./__snapshots__/mapping.ttl");
  });

  it("provides a JSON-only metadata demo and validates cap options", async () => {
    const { report } = await demoImport(googleDriveAdapter);
    expect(report.written).toHaveLength(3);
    expect(DEFAULT_MAX_BYTES).toBe(25 * 1024 * 1024);
    expect(createGoogleDriveAdapter().oauth?.scopes).toEqual([
      "https://www.googleapis.com/auth/drive.readonly",
    ]);
    for (const maxBytes of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => createGoogleDriveAdapter({ maxBytes })).toThrow("maxBytes");
    expect(createGoogleDriveAdapter({ maxBytes: 0 })).toBeDefined();
  });

  it("paginates, escapes ids, omits unsafe IRIs, and counts only malformed source items", async () => {
    const { run, pod, metadata } = setup();
    const odd: DriveFile = {
      id: "x/<>~#",
      name: "Literal <name>",
      parents: ["a/b", "..", "", null as unknown as string],
      webViewLink: "https://bad.test/> . <s> <p> <o",
      createdTime: "invalid",
      modifiedTime: "invalid",
      size: "invalid",
      ownedByMe: false,
    };
    const { api, result } = run([
      full()[0] as FixtureRoute,
      {
        url: `${DRIVE_API}/files`,
        json: {
          files: [null, {}, { id: ".." }, { id: "." }, { id: "\ud800" }, { id: 8 }, odd],
          nextPageToken: "p/2",
        },
      },
      { url: `${DRIVE_API}/files`, json: { files: [FILES[0]] } },
    ]);
    expect((await result).skipped).toBe(6);
    expect(metadata(odd.id).identifier).toBe(odd.id);
    expect(metadata(odd.id).sourceUrl).toBeUndefined();
    expect(metadata(odd.id).dateCreated).toBeUndefined();
    expect(metadata(odd.id).contentSize).toBeUndefined();
    expect([...metadata(odd.id).parents]).toEqual([`${metaUrl("a/b")}#it`]);
    expect(pod.get(metaUrl(odd.id))).toContain("Literal <name>");
    expect(api.mock.calls.map(([u]) => new URL(String(u)).searchParams.get("pageToken"))).toEqual([
      null,
      null,
      "p/2",
    ]);
  });

  it("reuses unchanged content and replaces changed bytes or changed MIME types", async () => {
    const { pod, run, state, metadata } = await imported();
    const before = pod.urls();
    const rerun = run(full());
    await rerun.result;
    expect(rerun.api.mock.calls).toHaveLength(2);
    expect(pod.urls()).toEqual(before);
    const renamed = { ...BINARY, name: "Renamed", parents: ["folder-2"] };
    await run(
      [changes({ changes: [{ fileId: BINARY.id, file: renamed }], newStartPageToken: "1001" })],
      { state },
    ).result;
    expect(metadata(BINARY.id).name).toBe("Renamed");
    expect([...metadata(BINARY.id).parents]).toEqual([`${metaUrl("folder-2")}#it`]);
    const changed = { ...BINARY, md5Checksum: "new", modifiedTime: "2026-06-13T09:00:00Z" };
    await run(full([changed]), { media: { [mediaUrl(BINARY.id)]: bytes("next") } }).result;
    expect(new TextDecoder().decode(pod.bytes(contentUrl(changed)))).toBe("next");
    expect(pod.bytes(contentUrl(BINARY))).toBeUndefined();
    const rdf = { ...changed, mimeType: "text/turtle; charset=utf-8", md5Checksum: "rdf" };
    await run(full([rdf]), { media: { [mediaUrl(BINARY.id)]: bytes("<x> <y> <z>.") } }).result;
    expect(pod.contentType(contentUrl(rdf))).toBe("application/octet-stream");
  });

  it.each([
    ["binary", BINARY, [""]],
    ["document", DOC, [".pdf", ".txt"]],
  ] as const)("versions unversioned %s copies by downloaded bytes", async (_kind, file, extensions) => {
    const { run, pod, metadata } = setup();
    const bare = { ...file, md5Checksum: undefined, modifiedTime: undefined };
    const media = (first: string, text: string): Media => ({
      [mediaUrl(file.id)]: bytes(first),
      [exportUrl(file.id, "application/pdf")]: bytes(first),
      [exportUrl(file.id, "text/plain")]: bytes(text),
    });
    await run(full([bare]), { media: media("old!", "Old text") }).result;
    expect([...metadata(file.id).encodings]).toEqual(
      extensions.map((extension) => contentUrl(bare, extension, "old!")),
    );
    const next = run(full([bare]), { media: media("next", "Next text") });
    await next.result;
    expect(next.api.mock.calls).toHaveLength(2 + extensions.length);
    expect([...metadata(file.id).encodings]).toEqual(
      extensions.map((extension) => contentUrl(bare, extension, "next")),
    );
    for (const extension of extensions) {
      expect(pod.bytes(contentUrl(bare, extension, "old!"))).toBeUndefined();
      expect(new TextDecoder().decode(pod.bytes(contentUrl(bare, extension, "next")))).toBe(
        extension === ".txt" ? "Next text" : "next",
      );
    }
    // Identical downloads keep the same create-only paths and their linked content.
    await run(full([bare]), { media: media("next", "Next text") }).result;
    expect(new TextDecoder().decode(pod.bytes(contentUrl(bare, extensions[0], "next")))).toBe(
      "next",
    );
  });

  it("downloads again when one source version field changes", async () => {
    const { run } = setup();
    await run(full([BINARY]), { media: CONTENT }).result;
    const changedTime = run(full([{ ...BINARY, modifiedTime: "2026-06-14T00:00:00Z" }]), {
      media: CONTENT,
    });
    await changedTime.result;
    expect(changedTime.api.mock.calls).toHaveLength(3);
  });
});

describe("Drive content policy", () => {
  it.each([
    [{ ownedByMe: false }, "not-owned"],
    [{ ownedByMe: undefined }, "not-owned"],
    [{ size: "5" }, "size-cap-exceeded"],
    [{ size: "9007199254740993" }, "size-cap-exceeded"],
    [{ size: undefined }, "unknown-size"],
    [{ size: "-1" }, "unknown-size"],
    [{ mimeType: undefined }, "missing-mime-type"],
    [{ mimeType: " " }, "missing-mime-type"],
    [{ mimeType: `${GOOGLE_APPS}form` }, "unsupported-google-apps-type"],
  ] as const)("keeps explanatory metadata for %j", async (patch, reason) => {
    const { run, metadata } = setup(4);
    const { result, api } = run(full([{ ...BINARY, ...patch }]));
    expect((await result).skipped).toBeUndefined();
    expect(metadata(BINARY.id).contentSkipped).toBe(reason);
    expect([...metadata(BINARY.id).encodings]).toEqual([]);
    expect(api.mock.calls).toHaveLength(2);
  });

  it("accepts bytes exactly at the cap and zero-length files at zero", async () => {
    const { run, pod } = setup(4);
    await run(full([BINARY]), { media: CONTENT }).result;
    expect(pod.bytes(contentUrl(BINARY))).toHaveLength(4);
    const empty = setup(0);
    await empty.run(full([{ ...BINARY, size: "0" }]), {
      media: { [mediaUrl(BINARY.id)]: bytes("") },
    }).result;
    expect(empty.pod.bytes(contentUrl(BINARY))).toHaveLength(0);
  });

  it("stops and cancels an unadvertised oversized stream without writing bytes", async () => {
    const { run, metadata, pod } = setup(4);
    const cancel = vi.fn();
    const { api, result } = run(full([BINARY]), {
      media: {
        [mediaUrl(BINARY.id)]: () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array([1, 2, 3]));
                controller.enqueue(new Uint8Array([4, 5]));
              },
              cancel,
            }),
          ),
      },
    });
    await result;
    const signal = api.mock.calls[2]?.[1]?.signal as AbortSignal;
    expect(signal.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(metadata(BINARY.id).contentSkipped).toBe("size-cap-exceeded");
    expect(pod.bytes(contentUrl(BINARY))).toBeUndefined();
  });

  it("rejects an oversized advertised body before reading it", async () => {
    const { run, metadata } = setup(4);
    const cancel = vi.fn();
    await run(full([BINARY]), {
      media: {
        [mediaUrl(BINARY.id)]: () =>
          new Response(new ReadableStream({ cancel }), { headers: { "content-length": "5" } }),
      },
    }).result;
    expect(cancel).toHaveBeenCalledOnce();
    expect(metadata(BINARY.id).contentSkipped).toBe("size-cap-exceeded");
  });

  it.each(["spreadsheet", "presentation", "drawing"])("exports %s as PDF only", async (type) => {
    const { run, pod, metadata } = setup();
    const { api, result } = run(full([{ ...DOC, mimeType: `${GOOGLE_APPS}${type}` }]), {
      media: CONTENT,
    });
    await result;
    expect(api.mock.calls).toHaveLength(3);
    expect([...metadata(DOC.id).encodings]).toEqual([contentUrl(DOC, ".pdf")]);
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeUndefined();
  });

  it("removes old copies when ownership, eligibility, or file kind changes", async () => {
    const { run, pod, metadata } = await imported();
    await run(
      full([
        { ...BINARY, ownedByMe: false },
        { ...DOC, mimeType: `${GOOGLE_APPS}folder` },
      ]),
    ).result;
    expect(pod.bytes(contentUrl(BINARY))).toBeUndefined();
    expect(metadata(BINARY.id).contentSkipped).toBe("not-owned");
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeUndefined();
    expect([...metadata(DOC.id).types]).toEqual(["https://schema.org/Collection"]);
  });

  it("switches representations and removes obsolete content files", async () => {
    const { run, pod } = await imported();
    const changed = { ...DOC, mimeType: "text/plain", size: "4", md5Checksum: "changed" };
    await run(full([changed]), {
      media: { [mediaUrl(DOC.id)]: bytes() },
    }).result;
    expect(pod.bytes(contentUrl(changed))).toHaveLength(4);
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeUndefined();
  });

  it.each([
    "application/pdf",
    "text/plain",
  ])("keeps metadata only when %s exceeds Google's export limit", async (type) => {
    const { run, pod, metadata } = setup();
    const media: Media = {
      ...CONTENT,
      [exportUrl(DOC.id, type)]: () =>
        Response.json(
          { error: { errors: [{ reason: "exportSizeLimitExceeded" }] } },
          { status: 403 },
        ),
    };
    const report = await run(full([DOC]), { media }).result;
    expect(report.skipped).toBeUndefined();
    expect(metadata(DOC.id).contentSkipped).toBe("exportSizeLimitExceeded");
    expect([...metadata(DOC.id).encodings]).toEqual([]);
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeUndefined();
  });
});

describe("Drive incremental sync", () => {
  it("follows changes pages, keeps unchanged files, and applies the final change per id", async () => {
    const { run, pod, state, metadata } = await imported();
    const renamed = { ...BINARY, name: "Updated" };
    const { api, result } = run(
      [
        changes({
          changes: [
            { fileId: BINARY.id, removed: true },
            { fileId: DOC.id, file: DOC },
          ],
          nextPageToken: "page-2",
        }),
        changes({ changes: [{ fileId: BINARY.id, file: renamed }], newStartPageToken: "2000" }),
      ],
      { state },
    );
    const report = await result;
    expect(report.cursor).toBe("2000");
    expect(metadata(BINARY.id).name).toBe("Updated");
    expect(pod.get(metaUrl("folder-1"))).toBeDefined();
    expect(
      api.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("pageToken")),
    ).toEqual(["1000", "page-2"]);
    expect(new URL(String(api.mock.calls[0]?.[0])).searchParams.get("fields")).toContain(
      "changes(fileId,removed,file(",
    );
  });

  it("removes metadata and every possible content representation, including repeat deletions", async () => {
    const { run, pod, state } = await imported();
    const routes = [
      changes({
        changes: [
          { fileId: BINARY.id, removed: true },
          { fileId: DOC.id, file: { ...DOC, trashed: true } },
        ],
        newStartPageToken: "2000",
      }),
    ];
    await run(routes, { state }).result;
    await run(routes, { state }).result;
    for (const id of [BINARY.id, DOC.id]) {
      expect(pod.get(metaUrl(id))).toBeUndefined();
      expect(pod.urls().filter((url) => url.startsWith(`${ROOT}${path(id)}content`))).toEqual([]);
    }
  });

  it.each([
    "replay",
    "expired cursor",
  ])("finishes an interrupted deletion after %s", async (recovery) => {
    const { run, pod, podWriter, state, metadata } = await imported();
    const source = new Provenance(
      `${metaUrl(DOC.id)}#it`,
      pod.dataset(metaUrl(DOC.id)),
      DataFactory,
    );
    const derivedFrom = [...source.derivedFrom];
    const remove = podWriter.remove;
    if (!remove) throw new Error("Expected memory Pod delete port");
    const failedCleanup = vi.spyOn(podWriter, "remove").mockImplementation(async (slug, opts) => {
      expect(metadata(DOC.id).contentSkipped).toBe("pending-deletion");
      expect([...metadata(DOC.id).encodings]).toEqual([]);
      if (slug.endsWith(".txt")) throw new Error("Interrupted deletion");
      await remove(slug, opts);
    });
    const routes = [
      changes({ changes: [{ fileId: DOC.id, removed: true }], newStartPageToken: "2000" }),
    ];
    const onState = vi.fn();
    await expect(run(routes, { state, onState }).result).rejects.toThrow("Interrupted deletion");
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeDefined();
    expect(pod.get(metaUrl(DOC.id))).toBeDefined();
    expect(metadata(DOC.id).identifier).toBe(DOC.id);
    expect([
      ...new Provenance(`${metaUrl(DOC.id)}#it`, pod.dataset(metaUrl(DOC.id)), DataFactory)
        .derivedFrom,
    ]).toEqual(derivedFrom);
    expect(failedCleanup.mock.calls.map(([slug]) => slug)).not.toContain(`${path(DOC.id)}meta.ttl`);
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, counts: state.counts, lastOutcome: "error" }),
    );
    failedCleanup.mockRestore();
    const cleanup = vi.spyOn(podWriter, "remove");
    const report = await run(
      recovery === "replay" ? routes : [changes({}, 410), ...full([FILES[0], BINARY])],
      { state },
    ).result;
    expect(report.cursor).toBe(recovery === "replay" ? "2000" : "1000");
    expect(cleanup.mock.calls.map(([slug]) => slug)).toEqual([
      contentUrl(DOC, ".txt").slice(ROOT.length),
      `${path(DOC.id)}meta.ttl`,
    ]);
    expect(pod.get(metaUrl(DOC.id))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeUndefined();
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
  });

  it("preserves content and the checkpoint when the pending-deletion write conflicts", async () => {
    const { run, pod, podWriter, state, metadata } = await imported();
    const write = podWriter.write;
    const newer = pod.dataset(metaUrl(DOC.id));
    new DriveMetadata(`${metaUrl(DOC.id)}#it`, newer, DataFactory).name = "Concurrent metadata";
    const conflict = vi.spyOn(podWriter, "write").mockImplementation(async (doc, conditions) => {
      if (doc.slug === `${path(DOC.id)}meta.ttl`) {
        expect(conditions).toEqual({ ifMatch: expect.any(String) });
        await write({ ...doc, dataset: newer });
      }
      return write(doc, conditions);
    });
    const remove = vi.spyOn(podWriter, "remove");
    const onState = vi.fn();
    await expect(
      run([changes({ changes: [{ fileId: DOC.id, removed: true }], newStartPageToken: "2000" })], {
        state,
        onState,
      }).result,
    ).rejects.toMatchObject({ status: 412 });
    expect(conflict).toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(metadata(DOC.id).name).toBe("Concurrent metadata");
    expect(metadata(DOC.id).contentSkipped).toBeUndefined();
    for (const url of metadata(DOC.id).encodings) expect(pod.bytes(url)).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, counts: state.counts, lastOutcome: "error" }),
    );
  });

  it("uses the pending-deletion ETag for the final metadata removal", async () => {
    const { run, podWriter, state } = await imported();
    const before = await podWriter.read(`${path(DOC.id)}meta.ttl`);
    let pendingEtag: string | null | undefined;
    const write = podWriter.write;
    vi.spyOn(podWriter, "write").mockImplementation(async (doc, conditions) => {
      const result = await write(doc, conditions);
      if (doc.slug === `${path(DOC.id)}meta.ttl`)
        pendingEtag = (await podWriter.read(doc.slug))?.etag;
      return result;
    });
    const remove = vi.spyOn(podWriter, "remove");
    await run(
      [changes({ changes: [{ fileId: DOC.id, removed: true }], newStartPageToken: "2000" })],
      { state },
    ).result;
    expect(pendingEtag).toEqual(expect.any(String));
    expect(pendingEtag).not.toBe(before?.etag);
    // Private imports pass the session's mutation guard as a third argument.
    expect(remove).toHaveBeenLastCalledWith(
      `${path(DOC.id)}meta.ttl`,
      { ifMatch: pendingEtag },
      expect.any(Function),
    );
  });

  it("restores every export when a same-version file returns after interrupted deletion", async () => {
    const { run, pod, podWriter, state, metadata } = await imported();
    const remove = podWriter.remove;
    if (!remove) throw new Error("Expected memory Pod delete port");
    const failedCleanup = vi.spyOn(podWriter, "remove").mockImplementation(async (slug, opts) => {
      if (slug.endsWith(".txt")) throw new Error("Interrupted deletion");
      await remove(slug, opts);
    });
    const onState = vi.fn();
    await expect(
      run([changes({ changes: [{ fileId: DOC.id, removed: true }], newStartPageToken: "2000" })], {
        state,
        onState,
      }).result,
    ).rejects.toThrow("Interrupted deletion");
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, counts: state.counts, lastOutcome: "error" }),
    );
    failedCleanup.mockRestore();

    // Replay coalesces the removal and return into a same-version store.
    const routes = [
      changes({ changes: [{ fileId: DOC.id, removed: true }], nextPageToken: "return" }),
      changes({ changes: [{ fileId: DOC.id, file: DOC }], newStartPageToken: "3000" }),
    ];
    const retry = run(routes, { state, media: CONTENT });
    const report = await retry.result;
    expect(report.cursor).toBe("3000");
    expect(retry.api.mock.calls.map(([url]) => String(url)).slice(2)).toEqual([
      exportUrl(DOC.id, "application/pdf"),
      exportUrl(DOC.id, "text/plain"),
    ]);
    expect(metadata(DOC.id).contentSkipped).toBeUndefined();
    expect([...metadata(DOC.id).encodings]).toEqual([
      contentUrl(DOC, ".pdf"),
      contentUrl(DOC, ".txt"),
    ]);
    expect(new TextDecoder().decode(pod.bytes(contentUrl(DOC, ".pdf")))).toBe("%PDF-synthetic");
    expect(new TextDecoder().decode(pod.bytes(contentUrl(DOC, ".txt")))).toBe("Synthetic document");
    const unchanged = run(routes, { state: report.state });
    await unchanged.result;
    expect(unchanged.api).toHaveBeenCalledTimes(2);
    for (const url of metadata(DOC.id).encodings) expect(pod.bytes(url)).toBeDefined();
  });

  it.each([
    "pending-deletion",
    "missing-encodings",
  ])("downloads expected content again for %s metadata", async (copyState) => {
    const { run, pod, podWriter, metadata } = await imported();
    const slug = `${path(DOC.id)}meta.ttl`;
    const dataset = pod.dataset(metaUrl(DOC.id));
    const item = new DriveMetadata(`${metaUrl(DOC.id)}#it`, dataset, DataFactory);
    if (copyState === "pending-deletion") item.contentSkipped = "pending-deletion";
    else item.encodings.clear();
    await podWriter.write({
      slug,
      category: "documents",
      forClass: "https://schema.org/DigitalDocument",
      dataset,
    });
    const retry = run(full([DOC]), { media: CONTENT });
    await retry.result;
    expect(retry.api).toHaveBeenCalledTimes(4);
    expect(metadata(DOC.id).contentSkipped).toBeUndefined();
    expect([...metadata(DOC.id).encodings]).toEqual([
      contentUrl(DOC, ".pdf"),
      contentUrl(DOC, ".txt"),
    ]);
    for (const url of metadata(DOC.id).encodings) expect(pod.bytes(url)).toBeDefined();
  });

  it("counts malformed changes and allows empty incremental pages", async () => {
    const { run } = setup();
    const report = await run(
      [
        changes({
          changes: [
            null,
            {},
            { fileId: ".." },
            { fileId: "x", file: { id: "other" } },
            { fileId: "missing" },
          ],
          nextPageToken: "2",
        }),
        changes({ changes: [], newStartPageToken: "3" }),
      ],
      { cursor: "1" },
    ).result;
    expect(report.skipped).toBe(5);
    expect(report.cursor).toBe("3");
  });

  it.each([
    404, 410,
  ])("does one full resync after HTTP %i, discarding partially fetched changes", async (status) => {
    const { run, pod, state } = await imported();
    const { api, result } = run(
      [
        changes({ changes: [{ fileId: "folder-1", removed: true }], nextPageToken: "next" }),
        changes({}, status),
        ...full(),
      ],
      { state },
    );
    expect((await result).cursor).toBe("1000");
    expect(pod.get(metaUrl("folder-1"))).toBeDefined();
    expect(
      api.mock.calls.filter(([u]) => String(u).includes("/changes/startPageToken")),
    ).toHaveLength(1);
  });

  it("treats trashed full-list entries as deletions", async () => {
    const { run, pod } = await imported();
    await run(full([{ ...BINARY, trashed: true }])).result;
    expect(pod.get(metaUrl(BINARY.id))).toBeUndefined();
  });

  it.each([401, 403, 429, 500])("preserves the host checkpoint on HTTP %i", async (status) => {
    const { run, state } = await imported();
    const onState = vi.fn();
    await expect(run([changes({}, status)], { state, onState }).result).rejects.toMatchObject({
      status,
    });
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, lastOutcome: "error", counts: state.counts }),
    );
  });

  it.each([
    ["15", 15],
    ["invalid", undefined],
    ["0", undefined],
    [undefined, undefined],
  ])("preserves rate-limit error mapping for Retry-After %s", async (retryAfter, seconds) => {
    const { podWriter } = setup();
    const api = vi.fn(
      async () =>
        new Response(null, {
          status: 429,
          headers: retryAfter === undefined ? {} : { "retry-after": retryAfter },
        }),
    );
    await expect(
      runImport({
        adapter: googleDriveAdapter,
        mode: "live",
        podWriter,
        sourceAuth: { fetch: api },
        cursor: "old",
      }),
    ).rejects.toMatchObject({
      name: "RateLimitedError",
      adapterId: "google-drive",
      status: 429,
      retryAfterSeconds: seconds,
    });
    expect(api).toHaveBeenCalledOnce();
  });

  it("does not interpret a failed media request as an expired changes token", async () => {
    const { run } = setup();
    await expect(
      run([changes({ changes: [{ fileId: BINARY.id, file: BINARY }], newStartPageToken: "2" })], {
        cursor: "1",
        media: { [mediaUrl(BINARY.id)]: () => new Response(null, { status: 404 }) },
      }).result,
    ).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    null,
    {},
    { startPageToken: "" },
  ])("refuses a missing initial checkpoint: %j", async (json) => {
    const { run } = setup();
    await expect(
      run([{ url: `${DRIVE_API}/changes/startPageToken`, json }]).result,
    ).rejects.toThrow("start page token");
  });
  it.each([
    { changes: [] },
    { changes: [], newStartPageToken: 7 },
  ])("refuses a missing changes checkpoint: %j", async (json) => {
    const { run } = setup();
    await expect(run([changes(json)], { cursor: "1" }).result).rejects.toThrow(
      /new start page token|newStartPageToken/,
    );
  });
  it("rejects repeated list and changes page tokens", async () => {
    const { run } = setup();
    await expect(
      run([
        full()[0] as FixtureRoute,
        { url: `${DRIVE_API}/files`, json: { files: [], nextPageToken: "same" } },
      ]).result,
    ).rejects.toThrow("repeated a page token");
    await expect(
      run([changes({ changes: [], nextPageToken: "same" })], { cursor: "same" }).result,
    ).rejects.toThrow("repeated a page token");
  });
  it("surfaces full-resync failures without trying another resync", async () => {
    const { run } = setup();
    const { result, api } = run(
      [changes({}, 410), { url: `${DRIVE_API}/changes/startPageToken`, json: {}, status: 410 }],
      { cursor: "1" },
    );
    await expect(result).rejects.toMatchObject({ status: 410 });
    expect(api.mock.calls).toHaveLength(2);
  });
});

describe("Drive full-snapshot reconciliation", () => {
  it("prunes files absent after an expired cursor and resets discarded skip counts", async () => {
    const { run, pod, state } = await imported();
    const report = await run(
      [
        changes({ changes: [null], nextPageToken: "expired" }),
        changes({}, 410),
        ...full([FILES[0]]),
      ],
      { state },
    ).result;
    expect(report.skipped).toBeUndefined();
    expect(pod.get(metaUrl(BINARY.id))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
    expect(pod.get(metaUrl("folder-1"))).toBeDefined();
  });

  it("keeps existing files when a full snapshot contains malformed items", async () => {
    const { run, pod } = await imported();
    const report = await run(full([null])).result;
    expect(report.skipped).toBe(1);
    expect(pod.get(metaUrl(BINARY.id))).toBeDefined();
    await expect(run(full("invalid")).result).rejects.toThrow("invalid files page");
    expect(pod.get(metaUrl(BINARY.id))).toBeDefined();
  });

  it("ignores foreign, nested and orphan listing entries instead of following them", async () => {
    const { run, podWriter } = setup();
    const base = `${ROOT}drive/files/`;
    const dataset = new Store();
    const container = new Container(base, dataset, DataFactory);
    for (const url of [
      "https://outside.test/private/",
      `${base}deep/path/`,
      `${base}orphan/`,
      `${base}../`,
      `${base}bad~zz/`,
      `${base}raw%2Fid/`,
    ])
      container.contains.add(new Resource(url, dataset, DataFactory));
    const originalRead = podWriter.read;
    const read = vi
      .spyOn(podWriter, "read")
      .mockImplementation(async (slug) =>
        slug === "drive/files/" ? { dataset, etag: '"v1"' } : originalRead(slug),
      );
    await run(full([])).result;
    expect(read.mock.calls.map(([slug]) => slug)).toContain("drive/files/orphan/meta.ttl");
    expect(read.mock.calls.map(([slug]) => slug)).not.toContain("drive/files/deep/path/meta.ttl");
    expect(read.mock.calls.some(([slug]) => slug.includes("outside.test"))).toBe(false);
  });

  it("ignores a canonical local path whose metadata has a different source id", async () => {
    const { run, pod, podWriter } = setup();
    const slug = `${path("mismatch")}meta.ttl`;
    const dataset = new Store();
    const item = new DriveMetadata(`${ROOT}${slug}#it`, dataset, DataFactory);
    item.identifier = "other";
    await podWriter.write({
      slug,
      dataset,
      category: "documents",
      forClass: "https://schema.org/DigitalDocument",
    });
    await run(full([])).result;
    expect(pod.get(`${ROOT}${slug}`)).toBeDefined();
  });

  it("does not prune existing files if a later full-list page fails", async () => {
    const { run, pod } = await imported();
    await expect(
      run([
        full()[0] as FixtureRoute,
        { url: `${DRIVE_API}/files`, json: { files: [], nextPageToken: "2" } },
        { url: `${DRIVE_API}/files`, json: {}, status: 500 },
      ]).result,
    ).rejects.toMatchObject({ status: 500 });
    expect(pod.get(metaUrl(BINARY.id))).toBeDefined();
  });
});

describe("Drive malformed snapshots", () => {
  const invalid = [null, [], "invalid", 7, false, {}, { error: "unexpected" }];
  const invalidTokens = [null, 7, false, {}, [], ""];
  const filePages = [
    ...invalid,
    ...[null, {}, "invalid", 7, false].map((files) => ({ files })),
    ...invalidTokens.map((nextPageToken) => ({ files: [], nextPageToken })),
  ];
  const changePages = [
    ...invalid,
    ...[undefined, null, {}, "invalid", 7, false].map((changes) => ({
      changes,
      newStartPageToken: "2000",
    })),
    ...invalidTokens.map((nextPageToken) => ({
      changes: [],
      nextPageToken,
      newStartPageToken: "2000",
    })),
    ...invalidTokens.map((newStartPageToken) => ({ changes: [], newStartPageToken })),
    { changes: [], nextPageToken: "next", newStartPageToken: "2000" },
  ];

  it.each(filePages)("rejects a malformed full-list page without pruning: %j", async (json) => {
    const { run, pod, state, podWriter } = await imported();
    const before = pod.urls();
    const remove = vi.spyOn(podWriter, "remove");
    const read = vi.spyOn(podWriter, "read");
    const onState = vi.fn();
    await expect(
      run(
        [
          changes({}, 410),
          full()[0] as FixtureRoute,
          { url: `${DRIVE_API}/files`, json: { files: [], nextPageToken: "next" } },
          { url: `${DRIVE_API}/files`, json },
        ],
        { state, onState },
      ).result,
    ).rejects.toThrow(/invalid/);
    expect(remove).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([slug]) => slug)).not.toContain("drive/files/");
    expect(pod.urls()).toEqual(before);
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, counts: state.counts, lastOutcome: "error" }),
    );
  });

  it.each(
    changePages,
  )("rejects a malformed changes page before applying mutations: %j", async (json) => {
    const { run, pod, state, podWriter } = await imported();
    const remove = vi.spyOn(podWriter, "remove");
    const onState = vi.fn();
    await expect(
      run(
        [
          changes({ changes: [{ fileId: BINARY.id, removed: true }], nextPageToken: "next" }),
          changes(json),
        ],
        { state, onState },
      ).result,
    ).rejects.toThrow(/invalid|conflicting/);
    expect(remove).not.toHaveBeenCalled();
    expect(pod.get(metaUrl(BINARY.id))).toBeDefined();
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, lastOutcome: "error" }),
    );
  });

  it("counts every source request and page item on one budget, including a full fallback", async () => {
    const requests = vi.spyOn(RunBudget.prototype, "request");
    const items = vi.spyOn(RunBudget.prototype, "items");
    const bytes = vi.spyOn(RunBudget.prototype, "bytes");
    const { run } = setup();
    await run(
      [changes({ changes: [null], nextPageToken: "expired" }), changes({}, 410), ...full()],
      { cursor: "old", media: CONTENT },
    ).result;
    expect(requests).toHaveBeenCalledTimes(7);
    expect(items.mock.calls).toEqual([[1], [FILES.length]]);
    expect(bytes).toHaveBeenCalledTimes(3);
    expect(
      new Set([...requests.mock.contexts, ...items.mock.contexts, ...bytes.mock.contexts]).size,
    ).toBe(1);
  });

  it.each([
    "full",
    "changes",
    "expired cursor",
  ])("bounds cumulative JSON bytes during %s before applying any snapshot mutations", async (mode) => {
    const { run, pod, podWriter, state } = await imported();
    const first = { ...BINARY, name: "x".repeat(2000) };
    const second = { ...DOC, name: "y".repeat(2000) };
    const fullPages: FixtureRoute[] = [
      full()[0] as FixtureRoute,
      { url: `${DRIVE_API}/files`, json: { files: [first], nextPageToken: "next" } },
      { url: `${DRIVE_API}/files`, json: { files: [second] } },
    ];
    const changePages = [
      changes({ changes: [{ fileId: first.id, file: first }], nextPageToken: "next" }),
      changes({ changes: [{ fileId: second.id, file: second }], newStartPageToken: "2000" }),
    ];
    const routes =
      mode === "full"
        ? fullPages
        : mode === "changes"
          ? changePages
          : [changePages[0] as FixtureRoute, changes({}, 410), ...fullPages];
    // Every page fits independently; together the retained records exceed this limit.
    const jsonBytes = (route: FixtureRoute) =>
      new TextEncoder().encode(JSON.stringify(route.json)).byteLength;
    const maxBytes =
      mode === "expired cursor"
        ? jsonBytes(changePages[0] as FixtureRoute) + jsonBytes(fullPages[0] as FixtureRoute)
        : Math.max(...routes.map(jsonBytes)) +
          (mode === "full" ? jsonBytes(fullPages[0] as FixtureRoute) : 0);
    const before = pod.get(metaUrl(BINARY.id));
    const remove = vi.spyOn(podWriter, "remove");
    const read = vi.spyOn(podWriter, "read");
    const write = vi.spyOn(podWriter, "write");
    const binary = vi.spyOn(podWriter, "writeBinary");
    const onState = vi.fn();
    const { api, result } = run(routes, {
      state,
      cursor: mode === "full" ? "" : state.cursor,
      onState,
      limits: { maxBytes },
    });
    await expect(result).rejects.toThrow("data budget");
    expect(api.mock.calls).toHaveLength(mode === "full" ? 3 : mode === "changes" ? 2 : 4);
    expect(remove).not.toHaveBeenCalled();
    expect(binary).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([slug]) => slug)).not.toContain("drive/files/");
    expect(write.mock.calls.map(([doc]) => doc.slug)).toEqual(["_provenance.ttl"]);
    expect(pod.get(metaUrl(BINARY.id))).toBe(before);
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({
        cursor: state.cursor,
        counts: state.counts,
        lastOutcome: "error",
      }),
    );
  });
});

describe("Drive staged representations", () => {
  it.each([
    "success",
    "failure",
  ])("refuses overlapping imports without touching the pod and releases the claim after %s", async (outcome) => {
    const { podWriter, pod, run } = setup();
    const first = { ...BINARY, md5Checksum: "first" };
    const committing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const write = podWriter.write;
    let suspend = true;
    vi.spyOn(podWriter, "write").mockImplementation(async (doc, conditions) => {
      if (doc.slug === `${path(BINARY.id)}meta.ttl` && suspend) {
        suspend = false;
        committing.resolve();
        await resume.promise;
        if (outcome === "failure") throw new Error("Interrupted metadata write");
      }
      return write(doc, conditions);
    });
    const firstResult = run(full([first]), { media: CONTENT }).result;
    const finished =
      outcome === "failure"
        ? expect(firstResult).rejects.toThrow("Interrupted metadata write")
        : expect(firstResult).resolves.toMatchObject({ cursor: "1000" });
    await committing.promise;
    try {
      const snapshot = () => pod.urls().map((url) => [url, pod.get(url), pod.bytes(url)]);
      const before = snapshot();
      const puts = pod.putCount;
      const podFetch = vi.fn(pod.fetch);
      // A distinct writer must still share the claim for this connector container.
      const otherWriter = createFetchPodWriter({
        ...ownerOnlyFixtureChecks,
        adapterId: "google-drive",
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: podFetch,
      });
      const api = vi.fn(fixtureMediaFetch(full([BINARY]), CONTENT));
      await expect(
        runImport({
          adapter: googleDriveAdapter,
          mode: "live",
          sourceAuth: { fetch: api },
          podWriter: otherWriter,
        }),
      ).rejects.toThrow("An import for this connector is already running.");
      expect(api).not.toHaveBeenCalled();
      expect(podFetch).not.toHaveBeenCalled();
      expect(snapshot()).toEqual(before);
      expect(pod.putCount).toBe(puts);
    } finally {
      resume.resolve();
      await finished;
    }
    expect((await run(full([first]), { media: CONTENT }).result).cursor).toBe("1000");
  });

  it.each([
    false,
    true,
  ])("preserves the winner when an older import commits last (same version: %s)", async (sameVersion) => {
    const { pod, podWriter, run, metadata, state } = await imported();
    const older = { ...BINARY, md5Checksum: "older", modifiedTime: "2026-07-01T00:00:00Z" };
    const newer = {
      ...older,
      name: "Newer metadata",
      md5Checksum: sameVersion ? older.md5Checksum : "newer",
      modifiedTime: sameVersion ? older.modifiedTime : "2026-07-02T00:00:00Z",
    };
    const downloading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const oldRun = run(
      [changes({ changes: [{ fileId: BINARY.id, file: older }], newStartPageToken: "old" })],
      {
        state,
        media: {
          [mediaUrl(BINARY.id)]: async () => {
            downloading.resolve();
            await resume.promise;
            return new Response("old!");
          },
        },
      },
    );
    const failed = expect(oldRun.result).rejects.toMatchObject({ status: 412 });
    await downloading.promise;
    const write = vi.spyOn(podWriter, "write");
    const read = vi.spyOn(podWriter, "read");
    const newRoutes = [
      changes({ changes: [{ fileId: BINARY.id, file: newer }], newStartPageToken: "new" }),
    ];
    let winningMetadata: string | undefined;
    let etag: string | undefined;
    try {
      // Another process writes directly, outside this process's import-session claim.
      const writer = createFetchPodWriter({
        ...ownerOnlyFixtureChecks,
        adapterId: "google-drive",
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: pod.fetch,
      });
      const slug = `${path(BINARY.id)}meta.ttl`;
      const existing = await writer.read(slug);
      if (!existing?.etag || !writer.writeBinary) throw new Error("Expected memory Pod ports");
      etag = existing.etag;
      const dataset = new Store([...existing.dataset]);
      const item = new DriveMetadata(`${metaUrl(BINARY.id)}#it`, dataset, DataFactory);
      item.name = newer.name;
      item.checksum = newer.md5Checksum;
      item.dateModified = new Date(newer.modifiedTime);
      item.encodings.clear();
      item.encodings.add(contentUrl(newer));
      await writer.writeBinary({
        slug: contentUrl(newer).slice(ROOT.length),
        contentType: "image/png",
        body: new TextEncoder().encode("new!"),
        mode: "create",
      });
      await writer.write(
        {
          slug,
          category: "documents",
          forClass: "https://schema.org/DigitalDocument",
          dataset,
        },
        { ifMatch: etag },
      );
      winningMetadata = pod.get(metaUrl(BINARY.id));
    } finally {
      resume.resolve();
      await failed;
    }
    expect(read.mock.calls.map(([slug]) => slug)).toContain(`${path(BINARY.id)}meta.ttl`);
    const commits = write.mock.calls.filter(([doc]) => doc.slug === `${path(BINARY.id)}meta.ttl`);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.[1]).toEqual({ ifMatch: etag });
    expect(pod.get(metaUrl(BINARY.id))).toBe(winningMetadata);
    expect(metadata(BINARY.id).name).toBe("Newer metadata");
    expect([...metadata(BINARY.id).encodings]).toEqual([contentUrl(newer)]);
    expect(new TextDecoder().decode(pod.bytes(contentUrl(newer)))).toBe("new!");
    if (!sameVersion) expect(pod.bytes(contentUrl(older))).toBeUndefined();
    // The unchanged retry must still find the winning bytes, without another media request.
    expect((await run(newRoutes, { state }).result).cursor).toBe("new");
    expect(new TextDecoder().decode(pod.bytes(contentUrl(newer)))).toBe("new!");
  });

  it("does not stage a PDF when the later text download fails", async () => {
    const { pod, run } = setup();
    await expect(
      run(full([DOC]), {
        media: {
          ...CONTENT,
          [exportUrl(DOC.id, "text/plain")]: () => new Response(null, { status: 500 }),
        },
      }).result,
    ).rejects.toMatchObject({ status: 500 });
    expect(pod.get(metaUrl(DOC.id))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeUndefined();
  });

  it.each([
    "ownership",
    "eligibility",
    "folder",
  ])("cleans abandoned exports on a metadata-only %s retry", async (policy) => {
    const { pod, podWriter, run, metadata } = setup();
    const writeBinary = podWriter.writeBinary;
    const remove = podWriter.remove;
    if (!writeBinary || !remove) throw new Error("Expected memory Pod binary and delete ports");
    const failedWrite = vi.spyOn(podWriter, "writeBinary").mockImplementation(async (doc) => {
      if (doc.slug.endsWith(".txt")) throw new Error("Interrupted export");
      return writeBinary(doc);
    });
    // Simulate a connection outage that also prevents best-effort rollback.
    const failedCleanup = vi.spyOn(podWriter, "remove").mockRejectedValue(new Error("Offline"));
    await expect(run(full([DOC]), { media: CONTENT }).result).rejects.toThrow("Interrupted export");
    expect(pod.get(metaUrl(DOC.id))).toBeUndefined();
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeDefined();
    failedWrite.mockRestore();
    failedCleanup.mockRestore();
    // Include a legacy orphan from before versioned paths were introduced.
    await writeBinary({
      slug: `${path(DOC.id)}content.pdf`,
      contentType: "application/pdf",
      body: new Uint8Array([1]),
    });
    const retry = {
      ...DOC,
      ...(policy === "ownership"
        ? { ownedByMe: false }
        : {
            mimeType: `${GOOGLE_APPS}${policy === "folder" ? "folder" : "form"}`,
          }),
    };
    await run(full([retry])).result;
    expect(metadata(DOC.id).identifier).toBe(DOC.id);
    expect([...metadata(DOC.id).encodings]).toEqual([]);
    expect(pod.urls().filter((url) => url.startsWith(`${ROOT}${path(DOC.id)}content`))).toEqual([]);
  });

  it("rolls back partial writes and preserves previously committed representations", async () => {
    const { pod, podWriter, run, metadata } = await imported();
    const newer = { ...DOC, modifiedTime: "2026-07-02T00:00:00Z" };
    const writeBinary = podWriter.writeBinary;
    if (!writeBinary) throw new Error("Expected memory Pod binary port");
    vi.spyOn(podWriter, "writeBinary").mockImplementation(async (doc) => {
      const result = await writeBinary(doc);
      if (doc.slug.endsWith(".txt")) throw new Error("Lost PUT response");
      return result;
    });
    await expect(run(full([newer]), { media: CONTENT }).result).rejects.toThrow(
      "Lost PUT response",
    );
    expect([...metadata(DOC.id).encodings]).toEqual([
      contentUrl(DOC, ".pdf"),
      contentUrl(DOC, ".txt"),
    ]);
    expect(pod.bytes(contentUrl(DOC, ".pdf"))).toBeDefined();
    expect(pod.bytes(contentUrl(DOC, ".txt"))).toBeDefined();
    expect(pod.bytes(contentUrl(newer, ".pdf"))).toBeUndefined();
    expect(pod.bytes(contentUrl(newer, ".txt"))).toBeUndefined();
  });

  it("keeps committed content when a metadata-only write fails", async () => {
    const { pod, podWriter, run, metadata } = await imported();
    const write = podWriter.write;
    vi.spyOn(podWriter, "write").mockImplementation(async (doc, conditions) => {
      if (doc.slug === `${path(BINARY.id)}meta.ttl`) throw new Error("Metadata failure");
      return write(doc, conditions);
    });
    const remove = vi.spyOn(podWriter, "remove");
    await expect(run(full([{ ...BINARY, ownedByMe: false }])).result).rejects.toThrow(
      "Metadata failure",
    );
    expect(remove).not.toHaveBeenCalled();
    expect(metadata(BINARY.id).contentSkipped).toBeUndefined();
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
  });

  it("retries orphan cleanup even if the previous metadata commit already succeeded", async () => {
    const { pod, podWriter, run, metadata, state } = await imported();
    const next = { ...BINARY, md5Checksum: "next" };
    const remove = vi.spyOn(podWriter, "remove").mockRejectedValue(new Error("Cleanup failure"));
    const onState = vi.fn();
    const routes = [
      changes({ changes: [{ fileId: BINARY.id, file: next }], newStartPageToken: "2000" }),
    ];
    await expect(run(routes, { state, media: CONTENT, onState }).result).rejects.toThrow(
      "Cleanup failure",
    );
    expect(metadata(BINARY.id).checksum).toBe("next");
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
    expect(pod.bytes(contentUrl(next))).toBeDefined();
    expect(onState).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: state.cursor, lastOutcome: "error" }),
    );
    remove.mockRestore();
    const retry = run(routes, { state });
    expect((await retry.result).cursor).toBe("2000");
    expect(retry.api).toHaveBeenCalledOnce();
    expect(pod.bytes(contentUrl(BINARY))).toBeUndefined();
    expect(pod.bytes(contentUrl(next))).toBeDefined();
  });

  it("only cleans canonical representation children of the file's own container", async () => {
    const { podWriter, run } = setup();
    const base = `${ROOT}${path(BINARY.id)}`;
    const listing = new Store();
    const container = new Container(base, listing, DataFactory);
    const valid = ["content", "content.pdf", "content.txt", `content-${"a".repeat(24)}.pdf`];
    const foreign = [
      "https://outside.test/content.pdf",
      `${base}../content.pdf`,
      `${base}nested/content.pdf`,
      `${base}content.pdf#fragment`,
      `${base}content.pdf?query`,
      `${base}content.pdf\n`,
      `${base}content-%61.pdf`,
      `${base}meta.ttl`,
      `${base}notes.txt`,
      `${base}content-invalid.pdf`,
    ];
    for (const url of [...valid.map((name) => `${base}${name}`), ...foreign])
      container.contains.add(new Resource(url, listing, DataFactory));
    const read = podWriter.read;
    vi.spyOn(podWriter, "read").mockImplementation(async (slug) =>
      slug === path(BINARY.id) ? { dataset: listing, etag: '"listing"' } : read(slug),
    );
    const remove = vi.spyOn(podWriter, "remove");
    await run(full([{ ...BINARY, ownedByMe: false }])).result;
    expect(remove.mock.calls.map(([slug]) => slug)).toEqual(
      valid.map((name) => `${path(BINARY.id)}${name}`),
    );
  });
});

describe("Drive capped convergence", () => {
  it("keeps per-file copies outside the JSON run byte cap and converges across request-capped runs", async () => {
    const { run, pod, metadata } = setup(20_000);
    const files = Array.from({ length: 3 }, (_, i) => ({
      ...BINARY,
      id: `large-${i}`,
      size: "10000",
    }));
    const media = Object.fromEntries(
      files.map((file) => [mediaUrl(file.id), bytes("x".repeat(10_000))]),
    );
    let saved = 0;
    let complete = false;
    for (let i = 0; i < 3; i++) {
      try {
        await run(full(files), { media, limits: { maxRequests: 3, maxBytes: 3000 } }).result;
        complete = true;
      } catch (error) {
        expect(error).toMatchObject({ name: "RunBudgetExceededError", resource: "requests" });
      }
      const current = files.filter((file) => pod.bytes(contentUrl(file))).length;
      expect(current).toBeGreaterThan(saved);
      saved = current;
      if (complete) break;
    }
    expect(complete).toBe(true);
    for (const file of files) expect(metadata(file.id).contentSkipped).toBeUndefined();
  });
});

it("records a timed-out file as metadata and completes the remaining Drive scan", async () => {
  vi.useFakeTimers();
  try {
    const { run, metadata } = setup();
    const { api, result } = run(full([BINARY, DOC]), {
      media: { ...CONTENT, [mediaUrl(BINARY.id)]: () => new Promise<Response>(() => {}) },
    });
    const outcome = result.then(
      (report) => ({ report }),
      (error: unknown) => ({ error }),
    );
    await vi.waitFor(() =>
      expect(api.mock.calls.some(([input]) => String(input) === mediaUrl(BINARY.id))).toBe(true),
    );
    await vi.advanceTimersByTimeAsync(60_001);
    expect(await outcome).toMatchObject({ report: { cursor: "1000" } });
    expect(metadata(BINARY.id).contentSkipped).toBe("timeout");
    expect(metadata(DOC.id).encodings.size).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it("retries a timed-out file on the next incremental run although the change list omits it", async () => {
  vi.useFakeTimers();
  try {
    const { run, metadata, pod } = setup();
    const retryUrl = `${ROOT}drive/_content-retry.ttl`;
    const first = run(full([BINARY, DOC]), {
      media: { ...CONTENT, [mediaUrl(BINARY.id)]: () => new Promise<Response>(() => {}) },
    });
    const outcome = first.result.then(
      (report) => ({ report }),
      (error: unknown) => ({ error }),
    );
    await vi.waitFor(() =>
      expect(first.api.mock.calls.some(([input]) => String(input) === mediaUrl(BINARY.id))).toBe(
        true,
      ),
    );
    await vi.advanceTimersByTimeAsync(60_001);
    const { report } = (await outcome) as { report: { state: ConnectorState } };
    expect(metadata(BINARY.id).contentSkipped).toBe("timeout");
    expect(pod.get(retryUrl)).toBeDefined();
    vi.useRealTimers();
    // Nothing changed at the source: the change list is empty, yet the file is re-read.
    const fileUrl = `${DRIVE_API}/files/${encodeURIComponent(BINARY.id)}`;
    const second = run(
      [changes({ changes: [], newStartPageToken: "1001" }), { url: fileUrl, json: BINARY }],
      {
        media: CONTENT,
        state: report.state,
      },
    );
    expect((await second.result).cursor).toBe("1001");
    expect(second.api.mock.calls.some(([input]) => String(input).startsWith(`${fileUrl}?`))).toBe(
      true,
    );
    expect(metadata(BINARY.id).contentSkipped).toBeUndefined();
    expect(pod.bytes(contentUrl(BINARY))).toBeDefined();
    expect(pod.get(retryUrl)).toBeUndefined();
    // Once retried, later runs no longer re-read the file.
    const third = run([changes({ changes: [], newStartPageToken: "1002" })], {
      state: (await second.result).state,
    });
    await third.result;
    expect(third.api.mock.calls.some(([input]) => String(input).startsWith(`${fileUrl}?`))).toBe(
      false,
    );
  } finally {
    vi.useRealTimers();
  }
});

it("drops a retried file that has since disappeared and keeps one that times out again", async () => {
  vi.useFakeTimers();
  try {
    const { run, pod } = setup();
    const retryUrl = `${ROOT}drive/_content-retry.ttl`;
    const stalled = { ...CONTENT, [mediaUrl(BINARY.id)]: () => new Promise<Response>(() => {}) };
    const timedRun = async (routes: FixtureRoute[], state?: ConnectorState) => {
      const pending = run(routes, { media: stalled, state });
      const outcome = pending.result.then((report) => report);
      await vi.waitFor(() =>
        expect(
          pending.api.mock.calls.some(([input]) => String(input) === mediaUrl(BINARY.id)),
        ).toBe(true),
      );
      await vi.advanceTimersByTimeAsync(60_001);
      return outcome;
    };
    const fileUrl = `${DRIVE_API}/files/${encodeURIComponent(BINARY.id)}`;
    const first = await timedRun(full([BINARY, DOC]));
    const second = await timedRun(
      [changes({ changes: [], newStartPageToken: "1001" }), { url: fileUrl, json: BINARY }],
      first.state,
    );
    expect(second.cursor).toBe("1001");
    expect(pod.get(retryUrl)).toBeDefined();
    vi.useRealTimers();
    const third = run(
      [
        changes({ changes: [], newStartPageToken: "1002" }),
        { url: fileUrl, json: { error: {} }, status: 404 },
      ],
      { state: second.state },
    );
    expect((await third.result).cursor).toBe("1002");
    expect(pod.get(retryUrl)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

describe("Drive content retry list", () => {
  const RetryUrl = `${ROOT}drive/_content-retry.ttl`;
  const metaIri = (id: string) => `${metaUrl(id)}#it`;
  const fileUrl = (id: string) => `${DRIVE_API}/files/${encodeURIComponent(id)}`;
  /** Seeds the list as raw Turtle, so hostile entries bypass the adapter's own writer. */
  const seed = async (
    pod: ReturnType<typeof createMemoryPod>,
    entries: readonly (readonly [string, string | undefined])[],
  ) => {
    const lines = entries.flatMap(([iri, attempts]) => [
      `<#it> <${SCHEMA}hasPart> <${iri}> .`,
      ...(attempts === undefined ? [] : [`<${iri}> <${DRIVE_VOCAB}retryAttempts> ${attempts} .`]),
    ]);
    expect((await pod.fetch(RetryUrl, { method: "PUT", body: lines.join("\n") })).ok).toBe(true);
  };
  const saved = (pod: ReturnType<typeof createMemoryPod>) => {
    const dataset = pod.dataset(RetryUrl);
    return new Map(
      [...new DriveContentRetry(`${RetryUrl}#it`, dataset, DataFactory).files].map((iri) => [
        iri,
        new DriveRetryEntry(iri, dataset, DataFactory).attempts,
      ]),
    );
  };
  const retried = (api: { mock: { calls: unknown[][] } }) =>
    api.mock.calls
      .map(([input]) => String(input))
      .filter((url) => url.startsWith(`${DRIVE_API}/files/`) && url.includes("?fields="))
      .map((url) =>
        decodeURIComponent(url.slice(`${DRIVE_API}/files/`.length).split("?")[0] ?? ""),
      );
  const files = (n: number, prefix = "retry") =>
    Array.from({ length: n }, (_, i) => ({ ...BINARY, id: `${prefix}-${i}` }));

  it("returns the cursor and carries the unretried rest when the budget runs out mid-retry", async () => {
    const { run, pod } = setup();
    const stale = files(3);
    await seed(
      pod,
      stale.map((file) => [metaIri(file.id), "1"]),
    );
    const { api, result } = run(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        ...stale.map((file) => ({ url: fileUrl(file.id), json: file })),
      ],
      {
        cursor: "1000",
        media: Object.fromEntries(stale.map((file) => [mediaUrl(file.id), bytes()])),
        limits: { maxRequests: 3 }, // the change page, then one file's metadata and media
      },
    );
    const report = await result;
    expect(report.cursor).toBe("1001");
    expect(report.state?.lastOutcome).toBe("success");
    expect(retried(api)).toEqual(["retry-0"]);
    expect(pod.bytes(contentUrl(stale[0] as DriveFile))).toBeDefined();
    expect(saved(pod)).toEqual(
      new Map([
        [metaIri("retry-1"), 1],
        [metaIri("retry-2"), 1],
      ]),
    );
  });

  it("counts timed-out attempts and drops a file after the last allowed one", async () => {
    vi.useFakeTimers();
    try {
      const { run, pod } = setup();
      const [again, last] = files(2);
      if (!again || !last) throw new Error("Missing fixture");
      await seed(pod, [
        [metaIri(again.id), "1"],
        [metaIri(last.id), String(MAX_RETRY_ATTEMPTS - 1)],
      ]);
      const stall = () => new Promise<Response>(() => {});
      const { api, result } = run(
        [
          changes({ changes: [], newStartPageToken: "1001" }),
          { url: fileUrl(again.id), json: again },
          { url: fileUrl(last.id), json: last },
        ],
        {
          cursor: "1000",
          media: { [mediaUrl(again.id)]: stall, [mediaUrl(last.id)]: stall },
        },
      );
      const outcome = result.then(
        (report) => ({ report }),
        (error: unknown) => ({ error }),
      );
      // Expire each stalled download only once it has started (retries run in id order).
      for (const file of [again, last]) {
        await vi.waitFor(() =>
          expect(api.mock.calls.some(([input]) => String(input) === mediaUrl(file.id))).toBe(true),
        );
        await vi.advanceTimersByTimeAsync(61_000);
      }
      expect(await outcome).toMatchObject({ report: { cursor: "1001" } });
      expect(saved(pod)).toEqual(new Map([[metaIri(again.id), 2]]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops foreign, non-canonical and malformed entries instead of failing", async () => {
    const { run, pod } = setup();
    const [badCount, zero, tooMany, valid] = files(4);
    if (!badCount || !zero || !tooMany || !valid) throw new Error("Missing fixture");
    await seed(pod, [
      ["https://evil.test/integrations/google-drive/drive/files/x/meta.ttl#it", "1"],
      [`${ROOT}drive/files/~2E~2E/meta.ttl#it`, "1"],
      [`${ROOT}drive/files/a%2Fb/meta.ttl#it`, "1"],
      [`${ROOT}drive/files/a/b/meta.ttl#it`, "1"],
      [`${ROOT}drive/files/x/other.ttl#it`, "1"],
      [metaIri(badCount.id), '"x"'],
      [metaIri(zero.id), "0"],
      [metaIri(tooMany.id), "99"],
      [metaIri(valid.id), undefined],
    ]);
    const { api, result } = run(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        ...[badCount, zero, tooMany, valid].map((file) => ({ url: fileUrl(file.id), json: file })),
      ],
      { cursor: "1000", media: { [mediaUrl(valid.id)]: bytes() } },
    );
    expect((await result).cursor).toBe("1001");
    expect(retried(api)).toEqual([valid.id]);
    expect(pod.get(RetryUrl)).toBeUndefined();
  });

  /** A download that only ends when its request signal aborts. */
  const stalled = (init?: RequestInit) =>
    new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  /** Like fixtureMediaFetch, but media handlers receive the request init (and its signal). */
  const sourceWith = (
    routes: readonly FixtureRoute[],
    media: Record<string, (init?: RequestInit) => Promise<Response>>,
  ) => {
    const json = fixtureFetch("google-drive", routes);
    return vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const handler = media[url];
      return handler ? handler(init) : json(input, init);
    });
  };
  const seeded = async (n: number) => {
    const { pod, podWriter } = setup();
    const stale = files(n);
    await seed(
      pod,
      stale.map((file) => [metaIri(file.id), "1"]),
    );
    const routes: FixtureRoute[] = [
      changes({ changes: [], newStartPageToken: "1001" }),
      ...stale.map((file) => ({ url: fileUrl(file.id), json: file })),
    ];
    return { pod, podWriter, stale, routes };
  };

  // Ports the round-4 delta-review probe.
  it("returns the cursor and carries entries when the run deadline expires mid-retry", async () => {
    const { pod, podWriter, stale, routes } = await seeded(3);
    const api = sourceWith(
      routes,
      Object.fromEntries(stale.map((file) => [mediaUrl(file.id), stalled])),
    );
    const report = await runImport({
      adapter: googleDriveAdapter,
      mode: "live",
      sourceAuth: { fetch: api },
      podWriter,
      cursor: "1000",
      limits: { maxDurationMs: 300 },
    });
    expect(report.cursor).toBe("1001");
    expect(retried(api)).toEqual(["retry-0"]);
    // Interrupted and unreached entries keep their attempt counts.
    expect(saved(pod)).toEqual(new Map(stale.map((file) => [metaIri(file.id), 1])));
  });

  it("rejects with the caller's reason when cancelled mid-retry and leaves the list as it was", async () => {
    const { pod, podWriter, stale, routes } = await seeded(2);
    const before = pod.get(RetryUrl);
    const controller = new AbortController();
    const reason = new Error("user cancelled");
    const api = sourceWith(
      routes,
      Object.fromEntries(
        stale.map((file) => [
          mediaUrl(file.id),
          (init?: RequestInit) => {
            setTimeout(() => controller.abort(reason), 10);
            return stalled(init);
          },
        ]),
      ),
    );
    await expect(
      runImport({
        adapter: googleDriveAdapter,
        mode: "live",
        sourceAuth: { fetch: api },
        podWriter,
        cursor: "1000",
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(pod.get(RetryUrl)).toBe(before);
  });

  it("starts no retry within the time reserve, under default and small limits", async () => {
    vi.useFakeTimers();
    try {
      for (const [limits, elapse] of [
        [undefined, 1_800_000 - 30_000], // 30 s left: under one response timeout
        [{ maxDurationMs: 1_000 }, 600], // 400 ms left: under half of the allowance
      ] as const) {
        const { pod, stale, routes } = await seeded(2);
        const api = sourceWith(routes, {});
        // Time passes outside any source request (which has its own response timeout): while
        // the retry list is read, after the change set is stored.
        const podWriter = createFetchPodWriter({
          ...ownerOnlyFixtureChecks,
          adapterId: "google-drive",
          webId: TEST_WEBID,
          profileDocumentUrl: TEST_PROFILE_DOC,
          podRoot: TEST_POD_ROOT,
          fetch: async (input, init) => {
            if ((init?.method ?? "GET") === "GET" && String(input) === RetryUrl)
              await vi.advanceTimersByTimeAsync(elapse);
            return pod.fetch(input, init);
          },
        });
        const report = await runImport({
          adapter: googleDriveAdapter,
          mode: "live",
          sourceAuth: { fetch: api },
          podWriter,
          cursor: "1000",
          ...(limits ? { limits } : {}),
        });
        expect(report.cursor).toBe("1001");
        expect(retried(api)).toEqual([]);
        expect(saved(pod)).toEqual(new Map(stale.map((file) => [metaIri(file.id), 1])));
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts other per-file retry failures as attempts and still returns the cursor", async () => {
    const { pod, podWriter } = setup();
    const [forbidden, broken, exhausted] = files(3);
    if (!forbidden || !broken || !exhausted) throw new Error("Missing fixture");
    await seed(pod, [
      [metaIri(forbidden.id), "1"],
      [metaIri(broken.id), "1"],
      [metaIri(exhausted.id), String(MAX_RETRY_ATTEMPTS - 1)],
    ]);
    const api = sourceWith(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        { url: fileUrl(forbidden.id), json: forbidden },
        { url: fileUrl(broken.id), json: { error: {} }, status: 500 },
        { url: fileUrl(exhausted.id), json: exhausted },
      ],
      {
        [mediaUrl(forbidden.id)]: async () =>
          Response.json({ error: { reason: "cannotDownloadAbusiveFile" } }, { status: 403 }),
        [mediaUrl(exhausted.id)]: async () => new Response(null, { status: 503 }),
      },
    );
    const report = await runImport({
      adapter: googleDriveAdapter,
      mode: "live",
      sourceAuth: { fetch: api },
      podWriter,
      cursor: "1000",
    });
    expect(report.cursor).toBe("1001");
    expect(report.skipped).toBe(3);
    expect(retried(api)).toEqual([broken.id, exhausted.id, forbidden.id].sort());
    expect(saved(pod)).toEqual(
      new Map([
        [metaIri(forbidden.id), 2],
        [metaIri(broken.id), 2],
      ]),
    );
  });

  // AUTHORED-BY Claude Fable 5.2
  it("retries in id order whatever order the list was stored in", async () => {
    const { run, pod } = setup();
    const stale = files(3);
    await seed(
      pod,
      [...stale].reverse().map((file) => [metaIri(file.id), "1"]),
    );
    const { api, result } = run(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        ...stale.map((file) => ({ url: fileUrl(file.id), json: file })),
      ],
      {
        cursor: "1000",
        media: Object.fromEntries(stale.map((file) => [mediaUrl(file.id), bytes()])),
      },
    );
    expect((await result).cursor).toBe("1001");
    expect(retried(api)).toEqual(["retry-0", "retry-1", "retry-2"]);
    expect(pod.get(RetryUrl)).toBeUndefined();
  });

  it("saves a failed retry together with the entries the budget did not reach", async () => {
    const { run, pod } = setup();
    const stale = files(3);
    await seed(
      pod,
      stale.map((file) => [metaIri(file.id), "1"]),
    );
    const { api, result } = run(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        { url: fileUrl("retry-0"), json: { error: {} }, status: 500 },
      ],
      { cursor: "1000", limits: { maxRequests: 2 } }, // the change page and one file's metadata
    );
    const report = await result;
    expect(report.cursor).toBe("1001");
    expect(report.skipped).toBe(1);
    expect(retried(api)).toEqual(["retry-0"]);
    expect(saved(pod)).toEqual(
      new Map([
        [metaIri("retry-0"), 2],
        [metaIri("retry-1"), 1],
        [metaIri("retry-2"), 1],
      ]),
    );
  });

  it("removes a retried file that is now trashed and skips an answer naming another file", async () => {
    const { run, pod, state } = await imported();
    expect(pod.get(metaUrl(BINARY.id))).toBeDefined();
    await seed(pod, [
      [metaIri(BINARY.id), "1"],
      [metaIri("retry-0"), "1"],
    ]);
    const { result } = run(
      [
        changes({ changes: [], newStartPageToken: "1001" }),
        { url: fileUrl(BINARY.id), json: { ...BINARY, trashed: true } },
        { url: fileUrl("retry-0"), json: { ...BINARY, id: "someone-else" } },
      ],
      { state },
    );
    const report = await result;
    expect(report.cursor).toBe("1001");
    expect(report.skipped).toBe(1);
    expect(pod.get(metaUrl(BINARY.id))).toBeUndefined();
    expect(pod.bytes(contentUrl(BINARY))).toBeUndefined();
    expect(pod.get(metaUrl("retry-0"))).toBeUndefined();
    expect(pod.get(metaUrl("someone-else"))).toBeUndefined();
    expect(pod.get(RetryUrl)).toBeUndefined();
  });

  // The cap (MAX_RETRY_FILES) is a fixed 10,000, so proving it takes a list just over that
  // size through loadRetry, saveRetry's rebuild, the pod write and a re-parse. That is about
  // 20,000 triples per pass, linear in list size (profiled: 2.5k/5k/10k/20k entries take
  // roughly 0.3/0.8/1.2/2.2 s), about 1.3 s locally but over 5 s on a loaded CI runner.
  // The seed is a single raw-Turtle PUT. The time goes to the run, so the test gets headroom.
  it("keeps at most 10,000 entries and rewrites an oversized list", {
    timeout: 30_000,
  }, async () => {
    const { run, pod } = setup();
    const ids = Array.from({ length: 10_005 }, (_, i) => `big-${String(i).padStart(5, "0")}`);
    await seed(
      pod,
      ids.map((id) => [metaIri(id), "1"]),
    );
    const { api, result } = run([changes({ changes: [], newStartPageToken: "1001" })], {
      cursor: "1000",
      limits: { maxRequests: 1 },
    });
    expect((await result).cursor).toBe("1001");
    expect(retried(api)).toEqual([]);
    const kept = saved(pod);
    expect(kept.size).toBe(10_000);
    expect(kept.has(metaIri("big-09999"))).toBe(true);
    expect(kept.has(metaIri("big-10000"))).toBe(false);
  });
});
