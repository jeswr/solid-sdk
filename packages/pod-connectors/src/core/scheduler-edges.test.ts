// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it, vi } from "vitest";
import { createRegistry, DEFAULT_CONNECTOR_INTERVAL_MINUTES } from "../registry.js";
import { RateLimitedError } from "./errors.js";
import type { ImportReport, RunImportOptions } from "./import-runner.js";
import {
  type ConnectorConnection,
  ConnectorScheduler,
  type ConnectorSchedulerOptions,
  connectorBackoffMs,
  connectorNextRunAt,
  DEFAULT_CONNECTOR_RUN_TIMEOUT_MS,
} from "./scheduler.js";
import { StateConflictError } from "./state.js";
import type { ConnectorRunHealth, ConnectorState, PodWriter } from "./types.js";
import { NoVaultError, ReauthoriseError } from "./types.js";

const AT = Date.parse("2026-11-01T12:00:00.000Z");
const iso = (n = AT) => new Date(n).toISOString();
const stale: ConnectorState = {
  connectedAt: iso(AT - 86_400_000),
  lastSync: iso(AT - 7_200_000),
  cursor: "old",
  lastOutcome: "success",
  counts: { documents: 4, items: 7, skipped: 0 },
};
const connection = (connectorId = "spotify", account = "fixture"): ConnectorConnection => ({
  connectorId,
  account,
  enabled: true,
});
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { resolve, promise };
}
function report(o: RunImportOptions): ImportReport {
  return {
    adapterId: o.adapter.metadata.id,
    mode: "live",
    written: [],
    categories: [],
    indexUrl: "https://pod.example/index",
    state: { ...stale, cursor: "new" },
    counts: { created: 1, updated: 0, unchanged: 0, skipped: 0 },
  };
}
const podWriter: PodWriter = {
  resolve: (slug) => `https://pod.example/integrations/spotify/${slug}`,
  read: async () => undefined,
  write: vi.fn(),
  registerType: vi.fn(),
};
function harness(connections = [connection()], overrides: Partial<ConnectorSchedulerOptions> = {}) {
  let now = AT;
  const states = new Map<string, ConnectorState>();
  /** Each call replaces the next write's behaviour: return an error to reject with it. */
  const failWrite: { next?: (n: number) => Error | undefined } = {};
  const writes: ConnectorState[] = [];
  const runner = vi.fn(async (o: RunImportOptions) => report(o));
  const accessToken = vi.fn(async (_id: string, _account: string) => "synthetic-token");
  const saveConnection = vi.fn(async (_c: ConnectorConnection) => undefined);
  const onRunError = vi.fn();
  const options: ConnectorSchedulerOptions = {
    connections,
    tokenSource: { accessToken },
    runner,
    sourceFetch: vi.fn(),
    saveConnection,
    podWriter: () => podWriter,
    now: () => now,
    random: () => 0,
    onRunError,
    stateStore: (id) => ({
      read: async () => states.get(id),
      write: async (s) => {
        writes.push(s);
        const error = failWrite.next?.(writes.length);
        if (error) throw error;
        states.set(id, s);
      },
    }),
    ...overrides,
  };
  return {
    scheduler: new ConnectorScheduler(options),
    options,
    states,
    writes,
    failWrite,
    runner,
    accessToken,
    saveConnection,
    onRunError,
    setNow: (value: number) => {
      now = value;
    },
  };
}
const health = (h: ReturnType<typeof harness>, id = "spotify", account = "fixture") =>
  h.states.get(id)?.accounts?.[account]?.health;

describe("schedule arithmetic", () => {
  it.each([Number.NaN, -0.1, 1.5])("uses mid jitter when the random source returns %s", (n) => {
    expect(connectorBackoffMs(1, () => n)).toBe(Math.round(900_000 * 1.125));
  });
  it("follows the interval after an attempt that stored no next run", () => {
    const attempt: ConnectorRunHealth = {
      lastRunStartedAt: iso(AT - 60_000),
      lastRunEndedAt: iso(AT - 60_000),
      outcome: "failed",
      counts: { created: 0, updated: 0, unchanged: 0, skipped: 0 },
      consecutiveFailures: 1,
      intervalMinutes: 60,
    };
    expect(connectorNextRunAt(connection(), { ...stale, health: attempt }, 60, AT)).toBe(
      AT - 60_000 + 3_600_000,
    );
  });
});

describe("scheduler construction and registry", () => {
  it("uses the system clock when the host supplies none", async () => {
    const h = harness(undefined, { now: undefined });
    const before = Date.now();
    await h.scheduler.tick();
    const started = Date.parse(health(h)?.lastRunStartedAt ?? "");
    expect(started).toBeGreaterThanOrEqual(before);
    expect(started).toBeLessThanOrEqual(Date.now());
  });
  it("faults a connection whose adapter left the registry after settings loaded, without running it", async () => {
    const real = createRegistry();
    let present = true;
    const registry = {
      ...real,
      adapterById: (id: string) => (present ? real.adapterById(id) : undefined),
    };
    const h = harness(undefined, { registry });
    present = false;
    await h.scheduler.tick();
    expect(h.onRunError).toHaveBeenCalledExactlyOnceWith(connection(), "unexpected");
    // The loaded snapshot cannot be scheduled either: it stays parked past the back-off.
    h.setNow(AT + 86_400_000);
    await h.scheduler.tick();
    expect(h.onRunError).toHaveBeenCalledOnce();
    expect(h.accessToken).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });
  it("falls back to the suite default interval for an adapter that declares none", async () => {
    const real = createRegistry();
    const registry = {
      ...real,
      adapterById: (id: string) => {
        const adapter = real.adapterById(id);
        if (!adapter) return undefined;
        const { defaultIntervalMinutes: _dropped, ...metadata } = adapter.metadata;
        return { ...adapter, metadata };
      },
    };
    const h = harness(undefined, { registry });
    await h.scheduler.tick();
    expect(health(h)).toMatchObject({
      outcome: "ok",
      intervalMinutes: DEFAULT_CONNECTOR_INTERVAL_MINUTES,
    });
  });
});

describe("attempt outcomes", () => {
  it.each([
    "",
    "two words",
    "x".repeat(65_537),
  ])("refuses an unusable source credential", async (token) => {
    const h = harness(undefined, { tokenSource: { accessToken: async () => token } });
    await h.scheduler.tick();
    expect(h.runner).not.toHaveBeenCalled();
    expect(health(h)).toMatchObject({ outcome: "failed", errorClass: "unexpected" });
  });
  it("keeps the previous checkpoint when a successful run reports no state", async () => {
    const h = harness(undefined, {
      runner: async (o) => {
        const { state: _state, ...rest } = report(o);
        return rest;
      },
    });
    h.states.set("spotify", stale);
    await h.scheduler.tick();
    expect(h.states.get("spotify")?.accounts?.fixture).toMatchObject({
      cursor: "old",
      lastSync: iso(),
      lastOutcome: "success",
    });
  });
  it("backs off normally when a rate limit carries no Retry-After", async () => {
    const h = harness(undefined, {
      runner: async () => {
        throw new RateLimitedError("spotify", "https://api.example/items");
      },
    });
    await h.scheduler.tick();
    expect(health(h)).toMatchObject({
      outcome: "failed",
      errorClass: "rate-limited",
      nextRunAt: iso(AT + 900_000),
    });
  });
  it("records a timeout when the run limit elapses inside a synchronous host callback", async () => {
    vi.useFakeTimers();
    try {
      const h = harness(undefined, {
        podWriter: () => {
          vi.advanceTimersByTime(DEFAULT_CONNECTOR_RUN_TIMEOUT_MS);
          return podWriter;
        },
      });
      await h.scheduler.tick();
      expect(h.runner).not.toHaveBeenCalled();
      expect(health(h)).toMatchObject({ outcome: "failed", errorClass: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });
  it("leaves a newer root health summary in place and keeps other accounts' live claims", async () => {
    const newer: ConnectorRunHealth = {
      lastRunStartedAt: iso(AT + 30_000),
      lastRunEndedAt: iso(AT + 60_000),
      outcome: "ok",
      counts: { created: 9, updated: 0, unchanged: 0, skipped: 0 },
      consecutiveFailures: 0,
      intervalMinutes: 60,
      nextRunAt: iso(AT + 3_660_000),
    };
    const other = { holder: "another-host", expiresAt: iso(AT + 60_000) };
    const expired = { holder: "gone", expiresAt: iso(AT - 1) };
    const during = deferred<ConnectorState | undefined>();
    const h = harness(undefined, {
      runner: async (o) => {
        during.resolve(h.states.get("spotify"));
        return report(o);
      },
    });
    h.states.set("spotify", {
      ...stale,
      health: newer,
      accounts: { fixture: stale, other: { ...stale, health: newer } },
      claims: { other, expired },
    });
    await h.scheduler.tick();
    const claimed = await during.promise;
    expect(Object.keys(claimed?.claims ?? {}).sort()).toEqual(["fixture", "other"]);
    const stored = h.states.get("spotify");
    expect(stored?.claims).toEqual({ other });
    expect(stored?.health).toEqual(newer);
    expect(stored?.accounts?.fixture?.health).toMatchObject({ outcome: "ok" });
  });
  it("disables only the connection that needs reauthorisation", async () => {
    const h = harness([connection(), connection("github")], {
      tokenSource: {
        accessToken: async (id) => {
          if (id === "spotify") throw new ReauthoriseError("spotify");
          return "synthetic-token";
        },
      },
    });
    await h.scheduler.tick();
    expect(h.scheduler.list()).toEqual([
      { ...connection(), enabled: false, status: "needs-reauth" },
      connection("github"),
    ]);
    expect(h.runner).toHaveBeenCalledOnce();
  });
});

describe("cancellation", () => {
  it("ends the built-in loop at once when the host stops during dispatch, recording nothing", async () => {
    const controller = new AbortController();
    const h = harness();
    const stateStore = h.options.stateStore;
    const scheduler = new ConnectorScheduler({
      ...h.options,
      stateStore: (id, signal) => {
        controller.abort();
        return stateStore(id, signal);
      },
    });
    // The default 30-second sleep would time this test out if it did not see the abort.
    await scheduler.run(controller.signal);
    expect(h.onRunError).not.toHaveBeenCalled();
    expect(h.accessToken).not.toHaveBeenCalled();
    expect(h.writes).toEqual([]);
  });
  it("does not record a second attempt when the outcome write fails after cancellation", async () => {
    const controller = new AbortController();
    const h = harness();
    h.failWrite.next = (n) => {
      if (n < 2) return undefined;
      controller.abort();
      return new Error("pod unavailable");
    };
    await h.scheduler.tick(controller.signal);
    expect(h.writes).toHaveLength(2);
    expect(h.onRunError).not.toHaveBeenCalled();
    // The claim is left to expire on its own.
    expect(h.states.get("spotify")?.claims?.fixture).toBeDefined();
  });
  it("refuses a second built-in loop while one is running", async () => {
    const controller = new AbortController();
    const h = harness([]);
    const scheduler = new ConnectorScheduler({
      ...h.options,
      sleep: async () => controller.abort(),
    });
    const loop = scheduler.run(controller.signal);
    await expect(scheduler.run(controller.signal)).rejects.toThrow(
      "Connector scheduler already running",
    );
    await loop;
    // The first loop released its slot when it ended.
    await scheduler.run(controller.signal);
  });
  it("dispatches on the scheduler's own lifetime when the host passes no signal", async () => {
    const h = harness();
    h.scheduler.dispatch();
    await h.scheduler.idle();
    expect(h.runner).toHaveBeenCalledOnce();
    await h.scheduler.stop();
    h.setNow(AT + 86_400_000);
    h.scheduler.dispatch();
    await h.scheduler.idle();
    expect(h.runner).toHaveBeenCalledOnce();
  });
});

describe("claim release on a host without a vault", () => {
  const noVault = (h: () => ReturnType<typeof harness>, before?: () => void) => ({
    tokenSource: {
      accessToken: vi.fn(async () => {
        before?.();
        void h;
        throw new NoVaultError();
      }),
    },
  });
  it("writes nothing when the state document vanished meanwhile", async () => {
    const h: ReturnType<typeof harness> = harness(
      undefined,
      noVault(
        () => h,
        () => h.states.delete("spotify"),
      ),
    );
    await h.scheduler.tick();
    expect(h.writes).toHaveLength(1);
    expect(h.states.has("spotify")).toBe(false);
    expect(h.onRunError).not.toHaveBeenCalled();
  });
  it("leaves a claim that another host took over", async () => {
    const theirs = { holder: "another-host", expiresAt: iso(AT + 60_000) };
    const h: ReturnType<typeof harness> = harness(
      undefined,
      noVault(
        () => h,
        () => {
          const current = h.states.get("spotify") as ConnectorState;
          h.states.set("spotify", { ...current, claims: { fixture: theirs } });
        },
      ),
    );
    await h.scheduler.tick();
    expect(h.writes).toHaveLength(1);
    expect(h.states.get("spotify")?.claims).toEqual({ fixture: theirs });
  });
  it("retries a conflicting release and then succeeds", async () => {
    const h: ReturnType<typeof harness> = harness(
      undefined,
      noVault(() => h),
    );
    h.failWrite.next = (n) => (n === 2 ? new StateConflictError() : undefined);
    await h.scheduler.tick();
    expect(h.writes).toHaveLength(3);
    expect(h.states.get("spotify")?.claims).toBeUndefined();
    expect(h.onRunError).not.toHaveBeenCalled();
  });
  it("gives up after three conflicting releases and reports the fault", async () => {
    const h: ReturnType<typeof harness> = harness(
      undefined,
      noVault(() => h),
    );
    h.failWrite.next = (n) => (n >= 2 ? new StateConflictError() : undefined);
    await h.scheduler.tick();
    expect(h.writes).toHaveLength(4);
    expect(h.onRunError).toHaveBeenCalledExactlyOnceWith(connection(), "unexpected");
  });
  it("does not retry a release that failed for another reason", async () => {
    const h: ReturnType<typeof harness> = harness(
      undefined,
      noVault(() => h),
    );
    h.failWrite.next = (n) => (n >= 2 ? new Error("pod unavailable") : undefined);
    await h.scheduler.tick();
    expect(h.writes).toHaveLength(2);
    expect(h.onRunError).toHaveBeenCalledExactlyOnceWith(connection(), "unexpected");
  });
});

describe("owner operations", () => {
  it("rejects an unknown connection", async () => {
    const h = harness();
    await expect(h.scheduler.setEnabled("spotify", "nobody", true)).rejects.toThrow(
      "Unknown connector connection",
    );
    expect(h.saveConnection).not.toHaveBeenCalled();
  });
  it("keeps the enabledAt stamp when the owner disables a connection", async () => {
    const enabledAt = iso(AT - 1_000);
    const h = harness([{ ...connection(), enabledAt }]);
    await h.scheduler.setEnabled("spotify", "fixture", false);
    expect(h.saveConnection.mock.calls[0]?.[0]).toEqual({
      ...connection(),
      enabled: false,
      enabledAt,
    });
  });
  it("queues two owner operations behind the run in flight", async () => {
    const gate = deferred();
    const entered = deferred();
    const h = harness(undefined, {
      runner: async (o) => {
        entered.resolve();
        await gate.promise;
        return report(o);
      },
    });
    const pass = h.scheduler.tick();
    await entered.promise;
    const first = h.scheduler.setEnabled("spotify", "fixture", false);
    const second = h.scheduler.setEnabled("spotify", "fixture", true);
    await Promise.resolve();
    expect(h.saveConnection).not.toHaveBeenCalled();
    gate.resolve();
    await Promise.all([first, second, pass]);
    expect(h.saveConnection.mock.calls.map(([c]) => c.enabled)).toEqual([false, true]);
    expect(h.scheduler.list()[0]?.enabled).toBe(true);
  });
  it("keeps in-memory back-off only for connections that remain configured", async () => {
    const h: ReturnType<typeof harness> = harness([connection(), connection("github")], {
      tokenSource: {
        accessToken: vi.fn(async () => {
          throw new NoVaultError();
        }),
      },
    });
    const accessToken = h.options.tokenSource.accessToken as ReturnType<typeof vi.fn>;
    await h.scheduler.tick();
    expect(accessToken).toHaveBeenCalledTimes(2);
    await h.scheduler.setConnections([connection()]);
    await h.scheduler.idle();
    // Still backing off.
    expect(accessToken).toHaveBeenCalledTimes(2);
    await h.scheduler.setConnections([connection(), connection("github")]);
    await h.scheduler.tick();
    // Only the re-added connection starts again; the kept one waits out its back-off.
    expect(accessToken.mock.calls.map(([id]) => id)).toEqual(["spotify", "github", "github"]);
  });
});

describe("host callbacks that re-enter or cancel the scheduler", () => {
  const twoAccounts = () => [connection("spotify", "a"), connection("spotify", "b")];
  /** Let every already-queued continuation run (the fixtures never wait on timers). */
  const settle = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  };
  /** The harness's memory store, with `enter` run synchronously as each store is created. */
  const reentrant =
    (h: () => ReturnType<typeof harness>, enter: (call: number) => void) =>
    (): Partial<ConnectorSchedulerOptions> => {
      let calls = 0;
      return {
        stateStore: (id) => {
          enter(++calls);
          return {
            read: async () => h().states.get(id),
            write: async (s) => void h().states.set(id, s),
          };
        },
      };
    };
  const accounts = (h: ReturnType<typeof harness>) =>
    h.accessToken.mock.calls.map(([, account]) => account);

  it("keeps a run's hold on its container when an owner operation begun inside it ends first", async () => {
    const gate = deferred();
    let owner: Promise<void> | undefined;
    const h: ReturnType<typeof harness> = harness(
      twoAccounts(),
      reentrant(
        () => h,
        (call) => {
          // The host enables the other account while the run's state store is being created.
          if (call === 1) owner = h.scheduler.setEnabled("spotify", "b", true);
        },
      )(),
    );
    h.accessToken.mockImplementationOnce(async () => {
      await gate.promise;
      return "synthetic-token";
    });
    h.scheduler.dispatch();
    await owner;
    await settle();
    expect(h.saveConnection).toHaveBeenCalledOnce();
    // The first account's run is still in flight: the second must not enter the container.
    expect(accounts(h)).toEqual(["a"]);
    gate.resolve();
    await h.scheduler.idle();
    expect(accounts(h)).toEqual(["a", "b"]);
  });

  it("keeps a run's hold on its container when a run begun inside it ends first", async () => {
    const gate = deferred();
    const h: ReturnType<typeof harness> = harness(
      twoAccounts(),
      reentrant(
        () => h,
        (call) => {
          // The host polls again while the first run's state store is being created.
          if (call === 1) h.scheduler.dispatch();
        },
      )(),
    );
    // The nested run finishes at once; the run it was started from stays in flight.
    h.accessToken
      .mockImplementationOnce(async () => "synthetic-token")
      .mockImplementationOnce(async () => {
        await gate.promise;
        return "synthetic-token";
      });
    h.scheduler.dispatch();
    await settle();
    expect(h.runner).toHaveBeenCalledOnce();
    expect(accounts(h)).toEqual(["a", "a"]);
    gate.resolve();
    // The nested run already cleared the shared in-flight entry, so idle() cannot see the
    // outer run: let it finish, and the second account then takes the container.
    await settle();
    await h.scheduler.idle();
    expect(accounts(h)).toEqual(["a", "a", "b"]);
  });

  it("does no I/O for a connection picked as the host clock cancelled the tick", async () => {
    const control = new AbortController();
    const stateStore = vi.fn<ConnectorSchedulerOptions["stateStore"]>(() => ({
      read: async () => undefined,
      write: async () => undefined,
    }));
    const h = harness(undefined, {
      stateStore,
      now: () => {
        control.abort();
        return AT;
      },
    });
    await h.scheduler.tick(control.signal);
    expect(stateStore).not.toHaveBeenCalled();
    expect(h.onRunError).not.toHaveBeenCalled();
  });

  it("reports a fault as aborted when the host's random source cancelled the tick", async () => {
    const control = new AbortController();
    const real = createRegistry();
    let present = true;
    const registry = {
      ...real,
      adapterById: (id: string) => (present ? real.adapterById(id) : undefined),
    };
    const h = harness(undefined, {
      registry,
      random: () => {
        control.abort();
        return 0;
      },
    });
    present = false;
    await h.scheduler.tick(control.signal);
    expect(h.onRunError).toHaveBeenCalledExactlyOnceWith(connection(), "aborted");
    expect(h.writes).toEqual([]);
  });
});
