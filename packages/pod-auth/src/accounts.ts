// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { createBrowserCaches, nonReactiveFetch, withLock } from "@jeswr/reactive-authentication";
import { createPodAuth, RevocationPendingError, UnlockRefusedError } from "./index.js";
import { type InjectedFetchError, injectedFetchFailure } from "./injected-fetch.js";
import { protectStore, scopedStore } from "./kv.js";
import { validateOptions } from "./options.js";
import { memoryStore } from "./sessions.js";
import type { Identity, LoginHint, LoginOptions, PodAuth, PodAuthOptions } from "./types.js";

/** A WebID that has no live session in this manager. */
export class UnknownAccountError extends Error {
  constructor(readonly webId: string) {
    super("Unknown account");
    this.name = "UnknownAccountError";
  }
}

interface Pointer {
  webId: string;
  scope: string;
}

/**
 * `remove` and `forget` reject with these. `UnlockRefusedError`: the person declined to unlock the
 * stored sign-in, so the account is still signed in and nothing changed. `RevocationPendingError`:
 * the account is signed out here, but its provider has not confirmed ending the sign-in; what that
 * needs stays recorded, and `finishSignOuts` and `restoreAll` try again.
 */
export { RevocationPendingError, UnlockRefusedError };

/** A remembered account pointer: public, and never proof of a session. */
export interface RememberedAccount {
  webId: string;
  /** Whether this manager holds a live session restored or signed in under this pointer. */
  live: boolean;
  /** Whether the stored catalogue names this account as the active one. */
  active: boolean;
}
interface Remembered {
  entries: Pointer[];
  active: string | null;
  /**
   * Scopes signed out whose stored credentials are not known to be gone yet: written with the
   * removal of their pointer, before anything is revoked, so a closed tab cannot undo a sign-out.
   */
  ended?: string[];
}
interface Entry extends Pointer {
  auth: PodAuth;
  identity: Identity;
  stops: (() => void)[];
}
interface Events {
  change: undefined;
  expired: string;
  /**
   * `restoreAll()` could not restore a remembered account because `PodAuthOptions.fetch` refused one of
   * pod-auth's own requests. The account stays remembered; allow the origin and call `restoreAll()` again.
   */
  refused: { webId: string; error: InjectedFetchError };
}

export interface RestoreAccountsOptions {
  /**
   * Give up on each account that has not restored after this many milliseconds. It does not
   * restore, as after any failed request, and stays remembered. Unlimited when omitted.
   */
  timeoutMs?: number;
  /**
   * Called as each remembered account becomes live, while slower ones are still restoring. The
   * account is usable from then on; one whose pointers cannot be saved afterwards is let go again,
   * with a `change` event and the rejection of `restoreAll()`.
   */
  onRestored?: (identity: Identity) => void;
  /** Leave accounts that are already live untouched, and restore only the others. */
  keepLive?: boolean;
}

/** Independent account sessions with public snapshots and no credential transfer on switching. */
export interface AccountManager {
  accounts(): Identity[];
  active(): Identity | null;
  switchTo(webId: string): Promise<void>;
  /** Rejects ownership-guarded options, which require a direct core login. */
  add(hint?: LoginHint, options?: LoginOptions): Promise<Identity>;
  /**
   * Sign a live account out. The sign-out is stored, and `change` emitted, before any request: it
   * never waits for another account's provider, and closing the tab does not undo it. The promise
   * settles once the credentials are revoked and deleted; `restoreAll()` finishes a removal that
   * was interrupted. With a `refreshTokens` store, the person is asked to unlock it first: if they
   * decline, it rejects with `UnlockRefusedError` and the account stays signed in. When the provider
   * cannot be reached, it rejects with `RevocationPendingError`: signed out here, revoked later.
   */
  remove(webId: string): Promise<void>;
  restoreAll(options?: RestoreAccountsOptions): Promise<Identity[]>;
  /**
   * The WebID the most recent completed `restoreAll()` found remembered as active, before it
   * reselected: null before any restore, when no remembered account was marked active, and after
   * `dispose()`. It is a remembered pointer, never proof of a session: the account may have failed
   * to restore. Use it only to tell whether an `expired` event during restore concerns the account
   * the user was last using. Optional so that existing manager implementations stay valid;
   * `createAccountManager` always provides it.
   */
  rememberedActive?(): string | null;
  /**
   * The remembered pointers in catalogue order, including accounts that did not restore. Optional
   * so that existing manager implementations stay valid; `createAccountManager` always provides it.
   */
  remembered?(): Promise<RememberedAccount[]>;
  /**
   * Restore one remembered account without touching the others, never interactively. Resolves the
   * live account when it is already live under its remembered scope, null when its session cannot
   * be restored (a refusal also emits `refused`, a dead grant `expired`), and rejects with
   * `UnknownAccountError` when no pointer remembers the WebID. A restored account becomes active
   * only when none is. Optional for the same reason as `remembered`.
   */
  restore?(
    webId: string,
    options?: Pick<RestoreAccountsOptions, "timeoutMs">,
  ): Promise<Identity | null>;
  /**
   * Sign an account out even when it never restored: a live account is removed as `remove` does,
   * and a pointer another manager remembered for its WebID under a newer scope is forgotten too;
   * otherwise its remembered pointer is dropped, then that session scope is revoked and purged. A
   * refused unlock and a failed revocation reject as they do for `remove`. Rejects with
   * `UnknownAccountError` when the WebID is neither live nor remembered. Optional for the same
   * reason as `remembered`.
   */
  forget?(webId: string): Promise<void>;
  /**
   * Try again to revoke the sign-ins that earlier sign-outs, in any tab, could not end at their
   * provider. `restoreAll()` does so too; call this when the connection comes back. Does nothing
   * without a connection. Rejects when one is still not ended; it stays recorded. One whose unlock
   * was declined is not asked about again by this manager, only by the next one (`restoreAll()`
   * at the next start). Optional for the same reason as `remembered`.
   */
  finishSignOuts?(): Promise<void>;
  /** That account's `fetch`, or with `{ interactive: false }` its `nonInteractiveFetch`. */
  fetchFor(webId: string, options?: { interactive?: boolean }): typeof fetch;
  fetch: typeof fetch;
  /** The active account's `nonInteractiveFetch`, resolved at call time; credential-free when none is active. */
  nonInteractiveFetch: typeof fetch;
  /** The actual core for a live account; null supplies an anonymous React lifecycle adapter. */
  authFor(webId: string | null): PodAuth;
  on<E extends keyof Events>(event: E, handler: (value: Events[E]) => void): () => void;
  /** Cancel pending work and release instances/listeners, retaining remembered sessions. */
  dispose(): void;
}

const snapshot = (identity: Identity): Identity => ({
  ...identity,
  storages: [...identity.storages],
});

/** Create one manager per application. Session scopes keep keys, refresh locks and fences separate. */
export function createAccountManager(options: PodAuthOptions): AccountManager {
  validateOptions(options);
  if (options.lws !== undefined && options.lws.subject !== "oidc-id-token")
    throw new TypeError("Account managers require WebID sessions");
  const namespace = JSON.stringify(["pod-auth-accounts", options.clientId, options.redirectUri]);
  const browser =
    options.storage === undefined && typeof indexedDB !== "undefined"
      ? createBrowserCaches(namespace, { persistSessions: true, wrapFenceStore: protectStore })
      : undefined;
  // The manager uses each account's own core fence, rather than the browser cache's default fence.
  browser?.fence.close();
  const storage = options.storage ?? {
    sessions: browser?.sessions ?? memoryStore(),
    caches: memoryStore(),
  };
  const store = protectStore(scopedStore<Remembered>(storage.sessions, namespace));
  const transport = nonReactiveFetch() as typeof fetch;
  const lifetime = new AbortController();
  let entries = new Map<string, Entry>();
  let active: string | null = null;
  let rememberedActive: string | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let restores: Promise<unknown> = Promise.resolve();
  let finishing: Promise<unknown> = Promise.resolve();
  /** Ended scopes whose unlock was declined for this manager, which asks once: the next one may. */
  const declined = new Set<string>();
  const ownedAuths = new Set<PodAuth>();
  /** Cores signing their scope out, which nothing but `purge` or `dispose` may cut short. */
  const ending = new Set<PodAuth>();
  const listeners = new Map<keyof Events, Set<(value: never) => void>>();
  const assertOpen = () => lifetime.signal.throwIfAborted();
  const emit = <E extends keyof Events>(event: E, value: Events[E]) => {
    for (const handler of [...(listeners.get(event) ?? [])]) {
      try {
        handler(value as never);
      } catch {
        // Observers cannot interrupt account isolation or each other.
      }
    }
  };
  /**
   * One change to the stored pointers at a time, across tabs. Only local storage is awaited under
   * this lock, never the network, so a provider that does not answer cannot delay a sign-out.
   */
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(async () => {
      assertOpen();
      return await withLock(namespace + ":manager", work, { signal: lifetime.signal });
    });
    tail = result.catch(() => undefined);
    return result;
  };
  /** One restore at a time in this manager. Tabs share only each session's own refresh lock. */
  const serially = <T>(work: () => Promise<T>): Promise<T> => {
    const result = restores.then(work);
    restores = result.catch(() => undefined);
    return result;
  };
  const validScope = (scope: unknown) =>
    typeof scope === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(scope);
  const read = async (): Promise<Required<Remembered>> => {
    const value = await store.getItem("remembered");
    const ended = Array.isArray(value?.ended) ? value.ended.filter(validScope) : [];
    // Pointers never establish identity. Validate their structure, then let the core verify credentials.
    if (
      value === null ||
      !Array.isArray(value.entries) ||
      !Array.from(value.entries).every(
        (entry) =>
          entry !== null &&
          typeof entry === "object" &&
          typeof entry.webId === "string" &&
          validScope(entry.scope),
      ) ||
      new Set(value.entries.map((entry) => entry.webId)).size !== value.entries.length ||
      new Set(value.entries.map((entry) => entry.scope)).size !== value.entries.length ||
      !(value.active === null || typeof value.active === "string")
    )
      return { entries: [], active: null, ended };
    return { entries: value.entries, active: value.active, ended };
  };
  const persist = async (
    { entries: pointers, active: selected, ended }: Required<Remembered>,
    signal = lifetime.signal,
  ) => {
    assertOpen();
    const previous = await store.getItem("remembered");
    signal.throwIfAborted();
    try {
      await store.setItem("remembered", {
        entries: pointers.map(({ webId, scope }) => ({ webId, scope })),
        active: selected,
        ...(ended.length > 0 && { ended: [...new Set(ended)] }),
      });
      signal.throwIfAborted();
    } catch (error) {
      if (previous === null) await store.removeItem("remembered");
      else await store.setItem("remembered", previous);
      throw error;
    }
  };
  const disposeCore = (auth: PodAuth) => {
    if (ownedAuths.delete(auth)) auth.dispose?.();
  };
  const release = (entry: Entry) => {
    for (const stop of entry.stops) stop();
    if (!ending.has(entry.auth)) disposeCore(entry.auth);
  };
  const firstOf = (accounts: ReadonlyMap<string, Entry>) => accounts.keys().next().value ?? null;
  const requireEntry = (webId: string) => {
    assertOpen();
    const entry = entries.get(webId);
    if (entry === undefined) throw new UnknownAccountError(webId);
    return entry;
  };
  /**
   * Revoke and purge the credentials of scopes already recorded as ended, outside the manager lock.
   * A scope whose cleanup fails, or never finishes, stays recorded for the next try, and so do the
   * credentials its provider did not confirm revoking.
   */
  const purge = async (cores: ReadonlyMap<string, PodAuth>) => {
    const results = await Promise.allSettled(
      [...cores].map(async ([scope, core]) => {
        try {
          await core.logout({ scope: "session", keepUnrevoked: true });
        } catch (error) {
          if (error instanceof RevocationPendingError && error.unlockRefused) declined.add(scope);
          throw error;
        } finally {
          ending.delete(core);
          disposeCore(core);
        }
        return scope;
      }),
    );
    const purged = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    // The credentials are gone: a record that cannot be cleared now only repeats an empty purge.
    if (purged.length > 0)
      await enqueue(async () => {
        const remembered = await read();
        const ended = remembered.ended.filter((scope) => !purged.includes(scope));
        if (ended.length < remembered.ended.length) await persist({ ...remembered, ended });
      }).catch(() => undefined);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  };
  /**
   * Under the manager lock: sign these scopes of one WebID out here and for every later restore.
   * The returned cores still hold credentials, to purge once the lock is free.
   */
  const end = async (webId: string, scopes: ReadonlySet<string>) => {
    const remembered = await read();
    const live = entries.get(webId);
    const remaining = new Map(entries);
    if (live !== undefined && scopes.has(live.scope)) remaining.delete(webId);
    const selected = remaining.has(webId) || active !== webId ? active : firstOf(remaining);
    // Exactly these scopes: a replacement another manager committed keeps its pointer.
    const pointers = remembered.entries.filter(({ scope }) => !scopes.has(scope));
    await persist({
      entries: pointers,
      active: pointers.some((pointer) => pointer.webId === remembered.active)
        ? remembered.active
        : selected,
      ended: [...remembered.ended, ...scopes],
    });
    entries = remaining;
    active = selected;
    const cores = new Map<string, PodAuth>();
    for (const scope of scopes) {
      if (live?.scope === scope) for (const stop of live.stops) stop();
      const core = live?.scope === scope ? live.auth : create(scope);
      ending.add(core);
      cores.set(scope, core);
    }
    emit("change", undefined);
    return cores;
  };
  /**
   * Sign out the scopes `find` names under the manager lock. With a token store, each scope is
   * unlocked first, outside the lock and before anything is recorded: a refusal changes nothing.
   */
  const signOut = async (webId: string, find: () => Promise<string[]>) => {
    const unlocked = new Set<string>();
    for (;;) {
      const step = await enqueue(async () => {
        const scopes = await find();
        const locked =
          options.refreshTokens === undefined ? [] : scopes.filter((scope) => !unlocked.has(scope));
        return locked.length > 0 ? { locked } : { cores: await end(webId, new Set(scopes)) };
      });
      if (step.cores !== undefined) return await purge(step.cores);
      for (const scope of step.locked) {
        const live = entries.get(webId);
        const core = live?.scope === scope ? live.auth : create(scope);
        try {
          await core.unlock!();
        } finally {
          if (core !== live?.auth) disposeCore(core);
        }
        unlocked.add(scope);
      }
    }
  };
  /**
   * Purge what earlier sign-outs left. Without a connection it would only ask to unlock in vain. One
   * try at a time: a connection that comes and goes must not ask twice before the first answer.
   */
  const finishSignOuts = (ended: readonly string[]) => {
    const result = finishing.then(async () => {
      if (ended.length === 0 || globalThis.navigator?.onLine === false) return;
      assertOpen();
      const scopes = ended.filter((scope) => !declined.has(scope));
      await purge(new Map(scopes.map((scope) => [scope, create(scope)])));
      if (scopes.length < ended.length) throw new RevocationPendingError(true);
    });
    finishing = result.catch(() => undefined);
    return result;
  };
  const attach = (pointer: Pointer, auth: PodAuth, identity: Identity): Entry => {
    const entry: Entry = { ...pointer, auth, identity, stops: [] };
    const removeThisSession = () => {
      void enqueue(async () => {
        // A delayed event from a replaced core must never remove its replacement.
        if (entries.get(entry.webId) !== entry) return new Map<string, PodAuth>();
        const cores = await end(entry.webId, new Set([entry.scope]));
        // This session is over already: a restore that finds that out may dispose its core.
        ending.delete(entry.auth);
        return cores;
      })
        .then(purge)
        .catch(() => undefined);
    };
    entry.stops.push(
      auth.on("expired", () => {
        emit("expired", entry.webId);
        removeThisSession();
      }),
      auth.on("logout", removeThisSession),
    );
    return entry;
  };
  const create = (scope: string) => {
    const auth = createPodAuth({ ...options, storage, sessionScope: scope });
    ownedAuths.add(auth);
    return auth;
  };
  /** Restore one pointer's core, reusing a live entry of the same scope. Null when it did not restore. */
  const restorePointer = async (
    pointer: Pointer,
    existing: Entry | undefined,
    timeoutMs?: number,
  ) => {
    assertOpen();
    const auth = existing?.auth ?? create(pointer.scope);
    // Observe expiry during restore too, before the entry has a verified identity.
    let accepted = false;
    const stop = auth.on("expired", () => {
      if (existing === undefined) emit("expired", pointer.webId);
    });
    try {
      const identity = await auth.restore({
        signal:
          timeoutMs === undefined
            ? lifetime.signal
            : AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeoutMs)]),
      });
      assertOpen();
      if (identity === null || identity.webId !== pointer.webId) return null;
      accepted = true;
      return existing ?? attach(pointer, auth, identity);
    } catch (error) {
      const refusal = injectedFetchFailure(error);
      if (refusal !== undefined) emit("refused", { webId: pointer.webId, error: refusal });
      return null;
    } finally {
      stop();
      if (!accepted && existing === undefined) disposeCore(auth);
    }
  };
  /** Whether the stored pointers still name exactly this session. */
  const holds = (remembered: Remembered, { webId, scope }: Pointer) =>
    remembered.entries.some((entry) => entry.webId === webId && entry.scope === scope);
  const anonymous: PodAuth = {
    fetch: transport,
    nonInteractiveFetch: transport,
    fetchFor: () => {
      throw new Error("Account session is unavailable");
    },
    identity: async () => null,
    restore: async () => null,
    remembered: async () => [],
    login: (hint, loginOptions) => api.add(hint, loginOptions),
    logout: async () => {},
    retireIfOwnedBy: async () => ({ retired: false, reason: "no-grant" }),
    on: () => () => {},
  };
  const api: AccountManager = {
    accounts: () => [...entries.values()].map((entry) => snapshot(entry.identity)),
    active: () => (active === null ? null : snapshot(requireEntry(active).identity)),
    authFor: (webId) => (webId === null ? anonymous : requireEntry(webId).auth),
    fetchFor: (webId, fetchOptions) => {
      const { auth } = requireEntry(webId);
      return fetchOptions?.interactive === false ? auth.nonInteractiveFetch : auth.fetch;
    },
    fetch: (input, init) => {
      assertOpen();
      return (active === null ? transport : requireEntry(active).auth.fetch)(input, init);
    },
    nonInteractiveFetch: (input, init) => {
      assertOpen();
      return (active === null ? transport : requireEntry(active).auth.nonInteractiveFetch)(
        input,
        init,
      );
    },
    switchTo: (webId) =>
      enqueue(async () => {
        requireEntry(webId);
        const remembered = await read();
        await persist({ ...remembered, active: webId });
        active = webId;
        emit("change", undefined);
      }),
    add: async (hint, loginOptions) => {
      assertOpen();
      if (loginOptions?.expectRemembered !== undefined || loginOptions?.reauthorize === true)
        throw new TypeError("Account manager add does not support login ownership options");
      const signal = AbortSignal.any([
        lifetime.signal,
        ...(loginOptions?.signal === undefined ? [] : [loginOptions.signal]),
      ]);
      signal.throwIfAborted();
      const scope = crypto.randomUUID();
      const auth = create(scope);
      try {
        const identity = await auth.login(hint, { signal });
        if (identity.webId === null) throw new TypeError("Account managers require a WebID");
        const webId = identity.webId;
        const retired = new Map<string, PodAuth>();
        await enqueue(async () => {
          signal.throwIfAborted();
          const remembered = await read();
          signal.throwIfAborted();
          const pointers = new Map(remembered.entries.map((entry) => [entry.webId, entry]));
          const previousPointer = pointers.get(webId);
          pointers.set(webId, { webId, scope });
          const previous = entries.get(webId);
          const superseded = [previous?.scope, previousPointer?.scope].filter(
            (old) => old !== undefined,
          );
          await persist(
            {
              entries: [...pointers.values()],
              active: webId,
              ended: [...remembered.ended, ...superseded],
            },
            signal,
          );
          for (const stop of previous?.stops ?? []) stop();
          for (const old of superseded)
            retired.set(old, old === previous?.scope ? previous.auth : create(old));
          entries.set(webId, attach({ webId, scope }, auth, identity));
          active = webId;
        });
        // The new scope owns different keys. A failed OP revocation cannot undo the new login.
        await purge(retired).catch(() => undefined);
        assertOpen();
        emit("change", undefined);
        return snapshot(identity);
      } catch (error) {
        if (!lifetime.signal.aborted)
          await auth.logout({ scope: "session" }).catch(() => undefined);
        disposeCore(auth);
        throw error;
      }
    },
    remove: async (webId) => await signOut(webId, async () => [requireEntry(webId).scope]),
    finishSignOuts: async () => await finishSignOuts((await enqueue(read)).ended),
    restoreAll: (restoreOptions = {}) =>
      serially(async () => {
        const remembered = await enqueue(read);
        const { timeoutMs, onRestored, keepLive } = restoreOptions;
        // Sign-outs that a closed tab or a failure left unfinished. Nothing waits for them.
        void finishSignOuts(remembered.ended).catch(() => undefined);
        const before = new Set(entries.values());
        const restored = new Map<string, Entry>();
        const failed = new Set<Entry>();
        let early = false;
        await Promise.all(
          remembered.entries.map(async (pointer) => {
            const candidate = entries.get(pointer.webId);
            const live = candidate?.scope === pointer.scope ? candidate : undefined;
            if (live !== undefined && keepLive === true) return;
            const entry = await restorePointer(pointer, live, timeoutMs);
            if (entry === null) {
              if (live !== undefined) failed.add(live);
              return;
            }
            restored.set(entry.scope, entry);
            // Another scope's live core of this WebID is replaced only with all the others, below.
            if (candidate !== undefined || onRestored === undefined) return;
            await enqueue(async () => {
              // Signed out, or signed in anew, while it was being restored: that stands.
              if (entries.has(pointer.webId) || !holds(await read(), pointer)) return;
              entries = new Map(entries).set(entry.webId, entry);
              early = true;
              try {
                onRestored(snapshot(entry.identity));
              } catch {
                // Observers cannot interrupt account isolation or each other.
              }
            }).catch(() => undefined); // The commit below reads again, and reports a failure.
          }),
        );
        return await enqueue(async () => {
          const next = new Map<string, Entry>();
          let selected: string | null;
          try {
            // Accounts can have been added or signed out meanwhile, here or in another tab.
            const current = await read();
            for (const { webId, scope } of current.entries) {
              const entry = restored.get(scope) ?? entries.get(webId);
              if (entry?.scope === scope && !failed.has(entry)) next.set(webId, entry);
            }
            selected =
              current.active !== null && next.has(current.active) ? current.active : firstOf(next);
            await persist({ ...current, active: selected });
          } catch (error) {
            entries = new Map(
              [...entries].filter(
                ([, entry]) => before.has(entry) || restored.get(entry.scope) !== entry,
              ),
            );
            for (const entry of restored.values()) if (!before.has(entry)) release(entry);
            if (early) emit("change", undefined);
            throw error;
          }
          for (const entry of [...entries.values(), ...restored.values(), ...failed])
            if (next.get(entry.webId) !== entry) release(entry);
          entries = next;
          active = selected;
          // Report the pointer only when it names a remembered entry: an orphan names no account.
          rememberedActive = remembered.entries.some(
            (pointer) => pointer.webId === remembered.active,
          )
            ? remembered.active
            : null;
          emit("change", undefined);
          return api.accounts();
        });
      }),
    rememberedActive: () => rememberedActive,
    remembered: async () => {
      assertOpen();
      const remembered = await read();
      assertOpen();
      return remembered.entries.map((pointer) => ({
        webId: pointer.webId,
        live: entries.get(pointer.webId)?.scope === pointer.scope,
        active: remembered.active === pointer.webId,
      }));
    },
    restore: (webId, restoreOptions) =>
      serially(async () => {
        const pointer = (await enqueue(read)).entries.find((entry) => entry.webId === webId);
        if (pointer === undefined) throw new UnknownAccountError(webId);
        const existing = entries.get(webId);
        if (existing?.scope === pointer.scope) return snapshot(existing.identity);
        const entry = await restorePointer(pointer, undefined, restoreOptions?.timeoutMs);
        if (entry === null) return null;
        return await enqueue(async () => {
          const selected = active ?? webId;
          try {
            const remembered = await read();
            // Signed out, or signed in anew, while it was being restored: that stands.
            if (!holds(remembered, pointer)) {
              release(entry);
              return null;
            }
            if (selected !== active) await persist({ ...remembered, active: selected });
          } catch (error) {
            release(entry);
            throw error;
          }
          // A core of a scope that is no longer remembered is replaced, as restoreAll replaces it.
          const replaced = entries.get(webId);
          if (replaced !== undefined) release(replaced);
          entries = new Map(entries).set(webId, entry);
          active = selected;
          emit("change", undefined);
          return snapshot(entry.identity);
        });
      }),
    forget: async (webId) =>
      await signOut(webId, async () => {
        // Another manager may have signed this WebID in again under a newer scope: forgetting
        // signs the account out, so that pointer and its credentials go too.
        const pointer = (await read()).entries.find((entry) => entry.webId === webId);
        const scopes = [entries.get(webId)?.scope, pointer?.scope].filter(
          (scope) => scope !== undefined,
        );
        if (scopes.length === 0) throw new UnknownAccountError(webId);
        return scopes;
      }),
    on: (event, handler) => {
      const handlers = listeners.get(event) ?? new Set();
      listeners.set(event, handlers);
      handlers.add(handler as (value: never) => void);
      return () => {
        handlers.delete(handler as (value: never) => void);
      };
    },
    dispose: () => {
      lifetime.abort(new Error("Account manager disposed"));
      for (const entry of entries.values()) release(entry);
      for (const auth of ownedAuths) disposeCore(auth);
      entries.clear();
      active = null;
      rememberedActive = null;
      listeners.clear();
    },
  };
  return api;
}
