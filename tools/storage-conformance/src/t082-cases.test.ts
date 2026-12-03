// AUTHORED-BY Claude Fable 5.2
import { readGrants } from "@jeswr/pod-access/roles";
import { createNotifications } from "@jeswr/pod-notifications";
import { createPollChannel } from "@jeswr/pod-notifications/channels/poll";
import { afterEach, describe, expect, test, vi } from "vitest";
import { accessCases, accessRequestsProbe } from "./access-cases.js";
import { authCases } from "./auth-cases.js";
import { storageCases } from "./cases.js";
import { evaluateCase, runTarget, TargetUnavailableError } from "./harness.js";
import { liveUpdatesProbe, notifyCases } from "./notify-cases.js";
import { generateMatrix } from "./report.js";
import { sqCases } from "./sq-cases.js";
import { memoryTarget } from "./targets/memory.js";
import type { AuthFixture, ConformanceCase, RunningTarget } from "./types.js";

vi.mock("@jeswr/pod-notifications", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-notifications")>()),
  createNotifications: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function start(protocol: "solid" | "lws" = "solid") {
  const running = await memoryTarget(protocol).start();
  const features = await running.resolveFeatures?.();
  if (!features) throw new Error("Missing fixture features");
  return { running, features };
}

const find = (cases: readonly ConformanceCase[], id: string) => {
  const scenario = cases.find((item) => item.id === id);
  if (!scenario) throw new Error(`Missing scenario ${id}`);
  return scenario;
};

async function outcome(scenario: ConformanceCase, running: RunningTarget) {
  const features = await running.resolveFeatures?.();
  if (!features) throw new Error("Missing fixture features");
  return (await evaluateCase(scenario, running, features)).at(-1);
}

test("the catalog carries the T-082 groups and the SQ acceptance tests", () => {
  const ids = storageCases.map((scenario) => scenario.id);
  expect(ids.filter((id) => /^SC-(AUTH|NOTIFY|ACCESS)-/.test(id))).toEqual([
    "SC-AUTH-challenge-login-retry",
    "SC-AUTH-restore",
    "SC-AUTH-logout",
    "SC-AUTH-boundary",
    "SC-NOTIFY-poll-events",
    "SC-NOTIFY-poll-depth",
    "SC-NOTIFY-push-events",
    "SC-NOTIFY-push-reconnect",
    "SC-ACCESS-share-listing-revoke",
    "SC-ACCESS-second-identity",
    "SC-ACCESS-request-grant",
  ]);
  expect(new Set(ids).size).toBe(ids.length);
  const asks = sqCases.map((scenario) => /^SQ-(\d+)/.exec(scenario.id)?.[1]);
  expect([...new Set(asks)].map(Number).sort((a, b) => a - b)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  ]);
});

describe("fixture and pending gating", () => {
  test.each([
    ["auth", { auth: undefined }],
    ["second-identity", {}],
    ["outbound-network", { outboundNetwork: false }],
    ["restart", {}],
  ] as const)("a target without the %s fixture skips with a reason and never runs", async (name, patch) => {
    const { running, features } = await start();
    const run = vi.fn();
    expect(
      await evaluateCase(
        { id: "needs", requires: [], needs: [name, name], run },
        { ...running, ...patch },
        features,
      ),
    ).toEqual([
      { test: "needs", status: "skip", feature: null, reason: `target-lacks:fixture:${name}` },
    ]);
    expect(run).not.toHaveBeenCalled();
  });

  test("present fixtures run, and a missing feature is still proven absent first", async () => {
    const { running, features } = await start();
    const run = vi.fn();
    const target = {
      ...running,
      secondIdentity: { webId: "https://identity.example/bob#me" },
      restart: async () => {},
    };
    expect(
      await evaluateCase(
        { id: "all", requires: [], needs: ["auth", "second-identity", "restart"], run },
        target,
        features,
      ),
    ).toEqual([{ test: "all", status: "pass", feature: null, reason: null }]);
    expect(run).toHaveBeenCalledOnce();
    const rows = await evaluateCase(
      {
        id: "both",
        requires: ["liveUpdates"],
        needs: ["restart"],
        checks: { liveUpdates: async () => false },
        run,
      },
      running,
      features,
    );
    expect(rows.map((row) => row.reason)).toEqual([null, "target-lacks:liveUpdates"]);
  });

  test("a pending sparq ask is reported and never evaluated", async () => {
    const { running, features } = await start();
    const pending = sqCases.filter((scenario) => scenario.pending !== undefined);
    expect(pending.map((scenario) => scenario.pending)).toEqual([
      "A2",
      "A3",
      "A4",
      "A4",
      "A5",
      "A6",
      "A7",
      "A9",
      "A10",
    ]);
    for (const scenario of pending) {
      expect(await evaluateCase(scenario, running, features)).toEqual([
        {
          test: scenario.id,
          status: "skip",
          feature: null,
          reason: `sparq-ask-pending:${scenario.pending}`,
        },
      ]);
      await expect(scenario.run(running)).rejects.toThrow("never run");
    }
  });

  test("only a well-formed unavailable target is a skip", async () => {
    const report = (error: unknown) =>
      runTarget(
        {
          name: "native",
          start: async () => {
            throw error;
          },
        },
        [],
      );
    expect((await report(new TargetUnavailableError("NATIVE_BIN"))).results).toEqual([
      { test: "start", status: "skip", feature: null, reason: "target-unavailable:NATIVE_BIN" },
    ]);
    expect((await report(new TargetUnavailableError("https://secret.example/"))).results).toEqual([
      { test: "start", status: "fail", feature: null, reason: "start-failed" },
    ]);
  });

  test("the matrix lists SQ rows for sparq targets and the new claim rows", () => {
    const matrix = generateMatrix([
      {
        target: "sparq-lws",
        results: [{ test: "start", status: "skip", feature: null, reason: "target-unavailable:X" }],
      },
    ]);
    expect(matrix).toContain("| start | skip (target-unavailable:X) |");
    expect(matrix).toContain("| SQ-1-durable-restart | not-run |");
    expect(matrix).toContain("| SQ-10-solid-acp | not-run |");
    expect(matrix).toContain("| claims:liveUpdates | not-run |");
    expect(matrix).toContain("| claims:accessRequests | not-run |");
    expect(generateMatrix([{ target: "memory-lws", results: [] }])).not.toContain("SQ-1");
  });
});

describe("SC-AUTH", () => {
  const mutate = async (
    id: string,
    patch: (fixture: AuthFixture) => Partial<AuthFixture>,
    protocol: "solid" | "lws" = "solid",
  ) => {
    const { running } = await start(protocol);
    const fixture = running.auth as AuthFixture;
    return outcome(find(authCases, id), { ...running, auth: { ...fixture, ...patch(fixture) } });
  };

  test.each([
    "solid",
    "lws",
  ] as const)("every scenario passes on memory %s and restores the global transport", async (protocol) => {
    const { running } = await start(protocol);
    const before = globalThis.fetch;
    for (const scenario of authCases) {
      expect(await outcome(scenario, running)).toMatchObject({ status: "pass" });
      expect(globalThis.fetch).toBe(before);
    }
    expect(running.auth?.expected.protocol).toBe(protocol === "lws" ? "lws" : "solid-oidc");
  });

  test("the Solid retry is served by the storage, behind the mock OP's credential check", async () => {
    const { running } = await start();
    const fixture = running.auth as AuthFixture;
    const undo = fixture.install();
    try {
      const auth = fixture.profile().open();
      expect(await (await auth.fetch(fixture.protectedUrl)).text()).toBe("signed in");
      expect((await fixture.anonymous(fixture.protectedUrl)).status).toBe(401);
      await auth.logout();
    } finally {
      undo();
    }
  });

  test("an unprotected resource fails the challenge scenario", async () => {
    expect(
      await mutate("SC-AUTH-challenge-login-retry", () => ({
        anonymous: async () => new Response("public"),
      })),
    ).toMatchObject({ status: "fail", reason: "assertion-failed" });
  });

  test("a profile that does not persist sessions fails restore", async () => {
    expect(
      await mutate("SC-AUTH-restore", (fixture) => ({
        profile() {
          let interactions = 0;
          return {
            interactions: () => interactions,
            open() {
              const fresh = fixture.profile();
              const auth = fresh.open();
              const login = auth.login.bind(auth);
              auth.login = async (...args) => {
                const identity = await login(...args);
                interactions += fresh.interactions();
                return identity;
              };
              return auth;
            },
          };
        },
      })),
    ).toMatchObject({ status: "fail" });
  });

  test("an unexpected prompt after restore fails, except where the fixture declares it", async () => {
    expect(
      await mutate("SC-AUTH-restore", () => ({ reauthorizesAfterRestore: false }), "lws"),
    ).toMatchObject({ status: "fail" });
    expect(
      await mutate("SC-AUTH-restore", () => ({ reauthorizesAfterRestore: true })),
    ).toMatchObject({ status: "fail" });
  });

  test("a session that survives logout fails, and a failing revocation cannot mask the result", async () => {
    expect(
      await mutate("SC-AUTH-logout", (fixture) => ({
        profile() {
          const profile = fixture.profile();
          return {
            ...profile,
            open() {
              const auth = profile.open();
              auth.logout = async () => {
                throw new Error("revocation endpoint down");
              };
              return auth;
            },
          };
        },
      })),
    ).toMatchObject({ status: "fail", reason: "assertion-failed" });
  });

  test("credentials observed at a foreign host fail the boundary scenario", async () => {
    let leaked = 0;
    expect(
      await mutate("SC-AUTH-boundary", (fixture) => ({
        credentialed: (origin) =>
          origin === new URL(fixture.foreignUrl).origin ? leaked++ : fixture.credentialed(origin),
      })),
    ).toMatchObject({ status: "fail", reason: "assertion-failed" });
  });
});

describe("SC-NOTIFY", () => {
  test("the absence probe reads headers and the linked description, and fails closed", async () => {
    const { running } = await start();
    const probe = (handler: (url: string, method: string) => Response) =>
      liveUpdatesProbe({
        ...running,
        fetch: async (input, init) => handler(String(input), init?.method ?? "GET"),
      });
    expect(await liveUpdatesProbe(running)).toBe(false);
    expect(
      await probe(() => new Response(null, { headers: { "Updates-Via": "wss://x.example/" } })),
    ).toBe(true);
    const linked = (rel: string, body: string, status = 200) =>
      probe((_url, method) =>
        method === "HEAD"
          ? new Response(null, {
              headers: { Link: `<acl>; rel="acl", <.well-known/solid>; rel="${rel}"` },
            })
          : new Response(body, { status }),
      );
    const solid = "http://www.w3.org/ns/solid/terms#storageDescription";
    expect(await linked(solid, "<> a <http://www.w3.org/ns/pim/space#Storage> .")).toBe(false);
    expect(
      await linked(solid, "<> <http://www.w3.org/ns/solid/notifications#subscription> <s> ."),
    ).toBe(true);
    expect(
      await linked("https://www.w3.org/ns/lws#storage", '{"service":[{"type":"StorageRoot"}]}'),
    ).toBe(false);
    expect(
      await linked(
        "https://www.w3.org/ns/lws#storage",
        '{"service":[{"type":"NotificationService"}]}',
      ),
    ).toBe(true);
    await expect(linked(solid, "", 500)).rejects.toThrow("storage description");
    await expect(probe(() => new Response(null, { status: 401 }))).rejects.toThrow("storage root");
  });

  /** A push channel stand-in: real storage observation, with a socket the scenario can kill. */
  function fakePush(running: RunningTarget, { reconnects = true, planned = "websocket" } = {}) {
    class Socket {
      static opened = 0;
      onclose?: () => void;
      constructor(readonly url: string) {
        Socket.opened++;
      }
      close() {
        this.onclose?.();
      }
    }
    vi.stubGlobal("WebSocket", Socket);
    vi.mocked(createNotifications).mockImplementation((deps) => ({
      plan: () => ({ channel: planned as "websocket", reason: "fixture" }),
      async subscribe(topics, options) {
        const poll = createPollChannel({
          storage: running.storage,
          topics: [...topics, ...(options?.hot ?? [])],
          intervalMs: 5,
          timers: { setTimeout, clearTimeout: (handle) => clearTimeout(handle as never) },
          now: Date.now,
        });
        // The quiet baseline must finish first, as a real channel is live before events flow.
        await new Promise<void>((resolve) => poll.on("resync", () => resolve()));
        const state = new Set<(state: string) => void>();
        const resync = new Set<(since: Date) => void>();
        let current = "live";
        const open = () => {
          const socket = deps.socketFactory?.("ws://127.0.0.1:9/channel") as unknown as Socket;
          socket.onclose = () => {
            current = "degraded";
            for (const handler of state) handler(current);
            if (!reconnects) return;
            setTimeout(() => {
              open();
              current = "live";
              for (const handler of state) handler(current);
              for (const handler of resync) handler(new Date());
            }, 10);
          };
        };
        open();
        return {
          topics: poll.topics,
          get state() {
            return poll.state === "closed" ? "closed" : current;
          },
          channel: "websocket",
          on(event: string, handler: never) {
            if (event === "state") state.add(handler);
            else if (event === "resync") resync.add(handler);
            else
              return poll.on("change", (change) =>
                (handler as (change: unknown) => void)({ ...change, via: "websocket" }),
              );
            return () => {};
          },
          close: () => poll.close(),
          [Symbol.asyncIterator]: () => poll[Symbol.asyncIterator](),
        } as never;
      },
    }));
    return Socket;
  }

  async function live() {
    const { running, features } = await start();
    features.liveUpdates = {
      state: "available",
      evidence: "fixture",
      detail: { channels: ["websocket"] },
    };
    return { running, features };
  }

  test("push scenarios observe create, update, delete and a reconnection", async () => {
    const { running, features } = await live();
    const Socket = fakePush(running);
    for (const id of ["SC-NOTIFY-push-events", "SC-NOTIFY-push-reconnect"]) {
      expect(await evaluateCase(find(notifyCases, id), running, features)).toEqual([
        { test: id, status: "pass", feature: "liveUpdates", reason: null },
      ]);
    }
    // One socket per subscription, plus the one opened by the reconnection.
    expect(Socket.opened).toBe(3);
    expect(vi.mocked(createNotifications).mock.calls[0]?.[0]).toMatchObject({
      storage: running.storage,
      allowInsecureLoopback: false,
    });
  });

  test("a planned polling fallback is not a live channel", async () => {
    const { running, features } = await live();
    fakePush(running, { planned: "poll" });
    expect(
      (await evaluateCase(find(notifyCases, "SC-NOTIFY-push-events"), running, features))[0],
    ).toMatchObject({ status: "fail", reason: "assertion-failed" });
  });

  test("push scenarios skip without outbound network, after memory proves absence", async () => {
    const { running, features } = await live();
    const scenario = find(notifyCases, "SC-NOTIFY-push-events");
    expect(await evaluateCase(scenario, { ...running, outboundNetwork: false }, features)).toEqual([
      {
        test: scenario.id,
        status: "skip",
        feature: null,
        reason: "target-lacks:fixture:outbound-network",
      },
    ]);
    expect(await outcome(scenario, running)).toMatchObject({
      status: "skip",
      reason: "target-lacks:liveUpdates",
    });
  });
});

describe("SC-ACCESS", () => {
  const Friend = "https://identity.example/friend#me";

  /** A second principal over memory: reads are allowed only by a listed, direct viewer grant. */
  function withFriend(
    running: RunningTarget,
    { open = false, allow = "read" } = {},
  ): RunningTarget {
    const friend: typeof fetch = async (input, init) => {
      const url = String(input);
      const grants = await readGrants(url, {
        fetch: running.fetch,
        root: running.root,
        webId: running.webId,
        kind: "resource",
      }).catch(() => ({ grants: [] }));
      const viewer = grants.grants.some(
        (entry) => entry.agent.type === "webid" && entry.agent.id === Friend && !entry.inherited,
      );
      if (!open && (!viewer || (init?.method ?? "GET") !== "GET"))
        return new Response(null, { status: 403 });
      const response = await running.fetch(url);
      return new Response(await response.text(), {
        headers: { "WAC-Allow": `user="${allow}",public=""` },
      });
    };
    return {
      ...running,
      secondIdentity: { webId: Friend },
      authFetchFor: async (webId) => (webId === Friend ? friend : running.fetch),
    };
  }

  test("a second identity gains exactly the shared read, and loses it on revoke", async () => {
    const { running } = await start();
    const scenario = find(accessCases, "SC-ACCESS-second-identity");
    expect(await outcome(scenario, withFriend(running))).toMatchObject({ status: "pass" });
  });

  test("an unenforced storage, an over-broad WAC-Allow and a self-identity all fail", async () => {
    const scenario = find(accessCases, "SC-ACCESS-second-identity");
    for (const options of [{ open: true }, { allow: "read write" }]) {
      const { running } = await start();
      expect(await outcome(scenario, withFriend(running, options))).toMatchObject({
        status: "fail",
      });
    }
    const { running } = await start();
    expect(
      await outcome(scenario, { ...running, secondIdentity: { webId: running.webId } }),
    ).toMatchObject({ status: "fail" });
  });

  test("the access-request probe distinguishes a service from a missing route", async () => {
    const solid = (await start()).running;
    expect(await accessRequestsProbe(solid)).toBe(false);
    const { running } = await start("lws");
    const probe = (status: number) =>
      accessRequestsProbe({ ...running, fetch: async () => new Response(null, { status }) });
    expect(await probe(201)).toBe(true);
    expect(await probe(400)).toBe(true);
    expect(await probe(422)).toBe(true);
    expect(await probe(404)).toBe(false);
    expect(await probe(405)).toBe(false);
    await expect(probe(500)).rejects.toThrow("Unexpected optional service probe response");
    await expect(probe(401)).rejects.toThrow();
    await expect(accessRequestsProbe({ ...running, serviceEndpoints: undefined })).rejects.toThrow(
      "Missing access-request route",
    );
  });

  test("the request flow runs on LWS and is proven absent on Solid", async () => {
    const scenario = find(accessCases, "SC-ACCESS-request-grant");
    expect(await outcome(scenario, (await start("lws")).running)).toMatchObject({
      status: "pass",
    });
    const { running, features } = await start();
    expect(await evaluateCase(scenario, running, features)).toEqual([
      {
        test: `${scenario.id}:absence:accessRequests`,
        status: "pass",
        feature: "accessRequests",
        reason: null,
      },
      {
        test: scenario.id,
        status: "skip",
        feature: "accessRequests",
        reason: "target-lacks:accessRequests",
      },
    ]);
  });
});

describe("SQ-1", () => {
  const scenario = find(sqCases, "SQ-1-durable-restart");

  test("a restart that keeps every resource passes", async () => {
    const { running } = await start();
    const restart = vi.fn(async () => {});
    expect(await outcome(scenario, { ...running, restart })).toMatchObject({ status: "pass" });
    expect(restart).toHaveBeenCalledOnce();
  });

  test.each(["lost", "changed"] as const)("a restart with a %s resource fails", async (damage) => {
    const { running } = await start("lws");
    const restart = async () => {
      for await (const parent of running.storage.listAll(running.root)) {
        if (parent.kind !== "container") continue;
        for await (const entry of running.storage.listAll(parent.url)) {
          const etag = (await running.storage.head(entry.url)).etag as string;
          if (damage === "lost") await running.storage.delete(entry.url, { ifMatch: etag });
          else
            await running.storage.write(entry.url, "rewritten", {
              ifMatch: etag,
              contentType: "text/plain",
            });
          return;
        }
      }
    };
    expect(await outcome(scenario, { ...running, restart })).toMatchObject({
      status: "fail",
      reason: "assertion-failed",
    });
  });
});
