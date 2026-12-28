// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
/**
 * The MV3 background service worker — the session manager + message router + the one
 * holder of the access token. It:
 *   - restores/refreshes the session (DPoP refresh grant, proactive 30s-before-expiry),
 *   - routes the page/popup message protocol (login / logout / fetch / get-state /
 *     set-client-id),
 *   - performs every authenticated fetch behind the core credential boundary
 *     (origin-gated, token-endpoint-guarded, §8 nonce retry), and
 *   - drives the toolbar action icon (the signed-in avatar) + state broadcasts.
 *
 * RE-ENTRANCY: discovery / token / refresh / profile fetches use the RAW `fetch`, never
 * the authenticatedFetch path — so a SW-internal request can never recurse into the
 * token-attaching path, and the access token is only ever sent to a vetted resource
 * origin.
 *
 * The MV3 worker is killed aggressively; profile credentials live in IndexedDB and settings in chrome.storage,
 * re-hydrated on wake (the in-memory caches below are best-effort accelerators only).
 */

import {
  base64ToBytes,
  encodeResponseBody,
  MAX_BODY_BYTES,
  RESPONSE_BODY_LIMIT_ERROR,
  readBodyBounded,
  validateBodyFields,
} from '../shared/body-codec';
import type {
  AccessResponse,
  ActionResult,
  ConsentDecisionMessage,
  DisconnectRequest,
  FetchRequest,
  FetchResponse,
  GetPendingConsentRequest,
  GetPendingLoginRequest,
  GetStateRequest,
  GrantSummary,
  ListGrantsRequest,
  LoginDecisionMessage,
  LoginRequest,
  OriginGrantRequest,
  PendingConsentView,
  PendingLoginView,
  Profile,
  ProfileRequest,
  ProfilesResponse,
  RequestAccessRequest,
  ResolveClassRequest,
  RevokeGrantRequest,
  SessionState,
  SetClientIdRequest,
  SettingsRequest,
  SettingsResponse,
  SignInRequest,
  WorkerRequest,
} from '../shared/messages';
import { setSignedInIcon, setSignedOutIcon } from './action-icon';
import {
  type InitiateLoginOptions,
  initiateLogin,
  MAX_REFRESH_RETRY_MS,
  REFRESH_RETRY_MS,
  RefreshRefused,
  refreshSession,
} from './auth-flow';
import { authenticatedFetch, type FetchSession } from './core/authenticated-fetch';
import {
  type ClassGrant,
  decideClassAccess,
  grantsForSession,
  isGrantExpired,
  modeSatisfies,
  type PinnedTarget,
  pruneExpiredGrants,
} from './core/class-grant';
import { safePathUrl } from './core/class-path';
import { normaliseAccessRequest } from './core/class-request';
import { ResolutionBudget } from './core/class-resolution-budget';
import { resolveClassTargets } from './core/class-resolve';
import { createInternalRead } from './core/class-resolve-read';
import type { ResolvedTarget } from './core/class-resolve-sai';
import {
  type ApprovedTargets,
  buildPendingConsent,
  consentDecisionToGrants,
  type PendingConsent,
  validateApprovedTargets,
} from './core/consent';
import { sameIssuer } from './core/id-token';
import {
  canonicalOrigin,
  liveOriginGrant,
  type OriginGrant,
  OriginGrantStore,
} from './core/origin-grant';
import {
  computeAllowedOrigins,
  isSecureUrl,
  isTokenEndpoint,
  isValidClientIdUrl,
} from './core/origin-policy';
import {
  type EgressPort,
  purgeReplica,
  purgeReplicaSlice,
  type ReplicaByteCache,
  SharedReplica,
} from './core/replica';
import { ReplicaDb } from './core/replica-db';
import {
  decideRequestAccess,
  type RequestAccessDenyReason,
  type ThrottleState,
} from './core/request-access-throttle';
import { type MessageSender, resolveRequestingOrigin } from './core/requesting-origin';
import { filterResponseHeaders } from './core/response-headers';
import { SingleFlight } from './core/single-flight';
import { parseWebIdProfile } from './core/webid';
import { FormFillWorker, registerFormFillMenu, syncFormFillMenu } from './formfill';
import { loadFormFillData } from './formfill-data-loader';
import { makeFormFillFetch } from './formfill-fetch';
import { syncFormFillPages } from './formfill-register';
import { syncOriginFetchInjection } from './global-fetch-register';
import { profileAuthority, rememberSignOuts } from './profile-authority';
import { SaveError } from './save/errors';
import { openSavePod } from './save/pod';
import { isOffline } from './save/queue';
import { MAX_AGE_MS, RecentReads } from './save/recent';
import { isSaveSurface, SaveWorker, typedSave } from './save/worker';
import {
  forgetRecentAccount,
  loadClientIdMode,
  loadClientIds,
  loadRecentAccounts,
  loadSaveDefaults,
  rememberAccount,
  type StoredSession,
  saveClientId,
  saveClientIdMode,
  saveSaveDefaults,
} from './session-store';
import { registerSidePanel } from './side-panel';
import { signInMessage, signInUrl } from './sign-in-address';
import { SignInProgress } from './sign-in-progress';

const ALLOW_INSECURE_LOOPBACK = true; // dev CSS over http://localhost; harmless for https issuers.
const EXPIRY_BUFFER_MS = 30_000;

/** The Cache API bucket holding the shared replica's bytes (one physical store, see replica.ts). */
const REPLICA_CACHE_NAME = 'solid-ext-replica-bytes';

/**
 * The replica IndexedDB handle (metadata + the DPoP nonce cache). Re-derivable on every SW
 * wake — a best-effort accelerator, never load-bearing in-memory state (MV3 invariant). The
 * DPoP nonce cache lives in IndexedDB (NOT an in-memory Map) so a cold wake does not pay the
 * RFC 9449 §8 nonce round-trip on its first request (design §2.1, §5.2).
 */
let replicaDbHandle: ReplicaDb | null = null;

/** Lazily open (once per wake) the replica DB. */
async function getReplicaDb(): Promise<ReplicaDb> {
  if (!replicaDbHandle) replicaDbHandle = await ReplicaDb.open();
  return replicaDbHandle;
}

/** The named Cache bucket for replica bytes (re-opened lazily; available in the SW context). */
function getReplicaCache(): Promise<ReplicaByteCache> {
  return caches.open(REPLICA_CACHE_NAME) as Promise<ReplicaByteCache>;
}

/**
 * Purge the replica slice of each GONE (revoked / expired) class grant (access-management residual
 * b). `retainPool` are the grants that SURVIVE — a resource still covered by a surviving grant of
 * the SAME `(webId, origin)` is KEPT, so revoking/expiring one of two overlapping grants never
 * evicts data the survivor still authorises. Best-effort (a failure only leaves now grant-less
 * bytes to the logout purge); the replica stores are opened only when something is actually gone.
 *
 * The replica caches only GET (READ) representations, and this codebase treats `write` as NOT
 * implying `read` (see `modeSatisfies`). So ONLY a surviving grant that satisfies READ justifies
 * retaining cached bytes — a surviving write-only / append-only grant does NOT authorise reading
 * them, so its overlap must NOT keep readable bytes resident after the read grant is gone.
 */
async function purgeGrantSlices(gone: readonly ClassGrant[], retainPool: readonly ClassGrant[]) {
  if (gone.length === 0) return;
  try {
    const [cache, db] = await Promise.all([getReplicaCache(), getReplicaDb()]);
    for (const g of gone) {
      const retainTargets = retainPool
        .filter(
          (r) => r.webId === g.webId && r.origin === g.origin && modeSatisfies(r.modes, 'read'),
        )
        .flatMap((r) => r.targets);
      await purgeReplicaSlice(cache, db, {
        webId: g.webId,
        grantScope: g.origin,
        targets: g.targets,
        retainTargets,
      });
    }
  } catch {
    // Best-effort: the grants are already gone (denied); their un-servable bytes are swept by the
    // synchronous logout purge if this failed.
  }
}

const originGrants = new OriginGrantStore({
  read: async () => (await chrome.storage.local.get('solid:origin-grants'))['solid:origin-grants'],
  write: async (grants) => chrome.storage.local.set({ 'solid:origin-grants': grants }),
});

async function originGrantFor(origin: string): Promise<OriginGrant | null> {
  return liveOriginGrant(await originGrants.list(), origin, Date.now());
}

function pruneClasses(
  grant: OriginGrant,
  now: number,
  expired: ClassGrant[],
  live: ClassGrant[],
): OriginGrant {
  if (!grant.scope.classes) return grant;
  const classes = grant.scope.classes.filter((child) => {
    const gone = isGrantExpired(child, now);
    (gone ? expired : live).push(child);
    return !gone;
  });
  return { ...grant, scope: { ...grant.scope, classes } };
}

/**
 * Prune expired class grants AND purge each expired grant's replica slice (access-management
 * residual b). Returns the LIVE grants (the same value the callers previously got from
 * `pruneExpiredClassGrants`). The store prune is the authoritative deny; the byte purge is
 * best-effort. The surviving `live` grants are the retain-pool so an expiring grant that overlaps a
 * still-live one does not evict the survivor's data.
 */
async function pruneAndPurgeExpiredGrants(profileId: string, now: number): Promise<ClassGrant[]> {
  const expired: ClassGrant[] = [];
  const live: ClassGrant[] = [];
  await originGrants.update((grants) =>
    grants.map((g) => (g.profileId === profileId ? pruneClasses(g, now, expired, live) : g)),
  );
  await purgeGrantSlices(expired, live);
  return live;
}

/** Expiry alarms are advisory; every request independently checks durable grant expiry. */
let originSyncTail: Promise<void> = Promise.resolve();
function queueOriginSync(task: () => Promise<void>): Promise<void> {
  const run = originSyncTail.then(task);
  originSyncTail = run.catch(() => {});
  return run;
}
function syncOriginGrants(): Promise<void> {
  return queueOriginSync(reconcileOriginGrants);
}
async function reconcileOriginGrants(): Promise<void> {
  const store = await getProfiles();
  const { profiles } = await usableProfiles(store);
  const active = new Set(profiles.filter((p) => p.sessionState === 'active').map((p) => p.id));
  await formFill.reconcile(profiles);
  await syncFormFillPages(active.size > 0);
  syncFormFillMenu(active.size > 0);
  const gone: OriginGrant[] = [];
  const expired: ClassGrant[] = [];
  const live: ClassGrant[] = [];
  await originGrants.update((grants) => {
    const now = Date.now();
    return grants
      .filter((g) => {
        const keep = active.has(g.profileId) && (g.expiresAt === undefined || g.expiresAt > now);
        if (!keep) gone.push(g);
        return keep;
      })
      .map((g) => pruneClasses(g, now, expired, live));
  });
  await purgeGrantSlices(expired, live);
  for (const g of gone) {
    // An expired grant ends that site's requests only: a save on the same account goes on.
    cancelProfileOperations(g.profileId, active.has(g.profileId) ? g.origin : undefined);
    const profile = profiles.find((p) => p.id === g.profileId);
    // Signed-out/removing profiles retain metadata until their mandatory lifecycle purge succeeds.
    if (profile?.sessionState === 'active') await purgeOriginSlice(g, profile.webId);
  }
  await refreshOriginGrantRegistrations();
}

/** Refresh injection/alarms without reconciling or removing another origin's stored grants. */
function syncOriginGrantRegistrations(): Promise<void> {
  return queueOriginSync(refreshOriginGrantRegistrations);
}

/** Called only inside originSyncTail; read the snapshot in the same queue as its consumers. */
async function refreshOriginGrantRegistrations(): Promise<void> {
  const grants = await originGrants.list();
  const now = Date.now();
  await syncOriginFetchInjection(
    grants.filter((g) => g.expiresAt === undefined || g.expiresAt > now).map((g) => g.origin),
  );
  // An overdue grant still needs its replica purged by reconciliation. Request an immediate
  // alarm instead of losing that cleanup when another origin refreshes registrations.
  if (chrome.alarms) {
    let next = Number.POSITIVE_INFINITY;
    for (const grant of grants) {
      if (grant.expiresAt !== undefined) next = Math.min(next, grant.expiresAt);
      for (const child of grant.scope.classes ?? []) next = Math.min(next, child.expiresAt);
    }
    await chrome.alarms.clear('solid-origin-expiry');
    if (Number.isFinite(next))
      await chrome.alarms.create('solid-origin-expiry', {
        when: Math.max(now, next),
      });
  }
}

async function purgeOriginSlice(grant: OriginGrant, webId: string): Promise<void> {
  try {
    const [cache, db] = await Promise.all([getReplicaCache(), getReplicaDb()]);
    await purgeReplicaSlice(cache, db, {
      webId,
      grantScope: grant.origin,
      targets: [
        ...grant.scope.pods.map((pod) => ({ url: `${pod}/`, kind: 'container' as const })),
        ...(grant.scope.classes ?? []).flatMap((g) => g.targets),
      ],
      retainTargets: [],
    });
  } catch {
    // Best effort, as with class-slice purges: removed authority is the serving boundary.
  }
}

const getProfiles = profileAuthority(async (webId) => {
  try {
    const [cache, db] = await Promise.all([getReplicaCache(), getReplicaDb()]);
    await purgeReplica(cache, db, webId);
  } finally {
    // The profile store repeats this purge on wake and before a new sign-in. A removal
    // stays pending until both the replica and the account's unfinished saves are gone.
    await finishClearingSaves(webId);
  }
});

/** Serialize only lifecycle changes and short replica commits, never network/body reads. */
const profileTasks = new Map<string, Promise<unknown>>();
function withProfileTask<T>(id: string, task: () => Promise<T>): Promise<T> {
  const run = (profileTasks.get(id) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => {});
  profileTasks.set(id, tail);
  void tail.then(() => {
    if (profileTasks.get(id) === tail) profileTasks.delete(id);
  });
  return run;
}

/** Concurrent requests retain their own cancellation scope; lifecycle changes cancel all of them. */
const profileOperations = new Map<string, Map<AbortController, string | undefined>>();

async function cancellable<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
  onDiscard?: (result: T) => void,
): Promise<T> {
  signal.throwIfAborted();
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  let pending: Promise<T> | undefined;
  try {
    pending = task();
    const result = await Promise.race([aborted, pending]);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    // The abort fence can discard an already-created resource before its consumer runs.
    // Also clean up a late result from a task that ignores abort, without waiting for it.
    if (pending && onDiscard) void pending.then(onDiscard).catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function withProfileOperation<T>(
  id: string,
  task: (signal: AbortSignal) => Promise<T>,
  origin?: string,
  parentSignal?: AbortSignal,
  queueSignal?: AbortSignal,
): Promise<T | null> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parentSignal?.addEventListener('abort', cancel, { once: true });
  if (parentSignal?.aborted) cancel();
  const operations = profileOperations.get(id) ?? new Map<AbortController, string | undefined>();
  operations.set(controller, origin);
  profileOperations.set(id, operations);
  try {
    await cancellable(controller.signal, () =>
      cancellable(queueSignal ?? controller.signal, async () => {
        await profileTasks.get(id);
      }),
    );
    return await cancellable(controller.signal, () => task(controller.signal));
  } catch (error) {
    if (controller.signal.aborted) return null;
    throw error;
  } finally {
    parentSignal?.removeEventListener('abort', cancel);
    operations.delete(controller);
    if (operations.size === 0) profileOperations.delete(id);
  }
}

function cancelProfileOperations(id: string, origin?: string): void {
  for (const [operation, requestingOrigin] of profileOperations.get(id) ?? []) {
    if (origin === undefined || origin === requestingOrigin) operation.abort();
  }
}

function withProfileLifecycle<T>(id: string, task: () => Promise<T>): Promise<T> {
  return withProfileTask(id, async () => {
    cancelProfileOperations(id);
    return task();
  });
}

// A redeemed, rotated chain whose transaction was cancelled remains worker-only until a
// later live request can persist it. Never redeem its spent predecessor a second time.
const refreshHandoffs = new Map<string, { previous: StoredSession; updated: StoredSession }>();
// A provider can answer after its last caller leaves. If storage is down at that
// point, distinguish that attempt from a later sign-in without keeping any tokens.
const credentialChanges = new Map<string, symbol>();
// A refused or deliberately ended session stays unusable if storage fails during sign-out.
// A successful sign-out or a new login under the profile lock lifts this guard.
const refusedSessions = new Set<string>();
// An explicit refusal outlives its last waiter. Block this generation immediately,
// including while the profile lock or the read of replacement credentials is pending.
const checkingRefusals = new Set<string>();
function sessionBlocked(id: string): boolean {
  return refusedSessions.has(id) || checkingRefusals.has(id);
}
const offlineRefreshes = new Set<string>();
// The alarm survives suspension of this worker. Its name identifies only
// the profile. No tokens or provider messages go into Chrome storage.
const REFRESH_ALARM = 'solid-session-refresh:';
const retryAt = new Map<string, number>();

function clearRetry(id: string): void {
  retryAt.delete(id);
  void chrome.alarms?.clear(REFRESH_ALARM + id).catch(() => {});
}

async function deferRefresh(id: string, delay: number): Promise<void> {
  const first = !retryAt.has(id);
  const when = Date.now() + delay;
  retryAt.set(id, when);
  // Even if an alarm cannot be scheduled, the next request observes the delay.
  await chrome.alarms?.create(REFRESH_ALARM + id, { when }).catch(() => {});
  if (first) void broadcastTrustedStateChange(stateChangeVersion).catch(() => {});
}

function activeProfile(profile?: Profile): profile is Profile & { sessionState: 'active' } {
  return profile?.sessionState === 'active' && !sessionBlocked(profile.id);
}

function sameCredentials(a: StoredSession, b: StoredSession): boolean {
  return (
    a.accessToken === b.accessToken &&
    a.refreshToken === b.refreshToken &&
    a.dpopJkt === b.dpopJkt &&
    a.webId === b.webId &&
    a.issuer === b.issuer
  );
}

/** The refresh window only applies to sessions that can actually renew. */
function needsRefresh(session: StoredSession): boolean {
  const remaining = session.expiresAt - Date.now();
  return remaining <= 0 || (!!session.refreshToken && remaining < EXPIRY_BUFFER_MS);
}

async function usableProfiles(store: Awaited<ReturnType<typeof getProfiles>>) {
  const list = await store.list();
  return {
    ...list,
    profiles: list.profiles.map((profile) =>
      profile.sessionState === 'active' && sessionBlocked(profile.id)
        ? { ...profile, sessionState: 'signed-out' as const }
        : profile,
    ),
  };
}

// One refresh-token redemption per profile; cancellation detaches just that waiter.
const refreshes = new Map<
  string,
  {
    flight: SingleFlight<StoredSession | null>;
    controller: AbortController;
    waiters: number;
  }
>();
async function refreshOnce(id: string, signal: AbortSignal): Promise<StoredSession | null> {
  signal.throwIfAborted();
  let shared = refreshes.get(id);
  if (!shared) {
    shared = {
      flight: new SingleFlight<StoredSession | null>(),
      controller: new AbortController(),
      waiters: 0,
    };
    refreshes.set(id, shared);
  }
  const refreshSignal = shared.controller.signal;
  shared.waiters++;
  try {
    return await cancellable(signal, () =>
      shared.flight.run(async () => {
        const store = await cancellable(refreshSignal, () => getProfiles());
        // A delayed reader can enter after the previous flight committed rotated tokens.
        // Only the credentials read INSIDE this flight may be redeemed or signed out.
        refreshSignal.throwIfAborted();
        const generation = credentialChanges.get(id);
        const ctx = await cancellable(refreshSignal, () => store.session(id));
        refreshSignal.throwIfAborted();
        if (!ctx || sessionBlocked(id) || generation !== credentialChanges.get(id)) return null;
        if (!needsRefresh(ctx.session)) {
          refreshHandoffs.delete(id);
          if (retryAt.has(id)) clearRetry(id);
          return ctx.session;
        }
        // Keep the identity for offline saves, but never hand out expiring credentials.
        if (isOffline()) {
          offlineRefreshes.add(id);
          return null;
        }
        offlineRefreshes.delete(id);
        if (!retryAt.has(id)) {
          const alarm = await chrome.alarms?.get?.(REFRESH_ALARM + id).catch(() => undefined);
          refreshSignal.throwIfAborted();
          if (generation !== credentialChanges.get(id) || sessionBlocked(id)) return null;
          if (alarm)
            retryAt.set(id, Math.min(alarm.scheduledTime, Date.now() + MAX_REFRESH_RETRY_MS));
        }
        const due = retryAt.get(id);
        if (due !== undefined && due > Date.now()) return null;
        try {
          const handoff = refreshHandoffs.get(id);
          const rotated =
            handoff && sameCredentials(handoff.previous, ctx.session) ? handoff.updated : undefined;
          // Waiters may detach at any time. Give the provider's actual answer a chance
          // to settle even when the last one closes as the response arrives.
          const updated =
            rotated && !needsRefresh(rotated)
              ? rotated
              : await refreshSession(rotated ?? ctx.session, ctx.keyPair, refreshSignal);
          refreshSignal.throwIfAborted();
          if (generation !== credentialChanges.get(id) || sessionBlocked(id)) return null;
          if (!updated || 'retryAfterMs' in updated) {
            if (!updated && isOffline()) offlineRefreshes.add(id);
            else await deferRefresh(id, updated?.retryAfterMs ?? REFRESH_RETRY_MS);
            return null;
          }
          refreshHandoffs.set(id, { previous: ctx.session, updated });
          await cancellable(refreshSignal, async () => {
            await store.updateSession(id, updated, refreshSignal);
            credentialChanges.set(id, Symbol());
          });
          refreshSignal.throwIfAborted();
          refreshHandoffs.delete(id);
          if (due !== undefined) {
            clearRetry(id);
            void updateDefaultIconAndBroadcast().catch(() => {});
            void saves.queue.run().catch(() => {});
          }
          return updated;
        } catch (error) {
          // Only a conclusive refusal can revoke credentials. In particular a
          // storage failure must leave any rotated handoff available to retry.
          if (!(error instanceof RefreshRefused)) {
            refreshSignal.throwIfAborted();
            throw error;
          }
          // A refusal has arrived. Losing the last waiter now must not cancel the
          // comparison or teardown. Both run under the same lock as a new login.
          const block = generation === credentialChanges.get(id);
          if (block) checkingRefusals.add(id);
          return withProfileTask(id, async () => {
            const current = await store.session(id).catch((lookupError) => {
              // Do not forget an explicit refusal when IndexedDB fails after the reply.
              // Only this worker can have written replacement credentials in the meantime.
              if (credentialChanges.get(id) !== generation) throw lookupError;
              return ctx;
            });
            if (current && sameCredentials(current.session, ctx.session)) {
              refreshHandoffs.delete(id);
              refusedSessions.add(id);
              cancelProfileOperations(id);
              try {
                // If IndexedDB fails or the worker stops, finish this refusal on the next wake.
                // Failure to keep this extra record must not stand in the way of revocation.
                await rememberSignOuts(refusedSessions).catch(() => {});
                await endSession(id, async () => {
                  try {
                    await store.signOut(id);
                  } catch (error) {
                    // A transient failure can precede persistence. Never repeat a committed
                    // sign-out just because its later replica cleanup failed.
                    if ((await store.get(id)).profile.sessionState !== 'active') {
                      await clearRefusal(id);
                      throw error;
                    }
                    await store.signOut(id);
                  }
                });
              } finally {
                // Revocation commits before replica cleanup, which may fail and need a retry.
                // A toolbar update may await this refresh; schedule its guarded repaint.
                void updateDefaultIconAndBroadcast().catch(() => {});
              }
            } else if (current && !needsRefresh(current.session)) {
              return current.session;
            }
            return null;
          }).finally(() => {
            if (block) checkingRefusals.delete(id);
          });
        }
      }),
    );
  } finally {
    if (--shared.waiters === 0) {
      shared.controller.abort();
      if (refreshes.get(id) === shared) refreshes.delete(id);
    }
  }
}

type SessionContext = { profileId: string; session: StoredSession; keyPair: CryptoKeyPair };

/** A grant can outlive the account session that was used to resolve it. */
function sessionLive({ session, profileId }: SessionContext): boolean {
  return (
    Number.isFinite(session.expiresAt) &&
    session.expiresAt > Date.now() &&
    !retryAt.has(profileId) &&
    !sessionBlocked(profileId)
  );
}

function sameSignIn(a: StoredSession, b: StoredSession): boolean {
  return (
    a.dpopJkt === b.dpopJkt &&
    a.webId === b.webId &&
    a.issuer === b.issuer &&
    a.clientId === b.clientId &&
    a.tokenEndpoint === b.tokenEndpoint
  );
}

/** Recheck captured credentials after asynchronous work, including key replacement on re-login. */
async function checkProfileSession(ctx: SessionContext, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const store = await cancellable(signal, () => getProfiles());
  const current = await cancellable(signal, () => store.session(ctx.profileId));
  signal.throwIfAborted();
  if (
    !sessionLive(ctx) ||
    !current ||
    !sessionLive({ ...current, profileId: ctx.profileId }) ||
    !sameSignIn(current.session, ctx.session)
  )
    throw new Error('Profile session changed.');
}

/** Recheck the captured session too. Its lifetime can end during the last grant read. */
function stillGranted(
  ctx: SessionContext,
  grant: OriginGrant,
  current: OriginGrant | null,
): current is OriginGrant {
  return (
    sessionLive(ctx) &&
    current?.profileId === ctx.profileId &&
    current.createdAt === grant.createdAt
  );
}

/** Read the live parent last, so expiry during a session lookup cannot disclose its contents. */
async function checkOriginAuthority(
  parent: OriginGrant,
  ctx: SessionContext,
  signal: AbortSignal,
): Promise<OriginGrant> {
  await checkProfileSession(ctx, signal);
  const current = await cancellable(signal, () => originGrantFor(parent.origin));
  signal.throwIfAborted();
  if (!stillGranted(ctx, parent, current)) throw new Error('Origin grant changed.');
  return current;
}

/** Resolve the default once per request. Never re-select it after an await. */
async function ensureSession(
  profileId?: string,
  signal = new AbortController().signal,
): Promise<SessionContext | null> {
  const store = await cancellable(signal, () => getProfiles());
  const id = profileId ?? (await cancellable(signal, () => store.getDefault()))?.profile.id;
  signal.throwIfAborted();
  if (!id || sessionBlocked(id)) return null;
  let ctx = await cancellable(signal, () => store.session(id));
  signal.throwIfAborted();
  if (!ctx || sessionBlocked(id)) return null;
  if (needsRefresh(ctx.session)) {
    if (!(await refreshOnce(id, signal))) return null;
    signal.throwIfAborted();
    ctx = await cancellable(signal, () => store.session(id));
    signal.throwIfAborted();
  }
  const bound = ctx && { ...ctx, profileId: id };
  return bound && sessionLive(bound) ? bound : null;
}

/** Only extension surfaces retain the identity while renewal is unavailable. */
async function displayedProfile(): Promise<Profile | null> {
  const ctx = await ensureSession();
  const store = await getProfiles();
  const record = ctx ? await store.get(ctx.profileId) : await store.getDefault();
  if (!ctx && !isOffline() && (!record || !retryAt.has(record.profile.id))) return null;
  return activeProfile(record?.profile) ? record.profile : null;
}

/** Statuses whose Response must have a null body (Fetch standard). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/** Retry an idempotent cleanup step once after a transient storage error. */
async function cleanupStep(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch {
    await task();
  }
}

/**
 * Withdraw what an account's sign-in allowed, and forget what its saves left in memory. Saves
 * still waiting outlive a session that ended by itself; signing out or removal drops them.
 */
async function forgetProfileUse(profileId: string, explicit: boolean): Promise<void> {
  savePods.delete(profileId);
  try {
    await formFill.revokeProfile(profileId);
  } finally {
    if (!explicit) await cleanupStep(() => saves.forget(profileId));
  }
}

/** An explicit departure clears drafts. Automatic expiry only withdraws credentials. */
const clearingSaves = new Map<string, string>();
const cleanupKey = (webId: string) => `solid:clearing-saves:${webId}`;

async function finishClearingSaves(webId: string): Promise<void> {
  const key = cleanupKey(webId);
  const id = clearingSaves.get(webId) ?? (await chrome.storage.local.get(key))[key];
  if (typeof id !== 'string') return;
  clearingSaves.set(webId, id);
  try {
    await cleanupStep(() => saves.forget(id));
  } finally {
    await forgetTyped(webId, id);
  }
  await chrome.storage.local.remove(key);
  clearingSaves.delete(webId);
}

async function clearRefusal(id: string): Promise<void> {
  if (!refusedSessions.delete(id)) return;
  try {
    await rememberSignOuts(refusedSessions);
  } catch (error) {
    // A later login must clear the old marker before committing fresh credentials.
    refusedSessions.add(id);
    throw error;
  }
}

// Cleanup failures must never leave refused credentials in use. An automatic end keeps
// unfinished saves, while a deliberate sign-out or removal forgets them.
async function endSession(id: string, revoke: () => Promise<void>, webId?: string): Promise<void> {
  // Toolbar and state requests can still be resolving a stored session when
  // logout finishes and the short-lived refusal marker is removed.
  credentialChanges.set(id, Symbol());
  offlineRefreshes.delete(id);
  clearRetry(id);
  refreshHandoffs.delete(id);
  if (webId) {
    for (const cancelled of pendingAccounts) cancelled.add(webId);
    refusedSessions.add(id);
    clearingSaves.set(webId, id);
    // A failed first database write must not leave a live session after a worker restart.
    // If local storage is full, still revoke in IndexedDB and clear this worker's forms.
    await cleanupStep(() => rememberSignOuts(refusedSessions, { [cleanupKey(webId)]: id })).catch(
      () => {},
    );
  }
  try {
    try {
      await forgetProfileUse(id, !!webId);
    } finally {
      await revoke();
      await clearRefusal(id);
    }
  } finally {
    try {
      // A failure before the profile store reached its purge must still clear open forms.
      if (webId && clearingSaves.has(webId)) await finishClearingSaves(webId);
    } finally {
      await syncOriginGrants();
    }
  }
}

async function teardownSession(sender?: MessageSender, stamp?: string): Promise<void> {
  const store = await getProfiles();
  const origin = resolveRequestingOrigin(sender, stamp);
  const grant = origin ? await originGrantFor(origin) : null;
  if (!isExtensionContext(sender) && !grant) throw new Error('Origin not granted access');
  const record = isExtensionContext(sender)
    ? await store.getDefault()
    : grant
      ? await store.get(grant.profileId)
      : null;
  await revokeThenPublish(async () => {
    if (record) {
      const { id, webId } = record.profile;
      await withProfileLifecycle(id, () => endSession(id, () => store.signOut(id), webId));
    } else if ((await store.list()).profiles.length === 0) {
      await forgetTyped();
      const [cache, db] = await Promise.all([getReplicaCache(), getReplicaDb()]);
      await purgeReplica(cache, db, null);
    }
  });
}

/**
 * Revocation is persisted before cleanup, so the revoked state is published even when a purge
 * fails and needs a wake-time retry. A cleanup error wins over a publication error. When cleanup
 * succeeded, a failed publication is retried once and still reported, so the caller never sees
 * success while open pages may hold a revoked identity.
 */
async function revokeThenPublish(
  cleanup: () => Promise<void>,
  publish: () => Promise<void> = updateDefaultIconAndBroadcast,
): Promise<void> {
  try {
    await cleanup();
  } catch (err) {
    await publish().catch(() => {});
    throw err;
  }
  try {
    await publish();
  } catch (err) {
    await publish().catch(() => {});
    throw err;
  }
}

/** Build the per-request fetch session (the credential boundary) from the stored session. */
async function buildFetchSession(
  session: StoredSession,
  keyPair: CryptoKeyPair,
  profileId: string,
  signal = new AbortController().signal,
): Promise<FetchSession> {
  const store = await cancellable(signal, () => getProfiles());
  const { podOrigins } = await cancellable(signal, () => store.get(profileId));
  const allowedOrigins = computeAllowedOrigins({
    webId: session.webId,
    issuer: session.issuer,
    podOrigins,
    allowInsecureLoopback: ALLOW_INSECURE_LOOPBACK,
  });
  return {
    accessToken: session.accessToken,
    dpopKeyPair: keyPair,
    allowedOrigins,
    tokenEndpoint: session.tokenEndpoint,
  };
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const DENY_MESSAGE = {
  'forbidden-origin': 'Forbidden origin',
  'origin-not-granted': 'Origin not granted access',
  'cross-origin-foreign': 'Cross-origin fetch denied',
} as const;

/**
 * The per-data-class deny messages — DISTINGUISHABLE strings the page can surface (design
 * item 2), separate from the coarse per-origin deny reasons above. A class-scoped origin whose
 * request falls outside its pinned target set (wrong resource / wrong mode / no live grant)
 * gets one of these, so the app can tell "you were denied because this is outside your grant"
 * from a plain forbidden-origin.
 */
const CLASS_DENY_MESSAGE = {
  'out-of-grant-scope': 'Out of grant scope',
  'no-class-grant': 'No access grant for this data',
} as const;

/** Re-read the explicit parent, then enforce its pod scope and nested pinned classes. */
async function gateAccess(
  message: FetchRequest,
  requestingOrigin: string,
  sender: MessageSender | undefined,
  allowedTargetOrigins: ReadonlySet<string>,
  webId: string,
  profileId: string,
): Promise<{ grantScope: string } | { deny: Response }> {
  const grant = await originGrantFor(requestingOrigin);
  if (resolveRequestingOrigin(sender, message.stampedOrigin) !== requestingOrigin)
    return { deny: denyResponse(DENY_MESSAGE['forbidden-origin']) };
  if (!grant || grant.profileId !== profileId)
    return { deny: denyResponse(DENY_MESSAGE['origin-not-granted']) };
  const target = originOf(message.url);
  if (!target || (!allowedTargetOrigins.has(target) && target !== requestingOrigin))
    return { deny: denyResponse(DENY_MESSAGE['cross-origin-foreign']) };
  if (allowedTargetOrigins.has(target)) {
    if (!grant.scope.pods.includes(target)) return { deny: denyResponse('Out of grant scope') };
    if (grant.scope.classes !== undefined) await pruneAndPurgeExpiredGrants(profileId, Date.now());
  }

  // Pruning, purging and even the storage read can span a deadline or scope change.
  // Decide from the live parent and its children at ONE fresh instant, with no more awaits.
  const parents = await originGrants.list();
  const now = Date.now();
  const current = liveOriginGrant(parents, requestingOrigin, now);
  if (!current || current.profileId !== profileId)
    return { deny: denyResponse(DENY_MESSAGE['origin-not-granted']) };
  if (allowedTargetOrigins.has(target)) {
    if (!current.scope.pods.includes(target)) return { deny: denyResponse('Out of grant scope') };
    if (current.scope.classes !== undefined) {
      const reason = decideClassAccess(
        grantsForSession(current.scope.classes, requestingOrigin, webId),
        message.url,
        message.method,
        now,
      );
      if (reason) return { deny: denyResponse(CLASS_DENY_MESSAGE[reason]) };
    }
  }

  return { grantScope: requestingOrigin };
}

const READ_METHODS = new Set(['GET', 'HEAD']);

async function handleFetch(
  message: FetchRequest,
  sender: MessageSender | undefined,
): Promise<FetchResponse> {
  // FIRST, before ANY session work (which may trigger a token refresh): the cheap,
  // session-independent half of the gate — dual-origin agreement + opaque/null rejection. A
  // forged/opaque origin is denied here so it cannot even cause a session-refresh side
  // effect (refresh-token amplification). The browser-attested sender is the authority.
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (requestingOrigin === null) {
    // Round-2 HIGH #1: a forged/opaque origin on the EXPLICIT path is a 403. An `autoDivert`
    // request (the global-fetch patch) must never hard-fail the page — but the SW must NOT do
    // the fallback fetch itself (that would make the extension a cross-origin read proxy). It
    // returns a PASSTHROUGH SENTINEL (no network) and the page-side inject does the native
    // fetch in the page's own origin context.
    if (message.autoDivert) return passthroughSentinel(message);
    return {
      requestId: message.requestId,
      status: 403,
      error: DENY_MESSAGE['forbidden-origin'],
    };
  }

  const grant = await originGrantFor(requestingOrigin);
  if (!grant) {
    void syncOriginGrants().catch(() => {});
    return message.autoDivert
      ? passthroughSentinel(message)
      : { requestId: message.requestId, status: 403, error: DENY_MESSAGE['origin-not-granted'] };
  }
  const selected = await (await getProfiles()).get(grant.profileId);
  if (selected) {
    let egressStarted = false;
    const result = await withProfileOperation(
      selected.profile.id,
      async (signal) => {
        const ctx = await ensureSession(selected.profile.id, signal);
        signal.throwIfAborted();
        return handleProfileFetch(message, sender, requestingOrigin, ctx, signal, () => {
          egressStarted = true;
        });
      },
      requestingOrigin,
    );
    if (result) return result;
    // Native fallback would replay a request the pod may already have processed.
    if (egressStarted) return { requestId: message.requestId, error: 'Fetch cancelled' };
  }
  return handleProfileFetch(message, sender, requestingOrigin, null);
}

const CACHE_MODES: ReadonlySet<unknown> = new Set<RequestCache>(['no-store', 'reload', 'no-cache']);
/**
 * The message comes from a page, so any other value counts as not naming a mode. That includes
 * `force-cache`: accounts share the browser's cache, so every read asks the pod.
 */
const pageCacheMode = (cache: unknown): RequestCache | undefined =>
  CACHE_MODES.has(cache) ? (cache as RequestCache) : undefined;

async function handleProfileFetch(
  message: FetchRequest,
  sender: MessageSender | undefined,
  requestingOrigin: string,
  ctx: SessionContext | null,
  signal = new AbortController().signal,
  onEgress = () => {},
): Promise<FetchResponse> {
  if (!ctx) {
    // No session: the explicit path reports "Not authenticated"; an autoDivert request gets the
    // passthrough sentinel so the page does the plain native fetch it would have done itself (no
    // credential exists to attach anyway, and the SW performs no network).
    if (message.autoDivert) return passthroughSentinel(message);
    return { requestId: message.requestId, error: 'Not authenticated' };
  }

  try {
    const fetchSession = await buildFetchSession(ctx.session, ctx.keyPair, ctx.profileId);

    // The INJECTED gate the replica runs as the FIRST step on EVERY read AND write — including
    // on a CACHE HIT (design §5.4 point 3). It re-runs the SAME audited `gateRequestingOrigin`
    // decision (idempotent) and returns the verified grant-scope on ALLOW; the replica never
    // touches the cache or the pod before this resolves to ALLOW, so a warm cache can never
    // bypass the per-origin gate.
    const gate = async (
      url = message.url,
      method = message.method,
    ): Promise<{ grantScope: string } | { deny: Response }> => {
      signal.throwIfAborted();
      if (!isValidClientIdUrl(url) || isTokenEndpoint(url, fetchSession.tokenEndpoint))
        return { deny: denyResponse(DENY_MESSAGE['cross-origin-foreign']) };
      const decision = await gateAccess(
        { ...message, url, method },
        requestingOrigin,
        sender,
        fetchSession.allowedOrigins,
        ctx.session.webId,
        ctx.profileId,
      );
      signal.throwIfAborted();
      if (!sessionLive(ctx)) return { deny: denyResponse('Not authenticated') };
      return decision;
    };
    // Re-check every URL/method that supplied this operation's bytes before committing or
    // relaying them. A redirect target's scope can be revoked while its body is in flight.
    const sent = new Map<string, { url: string; method: string }>();
    const gateAll = async () => {
      let decision = await gate();
      if ('deny' in decision) return decision;
      for (const hop of sent.values()) {
        decision = await gate(hop.url, hop.method);
        if ('deny' in decision) return decision;
      }
      return decision;
    };

    // Decide passthrough before opening replica stores, independently of other requests.
    const decision = await gate();
    if ('deny' in decision) {
      if (message.autoDivert) return passthroughSentinel(message);
      return {
        requestId: message.requestId,
        status: decision.deny.status,
        error: await decision.deny.text(),
      };
    }

    // Independently validate the untrusted wire body even if the bridge was bypassed.
    validateBodyFields(message.body, message.bodyBase64);
    const requestBody =
      message.bodyBase64 !== undefined ? base64ToBytes(message.bodyBase64) : (message.body ?? null);
    const bufferedBodies = new WeakMap<Response, Uint8Array<ArrayBuffer>>();
    const origin = originOf(message.url);
    const db = await getReplicaDb();
    const cache = await getReplicaCache();
    const nonce = origin ? await db.getNonce(origin) : undefined;

    // The SW's sole DPoP egress (authenticated-fetch.ts), wrapped as the replica's egress
    // port. Each hop and nonce retry re-runs the full live URL/method gate after signing.
    // The replica adds conditional headers; it never re-implements the credential path.
    const egress: EgressPort = {
      fetch: async (url, method, headers, body, n) => {
        const decision = await gate(url, method);
        if ('deny' in decision) throw new Error(await decision.deny.text());
        const result = await authenticatedFetch(fetchSession, {
          url,
          method,
          headers,
          body,
          nonce: n,
          signal,
          cache: pageCacheMode(message.cache),
          authorize: async (hopUrl, hopMethod) => {
            const latest = await gate(hopUrl, hopMethod);
            if ('deny' in latest) throw new Error(await latest.deny.text());
          },
          fetchImpl: (input, init) =>
            cancellable(
              signal,
              async () => {
                const hopUrl = input.toString();
                // A probe discovers a GET/HEAD target, so check the original method's
                // grant. Its HEAD method does not grant it any additional authority.
                const probing = init!.redirect === 'follow';
                const hopMethod = probing ? method : init!.method!;
                const latest = await gate(hopUrl, hopMethod);
                if ('deny' in latest) throw new Error(await latest.deny.text());
                if (!probing)
                  sent.set(`${hopMethod} ${hopUrl}`, { url: hopUrl, method: hopMethod });
                onEgress();
                return fetch(input, { ...init, signal });
              },
              (response) => {
                // Until the bounded reader takes ownership, discarded fetch results still
                // own a stream that aborting the request alone may leave open.
                void response.body?.cancel(signal.reason).catch(() => {});
              },
            ),
        });
        // Consume network bodies outside the lifecycle queue, including cache.put's body.
        // Chrome exposes an empty body stream on a 304 revalidation, but the Response
        // constructor rejects any body for null-body statuses.
        const responseBody =
          method.toUpperCase() !== 'HEAD' &&
          result.response.body &&
          !NULL_BODY_STATUSES.has(result.response.status)
            ? await readResponseBodyBounded(result.response, signal)
            : null;
        const response = new Response(responseBody, {
          status: result.response.status,
          statusText: result.response.statusText,
          headers: result.response.headers,
        });
        if (responseBody) bufferedBodies.set(response, responseBody);
        return { response, nonce: result.nonce, url: result.url };
      },
    };

    // Commit bytes and metadata together before a lifecycle purge can enter the queue.
    // Aborted work cannot persist anything after that purge.
    const persist = <T>(task: () => Promise<T>): Promise<T> =>
      withProfileTask(ctx.profileId, async () => {
        signal.throwIfAborted();
        const decision = await gateAll();
        if ('deny' in decision) throw new Error(await decision.deny.text());
        return task();
      });
    const replica = new SharedReplica({
      gate,
      egress,
      cache,
      db,
      commit: persist,
      webId: ctx.session.webId,
    });

    const isRead = READ_METHODS.has(message.method.toUpperCase());
    const result = isRead
      ? await replica.read(message.url, message.method, message.headers, nonce)
      : await replica.write(message.url, message.method, message.headers, requestBody, nonce);

    if ('deny' in result) {
      // The gate denied (incl. on a would-be cache hit). The replica touched NEITHER the pod
      // NOR the cache before denying, so nothing leaked.
      //
      // Round-2 HIGH #1 — page-compat invariant: a request that came from the BEST-EFFORT
      // global-fetch transparency patch (`autoDivert`) must NEVER be hard-failed. The patch
      // routes EVERY cross-origin request, so a DENY here is the common case for an app's NORMAL
      // traffic to a third-party API/CDN (a non-pod target) or from an un-granted origin. For
      // those the SW returns a PASSTHROUGH SENTINEL — NO token, NO replica, NO 403, and crucially
      // NO NETWORK FROM THE SW. The page-side inject then completes the request with its OWN
      // native `fetch` (PRISTINE_FETCH) in the page's origin context, so the page behaves exactly
      // as if the extension were not installed (CORS, credentials, headers all preserved). This
      // closes the round-2 hole where the SW (with <all_urls> host perms) doing the fallback
      // fetch turned the extension into an open cross-origin read proxy. The SW does ZERO egress
      // on this path, so it can never read cross-origin bytes a page's own CORS would block. An
      // EXPLICIT `window.solid.fetch` (autoDivert false) keeps the 403: the caller deliberately
      // asked for the gated path.
      if (message.autoDivert) {
        return passthroughSentinel(message);
      }
      return {
        requestId: message.requestId,
        status: result.deny.status,
        error: await result.deny.text(),
      };
    }

    // Persist the freshest server nonce to IndexedDB so it survives an SW restart.
    const serverNonce = result.nonce;
    const nonceOrigin = originOf(result.url ?? message.url);
    if (nonceOrigin && serverNonce) await persist(() => db.setNonce(nonceOrigin, serverNonce));

    // Defense-in-depth: relay only the allowlisted, app-relevant response headers back to
    // the page rather than every header the server emitted (see response-headers.ts).
    const finalDecision = await gateAll();
    if ('deny' in finalDecision)
      return { requestId: message.requestId, status: 403, error: await finalDecision.deny.text() };
    const headers = filterResponseHeaders(result.response.headers);
    // A HEAD response carries NO body (Low #5) — the replica already strips it; relay no body.
    const isHead = message.method.toUpperCase() === 'HEAD';
    // Response.url identifies the fetched document and excludes any fragment.
    const finalUrl = new URL(result.url ?? message.url);
    finalUrl.hash = '';
    const wireBody =
      isHead || NULL_BODY_STATUSES.has(result.response.status)
        ? { body: undefined }
        : encodeResponseBody(
            bufferedBodies.get(result.response) ??
              (await readResponseBodyBounded(result.response, signal)),
            result.response.headers.get('content-type'),
          );
    // A cached body read can yield too; recheck authority before delivering bytes.
    const relayDecision = await gateAll();
    if ('deny' in relayDecision)
      return { requestId: message.requestId, status: 403, error: await relayDecision.deny.text() };
    return {
      requestId: message.requestId,
      status: result.response.status,
      statusText: result.response.statusText,
      url: finalUrl.href,
      // Manual resource sends do not set Response.redirected. Distinct sent URLs record
      // actual redirect hops, including a return to the original URL; nonce retries dedupe.
      redirected: sent.size > 1,
      headers,
      ...wireBody,
    };
  } catch (err) {
    return {
      requestId: message.requestId,
      ...(err instanceof Error && err.message === RESPONSE_BODY_LIMIT_ERROR ? { status: 502 } : {}),
      error: err instanceof Error ? err.message : 'Fetch failed',
    };
  }
}

/** Content-Length can reject early; the stream bound also applies when it lies or is absent. */
async function readResponseBodyBounded(
  response: Response,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const length = response.headers.get('content-length');
  if (length && /^\d+$/.test(length) && Number(length) > MAX_BODY_BYTES) {
    const error = new Error(RESPONSE_BODY_LIMIT_ERROR);
    void response.body?.cancel(error).catch(() => {});
    signal.throwIfAborted();
    throw error;
  }
  return readBodyBounded(response.body, MAX_BODY_BYTES, RESPONSE_BODY_LIMIT_ERROR, signal);
}

/** A small Response carrying a gate-deny reason, for the replica's injected gate port. */
function denyResponse(error: string): Response {
  return new Response(error, { status: 403 });
}

/**
 * Round-2 HIGH #1 + Medium fix: the PASSTHROUGH SENTINEL the SW returns for an `autoDivert`
 * request the gate did NOT ALLOW. The SW performs ZERO network here — no token, no DPoP proof,
 * no replica, and crucially NO fetch at all. It returns only `{ requestId, passthrough: true }`
 * (no status, no headers, no fetched bytes). The page-side inject (MAIN world) completes the
 * request by calling its OWN native `fetch` (the captured PRISTINE_FETCH) with the request's
 * ORIGINAL input/init, in the page's origin context.
 *
 * WHY (the round-2 finding): doing the fallback fetch FROM THE SW — which holds `<all_urls>`
 * host permissions — turned the extension into an OPEN CROSS-ORIGIN READ PROXY: any page could
 * `postMessage` an `autoDivert` request and read back cross-origin bytes that CORS would
 * normally block. Returning a sentinel and letting the PAGE do the fetch restores EXACT native
 * semantics (CORS, credentials, headers) and means the SW never reads bytes a page could not
 * read itself. It also removes the header-stripping / `credentials:'omit'` divergence (Medium):
 * the page's native fetch applies the page's real headers + credentials policy, unchanged.
 */
function passthroughSentinel(message: FetchRequest): FetchResponse {
  return { requestId: message.requestId, passthrough: true };
}

/** Best-effort display refresh; it never changes a user-assigned label or another profile. */
async function refreshProfile(profileId: string, webId: string): Promise<void> {
  try {
    const response = await fetch(webId, { headers: { Accept: 'text/turtle' } });
    if (!response.ok) return;
    const { photoUrl } = parseWebIdProfile(webId, await response.text());
    await (await getProfiles()).capabilities(profileId, (record) => {
      record.profile = { ...record.profile, avatar: photoUrl ?? undefined };
    });
  } catch {
    // Cosmetic.
  }
}

/**
 * Broadcast an auth-state change. The WebID (PII) is sent to a tab ONLY when that tab's
 * origin holds a grant — a non-granted page is told the WebID is `null` (it learns nothing
 * about who is signed in), closing the design §4.3 PII-broadcast over-exposure. A logout
 * (`webId === null`) is sent to every tab so granted apps clear their state. The popup/side
 * panel (extension contexts) always get the real value via the runtime broadcast.
 */
let stateChangeVersion = 0;
let globalStateChangeVersion = 0;
const originStateChangeVersions = new Map<string, number>();

function isCurrentOriginState(origin: string, version: number): boolean {
  return version === Math.max(globalStateChangeVersion, originStateChangeVersions.get(origin) ?? 0);
}

/** Same origin/session/navigation checks for global and per-origin state notifications. */
async function broadcastTabStateChange(tab: chrome.tabs.Tab, version: number) {
  if (tab.id === undefined) return;
  const tabId = tab.id;
  const tabOrigin = tab.url ? originOf(tab.url) : null;
  const grant = tabOrigin ? await originGrantFor(tabOrigin) : null;
  const deliver = async (signal: AbortSignal) => {
    const bound = grant ? await (await getProfiles()).session(grant.profileId) : null;
    signal.throwIfAborted();
    // The bridge checks origin as well, closing navigation after this URL lookup.
    const currentTab = await chrome.tabs.get(tabId).catch(() => null);
    signal.throwIfAborted();
    if (!tabOrigin || !currentTab?.url || originOf(currentTab.url) !== tabOrigin) return;
    let tabWebId: string | null = null;
    if (grant && bound && bound.session.expiresAt > Date.now()) {
      try {
        await checkOriginAuthority(grant, { ...bound, profileId: grant.profileId }, signal);
        tabWebId = bound.session.webId;
      } catch {
        signal.throwIfAborted();
      }
    }
    if (!isCurrentOriginState(tabOrigin, version)) return;
    chrome.tabs
      .sendMessage(
        tabId,
        { type: 'SOLID_STATE_CHANGED', origin: tabOrigin, webId: tabWebId },
        { frameId: 0 },
      )
      .catch(() => {});
  };
  if (grant) await withProfileOperation(grant.profileId, deliver, tabOrigin ?? undefined);
  else await deliver(new AbortController().signal);
}

/** Grant changes notify only this origin, without refreshing or changing any account session. */
async function broadcastOriginGrantChange(origin: string): Promise<void> {
  const version = ++stateChangeVersion;
  originStateChangeVersions.set(origin, version);
  await syncOriginGrantRegistrations();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.url && originOf(tab.url) === origin) await broadcastTabStateChange(tab, version);
  }
  await broadcastTrustedStateChange(version);
}

/** Runtime messages reach extension contexts, never page bridges. Do not refresh tokens here. */
async function broadcastTrustedStateChange(version: number): Promise<void> {
  const current = await (await getProfiles()).getDefault();
  if (version !== stateChangeVersion) return;
  const webId = activeProfile(current?.profile) ? current.profile.webId : null;
  chrome.runtime.sendMessage({ type: 'SOLID_STATE_CHANGED', webId }).catch(() => {});
}

async function broadcastStateChange(profile: Profile | null, version: number): Promise<void> {
  const tabs = await chrome.tabs.query({});
  // Tab discovery and grant reads can overlap a default switch. Discard the whole stale
  // notification, including its trusted-context copy, before sending any captured identity.
  const current = await (await getProfiles()).getDefault();
  if (version !== globalStateChangeVersion) return;
  if (profile) {
    if (
      !activeProfile(current?.profile) ||
      current.profile.id !== profile.id ||
      current.profile.webId !== profile.webId
    )
      return;
  } else if (activeProfile(current?.profile)) return;
  for (const tab of tabs) {
    await broadcastTabStateChange(tab, version);
    if (version !== globalStateChangeVersion) return;
  }
  // The popup/side panel are trusted extension contexts — give them the real value.
  await broadcastTrustedStateChange(version);
}

/** The only failure a page is told about; the reason would describe addresses it chose. */
const PAGE_LOGIN_FAILED = 'Sign-in failed. Check the account address and try again.';
const pageLoginThrottle = new Map<string, ThrottleState>();
const pendingLogins = new Map<string, PendingLoginView>();
const loginResolvers = new Map<string, (approved: boolean) => void>();

/**
 * A page may ask for a sign-in, but nothing is fetched or stored until the user has agreed in
 * the extension's own window. It never changes which account is the default.
 */
async function handlePageLogin(
  message: LoginRequest,
  sender: MessageSender | undefined,
): Promise<ActionResult> {
  const origin = resolveRequestingOrigin(sender, message.origin);
  if (origin === null) return { error: 'Could not verify the requesting origin.' };
  if (!isSecureUrl(message.webId)) return { error: PAGE_LOGIN_FAILED };
  const account = new URL(message.webId);
  // `https://known.example@other.example/` reads like the wrong host in the window.
  if (account.username || account.password) return { error: PAGE_LOGIN_FAILED };
  const { allow, reason, nextState } = decideRequestAccess(
    pageLoginThrottle.get(origin),
    Date.now(),
    message.userActivated === true,
  );
  pageLoginThrottle.set(origin, nextState);
  if (!allow)
    return {
      error:
        reason === 'user-gesture-required'
          ? 'Sign-in must start from a click or key press.'
          : 'Too many sign-in requests from this site. Wait a minute and try again.',
    };
  const loginId = crypto.randomUUID();
  try {
    const { profiles, defaultProfileId } = await (await getProfiles()).list();
    let effect: PendingLoginView['effect'] = 'added';
    if (profiles.some((profile) => profile.webId === message.webId)) effect = 'known';
    else if (defaultProfileId === null) effect = 'first';
    pendingLogins.set(loginId, { origin, webId: account.href, effect });
    const path = `login/confirm.html?loginId=${loginId}`;
    if (!(await openAndAwait(path, loginResolvers, loginId, false)))
      return { error: 'Sign-in was cancelled.' };
  } catch {
    return { error: PAGE_LOGIN_FAILED };
  } finally {
    pendingLogins.delete(loginId);
    loginResolvers.delete(loginId);
  }
  const result = await handleLogin(message, sender, false);
  return result.error ? { error: PAGE_LOGIN_FAILED } : result;
}

/** The sign-in window's own messages; no other context may read or answer a request. */
function handleGetPendingLogin(
  message: GetPendingLoginRequest,
  sender: MessageSender | undefined,
): PendingLoginView | null {
  return isExtensionContext(sender) ? (pendingLogins.get(message.loginId) ?? null) : null;
}

function handleLoginDecision(
  message: LoginDecisionMessage,
  sender: MessageSender | undefined,
): ActionResult {
  if (!isExtensionContext(sender)) return { error: 'Sign-in decisions need the extension window.' };
  const resolve = loginResolvers.get(message.loginId);
  if (!resolve) return { error: 'This sign-in request has expired.' };
  loginResolvers.delete(message.loginId);
  resolve(message.approved === true);
  return { ok: true };
}

/**
 * Only storing a finished sign-in is queued. The provider window and the hosts involved can take
 * as long as they like without holding up another sign-in.
 */
let loginCommits: Promise<unknown> = Promise.resolve();
// When signing in by provider address the WebID is only known at the end.
// Keep departures only for the lifetime of attempts already in progress.
const pendingAccounts = new Set<Set<string>>();
function commitLogin(
  { session, keyPair, name, photoUrl }: Awaited<ReturnType<typeof initiateLogin>>,
  {
    makeDefault,
    byPage,
    signal,
    cancelled,
  }: {
    readonly makeDefault: boolean;
    readonly byPage: boolean;
    readonly signal?: AbortSignal;
    readonly cancelled: ReadonlySet<string>;
  },
): Promise<void> {
  const { webId } = session;
  const run = loginCommits.then(async () => {
    const store = await getProfiles();
    const existing = (await store.list()).profiles.find((p) => p.webId === webId);
    const commit = async () => {
      // Signing out while the provider was open or while the account lock was held wins.
      signal?.throwIfAborted();
      if (cancelled.has(webId)) throw new Error('Sign-in was cancelled.');
      if (existing && refusedSessions.has(existing.id)) {
        await endSession(existing.id, () => store.signOut(existing.id));
      }
      // A previous sign-out can commit in IndexedDB before Chrome storage is cleared.
      // Never reactivate residual permissions, even if the worker was stopped there.
      if (existing && (await store.get(existing.id)).profile.sessionState === 'signed-out') {
        await formFill.revokeProfile(existing.id);
        await originGrants.update((grants) => grants.filter((g) => g.profileId !== existing.id));
      }
      signal?.throwIfAborted();
      // The store applies the limit on accounts again, now that the provider has named this one.
      const profile = await store.login(session, keyPair, { webId, name, photoUrl }, byPage);
      credentialChanges.set(profile.id, Symbol());
      refreshHandoffs.delete(profile.id);
      offlineRefreshes.delete(profile.id);
      clearRetry(profile.id);
      if (makeDefault && !byPage) await store.setDefault(profile.id);
      // "Used before" lists the person's own choices, so an account a page added stays out of it.
      if (!profile.addedByPage) await rememberAccount({ webId, name, photoUrl });
      void refreshProfile(profile.id, webId);
    };
    if (existing) await withProfileLifecycle(existing.id, commit);
    else await commit();
  });
  loginCommits = run.catch(() => {});
  return run;
}

/** Accounts used before, without any that only a page has vouched for. */
async function chosenRecentAccounts() {
  const { profiles } = await (await getProfiles()).list();
  const added = new Set(profiles.filter((p) => p.addedByPage).map((p) => p.webId));
  return (await loadRecentAccounts()).filter(({ webId }) => !added.has(webId));
}

/** What to sign in to, from the extension's own form or from a request that names an account. */
async function loginRequest(
  message: LoginRequest | SignInRequest,
  sender: MessageSender | undefined,
): Promise<InitiateLoginOptions> {
  if (message.type === 'SOLID_SIGN_IN')
    return message.account === true ? { webId: message.address } : { address: message.address };
  const requestingOrigin = resolveRequestingOrigin(sender, message.origin);
  const clientIds = await loadClientIds();
  const candidate =
    message.clientId || (requestingOrigin ? clientIds[requestingOrigin] : undefined);
  const clientId = candidate && isValidClientIdUrl(candidate) ? candidate : undefined;
  return { webId: message.webId, clientId };
}

async function handleLogin(
  message: LoginRequest | SignInRequest,
  sender: MessageSender | undefined,
  makeDefault = true,
): Promise<ActionResult> {
  const typed = message.type === 'SOLID_SIGN_IN';
  // A page may ask to sign in, but only the person decides which account is theirs to use.
  const byPage = !isExtensionContext(sender);
  let attempt: Awaited<ReturnType<SignInProgress['begin']>> | undefined;
  const cancelled = new Set<string>();
  pendingAccounts.add(cancelled);
  try {
    // Finish any interrupted cleanup on wake before accepting a new draft.
    const store = await getProfiles();
    if (typed) {
      const next = isSaveSurface(sender) ? message.next : undefined;
      if (next?.save === 'typed' && message.account !== true)
        return { error: 'Sign in to the account you started saving with.' };
      const clearing = clearingSaves.get(message.address);
      if (clearing) {
        if (next?.save === 'typed') return { error: 'This account has just signed out.' };
        await withProfileTask(clearing, () => finishClearingSaves(message.address));
      }
      attempt = await signIns.begin({ address: message.address, next }, sender);
    }
    const { profiles } = await store.list();
    const wanted = typed ? signInUrl(message.address).href : message.webId;
    // Signing back in stays possible when full.
    if (
      profiles.length >= 8 &&
      !profiles.some((p) => p.webId === wanted || (typed && sameIssuer(p.issuer, wanted)))
    ) {
      throw new Error('At most 8 profiles.');
    }
    const signedIn = await initiateLogin({
      ...(await loginRequest(message, sender)),
      ...(attempt ? { signal: attempt.signal, onWindow: attempt.opened } : {}),
    });
    await commitLogin(signedIn, { makeDefault, byPage, signal: attempt?.signal, cancelled });
    const { webId } = signedIn.session;
    await attempt?.succeeded(signedIn.name || new URL(webId).host, webId);
    await updateDefaultIconAndBroadcast();
    void saves.queue.run().catch(() => {});
    void attempt?.carryOn().catch(() => {});
    return { ok: true, webId };
  } catch (err) {
    if (typed) {
      const error = signInMessage(err);
      await attempt?.failed(error);
      return { error };
    }
    return { error: err instanceof Error ? err.message : 'Login failed' };
  } finally {
    pendingAccounts.delete(cancelled);
  }
}

async function updateDefaultIconAndBroadcast(): Promise<void> {
  const version = ++stateChangeVersion;
  globalStateChangeVersion = version;
  const isCurrent = () => version === globalStateChangeVersion;
  const profile = await displayedProfile();
  if (!isCurrent()) return;
  if (profile)
    await setSignedInIcon(
      {
        webId: profile.webId,
        name: profile.label,
        photoUrl: profile.avatar ?? null,
      },
      isCurrent,
    );
  else await setSignedOutIcon(isCurrent);
  await syncOriginGrants();
  await broadcastStateChange(profile, version);
}

async function handleProfiles(
  message: ProfileRequest,
  sender: MessageSender | undefined,
): Promise<ProfilesResponse> {
  if (!isExtensionContext(sender))
    return { error: 'Profile management requires extension context.' };
  try {
    const store = await getProfiles();
    switch (message.type) {
      case 'SOLID_PROFILE_ADD': {
        const result = await handleLogin(
          { type: 'SOLID_SIGN_IN', address: message.address },
          sender,
          false,
        );
        if (result.error) return { error: result.error };
        break;
      }
      case 'SOLID_PROFILE_RENAME':
        await store.rename(message.profileId, message.label);
        break;
      case 'SOLID_PROFILE_REMOVE':
        // Keeps the removing marker/error if cleanup failed, but clears the displayed identity.
        await revokeThenPublish(() =>
          withProfileLifecycle(message.profileId, async () => {
            const { profile } = await store.get(message.profileId);
            await endSession(
              message.profileId,
              async () => {
                if (profile.addedByPage) await forgetRecentAccount(profile.webId);
                await store.remove(message.profileId);
              },
              profile.webId,
            );
          }),
        );
        return { ok: true, ...(await usableProfiles(store)) };
      case 'SOLID_PROFILE_SET_DEFAULT':
        await store.setDefault(message.profileId);
        break;
      case 'SOLID_PROFILES_LIST':
        return { ok: true, ...(await usableProfiles(store)) };
    }
    await updateDefaultIconAndBroadcast();
    return { ok: true, ...(await usableProfiles(store)) };
  } catch (err) {
    // A failed SOLID_PROFILE_REMOVE has already published through revokeThenPublish.
    return { error: err instanceof Error ? err.message : 'Profile operation failed' };
  }
}

/**
 * Whether a message sender is one of the extension's OWN trusted contexts (popup, side
 * panel, options) rather than a web page. Chrome stamps these with the extension's own
 * origin/URL; a web content script is stamped with the page origin. The owner UI is fully
 * trusted; a web page is not. Fail-closed: an unknown/opaque sender is treated as NOT the
 * extension (a web page), so it gets the scoped (PII-free) view.
 */
function isExtensionContext(sender: MessageSender | undefined): boolean {
  const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
  if (sender?.origin)
    return (
      sender.origin === extensionOrigin &&
      (!sender.url || sender.url.startsWith(`${extensionOrigin}/`))
    );
  if (sender?.url?.startsWith(`${extensionOrigin}/`)) return true;
  return false;
}

/**
 * Whether a message comes from this extension's own top-level settings page. Stricter than
 * {@link isExtensionContext}, which it also requires: Chrome must attest this extension's
 * id, its exact origin and the settings document's URL, in the top frame. A content script
 * carries this extension's id but the web page's origin and URL, so it fails; another
 * extension has a different id and origin (and could only arrive through Chrome's
 * external-message events, which this worker never registers). When Chrome reports the tab, it
 * must be showing the settings page itself.
 */
function isSettingsPage(sender: chrome.runtime.MessageSender | undefined): boolean {
  const extensionOrigin = `chrome-extension://${chrome.runtime.id}`;
  const settingsUrl = `${extensionOrigin}/options/options.html`;
  const documentUrl = (url: string | undefined) => url?.split(/[?#]/)[0];
  return (
    isExtensionContext(sender) &&
    sender?.id === chrome.runtime.id &&
    sender.origin === extensionOrigin &&
    documentUrl(sender.url) === settingsUrl &&
    !sender.frameId &&
    (!sender.tab || documentUrl(sender.tab.url) === settingsUrl)
  );
}

/**
 * Read or change the extension's settings. A change writes only the stored mode: it is
 * read by the next sign-in (`initiateLogin`), while signed-in profiles keep the client
 * identity recorded in their own session.
 */
async function handleSettings(
  message: SettingsRequest,
  sender: chrome.runtime.MessageSender | undefined,
): Promise<SettingsResponse> {
  if (!isSettingsPage(sender)) return { error: 'Settings require the extension settings page.' };
  try {
    if (message.type === 'SOLID_SETTINGS_SET_CLIENT_ID_MODE') {
      await saveClientIdMode(message.clientIdMode);
    } else if (message.type === 'SOLID_SETTINGS_SET_SAVE_DEFAULTS') {
      await saveSaveDefaults(message.saveDefaults);
    }
    return {
      ok: true,
      clientIdMode: await loadClientIdMode(),
      saveDefaults: await loadSaveDefaults(),
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Settings are unavailable.' };
  }
}

/**
 * Answer `SOLID_GET_STATE`. The extension's OWN contexts (popup/side panel) get the full
 * session view. A WEB PAGE gets identity (WebID + profile) ONLY if its verified+granted
 * origin holds a grant — otherwise the PII is withheld (design §4.3 "PII broadcast"): a page
 * the owner never opted in learns nothing about who is signed in.
 */
async function handleGetState(
  message: GetStateRequest,
  sender: MessageSender | undefined,
): Promise<SessionState> {
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  const grant = requestingOrigin ? await originGrantFor(requestingOrigin) : null;
  if (isExtensionContext(sender)) {
    const profile = await displayedProfile();
    const recentAccounts = await chosenRecentAccounts();
    const { error: failure, ...signIn } = await signIns.state(profile?.webId);
    return {
      webId: profile?.webId ?? null,
      isActive: profile !== null,
      name: profile?.label ?? null,
      photoUrl: profile?.avatar ?? null,
      recentAccounts,
      signIn,
      ...(profile && retryAt.has(profile.id) ? { providerUnavailable: true } : {}),
      ...(failure ? { signInError: failure } : {}),
    };
  }

  const ctx = grant ? await ensureSession(grant.profileId) : null;
  const record = ctx ? await (await getProfiles()).get(ctx.profileId) : null;
  const profile = record?.profile;
  const latest = requestingOrigin ? await originGrantFor(requestingOrigin) : null;
  const mayExpose =
    !!ctx &&
    !!grant &&
    !!record?.session &&
    activeProfile(profile) &&
    sameCredentials(record.session, ctx.session) &&
    stillGranted(ctx, grant, latest);

  return {
    webId: mayExpose ? (ctx?.session.webId ?? null) : null,
    isActive: mayExpose && ctx !== null,
    name: mayExpose ? (profile?.label ?? null) : null,
    photoUrl: mayExpose ? (profile?.avatar ?? null) : null,
    // Never leak the cross-pod recent-accounts list to a web page.
    recentAccounts: [],
  };
}

async function handleSetClientId(
  message: SetClientIdRequest,
  sender: MessageSender | undefined,
): Promise<ActionResult> {
  try {
    // A Client Identifier Document is a dereferenceable URL. Require HTTPS so it cannot be
    // tampered with in transit; allow http: ONLY for a loopback host (dev CSS). A remote
    // plaintext client-id doc could be rewritten by a network attacker.
    if (!isValidClientIdUrl(message.clientId)) {
      throw new Error('Client identifier must be an https: URL (http: allowed for loopback only).');
    }
    // Cross-check the page-supplied origin against the browser-attested sender; store the
    // client-id only under the VERIFIED origin, so a renderer cannot
    // map another origin's client-id or self-grant a foreign origin.
    const requestingOrigin = resolveRequestingOrigin(sender, message.origin);
    if (requestingOrigin === null) {
      throw new Error('Could not verify the requesting origin.');
    }
    await saveClientId(requestingOrigin, message.clientId);
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Invalid client identifier' };
  }
}

// --- Per-data-class access management (Phase 2, design §4) ----------------------------
//
// The consent flow is orchestrated here: `requestAccess` resolves each class to targets,
// opens the UNSPOOFABLE consent window (extension chrome), and awaits the user's decision;
// the window posts `SOLID_CONSENT_DECISION` back, which mints + persists the approved grants.
// The pending state lives in module-level maps (best-effort, MV3-appropriate): if the SW is
// killed while the window is open, the window reads `null` and denies (fail-closed) and the
// `requestAccess` promise times out — no grant is minted without a live approval.

/** Pending consent requests awaiting a decision (consentId → record). */
type ProfileConsent = { pending: PendingConsent; ctx: SessionContext; label: string };
const pendingConsents = new Map<string, Map<string, ProfileConsent>>();
/** Resolvers for the awaiting `requestAccess` calls (consentId → resolve(decision)). */
type ConsentChoice = {
  /** Already validated against the chosen profile's pending snapshot. */
  approved: ApprovedTargets;
  profileId?: string;
  respond?: (result: AccessResponse) => void;
};
const consentResolvers = new Map<string, (choice: ConsentChoice) => void>();
const consentDiscovery = new Map<
  string,
  { origin: string; controller: AbortController; tabId?: number }
>();
const CONSENT_TIMEOUT_MS = 5 * 60_000;
const CONSENT_EXPIRED = 'This access request has expired. Please request access again.';
const originRevocationVersions = new Map<string, number>();

function originRevocationVersion(origin: string): number {
  return originRevocationVersions.get(origin) ?? 0;
}

function cancelTabDiscovery(tabId: number, url?: string): void {
  for (const request of consentDiscovery.values()) {
    if (request.tabId === tabId && (url === undefined || originOf(url) !== request.origin))
      request.controller.abort();
  }
}
chrome.tabs.onRemoved?.addListener((tabId) => cancelTabDiscovery(tabId));
chrome.tabs.onUpdated?.addListener((tabId, change) => {
  if (change.url) cancelTabDiscovery(tabId, change.url);
});

/** Also fences discovery and approvals that have already left the pending-consent maps. */
function invalidateOriginConsents(origin: string): void {
  originRevocationVersions.set(origin, originRevocationVersion(origin) + 1);
  for (const request of consentDiscovery.values()) {
    if (request.origin === origin) request.controller.abort();
  }
  for (const [consentId, choices] of pendingConsents) {
    if (![...choices.values()].some((choice) => choice.pending.origin === origin)) continue;
    pendingConsents.delete(consentId);
    consentResolvers.get(consentId)?.({ approved: {} });
    consentResolvers.delete(consentId);
  }
}

/**
 * Per-origin `requestAccess` throttle state (residual c). Best-effort module state (re-derived —
 * i.e. reset — on an MV3 SW restart, which merely refreshes the window; acceptable for an
 * annoyance/DoS mitigation, never a security boundary). Keyed by the browser-attested requesting
 * origin so an origin cannot evade its own limit by lying about its identity.
 */
const requestAccessThrottle = new Map<string, ThrottleState>();

/** Distinguishable page-surfaced messages for a throttled `requestAccess` (residual c). */
const REQUEST_ACCESS_DENY_MESSAGE: Record<RequestAccessDenyReason, string> = {
  'user-gesture-required': 'requestAccess requires a user action (click) — it cannot be automated.',
  'rate-limited': 'Too many access requests from this app — please wait a moment and try again.',
};

/** A token-free public summary of a grant (design §4.2 return shape). */
function grantSummary(g: ClassGrant): GrantSummary {
  return {
    grantId: g.grantId,
    dataClass: g.dataClass,
    modes: g.modes,
    purpose: g.purpose,
    expiresAt: g.expiresAt,
    targets: g.targets.map((t) => ({ url: t.url, kind: t.kind })),
  };
}

function isHttpIri(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * The POD-ONLY origin set for class resolution — the WebID origin ∪ configured pod origins. It
 * confines authenticated private-index fetches and the resolved TARGETS: the full credential set
 * (`buildFetchSession().allowedOrigins`) ALSO includes the ISSUER origin, and a hostile WebID
 * profile pointing a type-index ref at the issuer would otherwise trigger an authenticated SW
 * fetch to an issuer *path* (token-to-issuer-path leak, roborev round-2 Medium).
 *
 * The exclusion is `includeIssuerOrigin: false` — the issuer is not added as a SEPARATE candidate.
 * It is DELIBERATELY *not* an unconditional `delete(issuerOrigin)` (roborev round-3): in the
 * ubiquitous CSS single-origin deployment the pod IS served from the issuer origin
 * (`webId origin === issuer origin`), and unconditionally removing that origin would drop EVERY
 * legitimate pod ref/target and break class resolution entirely there. So the issuer origin is
 * allowed ONLY when it coincides with a genuine pod origin (the WebID origin, or an origin the
 * user explicitly configured as a pod) — where sending the token to that origin is already normal
 * pod access (and the token *endpoint* itself stays protected by `isTokenEndpoint` in
 * authenticated-fetch). A issuer origin DISTINCT from every pod origin is excluded, which is the
 * profile-controlled attack this guards. (Verified by the CSS-single-origin + distinct-issuer tests.)
 */
async function podOriginsFor(
  session: StoredSession,
  profileId: string,
  signal = new AbortController().signal,
): Promise<ReadonlySet<string>> {
  const store = await cancellable(signal, () => getProfiles());
  const { podOrigins } = await cancellable(signal, () => store.get(profileId));
  return computeAllowedOrigins({
    webId: session.webId,
    podOrigins,
    includeIssuerOrigin: false,
    allowInsecureLoopback: ALLOW_INSECURE_LOOPBACK,
  });
}

/** Internal discovery bypasses the page gate and replica; each direct send rechecks authority. */
function makeResolveRead(
  session: FetchSession,
  webId: string,
  budget: ResolutionBudget,
  signal: AbortSignal,
  beforeRequest: (url: string, authenticated: boolean) => Promise<void>,
) {
  return createInternalRead({
    webId,
    authenticatedOrigins: session.allowedOrigins,
    allowedOrigins: session.allowedOrigins,
    budget,
    signal,
    send: async (url, authenticated, method, readSignal, beforeSend) => {
      const fetchImpl: typeof fetch = async (input, init) => {
        // authenticatedFetch's opaque-redirect probe must never escape this boundary.
        if (init?.redirect !== 'manual') throw new Error('Opaque discovery redirect denied');
        const target = input.toString();
        if (!safePathUrl(target) || !isValidClientIdUrl(target))
          throw new Error('Unsafe discovery URL');
        if (isTokenEndpoint(target, session.tokenEndpoint))
          throw new Error('Token endpoint fetch denied');
        await beforeRequest(target, authenticated);
        readSignal.throwIfAborted();
        beforeSend();
        return fetch(input, {
          ...init,
          credentials: 'omit',
          cache: 'no-store',
          signal: readSignal,
        });
      };
      if (authenticated) {
        const result = await authenticatedFetch(session, {
          url,
          method,
          headers: { Accept: 'text/turtle' },
          body: null,
          fetchImpl,
          signal: readSignal,
        });
        return result.response;
      }
      return fetchImpl(url, { method, headers: { Accept: 'text/turtle' }, redirect: 'manual' });
    },
  });
}

/** Open the consent window and resolve with the approved class IRIs (or [] on deny/timeout). */
function openConsentAndAwait(consentId: string): Promise<ConsentChoice> {
  const path = `consent/consent.html?consentId=${encodeURIComponent(consentId)}`;
  return openAndAwait(path, consentResolvers, consentId, { approved: {} });
}

/** Open an extension window and resolve with its decision, or `refused` if none is made. */
function openAndAwait<T>(
  path: string,
  resolvers: Map<string, (choice: T) => void>,
  id: string,
  refused: T,
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (choice: T): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(choice);
    };
    resolvers.set(id, finish);
    timer = setTimeout(() => finish(refused), CONSENT_TIMEOUT_MS);
    const url = chrome.runtime.getURL(path);
    try {
      chrome.windows.create({ url, type: 'popup', width: 460, height: 640 }, () => {
        if (chrome.runtime.lastError) finish(refused);
      });
    } catch {
      finish(refused);
    }
  });
}

async function handleRequestAccess(
  message: RequestAccessRequest,
  sender: (MessageSender & { readonly tab?: { readonly id?: number } }) | undefined,
): Promise<AccessResponse> {
  const requestId = message.requestId;
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (requestingOrigin === null) {
    return { requestId, error: 'Could not verify the requesting origin.' };
  }
  const revocationVersion = originRevocationVersion(requestingOrigin);

  // (residual c) Anti-spam gate — BEFORE any session work, class resolution (pod fetches), or the
  // consent window: require a genuine user gesture (browser-attested via the ISOLATED content
  // script's `navigator.userActivation`, page-unforgeable) AND rate-limit consecutive prompts per
  // origin. A blocked call does NO pod fetch and opens NO consent window.
  const throttleDecision = decideRequestAccess(
    requestAccessThrottle.get(requestingOrigin),
    Date.now(),
    message.userActivated === true,
  );
  requestAccessThrottle.set(requestingOrigin, throttleDecision.nextState);
  if (!throttleDecision.allow) {
    // `reason` is always present on a deny; fall back defensively.
    const reason = throttleDecision.reason ?? 'rate-limited';
    return { requestId, error: REQUEST_ACCESS_DENY_MESSAGE[reason] };
  }

  const checked = normaliseAccessRequest(message, Date.now());
  if ('error' in checked) return { requestId, error: checked.error };
  const asked = await askForAccess(message, requestingOrigin, sender?.tab?.id, revocationVersion);
  if (asked) return asked;
  // Nobody is signed in: that comes first, then the same question. One window at a time.
  if (!(await signInForAccess(requestingOrigin))) return { requestId, error: 'Not authenticated' };
  return (
    (await askForAccess(message, requestingOrigin, sender?.tab?.id, revocationVersion)) ?? {
      requestId,
      error: 'Not authenticated',
    }
  );
}

/** One such window at a time, whichever sites ask. */
let signingInForAccess = false;

/** Whether somebody signed in, in the extension's own window, to answer a site's request. */
async function signInForAccess(origin: string): Promise<boolean> {
  // Include an account whose sign-out is still committing. A cancelled request must
  // not open a new login window in the middle of that revocation.
  const active = async () =>
    (await (await getProfiles()).list()).profiles.some((p) => p.sessionState === 'active');
  // An account that is signed in but gave no answer is not helped by signing in.
  if (signingInForAccess || (await active()) || signingInForAccess) return false;
  signingInForAccess = true;
  const loginId = crypto.randomUUID();
  pendingLogins.set(loginId, { origin, webId: null, effect: 'first' });
  try {
    const path = `login/sign-in.html?loginId=${loginId}`;
    return (await openAndAwait(path, loginResolvers, loginId, false)) && (await active());
  } finally {
    signingInForAccess = false;
    pendingLogins.delete(loginId);
    loginResolvers.delete(loginId);
  }
}

/** Finds what the site asked for and shows it; undefined when no account could answer. */
async function askForAccess(
  message: RequestAccessRequest,
  requestingOrigin: string,
  tabId: number | undefined,
  revocationVersion: number,
): Promise<AccessResponse | undefined> {
  const requestId = message.requestId;
  // Access is counted from when it is offered, not from before a sign-in.
  const now = Date.now();
  const spec = normaliseAccessRequest(message, now);
  if ('error' in spec) return { requestId, error: spec.error };
  let store: Awaited<ReturnType<typeof getProfiles>>;
  const consentId = crypto.randomUUID();
  const choices = new Map<string, ProfileConsent>();
  const discoveryController = new AbortController();
  const budget = new ResolutionBudget(discoveryController.signal);
  consentDiscovery.set(consentId, {
    origin: requestingOrigin,
    controller: discoveryController,
    tabId,
  });
  try {
    store = await budget.run(() => getProfiles());
    const { profiles, defaultProfileId } = await budget.run(() => store.list());
    const parent = await budget.run(() => originGrantFor(requestingOrigin));
    // Each profile's targets are independently resolved and shown before approval.
    const ordered = [...profiles].sort(
      (a, b) => Number(b.id === defaultProfileId) - Number(a.id === defaultProfileId),
    );
    for (const profile of ordered) {
      try {
        const choice = await withProfileOperation(
          profile.id,
          async (operationSignal) => {
            // One combined signal governs preflight, reads and final authority checks.
            // Keep operation cancellation distinct so budget exhaustion can retain candidates.
            const signal = AbortSignal.any([operationSignal, budget.signal]);
            const ready = await budget.run(async () => {
              const ctx = await ensureSession(profile.id, signal);
              signal.throwIfAborted();
              if (!ctx) return null;
              const session = await cancellable(signal, () =>
                buildFetchSession(ctx.session, ctx.keyPair, ctx.profileId, signal),
              );
              const allowedOrigins = await cancellable(signal, () =>
                podOriginsFor(ctx.session, ctx.profileId, signal),
              );
              signal.throwIfAborted();
              return { ctx, session, allowedOrigins };
            }, signal);
            const { ctx, session, allowedOrigins } = ready ?? {};
            signal.throwIfAborted();
            if (!ctx || !session || !allowedOrigins) return null;
            const checkAuthority = async () => {
              discoveryController.signal.throwIfAborted();
              if (revocationVersion !== originRevocationVersion(requestingOrigin))
                throw new Error(CONSENT_EXPIRED);
              await budget.run(() => checkProfileSession(ctx, signal), signal);
              const latest = await budget.run(() => originGrantFor(requestingOrigin), signal);
              signal.throwIfAborted();
              // Initial consent needs no parent. An existing binding must remain live and unchanged.
              if (
                !sessionLive(ctx) ||
                latest?.profileId !== parent?.profileId ||
                latest?.createdAt !== parent?.createdAt
              )
                throw new Error('Origin grant changed.');
            };
            const read = makeResolveRead(
              { ...session, allowedOrigins },
              ctx.session.webId,
              budget,
              signal,
              checkAuthority,
            );
            const resolved = new Map<
              string,
              { targets: readonly ResolvedTarget[]; shape: string | null; truncated: boolean }
            >();
            for (const cls of spec.classes) {
              const { targets, shape, truncated } = await resolveClassTargets(cls, {
                webId: ctx.session.webId,
                fetch: read.fetch,
                read,
                budget,
                signal,
                authenticatedOrigins: allowedOrigins,
                allowedOrigins,
              });
              resolved.set(cls, { targets, shape: shape ?? null, truncated });
              try {
                await checkAuthority();
              } catch (error) {
                operationSignal.throwIfAborted();
                if (!budget.truncated) throw error;
                // No late lookup may resume discovery. Lifecycle/revocation cancellation
                // still invalidates this choice; approval rechecks durable authority.
                break;
              }
            }
            operationSignal.throwIfAborted();
            if (
              !sessionLive(ctx) ||
              revocationVersion !== originRevocationVersion(requestingOrigin) ||
              (parent?.expiresAt !== undefined && parent.expiresAt <= Date.now())
            )
              throw new Error(CONSENT_EXPIRED);
            // Deadline exhaustion during the final lookup must reach the consent snapshot.
            if (budget.truncated) {
              for (const cls of spec.classes) {
                const previous = resolved.get(cls);
                resolved.set(cls, {
                  targets: previous?.targets ?? [],
                  shape: previous?.shape ?? null,
                  truncated: true,
                });
              }
            }
            return {
              ctx,
              label: profile.label,
              pending: buildPendingConsent(
                consentId,
                requestingOrigin,
                ctx.session.webId,
                spec,
                resolved,
                now,
                () => crypto.randomUUID(),
              ),
            };
          },
          requestingOrigin,
          discoveryController.signal,
          budget.signal,
        );
        discoveryController.signal.throwIfAborted();
        if (choice) choices.set(profile.id, choice);
      } catch {
        // A signed-out, replaced or revoked session cannot contribute a consent choice.
      }
    }
  } catch {
    return { requestId, error: 'Discovery cancelled or timed out' };
  } finally {
    // Later classes/profiles share the budget, so earlier snapshots need the same notice.
    if (budget.truncated) {
      for (const choice of choices.values()) {
        choice.pending = {
          ...choice.pending,
          classes: choice.pending.classes.map((cls) => ({ ...cls, truncated: true })),
        };
      }
    }
    budget.dispose();
    consentDiscovery.delete(consentId);
  }
  if (revocationVersion !== originRevocationVersion(requestingOrigin))
    return { requestId, error: CONSENT_EXPIRED };
  if (discoveryController.signal.aborted) return { requestId, error: 'Discovery cancelled' };
  if (!choices.size) return undefined;
  pendingConsents.set(consentId, choices);
  let decision: ConsentChoice;
  try {
    decision = await openConsentAndAwait(consentId);
  } finally {
    pendingConsents.delete(consentId);
    consentResolvers.delete(consentId);
  }
  // A trusted approval is acknowledged only after the serialized grant commit, so a
  // revocation that wins the race leaves the consent window open with its expiry error.
  const finish = (result: AccessResponse): AccessResponse => {
    decision.respond?.(result);
    return result;
  };
  const selected = decision.profileId ? choices.get(decision.profileId) : undefined;
  if (!selected || Object.keys(decision.approved).length === 0)
    return finish({ requestId, ok: false, grants: [] });
  const { ctx, pending } = selected;
  const grants =
    consentDecisionToGrants(pending, decision.approved, () => crypto.randomUUID()) ?? [];
  if (!grants.length || spec.expiresAt <= Date.now())
    return finish({ requestId, ok: false, error: CONSENT_EXPIRED, grants: [] });
  try {
    await withProfileLifecycle(ctx.profileId, async () => {
      await checkProfileSession(ctx, new AbortController().signal);
      const previous = await originGrantFor(requestingOrigin);
      if (previous) cancelProfileOperations(previous.profileId);
      await originGrants.update((all) => {
        if (
          !sessionLive(ctx) ||
          spec.expiresAt <= Date.now() ||
          revocationVersion !== originRevocationVersion(requestingOrigin)
        )
          throw new Error(CONSENT_EXPIRED);
        const current = liveOriginGrant(all, requestingOrigin, Date.now());
        const nested =
          current?.profileId === ctx.profileId
            ? [
                ...(current.scope.classes ?? []).map((child) => ({
                  ...child,
                  // Fresh consent cannot extend an unrelated child's effective deadline.
                  expiresAt: Math.min(child.expiresAt, current.expiresAt ?? Infinity),
                })),
                ...grants,
              ]
            : grants;
        return [
          ...all.filter((g) => g.origin !== requestingOrigin),
          {
            origin: requestingOrigin,
            profileId: ctx.profileId,
            createdAt: now,
            expiresAt: spec.expiresAt,
            scope: {
              pods: [
                ...new Set(nested.flatMap((g) => g.targets.map((t) => new URL(t.url).origin))),
              ],
              classes: nested,
            },
          },
        ];
      });
      if (previous) {
        const old = await store.get(previous.profileId).catch(() => null);
        if (old) await purgeOriginSlice(previous, old.profile.webId);
      }
    });
    await updateDefaultIconAndBroadcast();
    const latest = await originGrantFor(requestingOrigin);
    if (!sessionLive(ctx) || revocationVersion !== originRevocationVersion(requestingOrigin))
      return finish({ requestId, error: CONSENT_EXPIRED });
    if (latest?.profileId !== ctx.profileId) return finish({ requestId, ok: false, grants: [] });
    return finish({
      requestId,
      ok: true,
      webId: ctx.session.webId,
      grants: grants.map(grantSummary),
    });
  } catch {
    return finish({
      requestId,
      error:
        revocationVersion !== originRevocationVersion(requestingOrigin)
          ? CONSENT_EXPIRED
          : 'Profile session changed.',
    });
  }
}

/** The consent window (extension chrome only) asks for the pending record to render. */
function handleGetPendingConsent(
  message: GetPendingConsentRequest,
  sender: MessageSender | undefined,
): PendingConsentView | null {
  if (!isExtensionContext(sender)) return null; // only the extension's own window may read it.
  const choices = pendingConsents.get(message.consentId);
  const profileId = message.profileId ?? choices?.keys().next().value;
  const selected = profileId ? choices?.get(profileId) : undefined;
  if (!selected) return null;
  const pending = selected.pending;

  return {
    consentId: pending.consentId,
    origin: pending.origin,
    webId: pending.webId,
    profileId: selected.ctx.profileId,
    profiles: [...(choices ?? [])].map(([id, value]) => ({
      id,
      label: value.label,
      webId: value.ctx.session.webId,
    })),
    classes: pending.classes.map((c) => ({
      dataClass: c.dataClass,
      modes: c.modes,
      purpose: c.purpose,
      expiresAt: c.expiresAt,
      targets: c.targets.map((t) => ({
        id: t.id,
        url: t.url,
        kind: t.kind,
        source: t.source,
        check: t.check,
        preselected: t.preselected,
      })),
      shape: c.shape,
      ...(c.truncated ? { truncated: true } : {}),
    })),
  };
}

/** The consent window's decision. ONLY the extension's own window may decide (fail-closed). */
async function handleConsentDecision(
  message: ConsentDecisionMessage,
  sender: MessageSender | undefined,
): Promise<ActionResult> {
  if (!isExtensionContext(sender)) return { error: 'Consent requires extension context.' };
  const resolver = consentResolvers.get(message.consentId);
  if (!resolver) return { error: CONSENT_EXPIRED };
  consentResolvers.delete(message.consentId);
  const choices = pendingConsents.get(message.consentId);
  const selected = message.profileId ? choices?.get(message.profileId) : undefined;
  // Ids are minted per profile snapshot, so they validate only against the chosen profile.
  const approved = selected
    ? validateApprovedTargets(selected.pending, message.approvedTargets)
    : {};
  if (!approved) {
    // A forged or stale id fails the whole decision closed (C5).
    resolver({ approved: {} });
    return { error: 'This consent decision did not match the request.' };
  }
  if (Object.keys(approved).length === 0) {
    resolver({ approved: {} });
    return { ok: true };
  }
  return new Promise((respond) =>
    resolver({ approved, profileId: selected?.ctx.profileId, respond }),
  );
}

async function handleListGrants(
  message: ListGrantsRequest,
  sender: MessageSender | undefined,
): Promise<AccessResponse> {
  const requestId = message.requestId;
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (requestingOrigin === null) return { requestId, grants: [] };
  const parent = await originGrantFor(requestingOrigin);
  if (!parent) return { requestId, grants: [] };
  try {
    const result = await withProfileOperation(
      parent.profileId,
      async (signal) => {
        const ctx = await ensureSession(parent.profileId, signal);
        signal.throwIfAborted();
        if (!ctx) return null;
        await pruneAndPurgeExpiredGrants(ctx.profileId, Date.now());
        const latest = await checkOriginAuthority(parent, ctx, signal);
        const mine = grantsForSession(
          pruneExpiredGrants(latest.scope.classes ?? [], Date.now()),
          requestingOrigin,
          ctx.session.webId,
        );
        return { requestId, grants: mine.map(grantSummary) };
      },
      requestingOrigin,
    );
    return result ?? { requestId, grants: [] };
  } catch {
    return { requestId, grants: [] };
  }
}

async function handleRevokeGrant(
  message: RevokeGrantRequest,
  sender: MessageSender | undefined,
): Promise<AccessResponse> {
  const requestId = message.requestId;
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (requestingOrigin === null) {
    return { requestId, ok: false, error: 'Could not verify the requesting origin.' };
  }
  const parent = await originGrantFor(requestingOrigin);
  const ctx = parent ? await ensureSession(parent.profileId) : null;
  if (!ctx) return { requestId, ok: false };
  const removed: ClassGrant[] = [];
  let survivors: ClassGrant[] = [];
  await originGrants.update((all) =>
    all.map((g) => {
      if (g.origin !== requestingOrigin || g.profileId !== ctx.profileId || !g.scope.classes)
        return g;
      removed.push(...g.scope.classes.filter((c) => c.grantId === message.grantId));
      survivors = pruneExpiredGrants(
        g.scope.classes.filter((c) => c.grantId !== message.grantId),
        Date.now(),
      );
      return { ...g, scope: { ...g.scope, classes: survivors } };
    }),
  );
  if (removed.length > 0) cancelProfileOperations(ctx.profileId, requestingOrigin);
  await purgeGrantSlices(removed, survivors);
  if (removed.length > 0) await broadcastOriginGrantChange(requestingOrigin);
  return { requestId, ok: removed.length > 0 };
}

async function handleDisconnect(
  message: DisconnectRequest,
  sender: MessageSender | undefined,
): Promise<AccessResponse> {
  const requestId = message.requestId;
  const origin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (origin === null)
    return { requestId, ok: false, error: 'Could not verify the requesting origin.' };
  return { requestId, ok: await revokeOriginGrant(origin) };
}

async function handleResolveClass(
  message: ResolveClassRequest,
  sender: MessageSender | undefined,
): Promise<AccessResponse> {
  const requestId = message.requestId;
  const requestingOrigin = resolveRequestingOrigin(sender, message.stampedOrigin);
  if (requestingOrigin === null) {
    return { requestId, error: 'Could not verify the requesting origin.' };
  }
  if (!isHttpIri(message.classIRI)) {
    return { requestId, error: 'resolveClass: an https: class IRI is required.' };
  }
  const budget = new ResolutionBudget();
  try {
    const parent = await budget.run(() => originGrantFor(requestingOrigin));
    if (!parent) return { requestId, error: 'Not authenticated' };
    const result = await withProfileOperation(
      parent.profileId,
      async (operationSignal) => {
        const signal = AbortSignal.any([operationSignal, budget.signal]);
        const ctx = await budget.run(() => ensureSession(parent.profileId, signal), signal);
        signal.throwIfAborted();
        if (!ctx) return { requestId, error: 'Not authenticated' };
        const checkGrant = async () => {
          const current = await budget.run(() => checkOriginAuthority(parent, ctx, signal), signal);
          if (
            current.scope.classes !== undefined &&
            !grantsForSession(
              pruneExpiredGrants(current.scope.classes, Date.now()),
              requestingOrigin,
              ctx.session.webId,
            ).some((g) => g.dataClass === message.classIRI)
          )
            throw new Error('No access grant for this data class');
          return current;
        };
        const current = await checkGrant();
        const fetchSession = await budget.run(
          () => buildFetchSession(ctx.session, ctx.keyPair, ctx.profileId, signal),
          signal,
        );
        const profilePods = await budget.run(
          () => podOriginsFor(ctx.session, ctx.profileId, signal),
          signal,
        );
        const allowedOrigins = new Set(
          [...profilePods].filter((pod) => current.scope.pods.includes(pod)),
        );
        let targets: Awaited<ReturnType<typeof resolveClassTargets>>['targets'];
        let shape: string | undefined;
        {
          const read = makeResolveRead(
            { ...fetchSession, allowedOrigins },
            ctx.session.webId,
            budget,
            signal,
            async (url, authenticated) => {
              const latest = await checkGrant();
              if (!authenticated) return;
              const targetOrigin = originOf(url);
              if (
                !targetOrigin ||
                !allowedOrigins.has(targetOrigin) ||
                !latest.scope.pods.includes(targetOrigin)
              )
                throw new Error('Out of grant scope');
            },
          );
          ({ targets, shape } = await resolveClassTargets(message.classIRI, {
            webId: ctx.session.webId,
            fetch: read.fetch,
            read,
            budget,
            signal,
            authenticatedOrigins: allowedOrigins,
            allowedOrigins,
          }));
        }
        const latest = await checkGrant();
        const visible: PinnedTarget[] = [];
        for (const target of targets) {
          if (!budget.active()) budget.signal.throwIfAborted();
          signal.throwIfAborted();
          if (latest.scope.pods.includes(new URL(target.url).origin))
            visible.push({ url: target.url, kind: target.kind });
        }
        return {
          requestId,
          shape: shape ?? null,
          targets: visible,
        };
      },
      requestingOrigin,
      undefined,
      budget.signal,
    );
    return result ?? { requestId, error: 'Discovery cancelled' };
  } catch (error) {
    return { requestId, error: error instanceof Error ? error.message : 'Discovery failed' };
  } finally {
    budget.dispose();
  }
}

/** Shared by the trusted manager and a page surrendering only its own origin authority. */
async function revokeOriginGrant(origin: string): Promise<boolean> {
  invalidateOriginConsents(origin);
  const grant = (await originGrants.list()).find((g) => g.origin === origin);
  if (!grant) return false;
  const removed: OriginGrant[] = [];
  let rebound = false;
  await revokeThenPublish(
    () =>
      withProfileTask(grant.profileId, async () => {
        await originGrants.update((all) =>
          all.filter((g) => {
            if (g.origin !== origin) return true;
            // A concurrent manager may have rebound the origin while this profile queue
            // was busy. Retry under its new profile so no cache commit can outlive the purge.
            if (g.profileId !== grant.profileId) {
              rebound = true;
              return true;
            }
            removed.push(g);
            return false;
          }),
        );
        for (const gone of removed) {
          cancelProfileOperations(gone.profileId, origin);
          const record = await (await getProfiles()).get(gone.profileId);
          await purgeOriginSlice(gone, record.profile.webId);
        }
      }),
    async () => {
      if (removed.length > 0) await broadcastOriginGrantChange(origin);
    },
  );
  if (rebound) return revokeOriginGrant(origin);
  return removed.length > 0;
}

async function handleOriginGrants(message: OriginGrantRequest, sender: MessageSender | undefined) {
  if (!isExtensionContext(sender))
    return { error: 'Origin grant management requires extension context.' };
  if (message.type === 'SOLID_ORIGIN_GRANT_REVOKE') {
    if (!canonicalOrigin(message.origin)) return { error: 'Invalid origin.' };
    return { ok: await revokeOriginGrant(message.origin), grants: await originGrants.list() };
  }
  await syncOriginGrants();
  if (message.type !== 'SOLID_ORIGIN_GRANTS_LIST') {
    if (!canonicalOrigin(message.origin)) return { error: 'Invalid origin.' };
    const grant = await originGrantFor(message.origin);
    if (!grant) return { ok: false };
    if (
      message.type === 'SOLID_ORIGIN_GRANT_EXPIRY' &&
      (!Number.isFinite(message.expiresAt) ||
        message.expiresAt <= Date.now() ||
        (grant.expiresAt !== undefined && message.expiresAt > grant.expiresAt))
    )
      return { error: 'Expiry may only be shortened; request fresh consent to extend it.' };
    if (message.type === 'SOLID_ORIGIN_GRANT_PROFILE') {
      const target = await (await getProfiles()).get(message.profileId);
      if (!activeProfile(target.profile)) return { error: 'Profile is not active.' };
      cancelProfileOperations(message.profileId);
    }
    // Two managers can both pass the check above; recheck against the committed grant so
    // a later, longer expiry can never overwrite an earlier shortening.
    let extended = false;
    await withProfileLifecycle(grant.profileId, async () => {
      const shorten = (g: OriginGrant): OriginGrant => {
        if (
          message.type !== 'SOLID_ORIGIN_GRANT_EXPIRY' ||
          (g.expiresAt !== undefined && message.expiresAt > g.expiresAt)
        ) {
          extended = true;
          return g;
        }
        return { ...g, expiresAt: message.expiresAt };
      };
      await originGrants.update((all) =>
        all.map((g) =>
          g.origin !== message.origin
            ? g
            : message.type === 'SOLID_ORIGIN_GRANT_PROFILE'
              ? {
                  ...g,
                  profileId: message.profileId,
                  createdAt: Date.now(),
                  scope: { pods: [], classes: [] },
                }
              : shorten(g),
        ),
      );
      if (message.type === 'SOLID_ORIGIN_GRANT_PROFILE') {
        const record = await (await getProfiles()).get(grant.profileId);
        await purgeOriginSlice(grant, record.profile.webId);
      }
    });
    if (extended)
      return { error: 'Expiry may only be shortened; request fresh consent to extend it.' };
    await updateDefaultIconAndBroadcast();
  }
  return { ok: true, grants: await originGrants.list() };
}

chrome.runtime.onMessage.addListener(
  (message: WorkerRequest, sender, sendResponse: (r: unknown) => void) => {
    const respond = (task: Promise<unknown>) => {
      task.then(sendResponse).catch(() =>
        sendResponse({
          ...('requestId' in message ? { requestId: message.requestId } : {}),
          error: 'Profile storage unavailable.',
        }),
      );
    };
    switch (message.type) {
      case 'SOLID_FORMFILL_REQUEST':
        respond(formFill.request(message, sender));
        return true;
      case 'SOLID_FORMFILL_PREVIEW':
      case 'SOLID_FORMFILL_DECISION':
        respond(formFill.preview(message, sender));
        return true;
      case 'SOLID_FORMFILL_REPORT':
        // Counts only; deliberately no persistent page/form telemetry.
        sendResponse({ ok: true });
        return false;
      case 'SOLID_ORIGIN_GRANTS_LIST':
      case 'SOLID_ORIGIN_GRANT_REVOKE':
      case 'SOLID_ORIGIN_GRANT_PROFILE':
      case 'SOLID_ORIGIN_GRANT_EXPIRY':
        respond(handleOriginGrants(message, sender));
        return true;
      case 'SOLID_SETTINGS_GET':
      case 'SOLID_SETTINGS_SET_CLIENT_ID_MODE':
      case 'SOLID_SETTINGS_SET_SAVE_DEFAULTS':
        respond(handleSettings(message, sender));
        return true;
      case 'SOLID_PROFILES_LIST':
      case 'SOLID_PROFILE_ADD':
      case 'SOLID_PROFILE_RENAME':
      case 'SOLID_PROFILE_REMOVE':
      case 'SOLID_PROFILE_SET_DEFAULT':
        respond(handleProfiles(message, sender));
        return true;
      case 'SOLID_FETCH_REQUEST':
        // Pass the browser-ATTESTED sender (origin/url set by Chrome, not the page) so the
        // per-requesting-origin gate can cross-check it against the page-supplied stamp.
        respond(handleFetch(message, sender));
        return true;
      case 'SOLID_LOGIN':
        respond(
          isExtensionContext(sender)
            ? handleLogin(message, sender)
            : handlePageLogin(message, sender),
        );
        return true;
      case 'SOLID_SIGN_IN':
        // Signing in by provider starts here only from the extension's own form.
        respond(
          isExtensionContext(sender)
            ? handleLogin(message, sender)
            : Promise.resolve({ error: 'Sign-in by provider requires extension context.' }),
        );
        return true;
      case 'SOLID_SIGN_IN_STEP':
        respond(
          isSaveSurface(sender)
            ? getProfiles().then(() => signIns.step(message))
            : Promise.resolve({ error: 'This needs the extension’s own window.' }),
        );
        return true;
      case 'SOLID_SAVE_LOCAL_DRAFT': {
        const id = sender.documentId;
        respond(
          id && isSaveSurface(sender)
            ? getProfiles().then(() => signIns.remember(id, message.form))
            : Promise.resolve({ error: 'This needs the extension’s own window.' }),
        );
        return true;
      }
      case 'SOLID_SAVE_DRAFT':
      case 'SOLID_SAVE_CHECK':
      case 'SOLID_SAVE_CALENDARS':
      case 'SOLID_SAVE_COMMIT':
      case 'SOLID_SAVE_UPDATE':
      case 'SOLID_SAVE_REMOVE':
      case 'SOLID_SAVE_UNDO':
      case 'SOLID_SAVE_WAITING':
        // Finish recovery before acquiring a draft or queue writer lock.
        respond(
          isSaveSurface(sender)
            ? getProfiles().then(() => {
                const save = () => saves.handle(message, sender);
                // A successful save may finish after the window that started it closed.
                if (
                  sender.documentId &&
                  (message.type === 'SOLID_SAVE_COMMIT' ||
                    message.type === 'SOLID_SAVE_UPDATE' ||
                    message.type === 'SOLID_SAVE_REMOVE')
                )
                  return signIns.saving(sender.documentId, message.profileId, save);
                return save();
              })
            : saves.handle(message, sender),
        );
        return true;
      case 'SOLID_GET_PENDING_LOGIN':
        sendResponse(handleGetPendingLogin(message, sender));
        return false;
      case 'SOLID_LOGIN_DECISION':
        sendResponse(handleLoginDecision(message, sender));
        return false;
      case 'SOLID_LOGOUT':
        teardownSession(sender, message.stampedOrigin)
          .then(() => sendResponse({ ok: true }))
          .catch((err) => sendResponse({ error: String(err) }));
        return true;
      case 'SOLID_GET_STATE':
        respond(handleGetState(message, sender));
        return true;
      case 'SOLID_SET_CLIENT_ID':
        respond(handleSetClientId(message, sender));
        return true;
      case 'SOLID_REQUEST_ACCESS':
        respond(handleRequestAccess(message, sender));
        return true;
      case 'SOLID_LIST_GRANTS':
        respond(handleListGrants(message, sender));
        return true;
      case 'SOLID_REVOKE_GRANT':
        respond(handleRevokeGrant(message, sender));
        return true;
      case 'SOLID_DISCONNECT':
        respond(handleDisconnect(message, sender));
        return true;
      case 'SOLID_RESOLVE_CLASS':
        respond(handleResolveClass(message, sender));
        return true;
      case 'SOLID_GET_PENDING_CONSENT':
        sendResponse(handleGetPendingConsent(message, sender));
        return false;
      case 'SOLID_CONSENT_DECISION':
        respond(handleConsentDecision(message, sender));
        return true;
      default:
        return false;
    }
  },
);

const formFill = new FormFillWorker({
  profiles: async () => usableProfiles(await getProfiles()),
  load: async (profileId) => {
    const result = await withProfileOperation(profileId, async (signal) => {
      const ctx = await ensureSession(profileId, signal);
      if (!ctx) throw new Error('Please sign in to this profile.');
      const current = () => checkProfileSession(ctx, signal);
      const pods = await podOriginsFor(ctx.session, profileId);
      const fetchSession = await buildFetchSession(ctx.session, ctx.keyPair, profileId);
      const read = makeFormFillFetch(
        { ...fetchSession, allowedOrigins: pods },
        ctx.session.webId,
        signal,
        current,
      );
      const data = await loadFormFillData(ctx.session.webId, pods, read);
      await current();
      return { data, current };
    });
    if (!result) throw new Error('Profile is no longer available.');
    return result;
  },
  commit: withProfileTask,
});

/** Where each account's pod is and what was just read, for its current session key only. */
const savePods = new Map<
  string,
  {
    readonly jkt: string | undefined;
    readonly webId: string;
    readonly at: number;
    readonly reads: RecentReads;
    storageUrl?: string;
  }
>();

const saves = new SaveWorker({
  profiles: async () => {
    const list = await usableProfiles(await getProfiles());
    return { ...list, profiles: list.profiles.filter(({ webId }) => !clearingSaves.has(webId)) };
  },
  defaults: loadSaveDefaults,
  withPod: async (profileId, task) => {
    const result = await withProfileOperation(profileId, async (signal) => {
      const ctx = await ensureSession(profileId, signal);
      if (!ctx && retryAt.has(profileId)) throw new SaveError('provider');
      if (!ctx) return null;
      const session = await buildFetchSession(ctx.session, ctx.keyPair, profileId, signal);
      const { dpopJkt: jkt, webId } = ctx.session;
      signal.throwIfAborted();
      const now = Date.now();
      let known = savePods.get(profileId);
      if (
        !known ||
        known.jkt !== jkt ||
        known.webId !== webId ||
        now < known.at ||
        now - known.at > MAX_AGE_MS
      ) {
        known = { jkt, webId, at: now, reads: new RecentReads() };
        savePods.set(profileId, known);
      }
      try {
        let active = ctx;
        const pod = await openSavePod({
          session,
          webId,
          // Never the issuer's origin: a sign-in service is not somewhere to save.
          podOrigins: await podOriginsFor(ctx.session, profileId, signal),
          signal,
          current: () => checkProfileSession(ctx, signal),
          // A slow reservation or access check can outlive the initial token.
          // Renew only before a new request, never by replaying a write. Leave
          // time for signing without rotating short-lived tokens on every read.
          forRequest: async () => {
            if (retryAt.has(profileId)) throw new SaveError('provider');
            if (active.session.expiresAt <= Date.now() + 1_000) {
              const renewed = await ensureSession(profileId, signal);
              if (!renewed && retryAt.has(profileId)) throw new SaveError('provider');
              if (!renewed || !sameSignIn(renewed.session, ctx.session))
                throw new Error('Profile session changed.');
              active = renewed;
            }
            const signed = active;
            return {
              session: { ...session, accessToken: signed.session.accessToken },
              current: () => checkProfileSession(signed, signal),
            };
          },
          storageUrl: known.storageUrl,
        });
        signal.throwIfAborted();
        known.storageUrl = pod.storageUrl;
        return await task({ ...pod, reads: known.reads });
      } catch (error) {
        // The pod may have moved; look it up again next time.
        if (savePods.get(profileId) === known) savePods.delete(profileId);
        throw error;
      }
    });
    // A session that just ended cancels this before it is stored as ended, which is the reason.
    if (result === null) await profileTasks.get(profileId);
    return result;
  },
});

const signIns = new SignInProgress({
  clearing: clearingSaves,
  owner: async (id) => {
    const { profile } = await (await getProfiles()).get(id);
    return activeProfile(profile) && !profile.addedByPage ? profile.webId : undefined;
  },
  page: (request) => saves.pageToSave(request),
  typed: typedSave,
  openSave: (held) => saves.openDraft(held),
  changed: () => void broadcastTrustedStateChange(stateChangeVersion).catch(() => {}),
});

/** What a person typed goes when they sign out, though not when a session ends by itself. */
async function forgetTyped(webId?: string, profileId?: string): Promise<void> {
  // Drain pending window opens before removing their session copies.
  const clear = async () => {
    try {
      await signIns.forget(webId);
    } finally {
      await saves.forgetTyped(webId);
    }
  };
  const result = await Promise.allSettled([
    cleanupStep(clear),
    ...(profileId ? [cleanupStep(() => saves.queue.forget(profileId))] : []),
  ]);
  if (chrome.storage.session)
    void chrome.runtime.sendMessage({ type: 'SOLID_SAVE_CLEARED', profileId }).catch(() => {});
  if (result.some((entry) => entry.status === 'rejected'))
    throw new Error('Some unfinished saves couldn’t be cleared from this browser.');
}

/** First-run onboarding: prompt the user to PIN the toolbar action (extensions can't self-pin). */
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.storage.local.set({ 'solid:show-pin-nudge': true }).catch(() => {});
  }
  // Remove the legacy all-origins registration and restore only current explicit grants.
  void syncOriginGrants().catch(() => {});
});

// Wire the persistent side panel: a right-click "Open Solid side panel" action-menu entry
// + its open handler. The toolbar action keeps its existing popup unchanged.
registerSidePanel();
registerFormFillMenu();
saves.register();
// A person can be looking at an offline form without having queued anything to send.
globalThis.addEventListener?.('online', () => {
  for (const id of [...offlineRefreshes]) {
    offlineRefreshes.delete(id);
    void withProfileOperation(id, (signal) => ensureSession(id, signal)).catch(() => {});
  }
});
// Local settings/grants are worker-owned; content scripts only receive explicit responses.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

// Re-hydrate the session + icon on every SW wake.
void updateDefaultIconAndBroadcast().catch(() => {});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === 'solid-origin-expiry') void updateDefaultIconAndBroadcast().catch(() => {});
  if (alarm.name.startsWith(REFRESH_ALARM)) {
    const id = alarm.name.slice(REFRESH_ALARM.length);
    void withProfileOperation(id, (signal) => ensureSession(id, signal)).catch(() => {});
  }
});
