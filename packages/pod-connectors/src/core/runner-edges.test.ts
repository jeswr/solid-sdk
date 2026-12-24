// AUTHORED-BY Claude Fable 5.2
/** Refusal, limit and bookkeeping paths of the import runners, session and Pod writers. */
import * as storageClient from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivateDestinationError } from "./errors.js";
import { type FileImportAdapter, MAX_FILE_BYTES, runFileImport } from "./file-import.js";
import { runImport } from "./import-runner.js";
import { createImportSession } from "./import-session.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { requirePrivateWriteConfirmation } from "./pod-writer-policy.js";
import { createSessionPrivateDestinationChecks } from "./private-destination.js";
import {
  createMemoryPod,
  createStorageMemoryPod,
  memoryFile,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
  testPodWriter,
} from "./testing.js";
import type {
  ConnectorRunCounts,
  IntegrationAdapter,
  NormalisedDoc,
  PodWriter,
  WrittenDoc,
} from "./types.js";
import { CLASSES, MusicRecording } from "./vocab.js";

vi.mock("@jeswr/storage-client", { spy: true });

afterEach(() => {
  vi.restoreAllMocks();
});

const metadata = {
  name: "Toy",
  tier: "A",
  authKind: "oauth-pkce",
  scopes: [],
  categories: ["media"],
  whatYouGet: "One song.",
  requirements: [],
} as const;

function fetchWriter(adapterId: string, fetch = createMemoryPod().fetch) {
  return createFetchPodWriter({
    adapterId,
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch,
    verifyPrivateDestination: async () => true,
    confirmPrivateWrite: async () => true,
  });
}

/** A PodWriter double that records calls; `id` selects a private or fixture (public) import. */
function fakeWriter(overrides: Partial<PodWriter> = {}) {
  const root = `${TEST_POD_ROOT}integrations/fake/`;
  const calls: string[] = [];
  const writer: PodWriter = {
    webId: TEST_WEBID,
    resolve: (slug) => new URL(slug, root).href,
    read: async () => undefined,
    write: async (doc): Promise<WrittenDoc> => {
      calls.push(`write ${doc.slug}`);
      return {
        url: new URL(doc.slug, root).href,
        category: doc.category,
        forClass: doc.forClass,
      } as WrittenDoc;
    },
    remove: async (slug) => {
      calls.push(`remove ${slug}`);
    },
    registerType: async () => ({ indexUrl: `${TEST_POD_ROOT}settings/index.ttl` }),
    verifyPrivateDestination: async () => true,
    confirmPrivateWrite: async () => true,
    ...overrides,
  };
  return { writer, calls, root };
}
const doc = (slug: string, title = "Song"): NormalisedDoc => {
  const dataset = new Store();
  const url = `${TEST_POD_ROOT}integrations/fake/${slug}`;
  new MusicRecording(`${url}#s1`, dataset, DataFactory).mark().name = title;
  return { slug, dataset, category: "media", forClass: CLASSES.MusicRecording };
};

describe("import session", () => {
  it.each([0, 1001, 1.5])("refuses a run history limit of %s", (maxRunActivities) => {
    const { writer } = fakeWriter();
    expect(() =>
      createImportSession(writer, "toy", "urn:test:source", { maxRunActivities }),
    ).toThrow("Run history limit must be between 1 and 1000.");
    // The refused session never claimed the connector container.
    createImportSession(writer, "toy", "urn:test:source", {}).release();
  });

  it("recounts a document written twice and forgets it when removed", async () => {
    const stored = new Map<string, Store>();
    const { writer } = fakeWriter({
      read: async (slug) =>
        stored.has(slug) ? { dataset: stored.get(slug) as Store, etag: '"v1"' } : undefined,
      write: async (written) => {
        stored.set(written.slug, new Store([...written.dataset]));
        return {
          url: `${TEST_POD_ROOT}integrations/fake/${written.slug}`,
          category: written.category,
          forClass: written.forClass,
        } as WrittenDoc;
      },
    });
    const seen: ConnectorRunCounts[] = [];
    const session = createImportSession(writer, "toy", "urn:test:source", {
      onRunCounts: (counts) => seen.push(counts),
    });
    try {
      await session.write(doc("a.ttl"));
      await session.write(doc("a.ttl", "Renamed"));
      expect(seen.at(-1)).toMatchObject({ created: 1, updated: 0, unchanged: 0 });
      await session.remove("a.ttl");
      expect(seen.at(-1)).toMatchObject({ created: 0, updated: 0, unchanged: 0 });
      expect(session.written).toEqual([]);
    } finally {
      session.release();
    }
  });

  it("guards raw writes and removes of a public import without privacy checks", async () => {
    const verify = vi.fn(async () => true);
    const { writer, calls } = fakeWriter({ verifyPrivateDestination: verify });
    const session = createImportSession(writer, "toy", "urn:test:source", {});
    try {
      await session.raw.write(doc("item.ttl"));
      await session.raw.remove("item.ttl");
      expect(calls).toEqual(["write item.ttl", "remove item.ttl"]);
      expect(verify).not.toHaveBeenCalled();
      await expect(session.raw.write(doc("_provenance.ttl"))).rejects.toThrow(
        "Reserved connector provenance slug.",
      );
      await expect(session.raw.remove("_provenance.ttl#x")).rejects.toThrow(
        "Reserved connector provenance slug.",
      );
      expect(calls).toHaveLength(2);
    } finally {
      session.release();
    }
  });

  it("reports a host without a delete port instead of skipping a raw remove", async () => {
    const { writer } = fakeWriter({ remove: undefined });
    const session = createImportSession(writer, "toy", "urn:test:source", {});
    try {
      await expect(session.raw.remove("item.ttl")).rejects.toThrow(
        "This host cannot delete resources.",
      );
    } finally {
      session.release();
    }
  });

  it("starts no raw mutation once another write of the private run was refused", async () => {
    const verifying = Promise.withResolvers<boolean>();
    const { writer, calls } = fakeWriter({
      verifyPrivateDestination: async (url) =>
        url.endsWith("slow.ttl") ? verifying.promise : true,
      confirmPrivateWrite: async () => false,
    });
    const session = createImportSession(writer, "spotify", "urn:test:source", {});
    try {
      // Both pass the entry check, then wait on the destination verifier.
      const slowWrite = session.raw.write(doc("slow.ttl")).catch((error: unknown) => error);
      const slowGate = session.raw
        .beforeMutation(writer.resolve("slow.ttl"))
        .catch((error: unknown) => error);
      const refused = await session.raw.write(doc("first.ttl")).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(PrivateDestinationError);
      verifying.resolve(true);
      expect(await slowWrite).toBe(refused);
      expect(await slowGate).toBe(refused);
      await expect(session.raw.remove("first.ttl")).rejects.toBe(refused);
      expect(calls).toEqual(["write first.ttl"]);
    } finally {
      session.release();
    }
  });
});

describe("Pod writer mutation guards", () => {
  const refusal = new Error("refused by the session");
  const guard = () => Promise.reject(refusal);

  it("sends no DELETE when the fetch writer's guard refuses", async () => {
    const pod = createMemoryPod();
    const fetch = vi.fn(pod.fetch);
    const writer = fetchWriter("toy", fetch);
    await expect(writer.remove?.("song.ttl", {}, guard)).rejects.toBe(refusal);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stores no binary when the storage writer's guard refuses", async () => {
    const pod = await createStorageMemoryPod();
    const writer = testPodWriter(pod, "toy");
    await expect(
      writer.writeBinary?.(
        { slug: "cover.bin", body: Uint8Array.of(1), contentType: "application/octet-stream" },
        guard,
      ),
    ).rejects.toBe(refusal);
    expect(pod.bytes(writer.resolve("cover.bin"))).toBeUndefined();
  });

  it("never deletes a refused create under a validator the write did not return", async () => {
    const cleanup = vi.fn(async () => true);
    const url = `${TEST_POD_ROOT}integrations/toy/a.ttl`;
    for (const writeEtag of [null, undefined, 'W/"weak"', "*"]) {
      const error = await requirePrivateWriteConfirmation(
        "toy",
        {
          // A check that still reports validators it saw must not lend them to the cleanup.
          confirmPrivateWrite: async (_url, _version, observe) => {
            observe?.('"observed"');
            return false;
          },
          cleanupPrivateWrite: cleanup,
        },
        "a.ttl",
        url,
        true,
        writeEtag,
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ phase: "after-write", url, removed: false });
    }
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("cleans up a refused create under the strong validator the write returned", async () => {
    const cleanup = vi.fn(async () => true);
    const url = `${TEST_POD_ROOT}integrations/toy/a.ttl`;
    const error = await requirePrivateWriteConfirmation(
      "toy",
      {
        confirmPrivateWrite: async (_url, _version, observe) => {
          observe?.('"observed"');
          return false;
        },
        cleanupPrivateWrite: cleanup,
      },
      "a.ttl",
      url,
      true,
      '"written"',
    ).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ phase: "after-write", url, removed: true });
    expect(cleanup).toHaveBeenCalledExactlyOnceWith(
      "a.ttl",
      expect.objectContaining({ etag: '"written"' }),
    );
  });
});

describe("session private-destination checks", () => {
  const target = `${TEST_POD_ROOT}integrations/spotify/music.ttl`;
  function checks(
    override: (url: string, init?: RequestInit) => Response | undefined,
    transport: (url: string, init?: RequestInit) => Promise<Response> = createMemoryPod().fetch,
  ) {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input, init) => override(String(input), init) ?? transport(String(input), init),
    );
    const { verifyPrivateDestination } = createSessionPrivateDestinationChecks({
      fetch,
      storageUrl: TEST_POD_ROOT,
      webId: TEST_WEBID,
    });
    const mutations = () => fetch.mock.calls.filter(([, init]) => init?.method === "PUT");
    return { verify: verifyPrivateDestination, mutations };
  }
  const refusedOrFalse = async (verify: (url: string) => Promise<boolean>) =>
    verify(target).then(
      (ok) => ok,
      () => false,
    );

  // The check used to refuse every import into a pod kept under a path, because the description
  // such a server publishes at its origin is outside the pod's folder.
  it("accepts a pod whose storage is described at the server's origin", async () => {
    const description = new URL("/.well-known/solid", TEST_POD_ROOT).href;
    const outside: string[] = [];
    const memory = createMemoryPod();
    const { verify } = checks(
      (url, init) => {
        if (!url.startsWith(TEST_POD_ROOT)) outside.push(`${init?.method ?? "GET"} ${url}`);
        if (url === description)
          return new Response(JSON.stringify({ "@id": description }), {
            headers: { "content-type": "application/ld+json" },
          });
        return undefined;
      },
      async (url, init) => {
        const response = await memory.fetch(url, init);
        if (url !== TEST_POD_ROOT) return response;
        const headers = new Headers(response.headers);
        headers.append(
          "link",
          `<${description}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
        );
        return new Response(init?.method === "HEAD" ? null : response.body, { headers });
      },
    );
    expect(await verify(target)).toBe(true);
    expect(outside).toEqual([`GET ${description}`]);
  });

  it.each([
    "finds the storage",
    "fails",
  ])("stays in the pod's folder once discovery %s", async (end) => {
    const discover = vi.spyOn(storageClient, "createPodClient");
    let discovery: typeof globalThis.fetch | undefined;
    discover.mockImplementationOnce(async (options) => {
      discovery = options.fetch;
      if (end === "fails") throw new Error("no description");
      return { storage: createMemoryStorage({ root: TEST_POD_ROOT }) } as storageClient.PodClient;
    });
    const { verify } = checks(() => undefined);
    await refusedOrFalse(verify);
    const origin = new URL("/.well-known/solid", TEST_POD_ROOT).href;
    await expect(discovery?.(origin)).rejects.toThrow(/escapes/);
  });

  it("does not treat an unreachable storage root as a legacy WAC pod", async () => {
    const { verify, mutations } = checks((url) => {
      if (url === TEST_POD_ROOT) throw new TypeError("network down");
      return undefined;
    });
    expect(await refusedOrFalse(verify)).toBe(false);
    expect(mutations()).toEqual([]);
  });

  it("refuses a root without a storage description that does not advertise WAC", async () => {
    const { verify, mutations } = checks((url) =>
      url === TEST_POD_ROOT
        ? new Response(null, { headers: { "content-type": "text/turtle", etag: '"root"' } })
        : undefined,
    );
    expect(await refusedOrFalse(verify)).toBe(false);
    expect(mutations()).toEqual([]);
  });

  it.each([
    ["no type link", `<${TEST_POD_ROOT}.acl>; rel="acl"`],
    [
      "a plain container",
      `<${TEST_POD_ROOT}.acl>; rel="acl", <http://www.w3.org/ns/ldp#BasicContainer>; rel="type"`,
    ],
  ])("refuses a WAC root with %s instead of assuming it is the storage", async (_name, link) => {
    const { verify, mutations } = checks((url, init) =>
      url === TEST_POD_ROOT
        ? new Response(null, {
            status: init?.method === "HEAD" || !init?.method ? 200 : 405,
            headers: {
              "content-type": "text/turtle",
              etag: '"root"',
              "wac-allow": 'user="read write append control",public=""',
              link,
            },
          })
        : undefined,
    );
    expect(await refusedOrFalse(verify)).toBe(false);
    expect(mutations()).toEqual([]);
  });

  it.each([
    "none",
    "wac",
    "acp",
  ] as const)("uses WAC detection when a discovered Solid root has %s OPTIONS evidence", async (model) => {
    const { verify, mutations } = checks((url, init) => {
      if (url !== TEST_POD_ROOT) return;
      if (init?.method === "OPTIONS") {
        const headers = new Headers();
        if (model === "wac") headers.set("link", '<.acl>; rel="acl"');
        if (model === "acp")
          headers.set("link", '<.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"');
        return new Response(null, { status: 204, headers });
      }
      return new Response(null, {
        headers: {
          "updates-via": "wss://pod.example/socket",
          "content-type": "text/turtle",
          etag: '"root"',
          "wac-allow": 'user="read write append control"',
          link: `<${TEST_POD_ROOT}.acl>; rel="acl", <http://www.w3.org/ns/ldp#BasicContainer>; rel="type", <http://www.w3.org/ns/pim/space#Storage>; rel="type"`,
        },
      });
    });
    expect(await verify(target)).toBe(model !== "acp");
    if (model === "acp") expect(mutations()).toEqual([]);
  });

  it("settles an unknown discovered model (several OPTIONS rel=acl targets) by WAC detection", async () => {
    // Discovery leaves the model unknown when the root links several distinct ACL documents;
    // the session checks then examine the root's advertised ACL and accept only verified WAC.
    const { verify } = checks((url, init) => {
      if (url !== TEST_POD_ROOT) return;
      if (init?.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: { link: '<.acl>; rel="acl", <.other.acl>; rel="acl"' },
        });
      return new Response(null, {
        headers: {
          "updates-via": "wss://pod.example/socket",
          "content-type": "text/turtle",
          etag: '"root"',
          "wac-allow": 'user="read write append control"',
          link: `<${TEST_POD_ROOT}.acl>; rel="acl", <http://www.w3.org/ns/ldp#BasicContainer>; rel="type", <http://www.w3.org/ns/pim/space#Storage>; rel="type"`,
        },
      });
    });
    expect(await verify(target)).toBe(true);
  });

  it("refuses a discovered root with neither OPTIONS nor HEAD evidence", async () => {
    const { verify, mutations } = checks((url) =>
      url === TEST_POD_ROOT
        ? new Response(null, { headers: { "updates-via": "wss://pod.example/socket" } })
        : undefined,
    );
    expect(await refusedOrFalse(verify)).toBe(false);
    expect(mutations()).toEqual([]);
  });

  it("accepts the legacy WAC storage root of the memory pod", async () => {
    const { verify } = checks(() => undefined);
    expect(await verify(target)).toBe(true);
  });
});

describe("runImport", () => {
  const adapter = (run: IntegrationAdapter["import"], limits?: IntegrationAdapter["limits"]) =>
    ({
      metadata: { ...metadata, id: "toy" },
      fixtures: () => [{ url: "https://api.toy.test/songs", json: {} }],
      limits,
      import: run,
    }) as IntegrationAdapter;

  it("re-arms the deadline when its timer fires before the allowance is spent", async () => {
    const timers: AbortController[] = [];
    const delays: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      delays.push(ms);
      const controller = new AbortController();
      timers.push(controller);
      return controller.signal;
    });
    let observed: AbortSignal | undefined;
    const report = await runImport({
      adapter: adapter(
        async (ctx) => {
          observed = ctx.signal;
          timers[0]?.abort();
          ctx.signal.throwIfAborted();
          return { cursor: "done" };
        },
        { maxRequests: 1, maxItems: 1, maxDurationMs: 3_000_000_000 },
      ),
      podWriter: fetchWriter("toy"),
      mode: "demo",
    });
    expect(report.cursor).toBe("done");
    expect(observed?.aborted).toBe(false);
    expect(delays[0]).toBe(2_147_483_647);
    expect(delays.length).toBeGreaterThanOrEqual(2);
  });

  it("rethrows an after-write privacy failure from the adapter without reporting state", async () => {
    const leaked = new PrivateDestinationError("toy", {
      url: `${TEST_POD_ROOT}integrations/toy/state.json`,
      removed: false,
    });
    const onState = vi.fn();
    await expect(
      runImport({
        adapter: adapter(async () => {
          throw leaked;
        }),
        podWriter: fetchWriter("toy"),
        mode: "demo",
        onState,
      }),
    ).rejects.toBe(leaked);
    expect(onState).not.toHaveBeenCalled();
  });
});

describe("runFileImport", () => {
  const fileAdapter = (importFile: FileImportAdapter["importFile"]): FileImportAdapter => ({
    metadata: { ...metadata, id: "toy", tier: "C", authKind: "export-file" },
    accept: ".csv",
    fileHint: "Choose a file.",
    importFile,
  });

  it("refuses an oversized upload for a non-streaming adapter before reading it", async () => {
    const text = vi.fn(async () => "");
    const importFile = vi.fn();
    await expect(
      runFileImport({
        adapter: fileAdapter(importFile),
        file: { name: "big.csv", type: "text/csv", size: MAX_FILE_BYTES + 3 * 1024 * 1024, text },
        podWriter: fetchWriter("toy"),
      }),
    ).rejects.toThrow("That file is 67 MB — larger than the 64 MB import limit.");
    expect(text).not.toHaveBeenCalled();
    expect(importFile).not.toHaveBeenCalled();
  });

  it("rethrows an after-write privacy failure from the adapter without reporting state", async () => {
    const leaked = new PrivateDestinationError("toy", {
      url: `${TEST_POD_ROOT}integrations/toy/state.json`,
      removed: true,
    });
    const onState = vi.fn();
    await expect(
      runFileImport({
        adapter: fileAdapter(async () => {
          throw leaked;
        }),
        file: memoryFile("songs.csv", "title\n"),
        podWriter: fetchWriter("toy"),
        onState,
      }),
    ).rejects.toBe(leaked);
    expect(onState).not.toHaveBeenCalled();
  });
});
