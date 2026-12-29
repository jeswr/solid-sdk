// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * The import runner — the one place integration data enters the pod.
 *
 *   adapter.import() → ctx.write(doc) → pod-data.writeResource (PUT Turtle)
 *   …then ensureTypeRegistrations so the data appears under My data.
 *
 * Demo vs live is decided here: demo wires the adapter's fixtures through the
 * typed fake fetch; live wraps the real fetch with the (in-memory) token.
 * Documents land at `<podRoot>integrations/<adapterId>/<slug>` — deterministic
 * URLs, so a re-import overwrites in place (idempotent).
 */
import { refuseRedirects, snapshotFetchInput } from "@jeswr/guarded-fetch";
import { DEMO_CONNECTOR } from "@jeswr/suite-vocab";
import { abortablePodWriter, unlessAborted } from "./abort.js";
import { RunBudget, type RunLimits, stricterLimits } from "./budget.js";
import { connectorStorageId } from "./container.js";
import { IntegrationSyncError, PrivateDestinationError } from "./errors.js";
import { fixtureFetch } from "./fixture-fetch.js";
import {
  createImportSession,
  type RecordCounts,
  type StoredRecordOptions,
} from "./import-session.js";
import { scopeList } from "./oauth.js";
import { rehearsalWriter } from "./sample-data.js";
import { budgetedFetch } from "./source-budget.js";
import type {
  ConnectorRunCounts,
  ConnectorState,
  ConnectorStateOptions,
  ImportProgress,
  IntegrationAdapter,
  PodWriter,
  SourceAuth,
  TokenSet,
  WrittenDoc,
} from "./types.js";

export type ImportMode = "live" | "demo";

export interface RunImportOptions extends ConnectorStateOptions, StoredRecordOptions {
  /** Total source requests, records and response bytes; shared across pages, retries and fallbacks. */
  limits?: Partial<RunLimits>;
  adapter: IntegrationAdapter;
  /** Explicit, host-owned storage port for this adapter. */
  podWriter: PodWriter;
  mode: ImportMode;
  /** Override DEMO_CONNECTOR for demo fixtures; requires an absolute HTTPS IRI and a nonblank label. Ignored for live imports. */
  demoAgent?: { readonly iri: string; readonly label: string };
  /** Required for live mode; already authenticated by the host. */
  sourceAuth?: SourceAuth;
  /** Cursor from the previous import (incremental, where supported). */
  cursor?: string;
  onProgress?: (p: ImportProgress) => void;
  /**
   * Cancels the run. Once it aborts, the runner starts no further source request, Pod read or
   * write, progress report, Type Index registration or provenance write, and rejects with its
   * reason; adapters that read `ctx.signal` also end waits (rate-limit backoff). The check runs
   * at the PodWriter boundary, immediately before each port call, so a cancel during a pending
   * read (a session's implicit read before a write, the provenance read in finalisation) still
   * stops the write that follows. Pass the same signal to `createFetchPodWriter` to check it
   * before HTTP dispatch and to abort reads in flight. Dispatched private writes finish
   * and run confirmation before observing cancellation. A refused write still gets its
   * independent cleanup and reports the privacy error. Once the run has reported
   * its state through `onState`, it resolves successfully; a cancel then only stops the
   * adapter's best-effort `ImportOutcome.commit` cleanup.
   *
   * The run deadline (`limits.maxDurationMs`) bounds source work only. It permits Pod
   * checkpoint writes after it expires, and once the adapter has resolved it no longer fails
   * the run: registration and provenance still complete so the new cursor is reported.
   *
   * A dispatched private provenance PUT can complete after cancellation. If cancellation
   * stops it before dispatch, documents and items already written still name its activity IRI
   * via `prov:wasGeneratedBy`, and `_provenance.ttl` has no description of that activity.
   * Polling adapters may prune completed summaries with `maxRunActivities`, so absence alone
   * then does not establish cancellation. The next rewrite links items to its own activity.
   */
  signal?: AbortSignal;
  /**
   * Granted source permissions when the user withheld some (`ImportContext.scopes`). Defaults
   * to the live `sourceAuth.scopes`, which `createSourceAuth` derives from `TokenSet.scope`.
   */
  scopes?: readonly string[];
}

export interface ImportReport {
  /** Stable, non-personal codes for recoverable failures. */
  errors?: readonly string[];
  adapterId: string;
  /** Updated host-owned checkpoint; persist only in the host. */
  state?: ConnectorState;
  /** Document changes and malformed-item skips in this attempt. */
  counts?: ConnectorRunCounts;
  mode: ImportMode;
  written: WrittenDoc[];
  /** What happened to the records a person would count: a film, a trip, a message. */
  records?: RecordCounts;
  /** Distinct category ids that received data (for the success screen). */
  categories: string[];
  /** Cursor to persist for the next incremental import, if any. */
  cursor?: string;
  /** Items the adapter skipped because the live API sent a malformed shape. */
  skipped?: number;
  /** Unsupported source fields, products or formats. */
  unsupported?: readonly string[];
  /** Fixed diagnostics for bounded or partial imports. */
  warnings?: readonly string[];
  /** The type-index document used/created. */
  indexUrl: string;
}

/** Root container for one adapter's documents. */
export function adapterContainerUrl(podRoot: string, adapterId: string): string {
  return new URL(`integrations/${connectorStorageId(adapterId)}/`, podRoot).toString();
}

export async function runImport(opts: RunImportOptions): Promise<ImportReport> {
  if (opts.mode === "demo" && opts.refuseRealData) await refuseSampleOverRealData(opts);
  return run(opts);
}

/** Refuse a demo run before its first write when any document it touches holds real data. */
async function refuseSampleOverRealData(opts: RunImportOptions): Promise<void> {
  const id = opts.adapter.metadata.id;
  const rehearsal = rehearsalWriter(id, opts.podWriter);
  try {
    const { adapter, mode, demoAgent, limits, scopes, signal, state } = opts;
    const cursor = opts.cursor ?? state?.cursor;
    const podWriter = rehearsal.writer;
    await run({ adapter, mode, demoAgent, limits, scopes, signal, cursor, podWriter });
  } catch {
    // Any other failure is the demo run's own to report; it refuses real data again itself.
    opts.signal?.throwIfAborted();
  }
  const refusal = rehearsal.refusal();
  if (refusal) throw refusal;
}

async function run(opts: RunImportOptions): Promise<ImportReport> {
  const { adapter, mode } = opts;
  const id = adapter.metadata.id;
  if (mode === "live" && adapter.metadata.deprecated)
    throw new IntegrationSyncError(id, adapter.metadata.deprecated);

  const api = mode === "demo" ? fixtureFetch(id, adapter.fixtures()) : opts.sourceAuth?.fetch;
  if (!api)
    throw new IntegrationSyncError(id, "Live import requires SourceAuth — authorize first.");

  // Cancellation is enforced here for every adapter, whether or not it reads ctx.signal:
  // no source request, Pod read/write, registration or provenance step starts once aborted.
  // Pod I/O is checked at the writer boundary itself, so session-internal reads and writes
  // (including finalisation's provenance read and write) cannot slip past a cancel.
  opts.signal?.throwIfAborted();
  const limits = stricterLimits(adapter.limits, opts.limits);
  const budget = new RunBudget(id, limits);
  let timeout: AbortSignal | undefined;
  const deadline = new AbortController();
  const expire = () => {
    if (budget.remainingMs > 0) armDeadline();
    else deadline.abort(budget.expire());
  };
  const armDeadline = () => {
    // Native timers have a finite range; long host allowances must not expire early.
    timeout = AbortSignal.timeout(Math.min(Math.ceil(budget.remainingMs), 2_147_483_647));
    timeout.addEventListener("abort", expire, { once: true });
  };
  armDeadline();
  const signal = AbortSignal.any([...(opts.signal ? [opts.signal] : []), deadline.signal]);
  const sourceApi = budgetedFetch(api, id, budget, signal);
  // Source deadlines stop upstream work; completed data may still be checkpointed to the Pod.
  // Explicit user cancellation continues to stop every Pod operation at its boundary.
  const checked = <A extends unknown[], R>(step: (...args: A) => Promise<R>) =>
    unlessAborted(opts.signal, step);
  const podWriter = abortablePodWriter(opts.podWriter, opts.signal);
  let session: ReturnType<typeof createImportSession>;
  try {
    signal.throwIfAborted();
    const source = adapter.fixtures()[0]?.url;
    session = createImportSession(
      podWriter,
      id,
      source
        ? `${new URL(source).origin}/`
        : `urn:solid:connector:${encodeURIComponent(id)}:source`,
      { ...opts, maxRunActivities: adapter.maxRunActivities },
      adapter.vocabMap,
      mode === "demo" ? (opts.demoAgent ?? DEMO_CONNECTOR) : undefined,
    );
  } catch (error) {
    sourceApi.close();
    timeout?.removeEventListener("abort", expire);
    throw error;
  }
  // Set once adapter.import resolves: source work is over, so the run deadline no longer applies.
  let imported = false;
  try {
    budget.checkTime();
    const outcome = await adapter.import({
      api: sourceApi.api,
      budget,
      cursor: opts.cursor ?? opts.state?.cursor,
      resolve: (slug) => opts.podWriter.resolve(slug),
      read: checked(session.read),
      releaseRead: session.releaseRead,
      // Progress stops only on caller cancellation; the deadline is enforced on source I/O.
      progress: (p) => {
        opts.signal?.throwIfAborted();
        opts.onProgress?.(p);
      },
      write: checked(session.write),
      writeBinary: checked(session.writeBinary),
      remove: checked(session.remove),
      signal,
      // Hosts may narrow explicitly; otherwise the token's granted scopes, when it listed them.
      scopes: opts.scopes ?? (mode === "live" ? opts.sourceAuth?.scopes : undefined),
      limits,
    });
    imported = true;
    await session.waitForPrivateWrites();
    // The adapter has committed its data and checkpoints. The source deadline is not a
    // reason to discard them: only the caller's cancellation stops finalisation now.
    opts.signal?.throwIfAborted();
    const { indexUrl } = await session.registerTypes();
    opts.signal?.throwIfAborted();
    let state: ConnectorState | undefined;
    let counts: ConnectorRunCounts | undefined;
    await session.finish(async () => {
      // A cancel during the final provenance write is still a cancel: never report success.
      opts.signal?.throwIfAborted();
      state = session.state(outcome);
      counts = session.counts(outcome.skipped);
      opts.onRunCounts?.(counts);
      opts.signal?.throwIfAborted();
      opts.onState?.(state);
      // The run is committed and its cursor reported. Only now may the adapter discard
      // private resume state that the cursor supersedes; a failure or cancel leaves it.
      try {
        await outcome.commit?.();
      } catch {
        /* Best-effort: the reported checkpoint stands. */
      }
    });
    /* v8 ignore next -- @preserve: a session's first finish() always runs its callback, which sets state; this only narrows the type */
    if (!state) throw new IntegrationSyncError(id, "Import did not report its state.");
    return {
      adapterId: id,
      mode,
      written: session.written,
      records: session.records(),
      categories: [...new Set(session.written.map((w) => w.category))],
      cursor: state.cursor,
      skipped: outcome.skipped,
      ...(outcome.warnings ? { warnings: outcome.warnings } : {}),
      ...(outcome.unsupported ? { unsupported: outcome.unsupported } : {}),
      errors: outcome.errors,
      indexUrl,
      state,
      counts: session.tracking ? counts : undefined,
    };
  } catch (error) {
    try {
      await session.waitForPrivateWrites();
    } catch (refusal) {
      session.release();
      throw refusal;
    }
    // Partial writes already link to this run. Record it when storage is available and the
    // run was not cancelled, preserving the original failure if the provenance write fails.
    // Cancellation stops this attempt to record provenance.
    if (opts.signal?.aborted) session.release();
    else
      try {
        await session.finish();
      } catch (provenanceError) {
        // A refused provenance write can expose data even when the adapter already failed.
        if (
          provenanceError instanceof PrivateDestinationError &&
          provenanceError.phase === "after-write"
        )
          throw provenanceError;
      }
    if (error instanceof PrivateDestinationError && error.phase === "after-write") throw error;
    opts.onState?.(session.state());
    // A cancel can surface as an adapter or write error; callers match the abort reason.
    if (opts.signal?.aborted) throw opts.signal.reason;
    throw !imported && signal.aborted ? signal.reason : error;
  } finally {
    sourceApi.close();
    timeout?.removeEventListener("abort", expire);
  }
}

/**
 * Live-mode source fetch: injects the bearer token + the adapter's static API
 * headers. Only allowlisted API origins receive credentials; redirects are refused.
 * Defaults to the adapter's declared `apiOrigins`, else its static recorded fixture origins.
 * Hosts can provide an explicit origin list for APIs not represented by either.
 */
export function createSourceAuth(
  adapterId: string,
  adapter: IntegrationAdapter,
  token: TokenSet | undefined,
  fetchImpl: typeof fetch,
  allowedOrigins: readonly string[] = adapter.apiOrigins ??
    adapter.fixtures().map((route) => new URL(route.url).origin),
): SourceAuth {
  if (!token) {
    throw new IntegrationSyncError(adapterId, "Live import requires a token — authorize first.");
  }
  const origins = new Set(
    allowedOrigins.map((origin) => {
      const url = new URL(origin);
      if (url.protocol !== "https:" || url.username || url.password) {
        throw new IntegrationSyncError(
          adapterId,
          "Source API origins must use HTTPS without userinfo.",
        );
      }
      return url.origin;
    }),
  );
  const sourceFetch = refuseRedirects(fetchImpl);
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Main read headers directly before spreading init. Preserve both reads when headers
    // is enumerable, and the direct lookup for inherited/non-enumerable headers.
    const explicitHeaders = init?.headers;
    const snapshot = snapshotFetchInput(input, init, { forward: true, initSemantics: "spread" });
    const url = new URL(snapshot.url);
    if (url.protocol !== "https:" || !origins.has(url.origin) || url.username || url.password) {
      throw new IntegrationSyncError(
        adapterId,
        "Source request is outside the allowed API origins.",
      );
    }
    const headers = new Headers(
      explicitHeaders ?? (typeof snapshot.input === "string" ? undefined : snapshot.input.headers),
    );
    headers.set("authorization", `Bearer ${token.accessToken}`);
    for (const [k, v] of Object.entries(adapter.apiHeaders ?? {})) headers.set(k, v);
    const next: RequestInit = { ...snapshot.init, headers };
    return sourceFetch(snapshot.input, next);
  };
  const scopes = scopeList(token.scope);
  return { fetch: impl as typeof fetch, ...(scopes && { scopes }) };
}
