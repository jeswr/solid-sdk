// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import type { PodAuth } from "@jeswr/pod-auth";
import {
  type ConnectionSaveResult,
  type ConnectorConnection,
  ConnectorScheduler,
  type ConnectorSchedulerOptions,
  type ConnectorStateStore,
  connectorAccountState,
  connectorHealth,
  createConnectionStore,
  createConnectorStateStore,
  createFetchPodWriter,
  createRegistry,
  createSessionPrivateDestinationChecks,
  DEFAULT_CONNECTOR_RUN_TIMEOUT_MS,
  type MutationGuard,
  NoVaultError,
  type PrivateDestinationChecks,
  parseConnectorConnections,
  type TokenSource,
} from "@jeswr/pod-connectors";
import { scrubLog } from "./logging.js";

/**
 * CON-A2 / sst-3erb seam. Replace only from a trusted host when the token vault lands.
 * "No vault on this host" skips each run without latching needs-reauth or touching the
 * owner's shared settings, so hosts that do have a vault keep syncing.
 */
export const pendingVaultTokenSource: TokenSource = {
  async accessToken() {
    throw new NoVaultError();
  },
};
export interface ConnectorConnectionHealth {
  /** A registry id, or "-" for an invalid row whose id could not be validated. */
  readonly connectorId: string;
  /** An opaque account id, or "-" for an invalid row whose account could not be validated. */
  readonly account: string;
  readonly enabled: boolean;
  readonly health: "ok" | "stale" | "failing" | "needs-reauth" | "invalid-config";
  readonly nextRunAt?: string;
}
type Recheck = (
  destination: "settings" | Pick<ConnectorConnection, "connectorId" | "account">,
  signal?: AbortSignal,
) => Promise<boolean>;
export interface ConnectorsJob {
  /** Explicit owner operation on the live job. Never invoked by a poll or health listing. */
  recheckPrivateDestination?: Recheck;
  tick(signal?: AbortSignal): Promise<void>;
  /** The per-run limit; the daemon also bounds a once-mode pass by it. */
  readonly runTimeoutMs?: number;
  /** Never rejects: failed passes log a fixed message and back off independently. */
  run(signal: AbortSignal): Promise<void>;
  list(signal?: AbortSignal): Promise<readonly ConnectorConnectionHealth[]>;
}
export interface ConnectorsJobOptions {
  readonly podRoot: string;
  readonly webId: string;
  readonly profileDocumentUrl: string;
  readonly podFetch: PodAuth["fetch"];
  /** Explicit pristine source transport. The pending vault stub never uses it. */
  readonly sourceFetch?: PodAuth["fetch"];
  readonly tokenSource?: TokenSource;
  readonly registry?: ConnectorSchedulerOptions["registry"];
  readonly now?: () => number;
  readonly sleep?: ConnectorSchedulerOptions["sleep"];
  readonly log?: (message: string) => void;
  readonly runner?: ConnectorSchedulerOptions["runner"];
  /** Per-run limit (default 15 minutes); see ConnectorSchedulerOptions.runTimeoutMs. */
  readonly runTimeoutMs?: number;
  /**
   * Host-verified owner-only destination checks for every private Pod mutation: the
   * settings document, each connector's state and its import writer. Defaults to
   * `createSessionPrivateDestinationChecks` over `podFetch`, which refuses (fails closed)
   * on a pod whose owner-only WAC policy it cannot establish.
   */
  readonly privateDestination?: (signal?: AbortSignal) => PrivateDestinationChecks;
}
/** Job poll cadence and its failure back-off: 30 s doubling to 30 min, reset after success. */
export const CONNECTORS_POLL_MS = 30_000;
export const CONNECTORS_MAX_BACKOFF_MS = 30 * 60_000;
export function connectorsPollDelay(failures: number): number {
  if (failures <= 0) return CONNECTORS_POLL_MS;
  return Math.min(CONNECTORS_MAX_BACKOFF_MS, CONNECTORS_POLL_MS * 2 ** Math.min(16, failures - 1));
}
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
/** Both launchd and cloud hosts use this job under their existing exclusive process lease. */
export function createConnectorsJob(
  options: ConnectorsJobOptions,
): ConnectorsJob & { recheckPrivateDestination: Recheck } {
  const o = { ...options };
  const registry = o.registry ?? createRegistry();
  const runTimeoutMs = o.runTimeoutMs ?? DEFAULT_CONNECTOR_RUN_TIMEOUT_MS;
  const checks =
    o.privateDestination ??
    ((signal?: AbortSignal) =>
      createSessionPrivateDestinationChecks({
        fetch: o.podFetch,
        storageUrl: o.podRoot,
        webId: o.webId,
        ...(signal && { signal }),
      }));
  // Long-lived stores share one set of checks. Session checks cache their storage open, so a
  // check that throws (Pod offline at boot, a 503) is rebuilt for the next call instead of
  // failing every later pass until restart.
  let inner = checks();
  const fresh = <T>(run: (current: PrivateDestinationChecks) => Promise<T>): Promise<T> => {
    const current = inner;
    return run(current).catch((error: unknown) => {
      if (inner === current) inner = checks();
      throw error;
    });
  };
  const storeChecks: PrivateDestinationChecks = {
    verifyPrivateDestination: Object.assign(
      (url: string) => fresh((c) => c.verifyPrivateDestination?.(url) ?? Promise.resolve(false)),
      {
        beforeWrite: (url: string, guard: MutationGuard) =>
          fresh((c) => {
            const verify = c.verifyPrivateDestination;
            if (!verify || !c.confirmPrivateWrite) return Promise.resolve(false);
            return verify.beforeWrite ? verify.beforeWrite(url, guard) : verify(url);
          }),
      },
    ),
    confirmPrivateWrite: (url, version, observe) =>
      fresh((c) => {
        if (!c.confirmPrivateWrite) return Promise.reject(new Error("No confirmation port."));
        return c.confirmPrivateWrite(url, version, observe);
      }),
  };
  const settings = () =>
    createConnectionStore({
      podRoot: o.podRoot,
      webId: o.webId,
      fetch: o.podFetch,
      privateDestination: storeChecks,
    });
  // Long-lived stores protect their ACL once; polling uses conditional GETs.
  let poll = settings();
  let updates = settings();
  let saving: Promise<unknown> = Promise.resolve();
  const saveConnection = (
    c: ConnectorConnection,
    signal: AbortSignal,
  ): Promise<ConnectionSaveResult> => {
    // One read→write sequence at a time on the shared settings store. The result reports a
    // needs-reauth disable the owner's newer enabledAt superseded, so the scheduler keeps
    // its in-memory row and the owner's fresh grant.
    const next = saving.then(() => updates.update(c, signal));
    saving = next.catch(() => undefined);
    return next;
  };
  const states = new Map<string, ReturnType<typeof createConnectorStateStore>>();
  const stateStore = (adapterId: string, signal: AbortSignal): ConnectorStateStore => {
    let store = states.get(adapterId);
    if (!store) {
      store = createConnectorStateStore({
        podRoot: o.podRoot,
        adapterId,
        webId: o.webId,
        fetch: o.podFetch,
        privateDestination: storeChecks,
      });
      states.set(adapterId, store);
    }
    const bound = store;
    return { read: () => bound.read(signal), write: (state) => bound.write(state, signal) };
  };
  let scheduler: ConnectorScheduler | undefined;
  let seen = -1;
  function build(rows: readonly unknown[]) {
    return new ConnectorScheduler({
      connections: rows,
      tokenSource: o.tokenSource ?? pendingVaultTokenSource,
      // No implicit provider traffic: an enabled vault must explicitly supply its transport.
      sourceFetch:
        o.sourceFetch ??
        (async () => {
          throw new Error("Source transport not configured");
        }),
      podWriter: (c, signal) => {
        // The runner refuses a private import whose writer lacks these ports.
        const { verifyPrivateDestination, confirmPrivateWrite } = checks(signal);
        return createFetchPodWriter({
          adapterId: c.connectorId,
          podRoot: o.podRoot,
          webId: o.webId,
          profileDocumentUrl: o.profileDocumentUrl,
          fetch: o.podFetch,
          verifyPrivateDestination,
          confirmPrivateWrite,
          signal,
        });
      },
      stateStore,
      saveConnection,
      registry,
      now: o.now,
      sleep: o.sleep,
      runner: o.runner,
      runTimeoutMs,
      onRunError: () => o.log?.(scrubLog("Connector run failed")),
    });
  }
  /** Conditional GET of the settings; re-parse and refresh the scheduler only on change. */
  async function refresh(signal?: AbortSignal): Promise<ConnectorScheduler> {
    const rows = await poll.read(signal);
    signal?.throwIfAborted();
    if (scheduler && poll.revision === seen) return scheduler;
    if (scheduler) await scheduler.setConnections(rows ?? []);
    else scheduler = build(rows ?? []);
    seen = poll.revision;
    return scheduler;
  }
  let pending: Promise<void> | undefined;
  let polling = false;
  // A recheck can never publish over a newer poll, run or owner action. Leave the
  // running job (including back-off and claims) alone during policy discovery.
  let generation = 0;
  const recheckPrivateDestination: Recheck = async (destination, signal) => {
    if (pending || polling || signal?.aborted) return false;
    const started = ++generation;
    const target = destination === "settings" ? undefined : { ...destination };
    const store = target ? states.get(target.connectorId) : poll;
    if (!store) return false;
    const connection = async (c: NonNullable<typeof target>) => {
      const rows = await poll.peek(signal);
      return parseConnectorConnections(rows ?? [], registry).connections.find(
        (row) =>
          row.connectorId === c.connectorId &&
          row.account === c.account &&
          row.enabled &&
          row.status !== "needs-reauth",
      );
    };
    try {
      await scheduler?.idle();
      await saving;
      if (generation !== started || signal?.aborted) return false;
      const before = target && (await connection(target));
      if (target && !before) return false;
      const freshChecks = checks(signal);
      const verify = freshChecks.verifyPrivateDestination;
      if (!verify || !freshChecks.confirmPrivateWrite) return false;
      // The normal verifier may provision missing parents. A recheck is read-only.
      const allowed = verify.beforeWrite
        ? await verify.beforeWrite(store.url, () => Promise.reject(new Error("Read-only check")))
        : await verify(store.url);
      if (allowed !== true || signal?.aborted) return false;
      if (target) {
        const after = await connection(target);
        if (!after || after.enabledAt !== before?.enabledAt) return false;
      }
      if (generation !== started || signal?.aborted) return false;
      // Discard stale policy discovery, ACL targets and validators for this destination.
      // All subsequent mutations still go through normal pre- and post-write checks.
      inner = checks();
      if (target) states.delete(target.connectorId);
      else {
        poll = settings();
        updates = settings();
        seen = -1;
      }
      return true;
    } catch {
      return false;
    }
  };
  const tick = (signal?: AbortSignal): Promise<void> => {
    if (pending) return pending;
    if (signal?.aborted) return Promise.resolve();
    generation++;
    pending = (async () => {
      const current = await refresh(signal);
      if (signal?.aborted) return;
      await current.tick(signal);
      if (!signal?.aborted) o.log?.(scrubLog("Connectors pass complete"));
    })()
      .catch((error) => {
        // The caller (the daemon's once mode) logs a fixed failure message and continues.
        if (!signal?.aborted) throw error;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
  return {
    tick,
    recheckPrivateDestination,
    runTimeoutMs,
    async run(signal) {
      let failures = 0;
      try {
        while (!signal.aborted) {
          try {
            generation++;
            polling = true;
            (await refresh(signal)).dispatch(signal);
            failures = 0;
          } catch {
            if (signal.aborted) break;
            failures++;
            o.log?.(scrubLog("Connectors pass failed"));
          } finally {
            polling = false;
          }
          if (!signal.aborted) await (o.sleep ?? pause)(connectorsPollDelay(failures), signal);
        }
      } finally {
        generation++;
        // Workers observe the same signal; drain them before the host drains its executor.
        await scheduler?.idle();
      }
    },
    /** Read-only: bounded GETs only, never ACL, settings or state writes. */
    async list(signal) {
      const rows = (await settings().peek(signal)) ?? [];
      const { connections, invalid } = parseConnectorConnections(rows, registry);
      const docs = new Map<
        string,
        Awaited<ReturnType<ReturnType<typeof createConnectorStateStore>["peek"]>>
      >();
      const result: ConnectorConnectionHealth[] = [];
      const now = (o.now ?? Date.now)();
      for (const c of connections) {
        if (!docs.has(c.connectorId))
          docs.set(
            c.connectorId,
            await createConnectorStateStore({
              podRoot: o.podRoot,
              adapterId: c.connectorId,
              webId: o.webId,
              fetch: o.podFetch,
            }).peek(signal),
          );
        const sharing =
          connections.filter((other) => other.connectorId === c.connectorId).length +
          invalid.filter((row) => row.connectorId === c.connectorId).length;
        const account = connectorAccountState(docs.get(c.connectorId), c.account, sharing);
        result.push({
          connectorId: c.connectorId,
          account: c.account,
          enabled: c.enabled,
          health: connectorHealth(
            {
              state: account,
              intervalMinutes: c.intervalMinutes,
              status: c.status,
              enabledAt: c.enabledAt,
            },
            now,
          ),
          ...(account?.health?.nextRunAt ? { nextRunAt: account.health.nextRunAt } : {}),
        });
      }
      for (const row of invalid)
        result.push({
          connectorId: row.connectorId ?? "-",
          account: row.account ?? "-",
          enabled: false,
          health: "invalid-config",
        });
      return result;
    },
  };
}
