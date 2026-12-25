// AUTHORED-BY Claude Fable 5.2
/** Pod write and Type Index edges: refused mutations, unconditional writes, unreadable indexes
 * and an index that already exists but was never linked. */
import { RdfFetchError } from "@jeswr/fetch-rdf";
import type { StorageClient } from "@jeswr/storage-client";
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryPod,
  parseTurtle,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import { CLASSES } from "../core/vocab.js";
import { ResourceWriteError, writeResource } from "./resource.js";
import { writeStorageRdf } from "./storage-resource.js";
import {
  ProfileTypeIndexAnchor,
  readTypeIndex,
  TypeIndexDataset,
  TypeRegistration,
} from "./type-index.js";
import { ensureTypeRegistrations } from "./type-index-write.js";

const { namedNode, literal, quad } = DataFactory;
const DOC = `${TEST_POD_ROOT}notes/one.ttl`;
const dataset = () =>
  new Store([quad(namedNode(`${DOC}#it`), namedNode("https://schema.org/name"), literal("One"))]);
const REFUSED = { url: DOC, etag: null, status: 0, refused: true } as never;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("writeResource", () => {
  it("returns a guard's refusal without sending the request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(await writeResource(DOC, dataset(), { fetchImpl, guard: () => REFUSED })).toBe(REFUSED);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("uses the global fetch for a conditional Turtle PUT and refuses redirects", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(null, { status: 201, headers: { etag: '"v1"' } });
    });
    expect(await writeResource(DOC, dataset(), { createOnly: true })).toEqual({
      etag: '"v1"',
      status: 201,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(DOC);
    expect(sent[0]?.init.method).toBe("PUT");
    expect(sent[0]?.init.redirect).toBe("error");
    const headers = new Headers(sent[0]?.init.headers);
    expect(headers.get("content-type")).toBe("text/turtle");
    expect(headers.get("if-none-match")).toBe("*");
    expect(headers.get("if-match")).toBeNull();
    expect(String(sent[0]?.init.body)).toContain('"One"');
  });
  it("reports the status of a refused PUT", async () => {
    const fetchImpl = async () => new Response(null, { status: 412 });
    await expect(writeResource(DOC, dataset(), { etag: '"v1"', fetchImpl })).rejects.toMatchObject({
      name: "ResourceWriteError",
      status: 412,
      url: DOC,
    });
    await expect(writeResource(DOC, dataset(), { etag: '"v1"', fetchImpl })).rejects.toBeInstanceOf(
      ResourceWriteError,
    );
  });
});

describe("writeStorageRdf", () => {
  const storage = () => {
    const calls: { method: string; url: string; options: Record<string, unknown> }[] = [];
    const client = {
      async write(url: string, _body: string, options: Record<string, unknown>) {
        calls.push({ method: "write", url, options });
        return { url, etag: '"v2"' };
      },
      async writeRdf(url: string, _dataset: unknown, options: Record<string, unknown>) {
        calls.push({ method: "writeRdf", url, options });
        return { url, etag: '"v2"' };
      },
    } as unknown as StorageClient;
    return { client, calls };
  };
  it("refuses a write without any precondition", async () => {
    const { client, calls } = storage();
    await expect(writeStorageRdf(client, DOC, dataset(), {})).rejects.toThrow(
      "A conditional RDF write is required.",
    );
    expect(calls).toEqual([]);
  });
  it("returns a guard's refusal without touching storage", async () => {
    const { client, calls } = storage();
    expect(
      await writeStorageRdf(
        client,
        DOC,
        dataset(),
        { ifMatch: '"v1"' },
        undefined,
        {},
        false,
        () => REFUSED,
      ),
    ).toBe(REFUSED);
    expect(calls).toEqual([]);
  });
  it("detaches a finishing mutation from the caller's signal, and only then", async () => {
    const { client, calls } = storage();
    const signal = new AbortController().signal;
    await writeStorageRdf(client, DOC, dataset(), { ifMatch: '"v1"' }, signal, {}, true);
    await writeStorageRdf(
      client,
      DOC,
      dataset(),
      { ifMatch: '"v1"' },
      signal,
      {},
      false,
      () => undefined,
    );
    expect(calls.map((call) => call.method)).toEqual(["write", "write"]);
    expect(calls[0]?.options).toEqual({ contentType: "text/turtle", ifMatch: '"v1"' });
    expect(calls[1]?.options).toEqual({ contentType: "text/turtle", ifMatch: '"v1"', signal });
  });
});

describe("Type Index documents", () => {
  const Index = `${TEST_POD_ROOT}settings/privateTypeIndex.ttl`;
  it("lists only registrations that name a class", () => {
    const store = new Store();
    const index = new TypeIndexDataset(store, DataFactory);
    const complete = new TypeRegistration(`${Index}#a`, store, DataFactory);
    complete.markRegistration();
    complete.forClass = CLASSES.ExerciseAction;
    complete.instanceContainer = `${TEST_POD_ROOT}health/`;
    const classless = new TypeRegistration(`${Index}#b`, store, DataFactory);
    classless.markRegistration();
    classless.instanceContainer = `${TEST_POD_ROOT}orphan/`;
    expect(classless.forClass).toBeUndefined();
    expect(index.all()).toEqual([
      {
        forClass: CLASSES.ExerciseAction,
        instance: undefined,
        container: `${TEST_POD_ROOT}health/`,
      },
    ]);
    complete.forClass = undefined;
    expect(complete.forClass).toBeUndefined();
    expect(index.all()).toEqual([]);
  });
  it.each([403, 404])("reads an index answering %s as absent", async (status) => {
    expect(await readTypeIndex(Index, async () => new Response(null, { status }))).toBeUndefined();
  });
  it("propagates any other index read failure", async () => {
    await expect(
      readTypeIndex(Index, async () => new Response(null, { status: 500 })),
    ).rejects.toBeInstanceOf(RdfFetchError);
  });
  it("links and reuses an index that exists but was never linked from the profile", async () => {
    const pod = createMemoryPod();
    const existing = `<${Index}#kept> a <http://www.w3.org/ns/solid/terms#TypeRegistration> ;
      <http://www.w3.org/ns/solid/terms#forClass> <${CLASSES.Dataset}> ;
      <http://www.w3.org/ns/solid/terms#instanceContainer> <${TEST_POD_ROOT}kept/> .`;
    await pod.fetch(Index, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: existing,
    });
    const result = await ensureTypeRegistrations({
      webId: TEST_WEBID,
      profileDocumentUrl: TEST_PROFILE_DOC,
      podRoot: TEST_POD_ROOT,
      registrations: [{ forClass: CLASSES.ExerciseAction, container: `${TEST_POD_ROOT}health/` }],
      fetchImpl: pod.fetch,
    });
    expect(result).toEqual({ indexUrl: Index, added: 1, bootstrapped: true });
    expect(
      new ProfileTypeIndexAnchor(TEST_WEBID, pod.dataset(TEST_PROFILE_DOC), DataFactory)
        .privateIndex,
    ).toBe(Index);
    const containers = new TypeIndexDataset(pod.dataset(Index), DataFactory)
      .all()
      .map((location) => location.container)
      .sort();
    expect(containers).toEqual([`${TEST_POD_ROOT}health/`, `${TEST_POD_ROOT}kept/`]);
  });
  // The app beside an import sets up the same profile and index. Losing that race failed the
  // whole import: on a new pod, the first one a person tried.
  it.each(["the profile", "the index"])("starts again when %s changes meanwhile", async (which) => {
    const pod = createMemoryPod();
    const register = (forClass: string, name: string, fetchImpl: typeof fetch) =>
      ensureTypeRegistrations({
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        registrations: [{ forClass, container: `${TEST_POD_ROOT}${name}/` }],
        fetchImpl,
      });
    let raced = false;
    const racing: typeof fetch = async (input, init) => {
      const conditional = new Headers(init?.headers).has("if-match");
      const target = which === "the profile" ? TEST_PROFILE_DOC : Index;
      if (!raced && conditional && input === target) {
        raced = true;
        await register(CLASSES.Dataset, "other", pod.fetch);
      }
      return pod.fetch(input, init);
    };
    if (which === "the index") await register(CLASSES.Book, "books", pod.fetch);
    await register(CLASSES.ExerciseAction, "health", racing);
    expect(raced).toBe(true);
    const containers = new TypeIndexDataset(pod.dataset(Index), DataFactory)
      .all()
      .map(({ container }) => container);
    expect(containers).toEqual(
      expect.arrayContaining([`${TEST_POD_ROOT}health/`, `${TEST_POD_ROOT}other/`]),
    );
  });
  it("gives up, writing nothing, when the profile never stays as it was read", async () => {
    const pod = createMemoryPod();
    let refused = 0;
    const before = pod.get(TEST_PROFILE_DOC);
    await expect(
      ensureTypeRegistrations({
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        registrations: [{ forClass: CLASSES.ExerciseAction, container: `${TEST_POD_ROOT}health/` }],
        fetchImpl: async (input, init) => {
          if (init?.method !== "PUT" || input !== TEST_PROFILE_DOC) return pod.fetch(input, init);
          refused++;
          return new Response(null, { status: 412 });
        },
      }),
    ).rejects.toMatchObject({ status: 412 });
    expect(refused).toBe(5);
    expect(pod.get(TEST_PROFILE_DOC)).toBe(before);
  });
  it("refuses a storage-backed index update when the read carried no ETag", async () => {
    const calls: string[] = [];
    const profile = parseTurtle(
      `<${TEST_WEBID}> <http://www.w3.org/ns/pim/space#storage> <${TEST_POD_ROOT}> ;
        <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${Index}> .`,
      TEST_PROFILE_DOC,
    );
    const storage = {
      async readRdf(url: string) {
        calls.push(`read ${url}`);
        return { url, dataset: url === Index ? new Store() : profile, etag: null };
      },
      async write(url: string) {
        calls.push(`write ${url}`);
        return { url, etag: '"v2"' };
      },
      async writeRdf(url: string) {
        calls.push(`write ${url}`);
        return { url, etag: '"v2"' };
      },
    } as unknown as StorageClient;
    await expect(
      ensureTypeRegistrations({
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        registrations: [{ forClass: CLASSES.ExerciseAction, container: `${TEST_POD_ROOT}health/` }],
        storageFor: () => storage,
      }),
    ).rejects.toThrow("A conditional RDF write is required.");
    expect(calls).toEqual([`read ${TEST_PROFILE_DOC}`, `read ${Index}`]);
  });
});
