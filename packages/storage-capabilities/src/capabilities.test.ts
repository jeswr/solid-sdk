// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.1-Sol
import { describe, expect, test, vi } from "vitest";
import { createMemoryCache } from "./cache.js";
import { capabilities, discoverStorage } from "./capabilities.js";
import { resolveStorageDescription } from "./resolve.js";
import {
  cssStorage,
  essStorage,
  fixtureFetch,
  nssStorage,
  sparqLwsStorage,
  storageFixtures,
} from "./testing.js";
import type { DescriptionCache, ResolveOptions } from "./types.js";

function options(fetch: typeof globalThis.fetch): ResolveOptions {
  return { fetch, cache: createMemoryCache(), now: () => 1000 };
}

describe("capabilities() over the ADR-002 fixtures", () => {
  test("CSS: websocket live updates (webhook ignored), WAC and N3/SPARQL patch via one probe", async () => {
    const fetch = fixtureFetch(cssStorage);
    const opts = options(fetch);
    const features = await capabilities(cssStorage.resource, opts);
    expect(features.protocol).toBe("solid");
    expect(features.liveUpdates).toMatchObject({
      state: "available",
      detail: {
        channels: ["websocket"],
        endpoint: "https://css.example/.notifications/WebSocketChannel2023/",
      },
    });
    expect(features.accessControl).toMatchObject({ state: "available", detail: { model: "wac" } });
    expect(features.patch.detail.formats).toEqual({
      "text/turtle": ["text/n3", "application/sparql-update"],
    });
    expect(fetch.calls).toEqual([
      "HEAD https://css.example/alice/notes/today.ttl",
      "HEAD https://css.example/alice/notes/",
      "HEAD https://css.example/alice/",
      "GET https://css.example/.well-known/solid",
      "OPTIONS https://css.example/alice/",
      "HEAD https://css.example/alice/.acl",
    ]);
    // Description and probe are cached together: a sibling needs no network.
    fetch.calls.length = 0;
    expect(await capabilities(`${cssStorage.root}other`, opts)).toEqual(features);
    expect(fetch.calls).toEqual([]);
  });

  test("sparq LWS: webhook live updates, server type index, ODRL grants, move unknown, paging; never probed", async () => {
    const fetch = fixtureFetch(sparqLwsStorage);
    const features = await capabilities(sparqLwsStorage.resource, options(fetch));
    expect(features).toMatchObject({
      protocol: "lws",
      liveUpdates: { state: "available", detail: { channels: ["webhook"] } },
      typeIndex: { state: "available", detail: { mode: "server" } },
      accessControl: { state: "available", detail: { model: "odrl-grants" } },
      move: { state: "unknown" },
      pagination: { state: "available" },
    });
    expect(fetch.calls.some((call) => call.startsWith("OPTIONS"))).toBe(false);
  });

  test("ESS: ACP wins over WAC-Allow through the probe", async () => {
    const fetch = fixtureFetch(essStorage);
    const features = await capabilities(essStorage.resource, options(fetch));
    expect(features.accessControl).toEqual({
      state: "available",
      evidence: "header:Link",
      detail: { model: "acp" },
    });
    expect(features.liveUpdates.detail.channels).toEqual(["websocket"]);
  });

  test("NSS: legacy websockets only; probe finds WAC and SPARQL Update", async () => {
    const fetch = fixtureFetch(nssStorage);
    const opts = options(fetch);
    const description = await resolveStorageDescription(nssStorage.resource, opts);
    expect(description).toMatchObject({ root: nssStorage.root, sources: ["probe"] });
    const features = await capabilities(nssStorage.resource, opts);
    expect(features.liveUpdates.detail).toEqual({
      channels: ["legacy-ws"],
      endpoint: "wss://nss.example/",
    });
    expect(features.serverSearch.state).toBe("unknown");
    expect(features.realtimeCollab.state).toBe("unknown");
    expect(features.accessControl.detail.model).toBe("wac");
    expect(features.patch.detail.formats).toEqual({ "text/turtle": ["application/sparql-update"] });
  });

  test.each(storageFixtures)("fixture $name resolves to its declared root", async (fixture) => {
    const description = await resolveStorageDescription(
      fixture.resource,
      options(fixtureFetch(fixture)),
    );
    expect(description.root).toBe(fixture.root);
  });
});

describe("capabilities() probing policy", () => {
  test("a failed probe keeps features unknown and is retried on the next call", async () => {
    const replay = fixtureFetch(cssStorage);
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) =>
      init?.method === "OPTIONS" || (init?.method === "HEAD" && String(input) === cssStorage.root)
        ? Promise.reject(new TypeError("offline"))
        : replay(input, init),
    );
    const opts = { ...options(fetch), seedHeaders: undefined };
    // Discover first (the root HEAD succeeds through the replay), then break the probe.
    await resolveStorageDescription(cssStorage.resource, { ...opts, fetch: replay });
    const features = await capabilities(cssStorage.resource, opts);
    expect(features.accessControl.state).toBe("unknown");
    expect(features.patch.state).toBe("unknown");
    fetch.mockImplementation(replay);
    expect((await capabilities(cssStorage.resource, opts)).accessControl.state).toBe("available");
  });

  test("CSS 7.2 ACP whose ACR HEAD fails once: unknown, and asked again on the next call", async () => {
    // dec16 delta N2. OPTIONS carries no Link or WAC-Allow; only the root HEAD links the ACR.
    const root = cssStorage.root;
    const fixture = {
      ...cssStorage,
      responses: {
        ...cssStorage.responses,
        [`OPTIONS ${root}`]: {
          status: 204,
          headers: { allow: "OPTIONS, HEAD, GET, PATCH", "accept-patch": "text/n3" },
        },
        [`HEAD ${root}`]: {
          status: 200,
          headers: {
            link: `${cssStorage.responses[`HEAD ${root}`]?.headers?.link}, <${root}.acr>; rel="acl"`,
          },
        },
      },
    };
    const replay = fixtureFetch(fixture);
    let failures = 1;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "HEAD" && String(input) === `${root}.acr` && failures-- > 0)
        return new Response(null, { status: 503 });
      if (init?.method === "HEAD" && String(input) === `${root}.acr`)
        return new Response(null, {
          status: 401,
          headers: { link: '<http://www.w3.org/ns/solid/acp#AccessControlResource>; rel="type"' },
        });
      return replay(input, init);
    });
    const opts = { fetch, cache: createMemoryCache() };
    const features = await capabilities(cssStorage.resource, opts);
    expect(features.accessControl).toEqual({
      state: "unknown",
      evidence: "header:none",
      detail: { model: "none" },
    });
    expect(features.patch.state).toBe("available");
    // Kept, that answer would hold for everyone sharing the cache until the description expires.
    expect((await capabilities(cssStorage.resource, opts)).accessControl).toMatchObject({
      state: "available",
      detail: { model: "acp" },
    });
    const calls = fetch.mock.calls.length;
    await capabilities(cssStorage.resource, opts);
    expect(fetch.mock.calls.length).toBe(calls);
  });

  test.each([
    [501, false],
    [405, false],
    [503, true],
    [429, true],
    [408, true],
  ])("after an OPTIONS answered %s that settles nothing, the next call asks again: %s", async (status, again) => {
    const replay = fixtureFetch(cssStorage);
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "OPTIONS") return new Response(null, { status });
      const response = await replay(input, init);
      const headers = new Headers(response.headers);
      headers.delete("wac-allow");
      const body = init?.method === "HEAD" ? null : response.body;
      return new Response(body, { status: response.status, headers });
    });
    const opts = { fetch, cache: createMemoryCache() };
    expect((await capabilities(cssStorage.resource, opts)).accessControl.state).toBe("unknown");
    const calls = fetch.mock.calls.length;
    await capabilities(cssStorage.resource, opts);
    expect(fetch.mock.calls.length > calls).toBe(again);
  });

  test.each([
    ["the OPTIONS fails but the HEAD tells all", "OPTIONS", false],
    ["the linked document couldn't be checked", "acl", true],
  ])("a fault is kept only when it cost nothing: %s", async (_name, broken, again) => {
    const { root } = cssStorage;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const acl = String(input) === `${root}.acl`;
      if (broken === (acl ? "acl" : init?.method)) return new Response(null, { status: 503 });
      if (acl) return new Response(null, { status: 401 });
      const response = await fixtureFetch(cssStorage)(input, init);
      if (init?.method === "GET") return response;
      return new Response(null, { headers: { link: `<${root}.acl>; rel="acl"` } });
    });
    const opts = { fetch, cache: createMemoryCache() };
    await resolveStorageDescription(cssStorage.resource, {
      ...opts,
      fetch: fixtureFetch(cssStorage),
    });
    const wac = { state: "available", detail: { model: "wac" } };
    expect((await capabilities(cssStorage.resource, opts)).accessControl).toMatchObject(wac);
    const calls = fetch.mock.calls.length;
    expect((await capabilities(cssStorage.resource, opts)).accessControl).toMatchObject(wac);
    expect(fetch.mock.calls.length > calls).toBe(again);
  });

  test("an aborted probe rethrows", async () => {
    const replay = fixtureFetch(cssStorage);
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) => {
      if (init?.method === "OPTIONS") {
        controller.abort();
        return Promise.reject(new DOMException("aborted", "AbortError"));
      }
      return replay(input, init);
    });
    await expect(
      capabilities(cssStorage.resource, { ...options(fetch), signal: controller.signal }),
    ).rejects.toMatchObject({ code: "network" });
  });

  test("non-CapabilitiesError failures from the probe propagate", async () => {
    const replay = fixtureFetch(cssStorage);
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) =>
      init?.method === "OPTIONS"
        ? Promise.resolve(
            Object.defineProperty(new Response(null), "headers", {
              get() {
                throw new RangeError("broken headers");
              },
            }),
          )
        : replay(input, init),
    );
    await expect(capabilities(cssStorage.resource, options(fetch))).rejects.toThrow(
      "broken headers",
    );
  });

  test("does not probe when the description already settles accessControl and patch", async () => {
    const fetch = fixtureFetch({
      ...cssStorage,
      responses: {
        ...cssStorage.responses,
        "GET https://css.example/.well-known/solid": {
          status: 200,
          headers: { "content-type": "text/turtle" },
          body: `@prefix ssd: <https://jeswr.org/ns/solid-sd#> .
<https://css.example/alice/> <https://www.w3.org/ns/lws#capability>
  [ a ssd:AccessControl ; ssd:model ssd:WAC ] ,
  [ a ssd:PatchSupport ; ssd:format [ ssd:source "text/turtle" ; ssd:patchType "text/n3" ] ] .`,
        },
      },
    });
    const features = await capabilities(cssStorage.resource, options(fetch));
    expect(features.accessControl.evidence).toBe("solid-description:AccessControl");
    expect(features.patch.evidence).toBe("solid-description:PatchSupport");
    expect(fetch.calls.some((call) => call.startsWith("OPTIONS"))).toBe(false);
  });

  test("a probe finishing after invalidation does not resurrect the record", async () => {
    const replay = fixtureFetch(cssStorage);
    const cache = createMemoryCache();
    let release: () => void = () => undefined;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "OPTIONS") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return replay(input, init);
    });
    const pending = capabilities(cssStorage.resource, { fetch, cache, now: () => 1000 });
    await vi.waitFor(() =>
      expect(fetch.mock.calls.some(([, init]) => init?.method === "OPTIONS")).toBe(true),
    );
    await cache.delete(cssStorage.root);
    release();
    expect((await pending).accessControl.detail.model).toBe("wac");
    expect(await cache.get(cssStorage.root)).toBeUndefined();
  });

  test("a probe finishing after the record was replaced does not overwrite it", async () => {
    const replay = fixtureFetch(cssStorage);
    const cache = createMemoryCache();
    let release: () => void = () => undefined;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "OPTIONS") {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return replay(input, init);
    });
    const pending = capabilities(cssStorage.resource, { fetch, cache, now: () => 1000 });
    await vi.waitFor(() =>
      expect(fetch.mock.calls.some(([, init]) => init?.method === "OPTIONS")).toBe(true),
    );
    const record = await cache.get(cssStorage.root);
    if (!record) throw new Error("missing record");
    const replaced = { description: { ...record.description, fetchedAt: 2000 } };
    await cache.set(cssStorage.root, replaced);
    release();
    await pending;
    expect(await cache.get(cssStorage.root)).toEqual(replaced);
  });

  test("custom caches without attachProbe never persist the probe (no non-atomic write)", async () => {
    const inner = createMemoryCache();
    const set = vi.fn(inner.set);
    const cache: DescriptionCache = {
      get: (id) => inner.get(id),
      set,
      delete: (id) => inner.delete(id),
      lookupPrefix: (url) => inner.lookupPrefix(url),
      rememberPrefix: (root, id) => inner.rememberPrefix(root, id),
    };
    const fetch = fixtureFetch(cssStorage);
    const features = await capabilities(cssStorage.resource, { fetch, cache, now: () => 1000 });
    expect(features.accessControl.detail.model).toBe("wac");
    expect((await cache.get(cssStorage.root))?.probe).toBeUndefined();
    // Only the resolver's description write happened.
    expect(set).toHaveBeenCalledTimes(1);
    fetch.calls.length = 0;
    await capabilities(cssStorage.resource, { fetch, cache, now: () => 1000 });
    expect(fetch.calls.filter((call) => call.startsWith("OPTIONS"))).toHaveLength(1);
  });

  test("uses the shared default cache when none is given", async () => {
    const fetch = fixtureFetch(essStorage);
    await capabilities(essStorage.resource, { fetch, now: () => 1000 });
    fetch.calls.length = 0;
    await capabilities(essStorage.resource, { fetch, now: () => 1000 });
    expect(fetch.calls).toEqual([]);
  });
});

describe("fixtureFetch", () => {
  test("replays Request objects, defaults to GET, and 404s unknown requests", async () => {
    const fetch = fixtureFetch(sparqLwsStorage);
    const response = await fetch(new Request("https://lws.example/.well-known/storage"));
    expect(response.status).toBe(200);
    expect((await fetch("https://lws.example/missing")).status).toBe(404);
    expect(
      (await fetch(new Request("https://lws.example/data/file", { method: "HEAD" }))).headers.get(
        "link",
      ),
    ).toContain("lws#storage");
    expect(fetch.calls).toEqual([
      "GET https://lws.example/.well-known/storage",
      "GET https://lws.example/missing",
      "HEAD https://lws.example/data/file",
    ]);
  });
});

describe("discoverStorage()", () => {
  const root = "https://css72.example/alice/";
  /** As Community Solid Server 7.2 answers: access links on HEAD only, none on OPTIONS. */
  function css72(over: Partial<Record<string, () => Promise<Response>>> = {}) {
    const calls: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const call = `${init?.method} ${String(input)}`;
      calls.push(call);
      const own = over[call];
      if (own) return own();
      if (call.startsWith("GET"))
        return new Response(`<${root}> a <http://www.w3.org/ns/pim/space#Storage> .`, {
          headers: { "content-type": "text/turtle" },
        });
      if (call === `HEAD ${root}`)
        return new Response(null, {
          headers: {
            link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type", <.acl>; rel="acl", </.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"',
          },
        });
      return new Response(null, { status: call.startsWith("OPTIONS") ? 204 : 200 });
    };
    return { fetch, calls };
  }

  test("gives what the description and capabilities() give", async () => {
    for (const fixture of storageFixtures) {
      const { description, features } = await discoverStorage(
        fixture.resource,
        options(fixtureFetch(fixture)),
      );
      const expected = options(fixtureFetch(fixture));
      expect(description).toEqual(await resolveStorageDescription(fixture.resource, expected));
      expect(features).toEqual(await capabilities(fixture.resource, expected));
    }
    const early = css72();
    const later = css72();
    expect((await discoverStorage(root, options(early.fetch))).features).toEqual(
      await capabilities(root, options(later.fetch)),
    );
    expect(early.calls).toHaveLength(4);
    expect(later.calls).toHaveLength(5);
  });

  test("probes a Solid root while its description is read, from the root's own HEAD", async () => {
    let answer = (_: Response) => {};
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const { fetch, calls } = css72({
      "GET https://css72.example/.well-known/solid": () => held,
    });
    const opts = options(fetch);
    const discovering = discoverStorage(root, opts);
    const all = [
      `HEAD ${root}`,
      "GET https://css72.example/.well-known/solid",
      `OPTIONS ${root}`,
      `HEAD ${root}.acl`,
    ];
    // Nothing waits for the description but the answer itself.
    await vi.waitFor(() => expect(calls).toEqual(all));
    answer(new Response("", { headers: { "content-type": "text/turtle" } }));
    expect((await discovering).features.accessControl.detail.model).toBe("wac");
    // Cached: neither the description nor the probe is asked for again.
    await discoverStorage(`${root}other`, opts);
    expect(calls).toEqual(all);
  });

  test("asks for the root itself when the headers in hand answered another request", async () => {
    const seeded = css72();
    const { headers } = await seeded.fetch(root, { method: "HEAD" });
    seeded.calls.length = 0;
    await discoverStorage(root, { ...options(seeded.fetch), seedHeaders: headers });
    expect(seeded.calls).toContain(`HEAD ${root}`);
    const queried = css72({
      [`HEAD ${root}?a`]: () => css72().fetch(root, { method: "HEAD" }),
    });
    await discoverStorage(`${root}?a`, options(queried.fetch));
    expect(queried.calls).toContain(`HEAD ${root}`);
  });

  test("the root's HEAD stands in for a refused OPTIONS; an ACR behind it still means ACP", async () => {
    const { fetch, calls } = css72({
      [`OPTIONS ${root}`]: async () => new Response(null, { status: 405 }),
      [`HEAD ${root}.acl`]: async () =>
        new Response(null, {
          status: 401,
          headers: {
            link: '<http://www.w3.org/ns/solid/acp#AccessControlResource>; rel="type"',
          },
        }),
    });
    const { features } = await discoverStorage(root, options(fetch));
    expect(features.accessControl.detail.model).toBe("acp");
    expect(calls).toHaveLength(4);
  });

  test("an unverified access document leaves the model unknown, and an abort ends discovery", async () => {
    const refused = css72({
      [`HEAD ${root}.acl`]: () => Promise.reject(new TypeError("offline")),
    });
    const { features } = await discoverStorage(root, options(refused.fetch));
    expect(features.accessControl.state).not.toBe("available");
    const controller = new AbortController();
    const left = css72({
      [`HEAD ${root}.acl`]: async () => {
        controller.abort(new Error("left"));
        throw controller.signal.reason;
      },
    });
    await expect(
      discoverStorage(root, { ...options(left.fetch), signal: controller.signal }),
    ).rejects.toThrow();
  });
});
