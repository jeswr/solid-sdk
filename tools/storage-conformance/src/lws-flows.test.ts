// AUTHORED-BY Claude Opus 5.5
/**
 * LWS flows that need a second principal's own pod client: SC-ACCESS (request, grant, revoke)
 * and SQ-4a (SSE revocation), against the memory LWS fixture with scripted enforcement.
 */
import { createAccessClient } from "@jeswr/pod-access";
import type { ChangeEvent, NotificationsClient, Subscription } from "@jeswr/pod-notifications";
import type { StorageClient } from "@jeswr/storage-client";
import { SolidLogStore } from "@jeswr/y-solid";
import { describe, expect, test, vi } from "vitest";
import { accessCases } from "./access-cases.js";
import { evaluateCase } from "./harness.js";
import { sparqScenarios } from "./sparq-cases.js";
import { memoryTarget } from "./targets/memory.js";
import type { ConformanceCase, RunningTarget } from "./types.js";

/** The grantee's pod client: the storage registered for its transport (no HTTP server here). */
const clients = new Map<unknown, StorageClient>();
vi.mock("@jeswr/storage-client", async (original) => {
  const actual = await original<typeof import("@jeswr/storage-client")>();
  return {
    ...actual,
    createPodClient: vi.fn(async (options: { fetch?: unknown }) => {
      const storage = clients.get(options.fetch);
      return storage ? { storage } : actual.createPodClient(options as never);
    }),
  };
});

const BOB = "https://identity.example/bob-lws#me";

/**
 * A grantee's SSE stream over the owner's real ODRL grants: changes under `parent` reach the
 * grantee while a grant exists; deleting the grant closes the stream with `reason`.
 */
function revocableStream(
  target: RunningTarget,
  { reason = "forbidden", leak = false }: { reason?: string; leak?: boolean } = {},
) {
  const changes = new Set<(event: ChangeEvent) => void>();
  const states = new Set<(state: string, why?: string) => void>();
  let state = "connecting";
  let revoked = false;
  const owner = createAccessClient({
    storage: target.storage,
    storageId: target.root,
    identity: () => target.webId,
  });
  const storage = Object.create(target.storage) as StorageClient;
  storage.create = async (...args: Parameters<StorageClient["create"]>) => {
    const result = await target.storage.create(...args);
    if (state === "live" && (!revoked || leak))
      for (const handler of [...changes])
        handler({ type: "Create", object: result.url, via: "sse" } as ChangeEvent);
    return result;
  };
  storage.delete = async (...args: Parameters<StorageClient["delete"]>) => {
    await target.storage.delete(...args);
    // The server re-checks the subscriber's access on every change and ends the stream.
    if (state === "live" && !(await owner.grants(args[0])).length) {
      revoked = true;
      setTimeout(() => {
        state = "closed";
        for (const handler of [...states]) handler("closed", reason);
      }, 0);
    }
  };
  const subscription = {
    get state() {
      return state;
    },
    channel: "sse",
    on(kind: string, handler: never) {
      const set = (kind === "change" ? changes : states) as Set<unknown>;
      set.add(handler);
      return () => set.delete(handler);
    },
    async close() {
      state = "closed";
    },
  } as unknown as Subscription;
  const factory = (() =>
    ({
      plan: () => ({ channel: "sse", reason: "scripted" }),
      subscribe: async () => {
        state = "live";
        return subscription;
      },
    }) as unknown as NotificationsClient) as never;
  const bobFetch: typeof fetch = (input, init) => target.fetch(input, init);
  clients.set(bobFetch, storage);
  const scripted = {
    ...target,
    storage,
    secondIdentity: async () => ({ webId: BOB, fetch: bobFetch }),
  };
  return { target: scripted, factory };
}

describe("SQ-4a SSE revocation", () => {
  const sq4a = (factory: never) =>
    sparqScenarios(factory).find((item) => item.id.startsWith("SQ-4a-")) as ConformanceCase;

  test("only runs on LWS targets offering SSE", async () => {
    const { target, factory } = revocableStream(await memoryTarget("lws").start());
    target.storage.features.liveUpdates = {
      state: "available",
      detail: { channels: ["webhook"] },
      evidence: "fixture",
    };
    expect(await evaluateCase(sq4a(factory), target, target.storage.features)).toMatchObject([
      { status: "skip", reason: "not-applicable:sse:offered-webhook" },
    ]);
    const solid = await memoryTarget("solid").start();
    expect(await evaluateCase(sq4a(factory), solid, solid.storage.features)).toMatchObject([
      { status: "skip", reason: "not-applicable:solid" },
    ]);
  });

  test("passes when revocation closes the stream as forbidden and nothing leaks", async () => {
    const { target, factory } = revocableStream(await memoryTarget("lws").start());
    await sq4a(factory).run(target);
  });

  test("fails when the stream closes for another reason", async () => {
    const { target, factory } = revocableStream(await memoryTarget("lws").start(), {
      reason: "network",
    });
    await expect(sq4a(factory).run(target)).rejects.toThrow("forbidden");
  });

  test("fails when a change after the revoke reaches the grantee", async () => {
    const { target, factory } = revocableStream(await memoryTarget("lws").start(), {
      leak: true,
    });
    await expect(sq4a(factory).run(target)).rejects.toThrow("after the revoke");
  });
});

/**
 * The memory fixture advertises no access-request service: add one, shaped as its grant
 * service, so the request step runs against real stored records.
 */
async function withRequests(target: RunningTarget): Promise<RunningTarget> {
  const endpoint = (await target.storage.create(target.root, null, { kind: "container" })).url;
  const grants = target.storage.features.accessGrants;
  const storage = Object.create(target.storage) as StorageClient;
  Object.defineProperty(storage, "features", {
    value: {
      ...target.storage.features,
      accessRequests: { ...grants, detail: { ...grants.detail, endpoint } },
    },
  });
  return { ...target, storage };
}

/** Bob's view of an LWS server: reads of the owner's resources follow the owner's ODRL grants. */
async function enforcingLws(base: RunningTarget, { sticky = false } = {}) {
  const target = await withRequests(base);
  const owner = createAccessClient({
    storage: target.storage,
    storageId: target.root,
    identity: () => target.webId,
  });
  let granted = false;
  const bobFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "GET") return target.fetch(request);
    const grants = await owner.grants(request.url);
    granted ||= grants.some((grant) => grant.agent === BOB);
    const allowed = grants.some((grant) => grant.agent === BOB) || (sticky && granted);
    return allowed ? new Response("shared") : new Response(null, { status: 403 });
  };
  clients.set(bobFetch, target.storage);
  return { ...target, secondIdentity: async () => ({ webId: BOB, fetch: bobFetch }) };
}

describe("SC-ACCESS on LWS", () => {
  const scenario = accessCases[0] as ConformanceCase;

  test("the grantee requests, the owner grants and then revokes", async () => {
    await scenario.run(await enforcingLws(await memoryTarget("lws").start()));
  });

  test("access that survives revocation fails the scenario", async () => {
    await expect(
      scenario.run(await enforcingLws(await memoryTarget("lws").start(), { sticky: true })),
    ).rejects.toThrow("Revocation must remove");
  });
});

test.each([
  "refused",
  "normal-close",
  "closing",
  "persisted",
])("SQ-5 requires a 4403 after a viewer edit without persistence (%s)", async (outcome) => {
  const code = outcome === "normal-close" ? 1000 : 4403;
  const base = await memoryTarget("lws").start();
  const viewer = Object.create(base.storage) as StorageClient;
  viewer.create = vi.fn(async () => {
    throw new Error("Viewer must not append to log");
  });
  const endpoint = `${base.root}tickets`;
  base.storage.features.realtimeCollab = {
    state: "available",
    evidence: "test",
    detail: { endpoint, protocols: ["https://jeswr.org/ns/solid-sd#y-protocol-v1"] },
  };
  let room = "";
  const bobFetch = vi.fn<typeof fetch>(async (input, init) => {
    room = ((await new Request(input, init).json()) as { room: string }).room;
    return Response.json({ url: "wss://memory-lws.example/ticket" });
  });
  clients.set(bobFetch, viewer);
  let updates = 0;
  class Viewer extends EventTarget {
    readyState = 1;
    constructor() {
      super();
      queueMicrotask(() => {
        this.dispatchEvent(new Event("open"));
        // y-websocket sync step 2 with an empty Yjs update.
        this.dispatchEvent(
          new MessageEvent("message", { data: new Uint8Array([0, 1, 2, 0, 0]).buffer }),
        );
        if (outcome === "closing") {
          this.readyState = 2;
          this.dispatchEvent(Object.assign(new Event("close"), { code }));
        }
      });
    }
    send(data: Uint8Array) {
      if (data[0] === 0 && data[1] === 2) {
        updates++;
        const close = () => this.dispatchEvent(Object.assign(new Event("close"), { code }));
        if (outcome === "persisted") {
          void new SolidLogStore({ storage: base.storage, container: room })
            .append(data.slice(3))
            .then(close);
        } else queueMicrotask(close);
      }
    }
    close() {}
  }
  vi.stubGlobal("WebSocket", Viewer);
  try {
    const scenario = sparqScenarios().find((s) => s.id === "SQ-5-read-only") as ConformanceCase;
    const result = scenario.run({
      ...base,
      secondIdentity: async () => ({ webId: BOB, fetch: bobFetch }),
    });
    if (outcome === "refused") await result;
    else await expect(result).rejects.toThrow();
    expect(updates).toBe(outcome === "closing" ? 0 : 1);
    expect(viewer.create).not.toHaveBeenCalled();
    expect(bobFetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: "POST" }));
  } finally {
    vi.unstubAllGlobals();
    clients.delete(bobFetch);
    await base.stop();
  }
});
