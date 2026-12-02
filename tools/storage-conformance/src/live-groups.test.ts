// AUTHORED-BY Claude Opus 5.5

import { readGrants } from "@jeswr/pod-access/roles";
import type { ChangeEvent, Subscription } from "@jeswr/pod-notifications";
import { StorageError } from "@jeswr/storage-client";
import { describe, expect, test } from "vitest";
import { accessCases, solidShareRevoke, wacAllowUser } from "./access-cases.js";
import { authCases, authRoundtrip, observedTransport, restoreRoundtrip } from "./auth-cases.js";
import { container, text } from "./case-helpers.js";
import { storageCases } from "./cases.js";
import { facilityPresent, SECOND_IDENTITY } from "./facilities.js";
import { ConformanceGap, evaluateCase, runTarget } from "./harness.js";
import {
  live,
  nextEvent,
  notifyCases,
  notifyProbe,
  probeSubscription,
  pushSubscription,
} from "./notify-cases.js";
import { casesFor, sparqCases } from "./sparq-cases.js";
import { realtimeProbe, StorageUpdateStore, syncCases } from "./sync-cases.js";
import { memoryTarget } from "./targets/memory.js";
import type { ConformanceCase, ConformanceTarget, RunningTarget, TargetAuth } from "./types.js";

const BOB = "https://identity.example/bob-real#me";

async function memory(protocol: "solid" | "lws" = "solid") {
  return memoryTarget(protocol).start();
}

/** A tiny protected server: `root` needs `Bearer good`; everything else is public. */
function fakeAuth(root: string, faults: { leak?: boolean; sticky?: boolean } = {}): TargetAuth {
  const server: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(root)) return new Response("public");
    return request.headers.get("authorization") === "Bearer good"
      ? new Response("private")
      : new Response(null, { status: 401 });
  };
  const open = async (transport: typeof fetch) => {
    let active = true;
    return {
      fetch: (async (input, init) => {
        const request = new Request(input, init);
        const inside = request.url.startsWith(root);
        if (!active && !faults.sticky && inside) return transport(request);
        if (inside || faults.leak) request.headers.set("authorization", "Bearer good");
        return transport(request);
      }) as typeof fetch,
      async logout() {
        active = false;
      },
    };
  };
  return {
    anonymousFetch: server,
    login: (transport) => open((input, init) => transport(new Request(input, init))),
    restore: (transport) => open((input, init) => transport(new Request(input, init))),
    foreignUrl: "https://elsewhere.example/",
    transport: server,
  };
}

describe("facilities", () => {
  test("fixed-owner memory targets witness the absence of auth and a second identity", async () => {
    const target = await memory();
    expect(await facilityPresent("authentication", target)).toBe(false);
    expect(await facilityPresent("secondIdentity", target)).toBe(false);
    expect(await facilityPresent("restart", target)).toBe(false);
    expect(await facilityPresent("deployment", target)).toBe(false);
    await expect(target.authFetchFor(SECOND_IDENTITY)).rejects.toBeInstanceOf(StorageError);
  });

  test("hidden facilities are detected rather than reported absent", async () => {
    const target = await memory();
    const challenged = {
      ...target,
      anonymousFetch: async () => new Response(null, { status: 401 }),
    };
    expect(await facilityPresent("authentication", challenged)).toBe(true);
    const second = { ...target, authFetchFor: async () => target.fetch };
    expect(await facilityPresent("secondIdentity", second)).toBe(true);
    const broken = { ...target, anonymousFetch: async () => new Response(null, { status: 500 }) };
    await expect(facilityPresent("authentication", broken)).rejects.toThrow();
    const failing = {
      ...target,
      authFetchFor: async () => {
        throw new Error("network");
      },
    };
    await expect(facilityPresent("secondIdentity", failing)).rejects.toThrow("network");
    expect(await facilityPresent("restart", { ...target, restart: async () => undefined })).toBe(
      true,
    );
  });

  test("the harness reports undeclared facilities and failing witnesses", async () => {
    const target = await memory();
    const features = await (
      target.resolveFeatures as () => ReturnType<NonNullable<RunningTarget["resolveFeatures"]>>
    )();
    const scenario: ConformanceCase = {
      id: "X-auth",
      requires: [],
      needs: ["authentication"],
      async run() {},
    };
    // The owner's session reads the root; only an uncredentialed read reveals the challenge.
    const hidden = {
      ...target,
      fetch: async () => new Response("owner"),
      anonymousFetch: async () => new Response(null, { status: 403 }),
    };
    expect(await evaluateCase(scenario, hidden, features)).toEqual([
      {
        test: "X-auth:absence:authentication",
        status: "fail",
        feature: "authentication",
        reason: "facility-undeclared:authentication",
      },
      {
        test: "X-auth",
        status: "fail",
        feature: "authentication",
        reason: "target-lacks:authentication",
      },
    ]);
    const broken = { ...target, anonymousFetch: async () => new Response(null, { status: 500 }) };
    expect((await evaluateCase(scenario, broken, features))[0]?.reason).toBe(
      "absence-check-failed:authentication",
    );
    const declared = { ...target, auth: fakeAuth(target.root) };
    expect(await evaluateCase(scenario, declared, features)).toEqual([
      { test: "X-auth", status: "pass", feature: null, reason: null },
    ]);
  });

  test("named gaps are reported with their stable reason", async () => {
    const target = await memory();
    const features = await (
      target.resolveFeatures as () => ReturnType<NonNullable<RunningTarget["resolveFeatures"]>>
    )();
    const gap: ConformanceCase = {
      id: "X-gap",
      requires: [],
      async run() {
        throw new ConformanceGap("sparq-gap:example");
      },
    };
    expect((await evaluateCase(gap, target, features))[0]?.reason).toBe("sparq-gap:example");
    expect(() => new ConformanceGap("Not a reason")).toThrow(TypeError);
  });

  test("an unavailable target is a visible skip and is never started", async () => {
    let started = false;
    const target: ConformanceTarget = {
      name: "absent",
      unavailable: () => "target-unavailable:EXAMPLE_BIN",
      async start() {
        started = true;
        throw new Error("unreachable");
      },
    };
    expect(await runTarget(target, storageCases)).toEqual({
      target: "absent",
      results: [
        { test: "start", status: "skip", feature: null, reason: "target-unavailable:EXAMPLE_BIN" },
      ],
    });
    expect(started).toBe(false);
  });
});

describe("SC-AUTH", () => {
  test("passes against a server that challenges, scopes and clears credentials", async () => {
    const auth = fakeAuth("https://pod.example/");
    await authRoundtrip("https://pod.example/", auth, auth.transport);
    const wire = observedTransport(auth.transport);
    await wire.fetch("https://pod.example/", { headers: { DPoP: "proof" } });
    expect(wire.records).toEqual([{ url: "https://pod.example/", credentialed: true }]);
  });

  test("fails when credentials leave the boundary or survive logout", async () => {
    const leak = fakeAuth("https://pod.example/", { leak: true }) as TargetAuth;
    await expect(authRoundtrip("https://pod.example/", leak, leak.transport)).rejects.toThrow(
      "boundary",
    );
    const sticky = fakeAuth("https://pod.example/", { sticky: true }) as TargetAuth;
    await expect(authRoundtrip("https://pod.example/", sticky, sticky.transport)).rejects.toThrow(
      "Logout",
    );
    const open = { ...leak, anonymousFetch: async () => new Response("public") };
    await expect(authRoundtrip("https://pod.example/", open, leak.transport)).rejects.toThrow(
      "challenge",
    );
  });

  test("a logged-out session that rejects requests counts as cleared", async () => {
    const auth = fakeAuth("https://pod.example/");
    const rejecting: TargetAuth = {
      ...auth,
      async login(transport) {
        const session = await auth.login(transport);
        let active = true;
        return {
          fetch: (async (input, init) => {
            if (!active) throw new TypeError("logged out");
            return session.fetch(input, init);
          }) as typeof fetch,
          async logout() {
            active = false;
          },
        };
      },
      foreignUrl: "not a url",
    };
    await authRoundtrip("https://pod.example/", rejecting, auth.transport);
  });

  test("the scenario uses the declared facility", async () => {
    const target = await memory();
    const auth = fakeAuth(target.root);
    await expect(authCases[0]?.run({ ...target, auth })).resolves.toBeUndefined();
  });

  test("restore reuses a persisted session and clears it on logout", async () => {
    const auth = fakeAuth("https://pod.example/");
    await restoreRoundtrip("https://pod.example/", auth, auth.transport);
    const sticky = fakeAuth("https://pod.example/", { sticky: true });
    await expect(
      restoreRoundtrip("https://pod.example/", sticky, sticky.transport),
    ).rejects.toThrow("Logout");
    const blank: TargetAuth = {
      ...auth,
      restore: async () => ({ fetch: auth.anonymousFetch, async logout() {} }),
    };
    await expect(restoreRoundtrip("https://pod.example/", blank, auth.transport)).rejects.toThrow();
  });

  test("a target without session persistence reports a stable restore gap", async () => {
    const { restore: _unused, ...auth } = fakeAuth("https://pod.example/");
    await expect(
      restoreRoundtrip("https://pod.example/", auth, auth.transport),
    ).rejects.toMatchObject({
      reason: "sdk-gap:session-restore",
    });
    const target = await memory();
    const rows = await evaluateCase(
      authCases[1] as ConformanceCase,
      { ...target, auth },
      target.storage.features,
    );
    expect(rows[0]).toMatchObject({ status: "fail", reason: "sdk-gap:session-restore" });
  });

  test("the restore scenario uses the declared facility", async () => {
    const target = await memory();
    const auth = fakeAuth(target.root);
    await expect(authCases[1]?.run({ ...target, auth })).resolves.toBeUndefined();
  });
});

/** A scripted subscription so notification helpers can be exercised without a server. */
function scripted() {
  const change = new Set<(event: ChangeEvent) => void>();
  const state = new Set<(state: string) => void>();
  const subscription = {
    state: "connecting",
    on(kind: string, handler: never) {
      const set = kind === "change" ? change : state;
      set.add(handler);
      return () => set.delete(handler);
    },
    async close() {},
  } as unknown as Subscription;
  return {
    subscription,
    emit: (event: Partial<ChangeEvent>) => {
      for (const handler of [...change]) handler(event as ChangeEvent);
    },
    move: (next: string) => {
      for (const handler of [...state]) handler(next);
    },
  };
}

describe("SC-NOTIFY helpers", () => {
  test("nextEvent filters and times out", async () => {
    const s = scripted();
    const pending = nextEvent(s.subscription, (event) => event.object === "b", 1_000);
    s.emit({ object: "a" });
    s.emit({ object: "b" });
    expect((await pending).object).toBe("b");
    await expect(nextEvent(s.subscription, () => true, 5)).rejects.toThrow("in time");
  });

  test("live resolves, rejects on close and times out", async () => {
    const s = scripted();
    const ready = live(s.subscription, 1_000);
    s.move("degraded");
    s.move("live");
    await ready;
    const closed = live(s.subscription, 1_000);
    s.move("closed");
    await expect(closed).rejects.toThrow("closed");
    await expect(live(s.subscription, 5)).rejects.toThrow("live");
    await expect(live({ state: "live" } as unknown as Subscription, 5)).resolves.toBeUndefined();
  });

  test("the probe needs a trusted route and fails closed on unexpected answers", async () => {
    const target = await memory();
    expect(await notifyProbe(target)).toBe(false);
    expect(await realtimeProbe(target)).toBe(false);
    await expect(notifyProbe({ ...target, serviceEndpoints: undefined })).rejects.toThrow("route");
    await expect(realtimeProbe({ ...target, serviceEndpoints: undefined })).rejects.toThrow(
      "route",
    );
    const ok = { ...target, fetch: async () => new Response("{}", { status: 201 }) };
    expect(await notifyProbe(ok)).toBe(true);
    expect(await realtimeProbe(ok)).toBe(true);
    const denied = { ...target, fetch: async () => new Response(null, { status: 401 }) };
    await expect(notifyProbe(denied)).rejects.toThrow();
  });

  test("the LWS probe sends an LWS subscription request", () => {
    const lws = probeSubscription("lws", "https://pod.example/");
    expect(lws.contentType).toBe("application/lws+json");
    expect(JSON.parse(lws.body)).toMatchObject({
      "@context": ["https://www.w3.org/ns/lws/v1"],
      topic: ["https://pod.example/"],
    });
    expect(probeSubscription("solid", "https://pod.example/").contentType).toBe(
      "application/ld+json",
    );
  });

  test("a route that refuses the probe body still exists", async () => {
    const target = await memory("lws");
    for (const status of [400, 415, 422]) {
      const refusing = { ...target, fetch: async () => new Response(null, { status }) };
      expect(await notifyProbe(refusing)).toBe(true);
    }
  });

  test("a webhook-only target reports the relay gap", async () => {
    const target = await memory();
    const liveUpdates = target.storage.features.liveUpdates;
    const webhookOnly = {
      ...target,
      storage: {
        ...target.storage,
        features: {
          ...target.storage.features,
          liveUpdates: { ...liveUpdates, detail: { ...liveUpdates.detail, channels: ["webhook"] } },
        },
      },
    } as unknown as RunningTarget;
    await expect(pushSubscription(webhookOnly, [target.root], "resource")).rejects.toMatchObject({
      reason: "sdk-gap:notify-relay",
    });
  });

  test("advertised push without a working channel fails instead of polling", async () => {
    const target = await memory();
    const run = (notifyCases[0] as ConformanceCase).run;
    await expect(run(target)).rejects.toThrow();
  });
});

describe("SC-ACCESS", () => {
  test("parses WAC-Allow user modes", () => {
    expect([...wacAllowUser('user="read write",public="read"')]).toEqual(["read", "write"]);
    expect([...wacAllowUser('public="read", user="append"')]).toEqual(["append"]);
    expect(wacAllowUser(null).size).toBe(0);
  });

  /** Bob's server view: the owner's real ACL decides, as a WAC server would. */
  function enforcing(target: RunningTarget, { leak = false } = {}) {
    const bobFetch: typeof fetch = async (input) => {
      const url = new Request(input).url;
      const { grants } = await readGrants(url, {
        fetch: target.fetch,
        root: target.root,
        webId: target.webId,
        kind: "document",
      });
      const viewer = grants.some((grant) => grant.agent.type === "webid" && grant.agent.id === BOB);
      return viewer || leak
        ? new Response("shared", { headers: { "WAC-Allow": 'user="read",public=""' } })
        : new Response(null, { status: 403 });
    };
    return { ...target, secondIdentity: async () => ({ webId: BOB, fetch: bobFetch }) };
  }

  test("share and revoke against an enforcing second identity", async () => {
    const target = enforcing(await memory());
    await (accessCases[0] as ConformanceCase).run(target);
  });

  test("a grantee that can read before sharing fails the scenario", async () => {
    const target = enforcing(await memory(), { leak: true });
    const parent = await container(target, "leaky");
    const item = await text(target.storage, parent);
    await expect(solidShareRevoke(target, item.url)).rejects.toThrow("unshared");
  });
});

describe("SC-SYNC", () => {
  test("the storage-backed log treats missing resources as already gone", async () => {
    const target = await memory("lws");
    const room = await container(target, "sync-missing");
    const store = new StorageUpdateStore(target.storage, room);
    const { url } = await store.appendUpdate(new Uint8Array([1, 2, 3]));
    expect(await store.readUpdate(url)).toEqual(new Uint8Array([1, 2, 3]));
    await store.deleteUpdate(url);
    await store.deleteUpdate(url);
    expect(await store.readUpdate(url)).toBeNull();
    expect(await store.listUpdateUrls()).toEqual([]);
  });

  test("storage failures other than not-found propagate", async () => {
    const target = await memory();
    const store = new StorageUpdateStore(
      {
        ...target.storage,
        read: async () => {
          throw new StorageError("forbidden", { method: "GET", url: target.root, status: 403 });
        },
        head: async () => {
          throw new StorageError("forbidden", { method: "HEAD", url: target.root, status: 403 });
        },
      },
      target.root,
    );
    await expect(store.readUpdate(`${target.root}x`)).rejects.toMatchObject({ code: "forbidden" });
    await expect(store.deleteUpdate(`${target.root}x`)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  test("live mode on an advertising target fails with its SDK gap", async () => {
    const live = syncCases.find((item) => item.id === "SC-SYNC-live") as ConformanceCase;
    await expect(live.run(await memory())).rejects.toMatchObject({
      reason: "sdk-gap:live-provider",
    });
  });
});

describe("SQ selection", () => {
  test("@sparq cases cover SQ-1..SQ-10 and run only on sparq targets", () => {
    const ids = sparqCases.map((item) => item.id);
    for (const n of ["1", "2", "3", "4a", "4b", "5", "6", "7", "8", "9", "10"])
      expect(ids.some((id) => id.startsWith(`SQ-${n}-`))).toBe(true);
    expect(sparqCases.every((item) => item.tags?.includes("@sparq"))).toBe(true);
    expect(casesFor("memory-solid")).toBe(storageCases);
    expect(casesFor("sparq-lws")).toHaveLength(storageCases.length + sparqCases.length);
  });
});
