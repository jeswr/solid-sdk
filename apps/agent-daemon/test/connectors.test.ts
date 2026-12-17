// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  createConnectionStore,
  IntegrationSyncError,
  NoVaultError,
  type PodWriter,
  PrivateDestinationError,
  ReauthoriseError,
} from "@jeswr/pod-connectors";
import { expect, it, vi } from "vitest";
import { type CliHost, runCli } from "../src/cli.js";
import {
  type ConnectorsJobOptions,
  connectorsPollDelay,
  createConnectorsJob,
  pendingVaultTokenSource,
} from "../src/connectors.js";
import { createMemoryPod } from "../src/testing.js";

const ROOT = "https://pod.example/",
  OWNER = `${ROOT}profile#me`,
  AT = Date.parse("2026-11-01T12:00:00.000Z");
/** Owner-only checks for the in-memory pod, where no other principal exists. */
const ownerOnly = {
  verifyPrivateDestination: async () => true,
  confirmPrivateWrite: async () => true,
};
function fixture() {
  const pod = createMemoryPod();
  const io: ConnectorsJobOptions["podFetch"] = async (input, init) => {
    const tag = new Headers(init?.headers).get("if-none-match");
    const current = pod.resources.get(String(input));
    if ((init?.method ?? "GET") === "GET" && tag && tag !== "*" && current?.etag === tag) {
      pod.requests.push({
        url: String(input),
        method: "GET",
        body: "",
        headers: new Headers(init?.headers),
      });
      return new Response(null, { status: 304, headers: { etag: tag } });
    }
    if (init?.method === "HEAD")
      return new Response(null, {
        status: pod.resources.has(String(input)) ? 200 : 404,
        headers: { link: `<${String(input)}.acl>; rel="acl"` },
      });
    return pod.io(input, {
      ...init,
      body: init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init?.body,
    });
  };
  return {
    pod,
    io,
    options: {
      podRoot: ROOT,
      webId: OWNER,
      podFetch: io,
      profileDocumentUrl: `${ROOT}profile`,
      now: () => AT,
      privateDestination: () => ownerOnly,
    },
  };
}
it("wires owner-only connection loading, durable needs-reauth and safe health listing", async () => {
  const h = fixture(),
    config = createConnectionStore({
      podRoot: ROOT,
      webId: OWNER,
      fetch: h.io,
      privateDestination: ownerOnly,
    });
  await config.read();
  await config.write([{ connectorId: "spotify", account: "fixture", enabled: true }]);
  const runner = vi.fn(),
    log = vi.fn();
  // A real vault reports a missing or revoked grant.
  const tokenSource = {
    accessToken: async () => {
      throw new ReauthoriseError();
    },
  };
  const job = createConnectorsJob({ ...h.options, runner, log, tokenSource });
  await job.tick();
  expect(runner).not.toHaveBeenCalled();
  expect(await config.read()).toEqual([
    { connectorId: "spotify", account: "fixture", enabled: false, status: "needs-reauth" },
  ]);
  expect(await job.list()).toEqual([
    { connectorId: "spotify", account: "fixture", enabled: false, health: "needs-reauth" },
  ]);
  expect(log).toHaveBeenCalledWith("Connectors pass complete");
  expect(h.pod.resources.get(`${ROOT}integrations/spotify/state.json`)?.body).toContain(
    '"outcome":"needs-reauth"',
  );
  await job.tick();
  expect(runner).not.toHaveBeenCalled();
});
it("skips every run on a host without a vault, leaving shared settings and state untouched", async () => {
  const h = fixture(),
    config = createConnectionStore({
      podRoot: ROOT,
      webId: OWNER,
      fetch: h.io,
      privateDestination: ownerOnly,
    });
  await config.read();
  const rows = [{ connectorId: "spotify", account: "fixture", enabled: true }];
  await config.write(rows);
  const runner = vi.fn(),
    log = vi.fn();
  const job = createConnectorsJob({ ...h.options, runner, log });
  await job.tick();
  await job.tick();
  expect(runner).not.toHaveBeenCalled();
  // Another host with a working vault (or the owner's app) is not stopped by this one.
  expect(await config.read()).toEqual(rows);
  const state = h.pod.resources.get(`${ROOT}integrations/spotify/state.json`)?.body ?? "";
  expect(state).not.toContain("needs-reauth");
  expect(state).not.toContain('"health"');
  expect(state).not.toContain('"claim"');
  expect(await job.list()).toEqual([
    { connectorId: "spotify", account: "fixture", enabled: true, health: "stale" },
  ]);
  await expect(pendingVaultTokenSource.accessToken("spotify", "fixture")).rejects.toBeInstanceOf(
    NoVaultError,
  );
  await expect(pendingVaultTokenSource.accessToken("spotify", "fixture")).rejects.toThrow(
    "No token vault on this host.",
  );
});
it("refreshes settings and executes the existing runner seam with a source token and cancellation signal", async () => {
  const h = fixture(),
    config = createConnectionStore({
      podRoot: ROOT,
      webId: OWNER,
      fetch: h.io,
      privateDestination: ownerOnly,
    });
  await config.read();
  await config.write([{ connectorId: "spotify", account: "fixture", enabled: true }]);
  const tokenSource = { accessToken: vi.fn(async () => "synthetic") };
  const runner = vi.fn(async () => ({
    adapterId: "spotify",
    mode: "live" as const,
    written: [],
    categories: [],
    indexUrl: "https://pod.example/index",
    counts: { created: 1, updated: 0, unchanged: 0, skipped: 0 },
  }));
  const job = createConnectorsJob({ ...h.options, tokenSource, runner });
  const controller = new AbortController();
  await job.tick(controller.signal);
  expect(tokenSource.accessToken).toHaveBeenCalledWith(
    "spotify",
    "fixture",
    expect.any(AbortSignal),
  );
  expect(runner).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: "live",
      signal: expect.any(AbortSignal),
      sourceAuth: { fetch: expect.any(Function) },
    }),
  );
  expect(await job.list()).toEqual([
    {
      connectorId: "spotify",
      account: "fixture",
      enabled: true,
      health: "ok",
      nextRunAt: "2026-11-01T13:00:00.000Z",
    },
  ]);
});
it("uses the same cancellable job loop on local/cloud hosts and avoids provider text in logs", async () => {
  const h = fixture(),
    controller = new AbortController(),
    log = vi.fn();
  const sleep = vi.fn(async () => {
    controller.abort();
  });
  const job = createConnectorsJob({ ...h.options, sleep, log });
  await job.run(controller.signal);
  expect(sleep).toHaveBeenCalledOnce();
  const bad = createConnectorsJob({
    ...h.options,
    podFetch: async () => {
      throw new Error("token=secret https://private.example");
    },
    log,
  });
  await expect(bad.tick()).rejects.toThrow();
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|private/);
});
it("lists only validated opaque connection fields through awp connectors and scrubs errors", async () => {
  const print = vi.fn(),
    io = { print, confirm: vi.fn(), signal: new AbortController().signal };
  const connectors = vi.fn(async () => [
    { connectorId: "spotify", account: "fixture", enabled: false, health: "needs-reauth" as const },
  ]);
  const host = { connectors } as unknown as CliHost;
  expect(await runCli(["connectors"], host, io)).toBe(0);
  expect(print).toHaveBeenCalledWith("spotify fixture disabled needs-reauth");
  expect(await runCli(["connectors", "--unknown"], host, io)).toBe(2);
  connectors.mockRejectedValueOnce(new Error("secret https://private.example"));
  expect(await runCli(["connectors"], host, io)).toBe(1);
  expect(JSON.stringify(print.mock.calls)).not.toContain("secret");
  expect(await runCli(["connectors"], {} as CliHost, io)).toBe(1);
});

const settings = (h: ReturnType<typeof fixture>) =>
  createConnectionStore({
    podRoot: ROOT,
    webId: OWNER,
    fetch: h.io,
    privateDestination: ownerOnly,
  });
async function seed(h: ReturnType<typeof fixture>, rows: readonly unknown[]) {
  const config = settings(h);
  await config.read();
  await config.write(rows);
  return config;
}
const okRun = async () => ({
  adapterId: "spotify",
  mode: "live" as const,
  written: [],
  categories: [],
  indexUrl: "https://pod.example/index",
  counts: { created: 0, updated: 0, unchanged: 1, skipped: 0 },
});

it("keeps polling with its own 30 s → 30 min back-off after failed passes and never rejects", async () => {
  expect([0, 1, 2, 3, 6, 7, 20].map(connectorsPollDelay)).toEqual([
    30_000, 30_000, 60_000, 120_000, 960_000, 1_800_000, 1_800_000,
  ]);
  const h = fixture(),
    controller = new AbortController(),
    log = vi.fn(),
    delays: number[] = [];
  let failing = 3;
  const podFetch: ConnectorsJobOptions["podFetch"] = async (input, init) => {
    if (failing > 0 && String(input).endsWith("connections.json")) {
      failing--;
      throw new Error("token=secret https://private.example");
    }
    return h.io(input, init);
  };
  const sleep = vi.fn(async (ms: number) => {
    delays.push(ms);
    if (delays.length === 5) controller.abort();
  });
  const job = createConnectorsJob({ ...h.options, podFetch, sleep, log });
  await expect(job.run(controller.signal)).resolves.toBeUndefined();
  expect(delays).toEqual([30_000, 60_000, 120_000, 30_000, 30_000]);
  expect(log.mock.calls.filter(([m]) => m === "Connectors pass failed")).toHaveLength(3);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|private/);
});
it("polls settings with a conditional GET, protects ACLs once and reads state only when due", async () => {
  const h = fixture();
  await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  let now = AT;
  const controller = new AbortController();
  let polls = 0;
  const sleep = vi.fn(async () => {
    polls++;
    now += 30_000;
    // Let the dispatched worker finish before the next poll.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (polls === 20) controller.abort();
  });
  h.pod.requests.length = 0;
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    now: () => now,
    sleep,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.run(controller.signal);
  expect(runner).toHaveBeenCalledOnce();
  const settingsGets = h.pod.requests.filter(
    (r) => r.method === "GET" && r.url.endsWith("connections.json"),
  );
  expect(settingsGets).toHaveLength(20);
  expect(settingsGets.slice(1).every((r) => r.headers.get("if-none-match"))).toBe(true);
  const aclPuts = h.pod.requests.filter((r) => r.method === "PUT" && r.url.endsWith(".acl"));
  expect(aclPuts.map((r) => r.url).sort()).toEqual([
    `${ROOT}integrations/connections.json.acl`,
    `${ROOT}integrations/spotify/state.json.acl`,
    `${ROOT}integrations/spotify/state.json.acl`,
  ]);
  const stateGets = h.pod.requests.filter(
    (r) => r.method === "GET" && r.url.endsWith("spotify/state.json"),
  );
  // The initial load plus the conditional health update; idle polls read nothing.
  expect(stateGets).toHaveLength(2);
});
it("lists connections read-only, including invalid rows as invalid-config", async () => {
  const h = fixture();
  await seed(h, [
    { connectorId: "spotify", account: "fixture", enabled: true },
    { connectorId: "netflix", account: "fixture", enabled: true },
    { connectorId: "Bad", account: "x\nsecret", enabled: true },
  ]);
  h.pod.requests.length = 0;
  const job = createConnectorsJob({ ...h.options });
  expect(await job.list()).toEqual([
    { connectorId: "spotify", account: "fixture", enabled: true, health: "stale" },
    { connectorId: "netflix", account: "fixture", enabled: false, health: "invalid-config" },
    { connectorId: "-", account: "-", enabled: false, health: "invalid-config" },
  ]);
  expect(h.pod.requests.every((r) => r.method === "GET")).toBe(true);
  const print = vi.fn();
  const host = { connectors: job.list } as unknown as CliHost;
  expect(
    await runCli(["connectors"], host, {
      print,
      confirm: vi.fn(),
      signal: new AbortController().signal,
    }),
  ).toBe(0);
  expect(print.mock.calls.map(([line]) => line)).toEqual([
    "spotify fixture enabled stale",
    "netflix fixture disabled invalid-config",
    "- - disabled invalid-config",
  ]);
  expect(JSON.stringify(print.mock.calls)).not.toContain("secret");
});
it("schedules valid rows when another row is invalid", async () => {
  const h = fixture();
  await seed(h, [
    { connectorId: "unknown-connector", account: "fixture", enabled: true },
    { connectorId: "spotify", account: "fixture", enabled: true },
    "garbage",
  ]);
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
});
it("a fresh process sees the owner's durable re-enable through enabledAt", async () => {
  const h = fixture();
  const config = await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  await createConnectorsJob({
    ...h.options,
    tokenSource: {
      accessToken: async () => {
        throw new ReauthoriseError();
      },
    },
  }).tick();
  expect((await config.read())?.[0]).toMatchObject({ enabled: false, status: "needs-reauth" });
  // The owner's UI re-enables: enabled, no status, newer enabledAt.
  await config.read();
  await config.write([
    {
      connectorId: "spotify",
      account: "fixture",
      enabled: true,
      enabledAt: "2026-11-01T12:10:00.000Z",
    },
  ]);
  const runner = vi.fn(okRun);
  const fresh = createConnectorsJob({
    ...h.options,
    now: () => AT + 15 * 60_000,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  expect((await fresh.list())[0]?.health).toBe("stale");
  await fresh.tick();
  expect(runner).toHaveBeenCalledOnce();
  expect((await fresh.list())[0]?.health).toBe("ok");
});
it("keeps an owner's mid-run re-enable when the run's second 401 latches", async () => {
  const h = fixture();
  const X = "2026-10-31T12:00:00.000Z",
    Y = "2026-11-01T12:21:00.000Z";
  const config = await seed(h, [
    { connectorId: "spotify", account: "fixture", enabled: true, enabledAt: X },
  ]);
  let now = AT,
    polls = 0,
    release!: () => void,
    entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const controller = new AbortController();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const sleep = vi.fn(async () => {
    polls++;
    await settle();
    if (polls === 2) {
      // The second run is in flight: the owner reconnects (fresh grant, enabledAt Y)
      // and the next poll hands the row to the scheduler before the run ends.
      await started;
      await config.read();
      await config.write([
        { connectorId: "spotify", account: "fixture", enabled: true, enabledAt: Y },
      ]);
      now += 60_000;
      return;
    }
    if (polls === 3) {
      // The run latches; Y clears that latch, so the worker pool runs it again at once.
      release();
      await settle();
    }
    if (polls === 4) controller.abort();
    now += 30 * 60_000;
  });
  const runner = vi.fn(async () => {
    if (runner.mock.calls.length === 2) {
      entered();
      await gate;
    }
    if (runner.mock.calls.length <= 2)
      throw new IntegrationSyncError("spotify", "private", { status: 401 });
    return okRun();
  });
  const invalidate = vi.fn(async () => undefined);
  const job = createConnectorsJob({
    ...h.options,
    now: () => now,
    sleep,
    runner,
    tokenSource: { accessToken: async () => "synthetic", invalidate },
  });
  await job.run(controller.signal);
  // The superseded latch neither disabled the row nor discarded the owner's new grant.
  expect(invalidate).not.toHaveBeenCalled();
  expect(await config.read()).toEqual([
    { connectorId: "spotify", account: "fixture", enabled: true, enabledAt: Y },
  ]);
  expect(runner).toHaveBeenCalledTimes(3);
  expect((await job.list())[0]).toMatchObject({ enabled: true, health: "ok" });
});

it("fails closed by default when the pod's owner-only policy cannot be established", async () => {
  const h = fixture();
  await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  const mutations = () => h.pod.requests.filter((r) => !["GET", "HEAD"].includes(r.method)).length;
  const before = mutations();
  const runner = vi.fn(okRun);
  const tokenSource = { accessToken: vi.fn(async () => "synthetic") };
  // No privateDestination option: the default session checks cannot verify this fake pod.
  const { privateDestination: _checks, ...defaults } = h.options;
  const job = createConnectorsJob({ ...defaults, runner, tokenSource });
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  expect(mutations()).toBe(before);
  expect(tokenSource.accessToken).not.toHaveBeenCalled();
  expect(runner).not.toHaveBeenCalled();
  expect(h.pod.resources.get(`${ROOT}integrations/spotify/state.json`)).toBeUndefined();
});

it("passes the host's private-destination checks to settings, state and every run's PodWriter", async () => {
  const h = fixture();
  await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  const verify = vi.fn(async (_url: string) => true);
  const confirm = vi.fn(async (_url: string) => true);
  const checks = vi.fn((_signal?: AbortSignal) => ({
    verifyPrivateDestination: verify,
    confirmPrivateWrite: confirm,
  }));
  let writer: PodWriter | undefined;
  const runner = vi.fn(async (o: { podWriter: PodWriter }) => {
    writer = o.podWriter;
    return okRun();
  });
  const job = createConnectorsJob({
    ...h.options,
    privateDestination: checks,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
  const state = `${ROOT}integrations/spotify/state.json`;
  expect(verify).toHaveBeenCalledWith(`${ROOT}integrations/connections.json`);
  expect(verify).toHaveBeenCalledWith(state);
  // No ETag observer: a refused create is only ever deleted under the ETag its own write returned.
  expect(confirm).toHaveBeenCalledWith(state, expect.anything(), undefined);
  // The run's writer carries the per-run checks, bound to the run's signal.
  expect(checks).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(writer?.verifyPrivateDestination).toBe(verify);
  expect(writer?.confirmPrivateWrite).toBe(confirm);
});

it("refuses every state write when the host's checks refuse, before any state mutation", async () => {
  const h = fixture();
  await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  const state = `${ROOT}integrations/spotify/state.json`;
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    privateDestination: () => ({
      verifyPrivateDestination: async (url: string) => url !== state,
      confirmPrivateWrite: async () => true,
    }),
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.tick();
  expect(runner).not.toHaveBeenCalled();
  expect(h.pod.requests.filter((r) => r.url.startsWith(state) && r.method !== "GET")).toEqual([]);
});

it("rebuilds the shared store checks after one throws, so a Pod hiccup does not stop later passes", async () => {
  const h = fixture();
  await seed(h, [{ connectorId: "spotify", account: "fixture", enabled: true }]);
  let built = 0;
  const checks = vi.fn((_signal?: AbortSignal) => {
    const first = built++ === 0;
    return {
      // The first (store) set fails like a session whose storage open hit a 503.
      verifyPrivateDestination: async () => {
        if (first) throw new Error("pod offline");
        return true;
      },
      confirmPrivateWrite: async () => true,
    };
  });
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    privateDestination: checks,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await expect(job.tick()).rejects.toThrow();
  expect(runner).not.toHaveBeenCalled();
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
});

const row = { connectorId: "spotify", account: "fixture", enabled: true };
const checkpoint = `${ROOT}integrations/spotify/state.json`;

it("keeps a settings refusal through polling, failed checks and cancellation until an explicit fresh check", async () => {
  const h = fixture();
  await seed(h, [row]);
  let allow = false;
  const verify = vi.fn(async () => allow);
  const checks = vi.fn(() => ({ ...ownerOnly, verifyPrivateDestination: verify }));
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    privateDestination: checks,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  h.pod.requests.length = 0;
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  expect(await job.recheckPrivateDestination("settings")).toBe(false);
  allow = true;
  verify.mockRejectedValueOnce(new Error("secret"));
  expect(await job.recheckPrivateDestination("settings")).toBe(false);
  const controller = new AbortController();
  verify.mockImplementationOnce(async () => {
    controller.abort();
    return true;
  });
  expect(await job.recheckPrivateDestination("settings", controller.signal)).toBe(false);
  await job.list();
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  expect(verify).toHaveBeenCalledTimes(4);
  expect(runner).not.toHaveBeenCalled();
  expect(await job.recheckPrivateDestination("settings")).toBe(true);
  expect(checks.mock.calls.length).toBeGreaterThanOrEqual(5);
  expect(h.pod.requests.filter((r) => r.method !== "GET")).toEqual([]);
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
});

it("binds recovery to the checked connection and never resumes with a superseded account", async () => {
  const h = fixture();
  const config = await seed(h, [row]);
  let now = AT,
    allow = false;
  const verify = vi.fn(async (url: string) => url !== checkpoint || allow);
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    now: () => now,
    privateDestination: () => ({ ...ownerOnly, verifyPrivateDestination: verify }),
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.tick();
  allow = true;
  expect(await job.recheckPrivateDestination({ ...row, account: "missing" })).toBe(false);
  const other = { ...row, account: "other" };
  verify.mockImplementationOnce(async (url) => {
    expect(url).toBe(checkpoint);
    await config.read();
    await config.write([other]);
    return true;
  });
  expect(await job.recheckPrivateDestination(row)).toBe(false);
  await job.tick();
  expect(runner).not.toHaveBeenCalled();
  expect(h.pod.resources.has(checkpoint)).toBe(false);
  expect(await job.recheckPrivateDestination(row)).toBe(false);
  verify.mockImplementationOnce(async () => {
    await config.read();
    await config.write([{ ...other, enabledAt: new Date(now).toISOString() }]);
    return true;
  });
  expect(await job.recheckPrivateDestination(other)).toBe(false);
  expect(await job.recheckPrivateDestination(other)).toBe(true);
  now += 86_400_000;
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
  expect(JSON.parse(h.pod.resources.get(checkpoint)?.body ?? "{}").accounts).toHaveProperty(
    "other",
  );
});

it("requires both ports, guards container creation during recheck and confirms every resumed write", async () => {
  const h = fixture();
  await seed(h, [row]);
  let now = AT;
  const verify = Object.assign(
    vi.fn(async () => true),
    {
      beforeWrite: vi.fn(async (_url: string, guard: () => Promise<never> | undefined) => {
        const blocked = guard();
        if (blocked) return blocked;
        return true;
      }),
    },
  );
  let confirm = false;
  const confirmation = vi.fn(async () => confirm);
  const checks = vi.fn(
    (): ReturnType<NonNullable<ConnectorsJobOptions["privateDestination"]>> => ({
      verifyPrivateDestination: verify,
      confirmPrivateWrite: confirmation,
    }),
  );
  const runner = vi.fn(okRun);
  const job = createConnectorsJob({
    ...h.options,
    now: () => now,
    privateDestination: checks,
    runner,
    tokenSource: { accessToken: async () => "synthetic" },
  });
  await job.tick();
  expect(confirmation).toHaveBeenCalledOnce();
  expect(runner).not.toHaveBeenCalled();
  expect(h.pod.requests.filter((r) => r.method === "PUT" && r.url === checkpoint)).toHaveLength(1);
  expect(h.pod.resources.has(checkpoint)).toBe(false);
  confirm = true;
  checks.mockReturnValueOnce({ verifyPrivateDestination: verify });
  expect(await job.recheckPrivateDestination(row)).toBe(false);
  expect(await job.recheckPrivateDestination(row)).toBe(false);
  now += 86_400_000;
  await job.tick();
  expect(confirmation).toHaveBeenCalledOnce();
  expect(runner).not.toHaveBeenCalled();
  verify.beforeWrite.mockResolvedValueOnce(true);
  expect(await job.recheckPrivateDestination(row)).toBe(true);
  now += 86_400_000;
  await job.tick();
  expect(runner).toHaveBeenCalledOnce();
  expect(confirmation).toHaveBeenCalledTimes(3);
});

it("discards a late owner check when polling has resumed", async () => {
  const h = fixture();
  await seed(h, [row]);
  let entered!: () => void;
  let release!: (value: boolean) => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const response = new Promise<boolean>((resolve) => {
    release = resolve;
  });
  const verify = vi.fn(async () => false);
  const job = createConnectorsJob({
    ...h.options,
    privateDestination: () => ({ ...ownerOnly, verifyPrivateDestination: verify }),
  });
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  verify.mockImplementationOnce(() => {
    entered();
    return response;
  });
  const late = job.recheckPrivateDestination("settings");
  await started;
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  release(true);
  expect(await late).toBe(false);
  verify.mockResolvedValue(true);
  await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
  expect(verify).toHaveBeenCalledTimes(2);
});
