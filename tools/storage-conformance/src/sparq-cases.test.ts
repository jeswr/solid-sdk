// AUTHORED-BY Claude Opus 5.5
import { createAccessClient } from "@jeswr/pod-access";
import { readGrants } from "@jeswr/pod-access/roles";
import type { ChangeEvent, NotificationsClient, Subscription } from "@jeswr/pod-notifications";
import {
  fixtureFetch,
  type StorageFixture,
  storageFixtures,
} from "@jeswr/storage-capabilities/testing";
import type { StorageClient } from "@jeswr/storage-client";
import { describe, expect, test } from "vitest";
import { evaluateCase } from "./harness.js";
import { notifyScenarios } from "./notify-cases.js";
import {
  accessControlProbe,
  EXPOSED_HEADERS,
  headerTokens,
  sparqCases,
  sparqlProbe,
  visibleGraphs,
} from "./sparq-cases.js";
import { memoryTarget } from "./targets/memory.js";
import type { ConformanceCase, RunningTarget, TargetAuth } from "./types.js";

const BOB = "https://identity.example/bob-sq#me";
const ORIGIN = "https://suite.jeswr.org";

function sq(prefix: string): ConformanceCase {
  return sparqCases.find((item) => item.id.startsWith(prefix)) as ConformanceCase;
}

function withFeatures(target: RunningTarget, features: Partial<StorageClient["features"]>) {
  const storage = Object.create(target.storage) as StorageClient;
  Object.defineProperty(storage, "features", {
    value: { ...target.storage.features, ...features },
  });
  return { ...target, storage };
}

describe("SQ helpers and probes", () => {
  test("header tokens are case-insensitive and trimmed", () => {
    expect([...headerTokens(" Link,ETag , ")]).toEqual(["link", "etag"]);
    expect(headerTokens(null).size).toBe(0);
  });

  test("SPARQL and access-control probes witness absence on the reference fixture", async () => {
    const target = await memoryTarget("solid").start();
    expect(await sparqlProbe(target)).toBe(false);
    expect(await accessControlProbe(target)).toBe(true);
    expect(await accessControlProbe(await memoryTarget("lws").start())).toBe(false);
    const ok = { ...target, fetch: async () => new Response("{}") };
    expect(await sparqlProbe(ok)).toBe(true);
    await expect(sparqlProbe({ ...target, serviceEndpoints: undefined })).rejects.toThrow("route");
  });

  test("visible graphs keep only IRI bindings and require 200", async () => {
    const results = {
      results: {
        bindings: [
          { g: { type: "uri", value: "https://a/" } },
          { g: { type: "bnode", value: "b" } },
          {},
        ],
      },
    };
    expect([...(await visibleGraphs(async () => Response.json(results), "https://s/"))]).toEqual([
      "https://a/",
    ]);
    await expect(
      visibleGraphs(async () => new Response(null, { status: 403 }), "https://s/"),
    ).rejects.toThrow();
  });
});

describe("SQ scenarios on synthetic targets", () => {
  test("SQ-1 keeps bytes, ETags and containment across a restart", async () => {
    let restarts = 0;
    const target = {
      ...(await memoryTarget("solid").start()),
      restart: async () => {
        restarts++;
      },
    };
    await sq("SQ-1-").run(target);
    expect(restarts).toBe(1);
  });

  test("SQ-2 requires a healthy deployment", async () => {
    const target = await memoryTarget("solid").start();
    const unhealthy = {
      ...target,
      deployment: { health: `${target.root}livez` },
      fetch: async () => new Response(null, { status: 503 }),
    };
    await expect(sq("SQ-2-").run(unhealthy)).rejects.toThrow();
  });

  test("SQ-6 needs LWS mode, an RFC 9728 challenge and its metadata document", async () => {
    const solid = await memoryTarget("solid").start();
    const lws = await memoryTarget("lws").start();
    const metadata = `${lws.root}.well-known/oauth-protected-resource/`;
    const server: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url === metadata) return Response.json({ authorization_servers: [lws.root] });
      if (request.url.startsWith(lws.root) && request.headers.get("authorization") !== "Bearer t")
        return new Response(null, {
          status: 401,
          headers: { "WWW-Authenticate": `Bearer resource_metadata="${metadata}"` },
        });
      return new Response("ok");
    };
    const open = async (transport: typeof fetch) => {
      let active = true;
      return {
        fetch: (async (input, init) => {
          const request = new Request(input, init);
          if (active && request.url.startsWith(lws.root))
            request.headers.set("authorization", "Bearer t");
          return transport(request);
        }) as typeof fetch,
        async logout() {
          active = false;
        },
      };
    };
    const auth: TargetAuth = {
      anonymousFetch: server,
      login: open,
      restore: open,
      foreignUrl: "https://elsewhere.example/",
      transport: server,
    };
    await sq("SQ-6-").run({ ...lws, auth });
    // RFC 9728 is an LWS ask: a Solid target is not applicable, never a failure.
    const features = await (solid.resolveFeatures as () => Promise<never>)();
    expect(await evaluateCase(sq("SQ-6-"), { ...solid, auth }, features)).toEqual([
      { test: "SQ-6-rfc9728", status: "skip", feature: null, reason: "not-applicable:solid" },
    ]);
    const legacy = {
      ...auth,
      anonymousFetch: async () =>
        new Response(null, { status: 401, headers: { "WWW-Authenticate": 'Bearer as_uri="x"' } }),
    };
    await expect(sq("SQ-6-").run({ ...lws, auth: legacy })).rejects.toThrow("resource_metadata");
  });

  test("SQ-7 reports the missing npm LWS flag of the pinned wasm server", async () => {
    await expect(sq("SQ-7-").run(await memoryTarget("solid").start())).rejects.toMatchObject({
      reason: "sparq-gap:npm-lws-flag",
    });
  });

  test("SQ-9 requires the origin echo, every exposed header and a PUT preflight", async () => {
    const target = await memoryTarget("lws").start();
    const cors =
      (methods: string): typeof fetch =>
      async (input, init) => {
        const request = new Request(input, init);
        return new Response(null, {
          status: request.method === "OPTIONS" ? 204 : 200,
          headers: {
            "Access-Control-Allow-Origin": request.headers.get("origin") ?? "",
            "Access-Control-Expose-Headers": EXPOSED_HEADERS.join(", "),
            "Access-Control-Allow-Methods": methods,
          },
        });
      };
    await sq("SQ-9-").run({ ...target, fetch: cors("GET, PUT, DELETE") });
    await expect(sq("SQ-9-").run({ ...target, fetch: cors("GET") })).rejects.toThrow();
    await expect(sq("SQ-9-").run(target)).rejects.toMatchObject({ reason: "sparq-gap:cors" });
    expect(ORIGIN).toBe("https://suite.jeswr.org");
  });

  /** Bob's view on a WAC/ACP fixture, decided by the owner's actual policy. */
  function enforcing(target: RunningTarget) {
    const bobFetch: typeof fetch = async (input) => {
      const url = new Request(input).url;
      const { grants } = await readGrants(url, {
        fetch: target.fetch,
        root: target.root,
        kind: "document",
      });
      return grants.some((grant) => grant.agent.type === "webid" && grant.agent.id === BOB)
        ? new Response("shared", { headers: { "WAC-Allow": 'user="read",public=""' } })
        : new Response(null, { status: 403 });
    };
    return { ...target, secondIdentity: async () => ({ webId: BOB, fetch: bobFetch }) };
  }

  test("SQ-10 shares through ACP and reports a non-ACP Solid mode as a sparq gap", async () => {
    await sq("SQ-10-").run(enforcing(await memoryTarget("solid", { accessModel: "acp" }).start()));
    await expect(
      sq("SQ-10-").run(enforcing(await memoryTarget("solid").start())),
    ).rejects.toMatchObject({ reason: "sparq-gap:acp-in-solid-mode" });
  });

  test("SQ-4b lists exactly the graphs each principal can read", async () => {
    const base = await memoryTarget("lws").start();
    const endpoint = `${base.root}.sparql`;
    const owner = createAccessClient({
      storage: base.storage,
      storageId: base.root,
      identity: () => base.webId,
    });
    const created: string[] = [];
    const storage = Object.create(base.storage) as StorageClient;
    storage.create = async (...args: Parameters<StorageClient["create"]>) => {
      const result = await base.storage.create(...args);
      created.push(result.url);
      return result;
    };
    const graphs = async (filter: (url: string) => Promise<boolean>) => {
      const visible: string[] = [];
      for (const url of created) if (await filter(url)) visible.push(url);
      return Response.json({
        results: { bindings: visible.map((value) => ({ g: { type: "uri", value } })) },
      });
    };
    const target = withFeatures(
      {
        ...base,
        storage,
        fetch: async (input) =>
          new Request(input).url === endpoint ? graphs(async () => true) : base.fetch(input),
        secondIdentity: async () => ({
          webId: BOB,
          fetch: async () =>
            graphs(async (url) => (await owner.grants(url)).some((grant) => grant.agent === BOB)),
        }),
      },
      { serverSearch: { state: "available", evidence: "test", detail: { endpoint } } },
    );
    await sq("SQ-4b-").run(target);
    const leaky = {
      ...target,
      secondIdentity: async () => ({ webId: BOB, fetch: async () => graphs(async () => true) }),
    };
    await expect(sq("SQ-4b-").run(leaky)).rejects.toThrow("unshared graph");
  });

  test("SQ-4b requires an endpoint on an available serverSearch feature", async () => {
    const base = await memoryTarget("lws").start();
    const target = withFeatures(base, {
      serverSearch: { state: "available", evidence: "test", detail: {} },
    } as Partial<StorageClient["features"]>);
    await expect(sq("SQ-4b-").run(target)).rejects.toThrow("endpoint");
  });

  test("SQ-3 needs a probe-free description that advertises patch and move", async () => {
    const base = await memoryTarget("lws").start();
    const run = (name: string) => {
      const fixture = storageFixtures.find((item) => item.name === name) as StorageFixture;
      return sq("SQ-3-").run({ ...base, root: fixture.resource, fetch: fixtureFetch(fixture) });
    };
    // CSS advertises nothing, so discovery falls back to OPTIONS probes.
    await expect(run("css")).rejects.toThrow("zero probes");
    // The recorded sparq LWS description is read without probes but does not advertise move.
    await expect(run("sparq-lws")).rejects.toThrow("strictly equal");
  });
});

/** A scripted SDK client: events follow the storage operations the scenario performs. */
function scriptedNotifications(
  target: RunningTarget,
  { recursive = false, channel = "websocket" } = {},
) {
  let topic = "";
  const handlers = new Set<(event: ChangeEvent) => void>();
  const emit = (type: ChangeEvent["type"], object: string) => {
    if (!recursive && object !== topic && new URL(".", object).href !== topic) return;
    for (const handler of [...handlers]) handler({ type, object, via: "websocket" } as ChangeEvent);
  };
  const storage = Object.create(target.storage) as StorageClient;
  storage.create = async (...args: Parameters<StorageClient["create"]>) => {
    const result = await target.storage.create(...args);
    emit("Create", result.url);
    return result;
  };
  storage.write = async (...args: Parameters<StorageClient["write"]>) => {
    const result = await target.storage.write(...args);
    emit("Update", args[0]);
    return result;
  };
  storage.delete = async (...args: Parameters<StorageClient["delete"]>) => {
    await target.storage.delete(...args);
    emit("Delete", args[0]);
  };
  let state = "live";
  const subscription = {
    get state() {
      return state;
    },
    channel: "websocket",
    on(kind: string, handler: (event: ChangeEvent) => void) {
      if (kind !== "change") return () => undefined;
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    async close() {
      state = "closed";
    },
  } as unknown as Subscription;
  const factory = (() =>
    ({
      plan: () => ({ channel, reason: "scripted" }),
      subscribe: async ([url]: [string], opts: { depth: string; pollIntervalMs: number }) => {
        topic = url;
        expect(opts.depth).toBe(url.endsWith("/") ? "members" : "resource");
        expect(opts.pollIntervalMs).toBe(0);
        state = "live";
        return subscription;
      },
    }) as unknown as NotificationsClient) as never;
  return { target: { ...target, storage }, factory };
}

describe("SC-NOTIFY scenarios", () => {
  test("container and resource events arrive for create, update and delete", async () => {
    const { target, factory } = scriptedNotifications(await memoryTarget("solid").start());
    for (const scenario of notifyScenarios(factory).filter((item) => !item.channel))
      await scenario.run(target);
  });

  test("Solid members depth rejects a recursive subscription", async () => {
    const { target, factory } = scriptedNotifications(await memoryTarget("solid").start(), {
      recursive: true,
    });
    const depth = notifyScenarios(factory).find(
      (item) => item.id === "SC-NOTIFY-members-depth",
    ) as ConformanceCase;
    await expect(depth.run(target)).rejects.toThrow();
  });

  test("a polling plan fails", async () => {
    const base = await memoryTarget("solid").start();
    const polling = scriptedNotifications(base, { channel: "poll" });
    await expect(
      (notifyScenarios(polling.factory)[0] as ConformanceCase).run(polling.target),
    ).rejects.toThrow("notify-failed:no-push");
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("protocol applicability", () => {
  test("SQ-10 (ACP) does not apply to an LWS target", async () => {
    const lws = await memoryTarget("lws").start();
    const features = await (lws.resolveFeatures as () => Promise<never>)();
    expect(await evaluateCase(sq("SQ-10-"), lws, features)).toEqual([
      {
        test: "SQ-10-acp",
        status: "skip",
        feature: "accessControl",
        reason: "not-applicable:lws",
      },
    ]);
  });
});
