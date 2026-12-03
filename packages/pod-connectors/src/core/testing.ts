// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5

/**
 * Test doubles for the integrations framework (imported by vitest only).
 *
 * `createMemoryPod()` is a tiny in-memory Solid-ish resource server exposed as
 * a `fetch`: GET/PUT Turtle with ETags + `If-Match`/`If-None-Match`
 * preconditions — enough to exercise the real write path (writeResource,
 * type-index bootstrap, idempotent re-import) without any network.
 */
import { serialize } from "@jeswr/rdf-serialize";
import type { StorageClient } from "@jeswr/storage-client";
import { NS } from "@jeswr/suite-vocab";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { Authorization } from "@solid/object";
import { DataFactory, Parser, Store } from "n3";
import { type FileImportAdapter, type ImportFile, runFileImport } from "./file-import.js";
import { fixtureFetch } from "./fixture-fetch.js";
import { createSourceAuth, type ImportReport, runImport } from "./import-runner.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { adapterContainer } from "./pod-writer-policy.js";
import { createStoragePodWriter } from "./storage-pod-writer.js";
import { storageMemoryPod } from "./storage-testing.js";
import type { FixtureRoute, IntegrationAdapter } from "./types.js";

export const TEST_POD_ROOT = "https://pod.test/alice/";
export const TEST_WEBID = `${TEST_POD_ROOT}profile/card#me`;
export const TEST_PROFILE_DOC = `${TEST_POD_ROOT}profile/card`;
const ROOT_ACL = `${TEST_POD_ROOT}.acl`;
const ACL = "http://www.w3.org/ns/auth/acl#";

function fixtureOwnerAcl() {
  const dataset = new Store();
  const rule = new Authorization(DataFactory.namedNode(`${ROOT_ACL}#owner`), dataset, DataFactory);
  rule.type.add(`${ACL}Authorization`);
  rule.accessTo = TEST_POD_ROOT;
  rule.default = TEST_POD_ROOT;
  SetFrom.subjectPredicate(rule, `${ACL}agent`, NamedNodeAs.string, NamedNodeFrom.string).add(
    TEST_WEBID,
  );
  for (const mode of ["Read", "Write", "Control"]) rule.mode.add(ACL + mode);
  return serialize([...dataset]);
}

const PROFILE_TURTLE = `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix pim: <http://www.w3.org/ns/pim/space#>.
<${TEST_WEBID}> a foaf:Person ;
  solid:oidcIssuer <https://idp.test/> ;
  pim:storage <${TEST_POD_ROOT}> ;
  foaf:name "Alice Test" .
`;

interface StoredResource {
  body: string;
  /** Raw bytes of a non-RDF resource; `body` is then empty. */
  bytes?: Uint8Array;
  contentType: string;
  version: number;
}

export interface MemoryPod {
  /** Present on the strict storage-client memory fixture. */
  readonly storage?: StorageClient;
  /** Pass as `podFetch`/`fetchImpl` into the code under test. */
  fetch: typeof fetch;
  /** Raw Turtle of a stored resource. */
  get(url: string): string | undefined;
  /** Raw bytes of a stored non-RDF resource. */
  bytes(url: string): Uint8Array | undefined;
  /** Content type the resource was stored with. */
  contentType(url: string): string | undefined;
  /** Parsed quads of a stored resource. */
  dataset(url: string): Store;
  /** Every stored resource URL (sorted). */
  urls(): string[];
  /** Number of PUTs served (for idempotency/overwrite assertions). */
  putCount: number;
}

/** An in-memory pod pre-seeded with a WebID profile (no type index — like CSS). */
export function createMemoryPod(): MemoryPod {
  const resources = new Map<string, StoredResource>();
  resources.set(TEST_PROFILE_DOC, {
    body: PROFILE_TURTLE,
    contentType: "text/turtle",
    version: 1,
  });

  const pod: MemoryPod = {
    putCount: 0,
    get: (url) => resources.get(stripFragment(url))?.body,
    bytes: (url) => resources.get(stripFragment(url))?.bytes,
    contentType: (url) => resources.get(stripFragment(url))?.contentType,
    dataset: (url) => {
      const body = resources.get(stripFragment(url))?.body;
      return parseTurtle(body ?? "", stripFragment(url));
    },
    urls: () => [...resources.keys()].sort(),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = stripFragment(
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const existing = resources.get(url);

      if (method === "GET" || method === "HEAD") {
        const links = `<${url}.acl>; rel="acl"`;
        // A WAC server (CSS) always reports the requester's permissions.
        const wacAllow = 'user="read write append control",public=""';
        if (url === ROOT_ACL && !existing)
          return new Response(method === "HEAD" ? null : await fixtureOwnerAcl(), {
            headers: { "content-type": "text/turtle", etag: '"owner-acl"' },
          });
        if (url === TEST_POD_ROOT && !existing)
          return new Response(method === "HEAD" ? null : containerListing(url, pod.urls()), {
            headers: {
              "content-type": "text/turtle",
              etag: '"root"',
              "wac-allow": wacAllow,
              link: `${links}, <${NS.LDP}BasicContainer>; rel="type", <http://www.w3.org/ns/pim/space#Storage>; rel="type"`,
            },
          });
        if (existing) {
          const body = existing.bytes ? (existing.bytes as Uint8Array<ArrayBuffer>) : existing.body;
          return new Response(method === "HEAD" ? null : body, {
            status: 200,
            headers: {
              "content-type": existing.contentType,
              etag: `"v${existing.version}"`,
              "wac-allow": wacAllow,
              link: links,
            },
          });
        }
        // Synthesize an LDP container listing for a container URL with children,
        // so code that lists a container (never PUT as a document) still works.
        if (url.endsWith("/")) {
          const listing = containerListing(url, [...resources.keys()]);
          if (listing) {
            return new Response(method === "HEAD" ? null : listing, {
              status: 200,
              headers: {
                "content-type": "text/turtle",
                etag: '"container"',
                "wac-allow": wacAllow,
                link: links,
              },
            });
          }
        }
        return new Response("Not found", { status: 404 });
      }

      if (method === "PUT") {
        const headers = new Headers(init?.headers);
        const ifMatch = headers.get("if-match");
        const ifNoneMatch = headers.get("if-none-match");
        if (ifNoneMatch === "*" && existing) {
          return new Response("Precondition failed", { status: 412 });
        }
        if (ifMatch && (!existing || `"v${existing.version}"` !== ifMatch)) {
          return new Response("Precondition failed", { status: 412 });
        }
        const version = (existing?.version ?? 0) + 1;
        const raw =
          init?.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : init?.body;
        if (raw instanceof Uint8Array) {
          const contentType = headers.get("content-type") ?? "application/octet-stream";
          resources.set(url, { body: "", bytes: new Uint8Array(raw), contentType, version });
        } else {
          // Text bodies are RDF; some callers omit the header.
          const contentType = headers.get("content-type") ?? "text/turtle";
          resources.set(url, { body: String(raw ?? ""), contentType, version });
        }
        pod.putCount += 1;
        return new Response(null, {
          status: existing ? 205 : 201,
          headers: { etag: `"v${version}"` },
        });
      }

      if (method === "DELETE") {
        if (!existing) return new Response("Not found", { status: 404 });
        const ifMatch = new Headers(init?.headers).get("if-match");
        if (ifMatch && ifMatch !== `"v${existing.version}"`)
          return new Response("Precondition failed", { status: 412 });
        resources.delete(url);
        return new Response(null, { status: 204 });
      }

      return new Response("Method not allowed", { status: 405 });
    }) as typeof fetch,
  };
  return pod;
}

/**
 * Build an `ldp:Container` Turtle listing for a container URL given every
 * stored resource URL — only the container's *direct* children (one path
 * segment below it). Returns `undefined` when the container has no children.
 */
function containerListing(containerUrl: string, allUrls: string[]): string | undefined {
  const children = new Set<string>();
  for (const u of allUrls) {
    if (u === containerUrl || !u.startsWith(containerUrl)) continue;
    const rest = u.slice(containerUrl.length);
    const slash = rest.indexOf("/");
    // Direct child: a document (`rest`) or a sub-container (`seg/`).
    children.add(slash === -1 ? u : `${containerUrl}${rest.slice(0, slash + 1)}`);
  }
  if (children.size === 0) return undefined;
  const contains = [...children].map((c) => `<${c}>`).join(", ");
  return `@prefix ldp: <http://www.w3.org/ns/ldp#>.
<${containerUrl}> a ldp:Container, ldp:BasicContainer ; ldp:contains ${contains} .
`;
}

/** Parse Turtle into an n3 Store (absolute IRIs resolved against `baseIri`). */
export function parseTurtle(text: string, baseIri?: string): Store {
  const store = new Store();
  if (text.trim().length > 0) {
    store.addQuads(new Parser({ baseIRI: baseIri }).parse(text));
  }
  return store;
}

function stripFragment(url: string): string {
  const i = url.indexOf("#");
  return i === -1 ? url : url.slice(0, i);
}

/**
 * The shared contract-test entry: run one demo-mode import (fixtures → memory
 * pod) and hand back both for assertions. `cursor` exercises incremental runs.
 */
export async function demoImport(
  adapter: IntegrationAdapter,
  opts?: { pod?: MemoryPod; cursor?: string },
): Promise<{ pod: MemoryPod; report: ImportReport }> {
  const pod = opts?.pod ?? (await createStorageMemoryPod());
  const report = await runImport({
    adapter,
    podWriter: testPodWriter(pod, adapter.metadata.id),
    mode: "demo",
    cursor: opts?.cursor,
  });
  return { pod, report };
}

/**
 * Run an import in **live mode** but with the source API answered by
 * caller-supplied routes (a {@link fixtureFetch}) instead of the adapter's tidy
 * recorded fixtures. This is how the robustness regression tests feed an
 * adapter the sparse/partial/null-laden shapes the *live* platform actually
 * returns — and assert the import still completes and writes valid RDF.
 *
 * The adapter's `apiHeaders` and bearer token are injected by the runner as in
 * real live mode; the routes only decide the response bodies.
 */
export async function sparseImport(
  adapter: IntegrationAdapter,
  routes: readonly FixtureRoute[],
  opts?: { pod?: MemoryPod; cursor?: string },
): Promise<{ pod: MemoryPod; report: ImportReport }> {
  const pod = opts?.pod ?? (await createStorageMemoryPod());
  const report = await runImport({
    adapter,
    podWriter: testPodWriter(pod, adapter.metadata.id),
    mode: "live",
    sourceAuth: createSourceAuth(
      adapter.metadata.id,
      adapter,
      { accessToken: "test-token", tokenType: "Bearer" },
      fixtureFetch(adapter.metadata.id, routes),
    ),
    cursor: opts?.cursor,
  });
  return { pod, report };
}

/**
 * Assert a pod document parses as Turtle (via N3) and carries no literal
 * "undefined"/"null" leaked from a missing source field. Returns the parsed
 * store for further assertions.
 */
export function expectCleanTurtle(pod: MemoryPod, url: string): Store {
  const raw = pod.get(url) ?? "";
  // No bare `undefined`/`null` tokens as RDF values (object position).
  if (/[\s;,]"?(undefined|null)"?\s*[;.,]/.test(raw)) {
    throw new Error(`Document ${url} contains a literal undefined/null:\n${raw}`);
  }
  // Re-parse from the raw bytes (not the lenient dataset()) to prove validity.
  return parseTurtle(raw, stripFragment(url));
}

/** An in-memory {@link ImportFile} from a string (the parser only reads text). */
export function memoryFile(name: string, content: string, type = "text/plain"): ImportFile {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    type,
    size: bytes.byteLength,
    text: async () => content,
  };
}

/**
 * A native-File-like upload backed by bytes (or UTF-8 text): `stream()` yields
 * `chunkSize`-byte pieces and `slice()` reopens ranges, as ZIP readers need. `text()`
 * rejects, so tests prove the adapter streams instead of buffering the whole upload.
 */
export function streamedBytesFile(
  name: string,
  content: string | Uint8Array,
  chunkSize = 7,
  type = "",
): ImportFile {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const open = (start: number, end: number) => () => {
    let offset = start;
    return new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (offset >= end) controller.close();
          else {
            const next = Math.min(end, offset + chunkSize);
            controller.enqueue(bytes.slice(offset, next));
            offset = next;
          }
        },
      },
      { highWaterMark: 0 },
    );
  };
  return {
    name,
    type,
    size: bytes.byteLength,
    text: () => Promise.reject(new Error("Whole-file buffering is forbidden in this test")),
    stream: open(0, bytes.byteLength),
    slice: (start, end) => ({ stream: open(start, end) }),
  };
}

/**
 * The Tier-C contract-test entry: run one file import (uploaded text → memory
 * pod) and hand back both for assertions. Mirrors {@link demoImport}.
 */
export async function fileImport(
  adapter: FileImportAdapter,
  file: ImportFile,
  opts?: { pod?: MemoryPod },
): Promise<{ pod: MemoryPod; report: ImportReport }> {
  const pod = opts?.pod ?? (await createStorageMemoryPod());
  const report = await runFileImport({
    adapter,
    file,
    podWriter: testPodWriter(pod, adapter.metadata.id),
  });
  return { pod, report };
}

/** Recorded source fetch for fixture-only tests. */
export { fixtureFetch, getJson } from "./fixture-fetch.js";

/** Fail-closed fixture recorder; hosts explicitly allowlist non-personal fields. */
export { createFixtureRecorder, redactFixture } from "./fixture-recorder.js";
export { type TwoWayConformanceFixture, twoWayConformanceSuite } from "./sync/conformance.js";
/** Synthetic reference implementation and provider conformance entry point. */
export {
  createFakeTwoWayAdapter,
  createMemorySyncPod,
  type FakeTwoWayOptions,
  fakeOneWayImport,
  fakeSyncDocument,
  fakeSyncName,
} from "./sync/fake-platform.js";

/** Strict storage-client memory backend; every shared adapter fixture import uses this. */
export function createStorageMemoryPod(): Promise<MemoryPod> {
  return storageMemoryPod(TEST_POD_ROOT, TEST_PROFILE_DOC, PROFILE_TURTLE);
}

/** Owner-only checks for fixtures where no other principal can access the in-memory pod. */
export const ownerOnlyFixtureChecks = {
  verifyPrivateDestination: async () => true,
  confirmPrivateWrite: async () => true,
} as const;

/** Keep legacy HTTP fault-injection fixtures available alongside the storage backend. */
export function testPodWriter(pod: MemoryPod, adapterId: string) {
  const privacy = ownerOnlyFixtureChecks;
  return pod.storage
    ? createStoragePodWriter({
        storage: pod.storage,
        container: adapterContainer(adapterId, TEST_POD_ROOT),
        webId: TEST_WEBID,
        ...privacy,
        typeIndex: { profileDocumentUrl: TEST_PROFILE_DOC },
      })
    : createFetchPodWriter({
        adapterId,
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: pod.fetch,
        ...privacy,
      });
}
