// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type Identity as Claims,
  contextKey,
  type DPoPTokenCacheEntry,
  type RefreshSessionRecord,
  withLock,
} from "@jeswr/reactive-authentication";
import {
  protectStore,
  protectTokens,
  StorageFailure,
  scopedStore,
  UnlockRefusedError,
} from "./kv.js";
import { secureUrl } from "./options.js";
import type {
  GrantOwner,
  GrantRetirementResult,
  KvStore,
  LoginHint,
  PodAuthOptions,
  RefreshTokenGrant,
  RefreshTokenStore,
} from "./types.js";

/** Public metadata only. The engine key locates the credential; it contains no token or key material. */
interface Account {
  key: string;
  credential: string;
  webId: string;
  issuer: string;
  clientId: string;
  superseded?: true;
  /** Native cleanup aliases record which context replaced them. */
  replacedFor?: string;
  /** An accepted replacement left a token to retry before another authorization. */
  deferred?: true;
}
/** True for confirmed revocation, false for a terminal OAuth refusal. Other failures reject. */
type RevokeDisplaced = (record: RefreshSessionRecord) => Promise<boolean>;
/**
 * A login's observed ownership no longer holds: another sign-in changed the remembered account or the
 * stored grant owner. Nothing from the rejected attempt remains stored.
 */
export class OwnershipChangedError extends Error {
  constructor() {
    super("Another sign-in changed the remembered account");
    this.name = "OwnershipChangedError";
  }
}

/** Ownership a login observed; the pointer as `remembered()` reports it. */
export interface LoginOwnership {
  expectRemembered?: readonly { webId: string; issuer: string }[];
  /** Replace, rather than renew, the stored grant of this WebID. */
  reauthorize?: string;
}

/**
 * A grant this attempt installed, or a stored grant its reauthorization displaced without a
 * replacement record, with what it displaced, so a rejection can restore exactly that.
 */
interface Install {
  key: string;
  grantId?: string;
  credential?: string;
  /** The installed credential's account, so a rejection also deletes its refresh token. */
  account?: Pick<Account, "webId" | "issuer" | "clientId">;
  previous?: Account;
  alias?: string;
}
interface Attempt {
  /** Whether publications are checked against the observed pointer and owner. */
  guarded: boolean;
  /** Serialized pointer and owner the attempt may still commit over. */
  expected: { pointer: string; owner: string };
  /** The engine key whose stored credential a reauthorization authorizes instead of redeeming. */
  bypass?: string;
  /** A native replacement is catalogued for logout but cannot displace the last usable
   * credential until its owner and pointer are accepted. */
  staged?: { account: Account; grantId: string; previous: Account };
  installs: Install[];
  /** The owner each grant this attempt owned replaced, captured immediately before its write. */
  owners: Map<string, unknown>;
}

export interface ActiveAccount {
  webId: string;
  issuer: string;
  selected: LoginHint;
  requestUrl: string;
  context: string;
}

export function memoryStore<T extends {} = {}>(): KvStore<T> {
  const values = new Map<string, T>();
  return {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
    removeItem: async (key) => {
      values.delete(key);
    },
  };
}

/** Scope grants by issuer/WebID/client and DPoP key; contexts alias only the same grant. */
export function sessionStorage(raw: KvStore, namespace: string, options: PodAuthOptions) {
  const store = protectStore(scopedStore(raw, namespace + ":sessions"));
  /** MOB-P4 S12: with a token store, stored records omit `refreshToken`; the store holds it. */
  const tokens =
    options.refreshTokens === undefined ? undefined : protectTokens(options.refreshTokens);
  type Stored = Pick<Account, "credential" | "webId" | "issuer" | "clientId">;
  const tokenGrant = async (account: Stored): Promise<RefreshTokenGrant> => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(account.credential),
    );
    return {
      issuer: account.issuer,
      webId: account.webId,
      clientId: account.clientId,
      grant: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
        "",
      ),
    };
  };
  /** Deletes a stored credential and, with a token store, its refresh token. */
  const drop = async (account: Stored) => {
    await store.removeItem(account.credential);
    if (tokens !== undefined) await tokens.delete(await tokenGrant(account));
  };
  /** Token first: a record without its token reads as missing, never as another grant's. */
  const persist = async (account: Stored, record: RefreshSessionRecord) => {
    if (tokens === undefined) return await store.setItem(account.credential, record);
    await tokens.set(await tokenGrant(account), record.refreshToken);
    const { refreshToken: _token, ...rest } = record;
    await store.setItem(account.credential, rest);
  };
  const transient = new Map<string, RefreshSessionRecord>();
  const cache = memoryStore<DPoPTokenCacheEntry>();
  const knownGrants = new Set<string>();
  const claimsGrants = new WeakMap<Claims, string>();
  const exclusive = <T>(work: () => Promise<T>) => withLock(namespace + ":mutation", work);
  const sessionLock = (credential: string) => `${namespace}:session:${credential}`;
  const catalogLock = `${namespace}:catalog`;
  const supersededKey = (credential: string) => `superseded:${credential}`;
  let attempt: Attempt | undefined;
  /** The running restore's signal, handed to token-store reads so an unlock prompt can be dismissed. */
  let readSignal: AbortSignal | undefined;
  const readOptions = () => (readSignal === undefined ? undefined : { signal: readSignal });
  /** Logout and retirement read every stored credential, including one a reauthorization bypasses. */
  let rawReads = 0;
  const pointerKey = (value: { webId: string; issuer: string } | null | undefined) =>
    JSON.stringify(value ? [value.webId, value.issuer] : null);
  /** Records a grant this attempt installed; a reauthorization's bypass ends with its new grant. */
  const installed = (install: Install) => {
    if (attempt === undefined) return;
    attempt.installs.push(install);
    delete attempt.bypass;
  };
  const ownerKey = async () => JSON.stringify((await store.getItem("owner")) ?? null);
  /**
   * Runs under the namespace mutation lock, immediately before this attempt publishes a grant owner or
   * the pointer. On a mismatch, it discards only what this attempt installed.
   */
  const check = async (writing?: ActiveAccount) => {
    if (!attempt?.guarded) return;
    const expected = attempt.expected;
    const pointer = await active();
    // Another tab renewing this attempt's own grant may already have written the identical pointer.
    const written =
      writing !== undefined &&
      pointer?.webId === writing.webId &&
      pointer.issuer === writing.issuer &&
      pointer.context === writing.context;
    if (
      (pointerKey(pointer) !== expected.pointer && !written) ||
      (await ownerKey()) !== expected.owner
    ) {
      await discardLocked();
      throw new OwnershipChangedError();
    }
  };
  const credentialOf = async (record: RefreshSessionRecord | DPoPTokenCacheEntry) => {
    const { x, y } = await crypto.subtle.exportKey("jwk", record.dpopKey.publicKey);
    return JSON.stringify([
      record.authorizationServer.issuer,
      record.identity?.webId ?? null,
      record.client.client_id,
      x,
      y,
    ]);
  };
  const grantOf = async (record: RefreshSessionRecord | DPoPTokenCacheEntry) =>
    await contextKey("pod-auth-grant", [await credentialOf(record), String(record.generation)]);
  const own = async (record: RefreshSessionRecord | DPoPTokenCacheEntry, grantId: string) => {
    await check();
    await writeOwner(record.identity?.webId ?? null, record.authorizationServer.issuer, grantId);
  };
  const writeOwner = async (webId: string | null, issuer: string, grantId: string) => {
    const owner = { webId, issuer, grantId };
    // A rejection restores exactly this value, never one observed when the attempt began.
    const replaced = (await store.getItem("owner")) ?? null;
    await store.setItem("owner", owner);
    if (attempt !== undefined) {
      // knownGrants makes each grant's ownership write happen at most once per instance, so the
      // replaced value never names this grant and the rejection walk below cannot cycle.
      attempt.owners.set(grantId, replaced);
      attempt.expected.owner = JSON.stringify(owner);
    }
  };
  const credentials: KvStore<DPoPTokenCacheEntry> = {
    ...cache,
    setItem: async (key, entry) => {
      const grantId = await grantOf(entry);
      // Access-only grants have no refresh record. Record their ownership at the fenced cache
      // commit too. Invalidation and refresh of an older grant must never reclaim the namespace.
      if (!knownGrants.has(grantId)) {
        await own(entry, grantId);
        installed({ key, grantId });
      }
      knownGrants.add(grantId);
      if (entry.identity !== undefined) claimsGrants.set(entry.identity, grantId);
      await cache.setItem(key, entry);
    },
  };
  const catalog = async () => ((await store.getItem("accounts")) ?? []) as Account[];
  const active = async (): Promise<ActiveAccount | null> => {
    const value = (await store.getItem("active")) as ActiveAccount | null;
    if (value === null) return null;
    try {
      if (
        typeof value.webId !== "string" ||
        typeof value.issuer !== "string" ||
        typeof value.requestUrl !== "string" ||
        typeof value.context !== "string"
      )
        return null;
      secureUrl(value.webId, options.allowInsecureLoopback === true, "WebID");
      secureUrl(value.issuer, options.allowInsecureLoopback === true, "issuer");
      secureUrl(value.requestUrl, options.allowInsecureLoopback === true, "session context");
      if (typeof value.selected !== "object" || value.selected === null) return null;
      return value;
    } catch {
      return null;
    }
  };
  const valid = async (
    record: RefreshSessionRecord,
    account: Pick<Account, "webId" | "issuer" | "clientId">,
  ) => {
    try {
      const { privateKey, publicKey } = record.dpopKey ?? {};
      const es256 = (key: CryptoKey | undefined, type: KeyType, usage: KeyUsage) =>
        key instanceof CryptoKey &&
        key.type === type &&
        key.algorithm.name === "ECDSA" &&
        (key.algorithm as EcKeyAlgorithm).namedCurve === "P-256" &&
        key.usages.includes(usage);
      if (
        !es256(privateKey, "private", "sign") ||
        privateKey.extractable ||
        !es256(publicKey, "public", "verify") ||
        !publicKey.extractable ||
        // A token-store record carries no token, unless it predates the store (migrated on read).
        ((tokens === undefined || record.refreshToken !== undefined) &&
          (typeof record.refreshToken !== "string" || record.refreshToken.length === 0)) ||
        record.identity?.webId !== account.webId ||
        record.identity.issuer !== account.issuer ||
        record.authorizationServer.issuer !== account.issuer ||
        record.client.client_id !== account.clientId ||
        (typeof options.clientId === "string" &&
          account.clientId !== new URL(options.clientId).href)
      )
        return false;
      // Ensure the loaded pair matches before any credential is sent to the token endpoint.
      const data = new TextEncoder().encode("pod-auth DPoP key validation");
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        privateKey,
        data,
      );
      return await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        publicKey,
        signature,
        data,
      );
    } catch {
      return false;
    }
  };
  /**
   * Moves a token stored before the token store existed there, then deletes it here. A token the
   * store already holds for that grant wins (an interrupted earlier move, or a rotation that
   * committed first). Returns the token now in force.
   */
  const migrate = async (
    to: RefreshTokenStore,
    account: Stored,
    record: RefreshSessionRecord,
  ): Promise<string> => {
    const grant = await tokenGrant(account);
    const options = readOptions();
    let token = await (options === undefined ? to.get(grant) : to.get(grant, options));
    if (token === null) {
      token = record.refreshToken;
      await to.set(grant, token);
    }
    const { refreshToken: _token, ...rest } = record;
    await store.setItem(account.credential, rest);
    return token;
  };
  let migration: Promise<void> | undefined;
  /**
   * Review M1: once per instance, before the first native read, move every catalogued record's
   * legacy token, including superseded grants and other contexts that are never restored, so no
   * refresh token stays beside its DPoP key in `storage.sessions`. A record that cannot move now
   * keeps its token, and the read that needs it moves it (or reports why not).
   */
  const migrateAll = async (to: RefreshTokenStore) => {
    migration ??= withLock(catalogLock, async () => {
      const seen = new Set<string>();
      for (const account of await catalog()) {
        if (seen.has(account.credential)) continue;
        seen.add(account.credential);
        const record = (await store.getItem(account.credential)) as RefreshSessionRecord | null;
        if (record?.refreshToken === undefined || !(await valid(record, account))) continue;
        try {
          await migrate(to, account, record);
        } catch {
          // Left in place for the read that needs it.
        }
      }
    });
    try {
      await migration;
    } catch {
      // The catalog could not be read: the read that follows reports it; the next one retries.
      migration = undefined;
    }
  };
  /**
   * Loads a stored grant. `unlock: false` checks presence only: it never reads the token store, so
   * a presence check cannot prompt for (or be refused) an unlock.
   */
  const load = async (key: string, unlock: boolean): Promise<RefreshSessionRecord | null> => {
    if (tokens !== undefined && rawReads === 0) await migrateAll(tokens);
    // Reauthorization authorizes instead of redeeming the one stored credential it replaces.
    if (rawReads === 0 && attempt?.bypass === key) return null;
    const memory = transient.get(key);
    if (memory !== undefined) return memory;
    const account = (await catalog()).find((a) => a.key === key);
    if (account === undefined) return null;
    const record = (await store.getItem(account.credential)) as RefreshSessionRecord | null;
    if (record === null) return null;
    if (!(await valid(record, account))) {
      await drop(account);
      return null;
    }
    knownGrants.add(await grantOf(record));
    if (tokens === undefined || !unlock) return record;
    const grant = await tokenGrant(account);
    if (record.refreshToken !== undefined) {
      // The eager move could not move this one: retry, reporting a failure this time.
      // Logout and retirement only revoke, so they read it in place.
      if (rawReads > 0) return record;
      return { ...record, refreshToken: await migrate(tokens, account, record) };
    }
    let token: string | null;
    try {
      const options = readOptions();
      token = await (options === undefined ? tokens.get(grant) : tokens.get(grant, options));
    } catch (error) {
      // Logout and retirement still purge a grant whose token cannot be read (a cancelled unlock),
      // only without revoking it. Every other read keeps the grant and reports the failure.
      if (rawReads > 0) return null;
      throw error;
    }
    if (token === null) {
      // The token store lost the token (S8): this grant can never refresh again.
      await store.removeItem(account.credential);
      return null;
    }
    return { ...record, refreshToken: token };
  };
  const sessions: KvStore<RefreshSessionRecord> = {
    getItem: async (key) => await load(key, true),
    setItem: async (key, record) =>
      await withLock(catalogLock, async () => {
        const webId = record.identity?.webId;
        // Issuer-only identities cannot supply the WebID-scoped restore guarantee.
        if (webId === undefined) {
          const grantId = await grantOf(record);
          if (!knownGrants.has(grantId)) {
            await own(record, grantId);
            installed({ key, grantId });
          }
          knownGrants.add(grantId);
          transient.set(key, record);
          return;
        }
        const issuer = record.authorizationServer.issuer;
        secureUrl(webId, options.allowInsecureLoopback === true, "WebID");
        secureUrl(issuer, options.allowInsecureLoopback === true, "issuer");
        const clientId = record.client.client_id;
        const account = { key, webId, issuer, clientId };
        if (!(await valid(record, account)))
          throw new Error("Invalid persisted session credential");
        // Authorization creates a fresh DPoP key; rotation retains it. Never replace another
        // outstanding grant for the same account, including one issued in another context.
        const credential = await credentialOf(record);
        const grantId = await grantOf(record);
        const accounts = new Map((await catalog()).map((a) => [a.key, a]));
        const installing = ![...accounts.values()].some((a) => a.credential === credential);
        const previous = accounts.get(key);
        const next = { ...account, credential };
        const displaced =
          previous !== undefined && previous.credential !== credential
            ? { ...previous, key: supersededKey(previous.credential), superseded: true as const }
            : undefined;
        if (
          tokens !== undefined &&
          installing &&
          attempt?.bypass === key &&
          previous !== undefined
        ) {
          // A concurrent reader must still see the previous grant, even if set() pauses
          // or fails. Two overlapping replacements therefore both displace the last
          // accepted grant, never each other's tentative credential.
          await check();
          attempt.staged = { account: next, grantId, previous };
          const pendingKey = supersededKey(credential);
          accounts.set(pendingKey, { ...next, key: pendingKey, superseded: true });
        } else {
          if (installing || (await store.getItem("owner")) === null) await own(record, grantId);
          if (displaced !== undefined) accounts.set(displaced.key, displaced);
          accounts.delete(supersededKey(credential));
          accounts.set(key, next);
        }
        if (installing)
          installed({
            key,
            grantId,
            credential,
            account: { webId, issuer, clientId },
            ...(previous === undefined ? {} : { previous }),
            ...(displaced === undefined ? {} : { alias: displaced.key }),
          });
        // Catalog first so even an interrupted write is discoverable for logout. A failed
        // native install must restore the old mapping before another tab can observe the failure.
        try {
          await store.setItem("accounts", [...accounts.values()]);
          await persist({ ...account, credential }, record);
        } catch (error) {
          if (tokens !== undefined && installing && attempt !== undefined) await discardLocked();
          throw error;
        }
        knownGrants.add(grantId);
        transient.delete(key);
      }),
    removeItem: async (key) => {
      transient.delete(key);
      const accounts = await catalog();
      const account = accounts.find((a) => a.key === key);
      if (account === undefined) return;
      if (attempt?.bypass === key) {
        // An access-only response cannot replace the last usable native refresh grant.
        if (tokens !== undefined) throw new Error("Native replacement requires a refresh token");
        // A reauthorization without a refresh token replaces this grant: keep it catalogued under a
        // cleanup alias so logout still revokes it, instead of deleting its record unrevoked.
        const alias = supersededKey(account.credential);
        const next = new Map(accounts.map((a) => [a.key, a]));
        next.delete(key);
        next.set(alias, { ...account, key: alias, superseded: true });
        await store.setItem("accounts", [...next.values()]);
        attempt.installs.push({ key, previous: account, alias });
        return;
      }
      await drop(account);
    },
  };
  /** Removes only this attempt's grants and restores what they displaced. Caller holds the lock. */
  async function discardLocked() {
    const current = attempt!;
    if (current.installs.length === 0) return;
    const accounts = new Map((await catalog()).map((a) => [a.key, a]));
    let cleanupFailure: unknown;
    for (const install of [...current.installs].reverse()) {
      // Memory copies only; a durable record the attempt displaced is restored below.
      transient.delete(install.key);
      await cache.removeItem(install.key);
      if (install.credential !== undefined || install.previous !== undefined) {
        // Another context may have replaced this key since; never restore over its newer grant.
        // The displaced grant's cleanup alias goes only once the grant is reachable by its key again.
        if (accounts.get(install.key)?.credential === install.credential) {
          if (install.previous === undefined) accounts.delete(install.key);
          else accounts.set(install.key, install.previous);
          if (install.alias !== undefined) accounts.delete(install.alias);
        }
        if (install.credential !== undefined) {
          const rejected = { ...install.account!, credential: install.credential };
          const key = supersededKey(install.credential);
          try {
            await drop(rejected);
            accounts.delete(key);
          } catch (error) {
            // A failed delete must not interrupt rollback of the mapping and owner.
            // Keep the rejected grant reachable only for cleanup, even after a restart.
            cleanupFailure = error;
            accounts.set(key, {
              ...rejected,
              key,
              superseded: true,
              replacedFor: install.key,
              deferred: true,
            });
          }
        }
      }
      if (install.grantId !== undefined) knownGrants.delete(install.grantId);
    }
    if (accounts.size === 0) await store.removeItem("accounts");
    else await store.setItem("accounts", [...accounts.values()]);
    // Walk back through owners this attempt wrote, only while the stored owner is still one of them;
    // another tab's later owner stays. Each value predates the write that replaced it, so this ends.
    let owner = (await store.getItem("owner")) as { grantId?: unknown } | null;
    let restored = false;
    while (typeof owner?.grantId === "string" && current.owners.has(owner.grantId)) {
      owner = current.owners.get(owner.grantId) as { grantId?: unknown } | null;
      restored = true;
    }
    if (restored) {
      if (owner === null) await store.removeItem("owner");
      else await store.setItem("owner", owner);
    }
    current.installs = [];
    current.owners.clear();
    if (cleanupFailure !== undefined) throw cleanupFailure;
  }

  /** Tell the host. Never pass on the token, protocol response or a possibly sensitive cause. */
  const report = (message: string) => {
    void Promise.resolve()
      .then(() => options.onError?.(new Error(message)))
      .catch(() => {});
  };

  /**
   * Under the mutation lock, after successful login, retire only the chain displaced at
   * this exact key. A different tab may have installed a newer grant since publication.
   * Never touch a sibling context, a rollback candidate there or a shared credential.
   * Keep the catalog and mutation locks through the engine's bounded revocation request
   * so logout cannot race deletion. An unlock refusal or transient failure defers cleanup.
   */
  const retire = async (key: string, revoke: RevokeDisplaced, committed?: string) => {
    await withLock(catalogLock, async () => {
      const accounts = await catalog();
      if (
        committed !== undefined &&
        !accounts.some((a) => a.key === key && a.credential === committed)
      )
        return;
      const remaining = new Set(accounts);
      for (const old of accounts) {
        if (
          old.replacedFor !== key ||
          !old.superseded ||
          (committed === undefined && !old.deferred) ||
          accounts.some((a) => a !== old && a.credential === old.credential)
        )
          continue;
        try {
          const record = (await store.getItem(old.credential)) as RefreshSessionRecord | null;
          const grant = await tokenGrant(old);
          let confirmed = false;
          if (
            record !== null &&
            (await valid(record, old)) &&
            (await credentialOf(record)) === old.credential &&
            record.authorizationServer.revocation_endpoint !== undefined
          ) {
            const refreshToken = record.refreshToken ?? (await tokens!.get(grant));
            if (refreshToken !== null) confirmed = await revoke({ ...record, refreshToken });
          }
          await tokens!.delete(grant);
          await store.removeItem(old.credential);
          remaining.delete(old);
          if (!confirmed)
            report("Previous grant removed locally without confirmed issuer revocation");
        } catch (error) {
          // Retry before spending another code. A repeated failure then leaves the current
          // grant in place and consumes no additional secure-store slot.
          if (committed === undefined) {
            // Persist completed deletions even when a later alias is still blocked.
            if (remaining.size !== accounts.length) await store.setItem("accounts", [...remaining]);
            throw error;
          }
          remaining.delete(old);
          remaining.add({ ...old, deferred: true });
          await store.setItem("accounts", [...remaining]);
          return;
        }
      }
      if (remaining.size !== accounts.length) await store.setItem("accounts", [...remaining]);
    });
  };

  return {
    sessions,
    credentials,
    /**
     * Starts one login attempt under the mutation lock. `expectRemembered` must still match the pointer;
     * `reauthorize` may only replace a grant of that WebID. Both guard every later publication.
     */
    begin: async (ownership: LoginOwnership) => {
      const pointer = await active();
      const owner = (await store.getItem("owner")) as { webId?: unknown } | null;
      const expected = ownership.expectRemembered;
      if (expected !== undefined && pointerKey(pointer) !== pointerKey(expected[0])) {
        throw new OwnershipChangedError();
      }
      const replacing = ownership.reauthorize;
      if (
        replacing !== undefined &&
        ((pointer !== null && pointer.webId !== replacing) ||
          (owner !== null && owner.webId !== replacing))
      )
        throw new OwnershipChangedError();
      attempt = {
        guarded: expected !== undefined || replacing !== undefined,
        expected: { pointer: pointerKey(pointer), owner: JSON.stringify(owner) },
        installs: [],
        owners: new Map(),
      };
    },
    /** Retry previously deferred retirement before authorizing another replacement. */
    retryRetirement: async (key: string, revoke: RevokeDisplaced) => {
      if (tokens === undefined) return;
      await exclusive(async () => {
        await check();
        await retire(key, revoke);
      });
    },
    /** Only a successful durable replacement permits retirement. */
    retireReplaced: async (revoke: RevokeDisplaced) => {
      const staged = attempt!.staged;
      if (staged === undefined) return;
      // The new login is already accepted. Cleanup failure must not roll it back.
      try {
        await exclusive(() => retire(staged.account.key, revoke, staged.account.credential));
      } catch {
        // The durable alias remains discoverable for logout.
      }
    },
    /** Scopes a reauthorization's bypass to the engine key of its own login context. */
    bypass: (key: string) => {
      attempt!.bypass = key;
    },
    /** Token-store reads made while `work` runs receive `signal` (restore's cancellation). */
    reading: async <T>(signal: AbortSignal, work: () => Promise<T>) => {
      const previous = readSignal;
      readSignal = signal;
      try {
        return await work();
      } finally {
        readSignal = previous;
      }
    },
    raw: async <T>(work: () => Promise<T>) => {
      ++rawReads;
      try {
        return await work();
      } finally {
        --rawReads;
      }
    },
    end: () => {
      attempt = undefined;
    },
    attempting: () => attempt !== undefined,
    discard: async () => await exclusive(discardLocked),
    grantFor: (claims: Claims) => claimsGrants.get(claims),
    exclusive,
    retirement: async (expected: GrantOwner): Promise<GrantRetirementResult> => {
      if (typeof expected.grantId !== "string" || expected.grantId.length === 0)
        return { retired: false, reason: "missing-grant" };
      const owner = (await store.getItem("owner")) as GrantOwner | null;
      if (owner === null || typeof owner.grantId !== "string" || owner.grantId.length === 0)
        return { retired: false, reason: "no-grant" };
      if (owner.webId !== expected.webId || owner.issuer !== expected.issuer)
        return { retired: false, reason: "owner-changed" };
      if (owner.grantId !== expected.grantId) return { retired: false, reason: "grant-changed" };
      return { retired: true };
    },
    lock: async (key: string) =>
      sessionLock((await catalog()).find((a) => a.key === key)?.credential ?? key),
    // The engine released the old grant's lock after saving the candidate. A refresh
    // that started in the meantime must finish rotating it before the mapping changes.
    // Keep the engine's lock order (session, namespace, fence, catalog).
    withPublicationLock: (
      publishing: boolean,
      signal: AbortSignal,
      commit: () => Promise<void>,
    ) => {
      const staged = publishing && attempt?.staged;
      return staged
        ? withLock(sessionLock(staged.previous.credential), commit, { signal })
        : commit();
    },
    active,
    present: async (account: ActiveAccount) => {
      for (const entry of await catalog()) {
        if (
          entry.superseded !== true &&
          entry.webId === account.webId &&
          entry.issuer === account.issuer &&
          (await load(entry.key, false)) !== null
        )
          return true;
      }
      return false;
    },
    /**
     * `publishing` is false for another upgrade in this instance during a login attempt (same
     * account): it is not checked, and it moves the pointer the attempt may commit over.
     */
    remember: async (value: ActiveAccount, publishing = true) => {
      if (publishing) await check(value);
      // The attempt can end (outside the namespace lock) while the pointer write is pending.
      const current = attempt;
      if (publishing && current?.staged !== undefined) {
        const { account, previous, grantId } = current.staged;
        await withLock(catalogLock, async () => {
          const entries = new Map((await catalog()).map((a) => [a.key, a]));
          const alias = supersededKey(previous.credential);
          entries.set(alias, {
            ...previous,
            key: alias,
            superseded: true,
            replacedFor: account.key,
          });
          entries.delete(supersededKey(account.credential));
          entries.set(account.key, account);
          try {
            await writeOwner(account.webId, account.issuer, grantId);
            await store.setItem("accounts", [...entries.values()]);
            await store.setItem("active", value);
          } catch (error) {
            await discardLocked();
            throw error;
          }
        });
        return;
      }
      await store.setItem("active", value);
      if (!publishing && current !== undefined) current.expected.pointer = pointerKey(value);
    },
    forgetPointer: async () => await store.removeItem("active"),
    /**
     * Ask the token store for every token a logout has to revoke, so that an unlock is answered
     * before anything changes. Rejects with `UnlockRefusedError` when it is declined; a token that
     * cannot be read for another reason cannot be revoked by waiting, so logout deals with it.
     */
    unlock: async () => {
      if (tokens === undefined) return;
      for (const account of await catalog()) {
        const record = (await store.getItem(account.credential)) as RefreshSessionRecord | null;
        if (record === null || record.refreshToken !== undefined || !(await valid(record, account)))
          continue;
        try {
          await tokens.get(await tokenGrant(account));
        } catch (error) {
          if (error instanceof UnlockRefusedError) throw error;
        }
      }
    },
    /**
     * End the session but keep every credential, catalogued under its cleanup alias: without the
     * pointer, the owner and its engine key, no restore or request can reach it any more.
     */
    park: async () => {
      const accounts = await catalog();
      if (accounts.length > 0)
        await store.setItem("accounts", [
          ...new Map(
            accounts.map((account) => {
              const key = supersededKey(account.credential);
              return [key, { ...account, key, superseded: true as const }];
            }),
          ).values(),
        ]);
      await store.removeItem("active");
      await store.removeItem("owner");
      for (const { key } of accounts) await cache.removeItem(key);
    },
    /**
     * Revoke each parked credential, deleting it once its issuer confirmed that or refused it for
     * good, which `onError` is told. One the issuer did not answer for, or whose unlock was refused,
     * stays parked. A token that cannot be read otherwise is deleted unrevoked. Resolves whether
     * any stayed, and `"locked"` when an unlock was refused for one of them.
     */
    revokeParked: async (revoke: RevokeDisplaced): Promise<boolean | "locked"> =>
      await withLock(catalogLock, async () => {
        const kept: Account[] = [];
        let locked = false;
        for (const account of await catalog()) {
          const record = (await store.getItem(account.credential)) as RefreshSessionRecord | null;
          let refused = false;
          if (record !== null && (await valid(record, account))) {
            try {
              const refreshToken =
                record.refreshToken ?? (await tokens!.get(await tokenGrant(account)));
              refused = refreshToken !== null && !(await revoke({ ...record, refreshToken }));
            } catch (error) {
              if (!(error instanceof StorageFailure) || error instanceof UnlockRefusedError) {
                kept.push(account);
                if (error instanceof UnlockRefusedError) locked = true;
                continue;
              }
            }
          }
          await drop(account);
          if (refused) report("Signed out locally, but the issuer refused to revoke the grant");
        }
        if (kept.length > 0) await store.setItem("accounts", kept);
        else await store.removeItem("accounts");
        return locked ? "locked" : kept.length > 0;
      }),
    keys: async () => (await catalog()).map((a) => a.key),
    clear: async () => {
      transient.clear();
      for (const account of await catalog()) await drop(account);
      await store.removeItem("accounts");
      await store.removeItem("active");
      await store.removeItem("owner");
    },
  };
}
