import type { OriginGrant } from '../src/background/core/origin-grant';
import { seedOriginGrantFixtures } from './profile-fixtures';
// AUTHORED-BY Claude Opus 4.8
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
//
// INTEGRATION tests for the Phase-2 PER-DATA-CLASS gate AS WIRED INTO the service worker. These
// drive the REAL `chrome.runtime.onMessage` listener with an in-memory chrome + captured fetch,
// proving the enforcement end-to-end (not just the pure logic in class-grant.test.ts):
//
//   - a class-only origin READ inside its pinned targets → ALLOW (egress);
//   - out-of-pinned-set (wrong resource / wrong mode) → DENY 403, distinguishable reason, NO egress;
//   - an EXPIRED grant → DENY + pruned from storage;
//   - REVOCATION (SOLID_REVOKE_GRANT) takes effect on the NEXT request;
//   - an UNKNOWN / unresolved class (empty targets) → fail-closed DENY;
//   - a DIFFERENT-WebID grant is ignored (session boundary);
//   - LEGACY origin-only (granted-origins) grants keep WHOLE-POD access (backwards compatibility);
//   - the requestAccess → consent-window → grant flow mints a pinned grant; listGrants reflects it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClassGrant } from '../src/background/core/class-grant';
import { generateDpopKeyPair } from '../src/background/core/dpop';
import type { StoredDpopKeyRecord } from '../src/background/core/dpop-key-db';
import { ProfileStore } from '../src/background/core/profile-store';
import type { ReplicaMetadata } from '../src/background/core/replica-db';
import type { StoredSession } from '../src/background/session-store';
import { PIM_STORAGE_CLASS } from '../src/shared/storage-class';
import { MemoryProfileDb, profileCredentials } from './profile-fixtures';
import { opaqueRedirect, redirectProbe } from './redirect-fixtures';

let profileDb: MemoryProfileDb;
vi.mock('../src/background/profile-db', () => ({
  ProfileDb: { open: async () => profileDb },
}));

// --- An in-memory DpopKeyDb double (see service-worker-gate.test.ts for the rationale) --
let idbDpopKey: StoredDpopKeyRecord | undefined;
class FakeDpopKeyDb {
  static async open() {
    return new FakeDpopKeyDb();
  }
  async get() {
    return idbDpopKey;
  }
  async put(record: StoredDpopKeyRecord) {
    idbDpopKey = record;
  }
  async clear() {
    idbDpopKey = undefined;
  }
  close() {}
}
vi.mock('../src/background/core/dpop-key-db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/background/core/dpop-key-db')>();
  return { ...actual, DpopKeyDb: FakeDpopKeyDb };
});

async function seedDpopKeyPair(keyPair: CryptoKeyPair): Promise<void> {
  idbDpopKey = {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicJwk: (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey,
  };
}

// --- In-memory replica stores (as in service-worker-gate.test.ts) ---------------------
const idbMeta = new Map<string, ReplicaMetadata>();
const idbNonces = new Map<string, string>();
class FakeReplicaDb {
  static async open() {
    return new FakeReplicaDb();
  }
  async getMetadata(key: string) {
    return idbMeta.get(key);
  }
  async putMetadata(record: ReplicaMetadata) {
    idbMeta.set(record.key, record);
  }
  async deleteMetadata(key: string) {
    idbMeta.delete(key);
  }
  async getMetadataByWebId(webId: string) {
    return [...idbMeta.values()].filter((r) => r.webId === webId);
  }
  async deleteMetadataByWebId(webId: string) {
    for (const [k, v] of idbMeta) if (v.webId === webId) idbMeta.delete(k);
  }
  async clearMetadata() {
    idbMeta.clear();
  }
  async getNonce(origin: string) {
    return idbNonces.get(origin);
  }
  async setNonce(origin: string, nonce: string) {
    idbNonces.set(origin, nonce);
  }
  async clearNonces() {
    idbNonces.clear();
  }
  close() {}
}
vi.mock('../src/background/core/replica-db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/background/core/replica-db')>();
  return { ...actual, ReplicaDb: FakeReplicaDb };
});

const cacheStore = new Map<
  string,
  { body: string; status: number; headers: Record<string, string> }
>();
function installCaches(): void {
  (globalThis as unknown as { caches: unknown }).caches = {
    open: async () => ({
      match: async (request: Request) => {
        const e = cacheStore.get(request.url);
        return e ? new Response(e.body, { status: e.status, headers: e.headers }) : undefined;
      },
      put: async (request: Request, response: Response) => {
        cacheStore.set(request.url, {
          body: await response.text(),
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
        });
      },
      delete: async (request: Request) => cacheStore.delete(request.url),
      keys: async () => [...cacheStore.keys()].map((url) => new Request(url)),
    }),
  };
}

interface CapturedSender {
  documentId?: string;
  frameId?: number;
  tab?: { id: number; url: string };
  origin?: string;
  url?: string;
  id?: string;
}
type MessageListener = (
  message: unknown,
  sender: CapturedSender,
  sendResponse: (r: unknown) => void,
) => boolean | undefined;

let storage: Map<string, unknown>;
let messageListeners: MessageListener[];
let fetchCalls: Array<{ url: string; init?: RequestInit }>;
let fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
let createdWindows: string[];
let firstWindow: Promise<void>;
let removedTab: (tabId: number) => void;
let updatedTab: (tabId: number, change: { url?: string }) => void;
let registrations: Map<string, chrome.scripting.RegisteredContentScript>;
let alarmListener: (alarm: { name: string }) => void;

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const EXT_SENDER: CapturedSender = {
  origin: `chrome-extension://${EXTENSION_ID}`,
  id: EXTENSION_ID,
};

const WEBID = 'https://alice.pod.example/profile/card#me';

function installChrome(): void {
  storage = new Map();
  messageListeners = [];
  fetchCalls = [];
  createdWindows = [];
  let opened!: () => void;
  firstWindow = new Promise<void>((resolve) => {
    opened = resolve;
  });
  registrations = new Map();

  const chromeStub = {
    scripting: {
      getRegisteredContentScripts: async () => [...registrations.values()],
      registerContentScripts: async (scripts: chrome.scripting.RegisteredContentScript[]) => {
        for (const script of scripts) registrations.set(script.id, script);
      },
      unregisterContentScripts: async ({ ids }: { ids: string[] }) => {
        for (const id of ids) registrations.delete(id);
      },
    },
    alarms: {
      clear: vi.fn(async () => true),
      create: vi.fn(async () => {}),
      onAlarm: {
        addListener: (fn: typeof alarmListener) => {
          alarmListener = fn;
        },
      },
    },
    runtime: {
      id: EXTENSION_ID,
      lastError: undefined as { message?: string } | undefined,
      getURL: (p: string) => `chrome-extension://${EXTENSION_ID}/${p}`,
      onMessage: { addListener: (fn: MessageListener) => messageListeners.push(fn) },
      onInstalled: { addListener: (_fn: () => void) => {} },
      sendMessage: (_m: unknown, _cb?: (r: unknown) => void) => Promise.resolve(),
    },
    storage: {
      local: {
        get: async (key: string) => {
          const out: Record<string, unknown> = {};
          if (storage.has(key)) out[key] = storage.get(key);
          return out;
        },
        set: async (obj: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(obj)) storage.set(k, v);
        },
        remove: async (key: string) => {
          storage.delete(key);
        },
      },
    },
    tabs: {
      query: async () => [],
      sendMessage: async () => {},
      onRemoved: {
        addListener: (fn: typeof removedTab) => {
          removedTab = fn;
        },
        removeListener: () => {},
      },
      onUpdated: {
        addListener: (fn: typeof updatedTab) => {
          updatedTab = fn;
        },
        removeListener: () => {},
      },
    },
    action: {
      setIcon: async () => {},
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    contextMenus: {
      create: () => {},
      remove: (_id: string, cb?: () => void) => cb?.(),
      onClicked: { addListener: () => {} },
    },
    sidePanel: { setPanelBehavior: async () => {}, open: async () => {} },
    identity: { launchWebAuthFlow: async () => '' },
    windows: {
      create: (opts: { url: string }, cb?: (w: unknown) => void) => {
        createdWindows.push(opts.url);
        opened();
        cb?.({ id: createdWindows.length });
      },
    },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = chromeStub;

  fetchImpl = async () => new Response('ok', { status: 200 });
  (globalThis as unknown as { fetch: typeof fetch }).fetch = vi.fn(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      fetchCalls.push({ url, init });
      return fetchImpl(url, init);
    },
  ) as unknown as typeof fetch;
}

function send(
  message: Record<string, unknown>,
  sender: CapturedSender,
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    for (const listener of messageListeners) {
      const handled = listener(message, sender, (r) => resolve(r as Record<string, unknown>));
      if (handled) return;
    }
    // A sync-handled message (returns false after calling sendResponse) already resolved.
    setTimeout(() => resolve({ error: 'no async listener handled' }), 0);
  });
}

/**
 * A BWC3 per-target decision selecting every target the worker offered for `classes` in the
 * given profile's snapshot (the consent window does the same after the person confirms).
 */
async function allTargets(
  consentId: unknown,
  classes: readonly string[],
  profileId?: string,
): Promise<Record<string, string[]>> {
  const view = (await send(
    { type: 'SOLID_GET_PENDING_CONSENT', consentId, ...(profileId ? { profileId } : {}) },
    EXT_SENDER,
  )) as unknown as { classes: Array<{ dataClass: string; targets: Array<{ id: string }> }> } | null;
  const out: Record<string, string[]> = {};
  for (const c of view?.classes ?? [])
    if (classes.includes(c.dataClass) && c.targets.length)
      out[c.dataClass] = c.targets.map((t) => t.id);
  return out;
}

function sendFetch(
  message: Record<string, unknown>,
  sender: CapturedSender,
): Promise<Record<string, unknown>> {
  return send(
    {
      type: 'SOLID_FETCH_REQUEST',
      requestId: 'r1',
      method: 'GET',
      headers: {},
      ...message,
    },
    sender,
  );
}

async function seedSession(overrides: Partial<StoredSession> = {}): Promise<void> {
  const keyPair = await generateDpopKeyPair();
  await seedDpopKeyPair(keyPair);
  storage.set('solid:session', {
    webId: WEBID,
    accessToken: 'access-token-xyz',
    refreshToken: 'refresh-xyz',
    issuer: 'https://idp.example/',
    tokenEndpoint: 'https://idp.example/token',
    clientId: 'https://pm.example/clientid.jsonld',
    expiresAt: Date.now() + 60 * 60 * 1000,
    ...overrides,
  } satisfies StoredSession);
}

function classGrant(overrides: Partial<ClassGrant> = {}): ClassGrant {
  return {
    grantId: 'grant-1',
    webId: WEBID,
    origin: 'https://appx.example',
    dataClass: 'https://w3id.org/jeswr/sectors/finance#Transaction',
    modes: ['read'],
    purpose: 'https://w3id.org/dpv#ServiceProvision',
    expiresAt: Date.now() + 60 * 60 * 1000,
    targets: [{ url: 'https://alice.pod.example/finance/', kind: 'container' }],
    createdAt: Date.now(),
    ...overrides,
  };
}

async function loadWorker(): Promise<void> {
  seedOriginGrantFixtures(storage, profileDb);
  messageListeners.length = 0;
  vi.resetModules();
  await import('../src/background/service-worker');
  await new Promise((r) => setTimeout(r, 0));
}

const APPX = {
  origin: 'https://appx.example',
  url: 'https://appx.example/app',
} satisfies CapturedSender;

beforeEach(() => {
  profileDb = new MemoryProfileDb();
  installChrome();
  installCaches();
  cacheStore.clear();
  idbMeta.clear();
  idbNonces.clear();
  idbDpopKey = undefined;
});

describe('origin disconnect and access-change broadcasts', () => {
  const other = { origin: 'https://appy.example', url: 'https://appy.example/app' };

  async function boot() {
    await seedSession();
    storage.set('solid:class-grants', [
      classGrant({ grantId: 'finance' }),
      classGrant({
        grantId: 'health',
        dataClass: 'https://schema.org/MedicalRecord',
        targets: [{ url: 'https://alice.pod.example/health/', kind: 'container' }],
      }),
      classGrant({ grantId: 'other', origin: other.origin }),
    ]);
    await loadWorker();
  }

  it.each([
    'SOLID_DISCONNECT',
    'SOLID_ORIGIN_GRANT_REVOKE',
  ])('%s removes the binding and all its class replicas, preserving other origins and credentials', async (type) => {
    await boot();
    for (const [sender, path] of [
      [APPX, 'finance'],
      [APPX, 'health'],
      [other, 'finance'],
    ] as const) {
      expect(
        (
          await sendFetch(
            {
              url: `https://alice.pod.example/${path}/item.ttl`,
              stampedOrigin: sender.origin,
            },
            sender,
          )
        ).status,
      ).toBe(200);
    }
    expect(cacheStore.size).toBe(3);
    const parents = storage.get('solid:origin-grants') as OriginGrant[];
    const otherGrant = parents.find((g) => g.origin === other.origin);
    // Historical class targets still need purging after the parent's pod scope changes.
    storage.set(
      'solid:origin-grants',
      parents.map((g) =>
        g.origin === APPX.origin ? { ...g, scope: { ...g.scope, pods: [] } } : g,
      ),
    );
    // No refresh is needed to surrender authority, even with an expiring account session.
    const account = profileDb.state.records[0];
    if (account.session) account.session = { ...account.session, expiresAt: Date.now() + 1000 };
    const before = structuredClone(profileDb.state);
    const key = idbDpopKey;
    fetchCalls.length = 0;
    const request =
      type === 'SOLID_DISCONNECT'
        ? { type, requestId: 'disconnect', stampedOrigin: APPX.origin, origin: other.origin }
        : { type, origin: APPX.origin };
    const sender = type === 'SOLID_DISCONNECT' ? APPX : EXT_SENDER;
    expect((await send(request, sender)).ok).toBe(true);
    expect(storage.get('solid:origin-grants')).toEqual([otherGrant]);
    expect(cacheStore.size).toBe(1);
    expect([...idbMeta.values()].map((m) => m.grantScope)).toEqual([other.origin]);
    expect(profileDb.state).toEqual(before);
    expect(idbDpopKey).toBe(key);
    expect(fetchCalls).toEqual([]);
    expect(createdWindows).toEqual([]);
    expect((await send(request, sender)).ok).toBe(false);
  });

  it.each([
    { sender: APPX, stamp: other.origin },
    { sender: APPX, stamp: undefined },
    { sender: { origin: 'null', url: APPX.url }, stamp: APPX.origin },
    { sender: {}, stamp: APPX.origin },
  ])('refuses an unverifiable disconnect origin: %j', async ({ sender, stamp }) => {
    await boot();
    const before = structuredClone(storage.get('solid:origin-grants'));
    const result = await send(
      {
        type: 'SOLID_DISCONNECT',
        requestId: 'spoof',
        stampedOrigin: stamp,
        origin: other.origin,
      },
      sender,
    );
    expect(result).toMatchObject({ requestId: 'spoof', ok: false, error: expect.any(String) });
    expect(storage.get('solid:origin-grants')).toEqual(before);
  });

  it('disconnect returns false for an ungranted origin without an account session', async () => {
    await loadWorker();
    expect(
      await send(
        {
          type: 'SOLID_DISCONNECT',
          requestId: 'absent',
          stampedOrigin: APPX.origin,
        },
        APPX,
      ),
    ).toEqual({ requestId: 'absent', ok: false });
    expect(createdWindows).toEqual([]);
  });

  it('concurrent disconnects report exactly one binding removal', async () => {
    await boot();
    const request = {
      type: 'SOLID_DISCONNECT',
      requestId: 'concurrent',
      stampedOrigin: APPX.origin,
    };
    const results = await Promise.all([send(request, APPX), send(request, APPX)]);
    expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
  });

  it('disconnect leaves another origin binding untouched even when it has expired', async () => {
    await boot();
    await sendFetch(
      { url: 'https://alice.pod.example/finance/overdue.ttl', stampedOrigin: other.origin },
      other,
    );
    expect(cacheStore.size).toBe(1);
    const parents = (storage.get('solid:origin-grants') as OriginGrant[]).map((g) =>
      g.origin === other.origin ? { ...g, expiresAt: Date.now() - 1 } : g,
    );
    storage.set('solid:origin-grants', parents);
    vi.mocked(chrome.alarms.create).mockClear();
    const before = Date.now();
    expect(
      (
        await send(
          { type: 'SOLID_DISCONNECT', requestId: 'isolated', stampedOrigin: APPX.origin },
          APPX,
        )
      ).ok,
    ).toBe(true);
    expect(storage.get('solid:origin-grants')).toEqual(
      parents.filter((g) => g.origin === other.origin),
    );
    expect(registrations.size).toBe(0);
    expect(chrome.alarms.create).toHaveBeenCalledOnce();
    const [name, alarm] = vi.mocked(chrome.alarms.create).mock.calls[0];
    expect(name).toBe('solid-origin-expiry');
    expect(alarm.when).toBeGreaterThanOrEqual(before);
    expect(alarm.when).toBeLessThanOrEqual(Date.now());
    // The registration refresh leaves the overdue record alone; its immediate alarm must
    // still run the authoritative prune and remove the other origin's warm replica.
    alarmListener({ name: 'solid-origin-expiry' });
    await vi.waitFor(() => expect(storage.get('solid:origin-grants')).toEqual([]));
    await vi.waitFor(() => expect(cacheStore.size).toBe(0));
    expect(idbMeta.size).toBe(0);
  });

  it('disconnect cancels its own pending fetch while another origin can finish', async () => {
    await boot();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async () => {
      await held;
      return new Response('private bytes');
    };
    fetchCalls.length = 0;
    const own = sendFetch(
      { url: 'https://alice.pod.example/finance/own.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    const theirs = sendFetch(
      { url: 'https://alice.pod.example/finance/other.ttl', stampedOrigin: other.origin },
      other,
    );
    await vi.waitFor(() => expect(fetchCalls).toHaveLength(2));
    try {
      expect(
        (
          await send(
            { type: 'SOLID_DISCONNECT', requestId: 'cancel', stampedOrigin: APPX.origin },
            APPX,
          )
        ).ok,
      ).toBe(true);
    } finally {
      release();
    }
    expect((await own).body).toBeUndefined();
    expect((await theirs).status).toBe(200);
  });

  it.each([
    'SOLID_REVOKE_GRANT',
    'SOLID_DISCONNECT',
    'SOLID_ORIGIN_GRANT_REVOKE',
  ])('%s broadcasts the updated state to all and only the caller origin tabs', async (type) => {
    await boot();
    const tabs = [
      { id: 1, url: APPX.url },
      { id: 2, url: `${APPX.origin}/second` },
      { id: 3, url: other.url },
      { id: 4, url: 'https://ungranted.example/' },
    ];
    chrome.tabs.query = vi.fn().mockResolvedValue(tabs);
    chrome.tabs.get = vi.fn().mockImplementation(async (id) => tabs.find((tab) => tab.id === id));
    chrome.tabs.sendMessage = vi.fn().mockResolvedValue(undefined);
    const trusted = vi.spyOn(chrome.runtime, 'sendMessage');
    expect(
      (
        await send(
          {
            type,
            requestId: 'changed',
            stampedOrigin: APPX.origin,
            origin: APPX.origin,
            grantId: 'finance',
          },
          type === 'SOLID_ORIGIN_GRANT_REVOKE' ? EXT_SENDER : APPX,
        )
      ).ok,
    ).toBe(true);
    expect(chrome.tabs.sendMessage).toHaveBeenCalledTimes(2);
    for (const tabId of [1, 2])
      expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(
        tabId,
        {
          type: 'SOLID_STATE_CHANGED',
          origin: APPX.origin,
          webId: type === 'SOLID_REVOKE_GRANT' ? WEBID : null,
        },
        { frameId: 0 },
      );
    expect(trusted).toHaveBeenCalledOnce();
    expect(trusted).toHaveBeenCalledWith({ type: 'SOLID_STATE_CHANGED', webId: WEBID });
    const remaining = await send(
      { type: 'SOLID_LIST_GRANTS', requestId: 'remaining', stampedOrigin: APPX.origin },
      APPX,
    );
    expect((remaining.grants as ClassGrant[]).map((g) => g.grantId)).toEqual(
      type === 'SOLID_REVOKE_GRANT' ? ['health'] : [],
    );
  });
});

describe('Phase-2 per-data-class gate (wired into the SW)', () => {
  it('a class-only origin READS within its pinned container → ALLOW with egress', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();

    const res = await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(res.status).toBe(200);
    expect(fetchCalls.some((c) => c.url.startsWith('https://alice.pod.example/finance/'))).toBe(
      true,
    );
  });

  it('DENIES a resource OUTSIDE the pinned targets — distinguishable reason, NO egress', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    fetchCalls.length = 0;

    const res = await sendFetch(
      { url: 'https://alice.pod.example/health/record.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(res.status).toBe(403);
    expect(res.error).toBe('Out of grant scope');
    expect(fetchCalls.some((c) => c.url.startsWith('https://alice.pod.example'))).toBe(false);
  });

  it('DENIES a WRITE against a read-only grant (mode not satisfied)', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ modes: ['read'] })]);
    await loadWorker();
    fetchCalls.length = 0;

    const res = await sendFetch(
      {
        url: 'https://alice.pod.example/finance/statement.ttl',
        method: 'PUT',
        body: '<a> <b> <c> .',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(res.status).toBe(403);
    expect(res.error).toBe('Out of grant scope');
    expect(fetchCalls.length).toBe(0);
  });

  it('ALLOWS a WRITE when the grant carries write mode', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ modes: ['write'] })]);
    await loadWorker();

    const res = await sendFetch(
      {
        url: 'https://alice.pod.example/finance/statement.ttl',
        method: 'PUT',
        body: '<a> <b> <c> .',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(res.status).toBe(200);
  });

  it('an EXPIRED grant → DENY (no live grant) and is PRUNED from storage', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ expiresAt: Date.now() - 1000 })]);
    await loadWorker();

    const res = await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    // An expired grant no longer makes the origin a granted requester → forbidden-origin.
    expect(res.status).toBe(403);
    // The expired grant was pruned on the fetch path.
    expect(
      (storage.get('solid:origin-grants') as Array<{ scope: { classes: unknown[] } }>)[0].scope
        .classes,
    ).toEqual([]);
  });

  it('an UNKNOWN / unresolved class (empty targets) is fail-closed DENY even if unexpired', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ targets: [] })]);
    await loadWorker();

    const res = await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    // The origin passes the per-origin gate (it holds a live grant) but the empty-target grant
    // covers nothing → out-of-grant-scope.
    expect(res.status).toBe(403);
    expect(res.error).toBe('Out of grant scope');
  });

  it('ignores a grant minted under a DIFFERENT WebID (session boundary)', async () => {
    await seedSession(); // active WebID = alice
    storage.set('solid:class-grants', [classGrant({ webId: 'https://bob.pod.example/card#me' })]);
    await loadWorker();

    const res = await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(res.status).toBe(403);
  });

  it('an explicit whole-pod origin grant keeps WHOLE-POD access', async () => {
    await seedSession();
    // pm.example is a legacy full grant; NO class grant. It may read ANY pod resource.
    storage.set('solid:granted-origins', ['https://pm.example']);
    await loadWorker();

    const pm = { origin: 'https://pm.example', url: 'https://pm.example/app' };
    const a = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: pm.origin },
      pm,
    );
    const b = await sendFetch(
      { url: 'https://alice.pod.example/health/y.ttl', stampedOrigin: pm.origin },
      pm,
    );
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it('an explicit whole-pod scope that ALSO has old standalone class records keeps whole-pod access (full wins)', async () => {
    await seedSession();
    storage.set('solid:granted-origins', ['https://appx.example']);
    storage.set('solid:class-grants', [classGrant()]); // finance-only
    await loadWorker();

    // Outside the class targets, but appx is a FULL grant → still allowed.
    const res = await sendFetch(
      { url: 'https://alice.pod.example/health/y.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(res.status).toBe(200);
  });

  it('REVOCATION via SOLID_REVOKE_GRANT takes effect on the NEXT request', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();

    // Before: allowed.
    const before = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(before.status).toBe(200);

    // Revoke (as the same origin).
    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rev1',
        grantId: 'grant-1',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(rev.ok).toBe(true);

    // After: denied on the very next request.
    const after = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(after.status).toBe(403);
  });

  it('REVOKE purges exactly the revoked class replica slice, leaving other classes resident (residual b)', async () => {
    await seedSession();
    storage.set('solid:class-grants', [
      classGrant({
        grantId: 'grant-1',
        dataClass: 'https://w3id.org/jeswr/sectors/finance#Transaction',
        targets: [{ url: 'https://alice.pod.example/finance/', kind: 'container' }],
      }),
      classGrant({
        grantId: 'grant-2',
        dataClass: 'https://w3id.org/jeswr/sectors/health#Record',
        targets: [{ url: 'https://alice.pod.example/health/', kind: 'container' }],
      }),
    ]);
    await loadWorker();

    // Replicate ONE resource of EACH class → two cached byte entries + two metadata rows.
    await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    await sendFetch(
      { url: 'https://alice.pod.example/health/record.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(cacheStore.size).toBe(2);
    expect(idbMeta.size).toBe(2);

    // Revoke ONLY the finance grant.
    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rv',
        grantId: 'grant-1',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(rev.ok).toBe(true);

    // ZERO bytes of the finance class remain; the health slice is untouched.
    expect(idbMeta.size).toBe(1);
    expect([...idbMeta.values()][0]?.resourceUrl).toBe(
      'https://alice.pod.example/health/record.ttl',
    );
    expect(cacheStore.size).toBe(1);
  });

  it('RETAINS overlapping cached bytes when a surviving READ grant still covers them (residual b)', async () => {
    await seedSession();
    // Two READ grants for the same origin BOTH covering finance/ (overlap).
    storage.set('solid:class-grants', [
      classGrant({ grantId: 'read-a', modes: ['read'] }),
      classGrant({ grantId: 'read-b', modes: ['read'] }),
    ]);
    await loadWorker();

    await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(idbMeta.size).toBe(1);

    // Revoke ONE read grant; the other READ grant survives and still authorises the bytes → KEPT.
    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rv',
        grantId: 'read-a',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(rev.ok).toBe(true);
    expect(idbMeta.size).toBe(1); // retained — the surviving read grant still covers it
    expect(cacheStore.size).toBe(1);
  });

  it('PURGES cached read bytes even when an overlapping WRITE-only grant survives (read ≠ write, residual b)', async () => {
    await seedSession();
    // A READ grant (revoked) + a WRITE-only grant (survivor), both covering finance/.
    storage.set('solid:class-grants', [
      classGrant({ grantId: 'read-grant', modes: ['read'] }),
      classGrant({ grantId: 'write-grant', modes: ['write'] }),
    ]);
    await loadWorker();

    // Read caches the finance bytes (authorised by the read grant).
    await sendFetch(
      { url: 'https://alice.pod.example/finance/statement.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(idbMeta.size).toBe(1);

    // Revoke the READ grant. The write-only survivor does NOT authorise READING these bytes, so
    // they MUST be purged (a write grant does not imply read in this codebase).
    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rv',
        grantId: 'read-grant',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(rev.ok).toBe(true);
    expect(idbMeta.size).toBe(0); // purged — the surviving write-only grant cannot retain read bytes
    expect(cacheStore.size).toBe(0);
  });

  it('a PURGE FAILURE on revoke still denies access (fail-closed: removal precedes purge, residual b)', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    // A cache whose delete THROWS (purge cannot complete), but put/match still work so a read caches.
    (globalThis as unknown as { caches: unknown }).caches = {
      open: async () => ({
        match: async (request: Request) => {
          const e = cacheStore.get(request.url);
          return e ? new Response(e.body, { status: e.status, headers: e.headers }) : undefined;
        },
        put: async (request: Request, response: Response) => {
          cacheStore.set(request.url, {
            body: await response.text(),
            status: response.status,
            headers: Object.fromEntries(response.headers.entries()),
          });
        },
        delete: async () => {
          throw new Error('cache delete unavailable');
        },
        keys: async () => [...cacheStore.keys()].map((url) => new Request(url)),
      }),
    };
    await loadWorker();

    const before = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(before.status).toBe(200);

    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rv',
        grantId: 'grant-1',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    // The grant was removed (the authoritative deny) EVEN THOUGH the byte purge could not complete.
    expect(rev.ok).toBe(true);

    // Access is denied on the very next request — never left live because cleanup failed.
    const after = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(after.status).toBe(403);
  });

  it("a page CANNOT revoke another origin's grant", async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ origin: 'https://appx.example' })]);
    await loadWorker();

    const evil = { origin: 'https://evil.example', url: 'https://evil.example/x' };
    const rev = await send(
      {
        type: 'SOLID_REVOKE_GRANT',
        requestId: 'rev1',
        grantId: 'grant-1',
        stampedOrigin: evil.origin,
      },
      evil,
    );
    expect(rev.ok).toBe(false);
    expect((profileDb.state.records[0]!.classGrants as unknown[]).length).toBe(1);
  });

  it('CONCURRENT save + revoke do not resurrect the revoked grant (serialised store)', async () => {
    const { saveClassGrant, revokeClassGrant, loadClassGrants } = await import(
      '../src/background/session-store'
    );
    storage.set('solid:class-grants', [classGrant({ grantId: 'existing' })]);
    // Fire a save (of a NEW grant) and a revoke (of the existing grant) concurrently. Without
    // serialisation a stale save could write back an array that resurrects 'existing'.
    await Promise.all([
      saveClassGrant(classGrant({ grantId: 'added' })),
      revokeClassGrant('existing', 'https://appx.example'),
    ]);
    const ids = (await loadClassGrants()).map((g) => g.grantId).sort();
    expect(ids).toEqual(['added']); // 'existing' stayed revoked; 'added' landed (no lost update).
  });

  it('CONCURRENT save + clear (logout) is serialised — clear wins, no grant survives', async () => {
    const { saveClassGrant, clearClassGrants, loadClassGrants } = await import(
      '../src/background/session-store'
    );
    // save enqueues first, clear (logout) second → serialised: clear runs after → empty. Without
    // the mutex, a stale save could persist a grant AFTER the logout clear.
    await Promise.all([saveClassGrant(classGrant({ grantId: 'x' })), clearClassGrants()]);
    expect(await loadClassGrants()).toEqual([]);
  });

  it('resolveClass: a class-only origin may resolve ONLY a class it holds a grant for', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]); // finance grant only
    await loadWorker();
    fetchImpl = async (url) => {
      if (url.includes('/profile/card'))
        return new Response(
          `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
           <${WEBID}> solid:publicTypeIndex <https://alice.pod.example/settings/pub.ttl> .`,
          { status: 200 },
        );
      if (url.includes('/settings/pub.ttl'))
        return new Response(
          `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
           <#h> a solid:TypeRegistration ;
             solid:forClass <https://w3id.org/jeswr/sectors/health#Record> ;
             solid:instanceContainer <https://alice.pod.example/health/> .`,
          { status: 200 },
        );
      return new Response('ok', { status: 200 });
    };

    // Its OWN class (finance) → allowed (resolves, even if empty).
    const ownClass = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'rc1',
        classIRI: 'https://w3id.org/jeswr/sectors/finance#Transaction',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(ownClass.error).toBeUndefined();

    // An UNRELATED class (health) it holds no grant for → DENY (no private-structure leak).
    const otherClass = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'rc2',
        classIRI: 'https://w3id.org/jeswr/sectors/health#Record',
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(otherClass.error).toBe('No access grant for this data class');
    expect(otherClass.targets).toBeUndefined();
  });

  it('resolveClass reads public indexes on the issuer without credentials and drops issuer targets', async () => {
    await seedSession(); // issuer = https://idp.example/
    storage.set('solid:granted-origins', ['https://pm.example']);
    await loadWorker();
    fetchImpl = async (url) => {
      if (url.includes('/profile/card'))
        return new Response(
          `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
           <${WEBID}> solid:publicTypeIndex <https://idp.example/typeindex.ttl> .`,
          { status: 200 },
        );
      return new Response(
        `<#fin> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
          <http://www.w3.org/ns/solid/terms#instanceContainer> <https://idp.example/private/> .`,
      );
    };

    const pm = { origin: 'https://pm.example', url: 'https://pm.example/app' };
    const res = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'rc4',
        classIRI: 'https://w3id.org/jeswr/sectors/finance#Transaction',
        stampedOrigin: pm.origin,
      },
      pm,
    );
    expect(res.targets).toEqual([]);
    expect(fetchCalls.map((call) => call.url)).toEqual([
      WEBID,
      'https://idp.example/typeindex.ttl',
    ]);
    for (const call of fetchCalls) {
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(false);
      expect(new Headers(call.init?.headers).has('DPoP')).toBe(false);
      expect(call.init?.credentials).toBe('omit');
    }
  });

  it('resolveClass FOLLOWS a same-origin type-index ref when the pod IS the issuer (CSS single-origin)', async () => {
    // CSS default: WebID + IdP on ONE origin. The issuer exclusion must NOT drop this origin,
    // or class resolution breaks entirely on the most common Solid topology.
    await seedSession({ issuer: 'https://alice.pod.example/' }); // issuer === WebID origin
    storage.set('solid:granted-origins', ['https://pm.example']);
    await loadWorker();
    fetchImpl = async (url) => {
      if (url.includes('/profile/card'))
        return new Response(
          `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
           <${WEBID}> solid:publicTypeIndex <https://alice.pod.example/settings/pub.ttl> .`,
          { status: 200 },
        );
      if (url.includes('/settings/pub.ttl'))
        return new Response(
          `@prefix solid: <http://www.w3.org/ns/solid/terms#> .
           <#fin> a solid:TypeRegistration ;
             solid:forClass <https://w3id.org/jeswr/sectors/finance#Transaction> ;
             solid:instanceContainer <https://alice.pod.example/finance/> .`,
          { status: 200 },
        );
      return new Response('', { status: 404 });
    };

    const pm = { origin: 'https://pm.example', url: 'https://pm.example/app' };
    const res = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'rc5',
        classIRI: 'https://w3id.org/jeswr/sectors/finance#Transaction',
        stampedOrigin: pm.origin,
      },
      pm,
    );
    // The pod-origin ref (== issuer origin here) WAS followed → the target resolved.
    expect(res.targets).toEqual([{ url: 'https://alice.pod.example/finance/', kind: 'container' }]);
  });

  it('resolveClass: a FULL-grant origin may resolve any class', async () => {
    await seedSession();
    storage.set('solid:granted-origins', ['https://pm.example']);
    await loadWorker();
    fetchImpl = async () => new Response('', { status: 404 }); // resolution degrades to []

    const pm = { origin: 'https://pm.example', url: 'https://pm.example/app' };
    const res = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'rc3',
        classIRI: 'https://w3id.org/jeswr/sectors/health#Record',
        stampedOrigin: pm.origin,
      },
      pm,
    );
    expect(res.error).toBeUndefined();
    expect(res.targets).toEqual([]);
  });

  it("listGrants returns ONLY this origin's live grants", async () => {
    await seedSession();
    storage.set('solid:class-grants', [
      classGrant({ grantId: 'mine', origin: 'https://appx.example' }),
      classGrant({ grantId: 'other', origin: 'https://appy.example' }),
    ]);
    await loadWorker();

    const res = await send(
      { type: 'SOLID_LIST_GRANTS', requestId: 'lg1', stampedOrigin: APPX.origin },
      APPX,
    );
    const grants = res.grants as Array<{ grantId: string }>;
    expect(grants.map((g) => g.grantId)).toEqual(['mine']);
  });
  it.each([
    'expiry',
    'relogin',
    'rebind',
    'logout',
  ] as const)('listGrants withholds private targets when %s occurs during session lookup', async (change) => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    const { ProfileStore: WorkerStore } = await import('../src/background/core/profile-store');
    const session = WorkerStore.prototype.session;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const lookup = vi
      .spyOn(WorkerStore.prototype, 'session')
      .mockImplementationOnce(async function (this: ProfileStore, id) {
        const result = await session.call(this, id);
        entered();
        await held;
        return result;
      });
    try {
      const pending = send(
        { type: 'SOLID_LIST_GRANTS', requestId: 'held-list', stampedOrigin: APPX.origin },
        APPX,
      );
      await started;
      if (change === 'logout') await send({ type: 'SOLID_LOGOUT' }, EXT_SENDER);
      if (change === 'relogin') {
        const replacement = await profileCredentials('replacement');
        const replacementSession = { ...replacement.session, webId: WEBID };
        await new ProfileStore(profileDb, async () => {}).login(
          replacementSession,
          replacement.keyPair,
          { ...replacement.display, webId: WEBID },
        );
      }
      if (change === 'expiry' || change === 'rebind') {
        const parents = storage.get('solid:origin-grants') as OriginGrant[];
        storage.set('solid:origin-grants', [
          {
            ...parents[0],
            ...(change === 'expiry' ? { expiresAt: Date.now() - 1 } : { profileId: 'other' }),
          },
        ]);
      }
      release();
      const result = await pending;
      expect(result.grants).toEqual([]);
      expect(JSON.stringify(result)).not.toContain('/finance/');
    } finally {
      release();
      lookup.mockRestore();
    }
  });
});

describe('pim:Storage through the existing worker gate', () => {
  const root = 'https://alice.pod.example/alice/';
  const deep = `${root}photos/2026/november/photo.jpg`;
  const finance = 'https://w3id.org/jeswr/sectors/finance#Transaction';

  it.each([
    false,
    true,
  ])('pins storage from mixed consent and enforces its modes (write: %s)', async (write) => {
    await seedSession();
    await loadWorker();
    fetchImpl = async (url) =>
      new Response(
        url === WEBID
          ? `<${WEBID}> <http://www.w3.org/ns/pim/space#storage> <${root}> ;
          <http://www.w3.org/ns/solid/terms#publicTypeIndex> <https://alice.pod.example/index> .`
          : `<#fin> <http://www.w3.org/ns/solid/terms#forClass> <${finance}> ;
          <http://www.w3.org/ns/solid/terms#instanceContainer> <https://alice.pod.example/finance/> .`,
      );
    const request = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'storage',
        classes: [PIM_STORAGE_CLASS, finance],
        modes: write ? ['read', 'write'] : ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
        approvedTargets: { [PIM_STORAGE_CLASS]: ['forged'] }, // A page cannot include its own approval.
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
    expect(view.classes).toMatchObject([
      { dataClass: PIM_STORAGE_CLASS, targets: [{ url: root, kind: 'container' }] },
      {
        dataClass: finance,
        targets: [{ url: 'https://alice.pod.example/finance/', kind: 'container' }],
      },
    ]);
    expect(storage.get('solid:origin-grants')).toEqual([]);
    expect(
      fetchCalls.filter((call) => call.url === 'https://alice.pod.example/index'),
    ).toHaveLength(1);
    const approve = {
      type: 'SOLID_CONSENT_DECISION',
      consentId,
      profileId: '1',
      approvedTargets: await allTargets(consentId, [PIM_STORAGE_CLASS], '1'),
    };
    await send(approve, APPX);
    expect(storage.get('solid:origin-grants')).toEqual([]);
    await send(approve, EXT_SENDER);
    const result = await request;
    expect(result.ok).toBe(true);
    const grants = result.grants as ClassGrant[];
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      dataClass: PIM_STORAGE_CLASS,
      targets: [{ url: root, kind: 'container' }],
    });

    // Later profile discovery cannot widen the targets the person approved.
    fetchImpl = async (url) =>
      new Response(
        url === WEBID
          ? `<${WEBID}> <http://www.w3.org/ns/pim/space#storage> <https://alice.pod.example/> .`
          : 'pod bytes',
      );
    expect(
      (
        await send(
          {
            type: 'SOLID_RESOLVE_CLASS',
            requestId: 'resolve',
            classIRI: PIM_STORAGE_CLASS,
            stampedOrigin: APPX.origin,
          },
          APPX,
        )
      ).targets,
    ).toEqual([{ url: 'https://alice.pod.example/', kind: 'container' }]);
    fetchCalls.length = 0;
    expect((await sendFetch({ url: deep, stampedOrigin: APPX.origin }, APPX)).status).toBe(200);
    expect(new Headers(fetchCalls[0].init?.headers).get('Authorization')).toBe(
      'DPoP access-token-xyz',
    );
    fetchCalls.length = 0;
    expect(
      (
        await sendFetch(
          { url: deep, method: 'PUT', body: 'new bytes', stampedOrigin: APPX.origin },
          APPX,
        )
      ).status,
    ).toBe(write ? 200 : 403);
    expect(fetchCalls).toHaveLength(write ? 1 : 0);
    for (const url of [
      'https://alice.pod.example/alice-sibling/file',
      'https://alice.pod.example/alice/../outside',
      'https://alice.pod.example/finance/file',
      'https://other.example/alice/photos/file',
    ]) {
      fetchCalls.length = 0;
      expect((await sendFetch({ url, stampedOrigin: APPX.origin }, APPX)).status).toBe(403);
      expect(fetchCalls).toHaveLength(0);
    }

    // An existing storage grant is never a remembered approval for a fresh request.
    const repeated = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'storage-again',
        classes: [PIM_STORAGE_CLASS],
        modes: ['read', 'write'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(2));
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId: new URL(createdWindows[1]).searchParams.get('consentId'),
        approvedTargets: {},
      },
      EXT_SENDER,
    );
    expect(await repeated).toMatchObject({ ok: false, grants: [] });
  });

  it.each([
    'revoke',
    'expiry',
  ])('denies the next read and purges the storage replica on %s', async (action) => {
    await seedSession();
    storage.set('solid:class-grants', [
      classGrant({
        dataClass: PIM_STORAGE_CLASS,
        targets: [{ url: root, kind: 'container' }],
      }),
    ]);
    await loadWorker();
    expect((await sendFetch({ url: deep, stampedOrigin: APPX.origin }, APPX)).status).toBe(200);
    expect(cacheStore.size).toBe(1);
    if (action === 'revoke') {
      expect(
        await send(
          {
            type: 'SOLID_REVOKE_GRANT',
            requestId: 'revoke-storage',
            grantId: 'grant-1',
            stampedOrigin: APPX.origin,
          },
          APPX,
        ),
      ).toMatchObject({ ok: true });
    } else {
      const parent = (storage.get('solid:origin-grants') as OriginGrant[])[0];
      storage.set('solid:origin-grants', [{ ...parent, expiresAt: Date.now() - 1 }]);
    }
    fetchCalls.length = 0;
    expect((await sendFetch({ url: deep, stampedOrigin: APPX.origin }, APPX)).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
    if (action === 'expiry') alarmListener({ name: 'solid-origin-expiry' });
    await vi.waitFor(() => expect(cacheStore.size).toBe(0));
  });
});

describe('Phase-2 requestAccess → consent → grant (wired)', () => {
  it('pins SAI-only targets without resolver metadata in storage or page replies, and never widens them', async () => {
    await seedSession();
    await loadWorker();
    const pod = 'https://alice.pod.example';
    const dataClass = 'http://www.w3.org/2006/vcard/ns#Individual';
    const interop = 'http://www.w3.org/ns/solid/interop#';
    const registration = `${pod}/data/contacts/`;
    const docs: Record<string, string> = {
      [`${pod}/profile/card`]: `<${WEBID}> <${interop}hasRegistrySet> <${pod}/registries> .`,
      [`${pod}/registries`]: `<> <${interop}hasDataRegistry> <${pod}/data/> .`,
      [`${pod}/data/`]: `<> <${interop}hasDataRegistration> <${registration}> .`,
      [registration]: `<> <${interop}registeredShapeTree> <https://shapes.activitypods.org/shapetrees/as/Profile> .`,
    };
    fetchImpl = async (url) =>
      new Response(docs[url.split('#')[0]] ?? '', {
        status: docs[url.split('#')[0]] === undefined ? 404 : 200,
      });
    const requested = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'sai-consent',
        classes: [dataClass],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: await allTargets(consentId, [dataClass], '1'),
      },
      EXT_SENDER,
    );
    const granted = await requested;
    expect(granted.ok).toBe(true);
    const pinned = [{ url: registration, kind: 'container' }];
    const grants = granted.grants as ClassGrant[];
    expect(grants[0].targets).toEqual(pinned);
    const stored = storage.get('solid:origin-grants') as OriginGrant[];
    expect(stored[0].scope.classes?.[0].targets).toEqual(pinned);
    for (const call of fetchCalls) {
      expect(call.init?.credentials).toBe('omit');
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(
        !call.url.includes('/profile/card'),
      );
    }

    // A new registration can be discovered later, but the original grant stays pinned.
    const later = `${pod}/data/later/`;
    docs[`${pod}/data/`] += `<> <${interop}hasDataRegistration> <${later}> .`;
    docs[later] = docs[registration];
    const resolved = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'sai-resolve',
        classIRI: dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(resolved).toEqual({
      requestId: 'sai-resolve',
      shape: null,
      targets: [...pinned, { url: later, kind: 'container' }],
    });
    expect(
      (storage.get('solid:origin-grants') as OriginGrant[])[0].scope.classes?.[0].targets,
    ).toEqual(pinned);
    expect(
      (await sendFetch({ url: `${later}private.ttl`, stampedOrigin: APPX.origin }, APPX)).status,
    ).toBe(403);
  });

  const PROFILE = `
    @prefix solid: <http://www.w3.org/ns/solid/terms#> .
    <${WEBID}> solid:publicTypeIndex <https://alice.pod.example/settings/pub.ttl> .`;
  const INDEX = `
    @prefix solid: <http://www.w3.org/ns/solid/terms#> .
    <#fin> a solid:TypeRegistration ;
      solid:forClass <https://w3id.org/jeswr/sectors/finance#Transaction> ;
      solid:instanceContainer <https://alice.pod.example/finance/> .`;

  function routeFetch(url: string): Promise<Response> {
    if (url.includes('/profile/card'))
      return Promise.resolve(new Response(PROFILE, { status: 200 }));
    if (url.includes('/settings/pub.ttl'))
      return Promise.resolve(new Response(INDEX, { status: 200 }));
    return Promise.resolve(new Response('ok', { status: 200 }));
  }

  function requestAccess(sender = APPX) {
    return send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'consent-race',
        classes: [classGrant().dataClass],
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: sender.origin,
        userActivated: true,
      },
      sender,
    );
  }

  async function approveConsent(index: number) {
    return send(
      {
        type: 'SOLID_CONSENT_DECISION',
        consentId: new URL(createdWindows[index]).searchParams.get('consentId'),
        profileId: '1',
        approvedTargets: await allTargets(
          new URL(createdWindows[index]).searchParams.get('consentId'),
          [classGrant().dataClass],
          '1',
        ),
      },
      EXT_SENDER,
    );
  }

  it('refuses an approval when the session expires while the consent window is open', async () => {
    const expiresAt = Date.now() + 60_000;
    await seedSession({ expiresAt });
    await loadWorker();
    fetchImpl = routeFetch;
    const pending = requestAccess();
    await firstWindow;
    const now = vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const approval = await approveConsent(0);
      const result = await pending;
      expect(approval).toHaveProperty('error');
      expect(result).toHaveProperty('error');
      expect(result.webId).toBeUndefined();
      expect(storage.get('solid:origin-grants')).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });

  it.each(
    ['SOLID_DISCONNECT', 'SOLID_ORIGIN_GRANT_REVOKE'].flatMap((type) =>
      [false, true].map((bound) => ({ type, bound })),
    ),
  )('$type expires every open consent, including without a binding ($bound)', async ({
    type,
    bound,
  }) => {
    await seedSession();
    if (bound) storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    fetchImpl = routeFetch;
    const other = { origin: 'https://other.example', url: 'https://other.example/app' };
    const requests = [requestAccess(), requestAccess(), requestAccess(other)];
    try {
      await vi.waitFor(() => expect(createdWindows).toHaveLength(3));
      expect(
        (
          await send(
            { type, stampedOrigin: APPX.origin, origin: APPX.origin },
            type === 'SOLID_DISCONNECT' ? APPX : EXT_SENDER,
          )
        ).ok,
      ).toBe(bound);
      for (const url of createdWindows) {
        const consentId = new URL(url).searchParams.get('consentId');
        const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
        if (view?.origin === other.origin) {
          await send(
            { type: 'SOLID_CONSENT_DECISION', consentId, approvedTargets: {} },
            EXT_SENDER,
          );
          continue;
        }
        expect(view).toBeNull();
        const result = await send(
          {
            type: 'SOLID_CONSENT_DECISION',
            consentId,
            profileId: '1',
            approvedTargets: await allTargets(consentId, [classGrant().dataClass], '1'),
          },
          EXT_SENDER,
        );
        expect(result.error).toContain('expired');
      }
      expect((await Promise.all(requests)).every((result) => result.ok === false)).toBe(true);
      expect(storage.get('solid:origin-grants')).toEqual([]);
      // Revocation fences old requests, while a newly opened consent can still grant access.
      const fresh = requestAccess();
      requests.push(fresh);
      await vi.waitFor(() => expect(createdWindows).toHaveLength(4));
      expect((await approveConsent(3)).ok).toBe(true);
      expect((await fresh).ok).toBe(true);
    } finally {
      for (const url of createdWindows)
        await send(
          {
            type: 'SOLID_CONSENT_DECISION',
            consentId: new URL(url).searchParams.get('consentId'),
            approvedTargets: {},
          },
          EXT_SENDER,
        );
      await Promise.all(requests);
    }
  });

  it('checks the revocation generation inside the serialized consent grant update', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    fetchImpl = routeFetch;
    const pending = requestAccess();
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const { OriginGrantStore } = await import('../src/background/core/origin-grant');
    const update = OriginGrantStore.prototype.update;
    const read = chrome.storage.local.get;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reading = false;
    const storageRead = vi.spyOn(chrome.storage.local, 'get');
    const queued = vi.spyOn(OriginGrantStore.prototype, 'update').mockImplementationOnce(function (
      this: InstanceType<typeof OriginGrantStore>,
      change,
    ) {
      // Suspend after approval entered the store's writer queue, before its change callback.
      storageRead.mockImplementationOnce(async (key) => {
        const snapshot = await read(key);
        reading = true;
        await held;
        return snapshot;
      });
      return update.call(this, change);
    });
    try {
      const approval = approveConsent(0);
      await vi.waitFor(() => expect(reading).toBe(true));
      const revoke = send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
      release();
      const [decision, request, revocation] = await Promise.all([approval, pending, revoke]);
      expect(decision.error).toContain('expired');
      expect(request.error).toContain('expired');
      expect(revocation.ok).toBe(true);
      expect(storage.get('solid:origin-grants')).toEqual([]);
    } finally {
      release();
      queued.mockRestore();
      storageRead.mockRestore();
    }
  });

  it('serializes a delayed registration snapshot with another origin consent reconciliation', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    fetchImpl = routeFetch;
    const other = { origin: 'https://other.example', url: 'https://other.example/app' };
    const { OriginGrantStore } = await import('../src/background/core/origin-grant');
    const list = OriginGrantStore.prototype.list;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let captured = false;
    const snapshot = vi
      .spyOn(OriginGrantStore.prototype, 'list')
      .mockImplementation(async function (this: InstanceType<typeof OriginGrantStore>) {
        const grants = await list.call(this);
        if (!captured && grants.length === 0) {
          captured = true;
          await held;
        }
        return grants;
      });
    try {
      const revoke = send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
      await vi.waitFor(() => expect(captured).toBe(true));
      const pending = requestAccess(other);
      await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
      const approval = approveConsent(0);
      await vi.waitFor(() =>
        expect(storage.get('solid:origin-grants')).toMatchObject([{ origin: other.origin }]),
      );
      // Let the fresh consent's registration work enter the queue before resuming the old read.
      await new Promise((resolve) => setTimeout(resolve, 0));
      release();
      const results = await Promise.all([approval, pending, revoke]);
      expect(results.every((result) => result.ok)).toBe(true);
      expect([...registrations.keys()]).toEqual([
        `solid-origin-${encodeURIComponent(other.origin)}`,
      ]);
      const grants = storage.get('solid:origin-grants') as OriginGrant[];
      expect(chrome.alarms.create).toHaveBeenLastCalledWith('solid-origin-expiry', {
        when: grants[0].expiresAt,
      });
    } finally {
      release();
      snapshot.mockRestore();
    }
  });

  it('drops a disconnect notification held in tabs.get after fresh consent publishes the WebID', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant()]);
    await loadWorker();
    fetchImpl = routeFetch;
    const tab = { id: 1, url: APPX.url };
    chrome.tabs.query = vi.fn().mockResolvedValue([tab]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    chrome.tabs.get = vi
      .fn()
      .mockResolvedValue(tab)
      .mockImplementationOnce(async () => {
        await held;
        return tab;
      });
    chrome.tabs.sendMessage = vi.fn().mockResolvedValue(undefined);
    const trusted = vi.spyOn(chrome.runtime, 'sendMessage');
    try {
      const revoke = send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
      await vi.waitFor(() => expect(chrome.tabs.get).toHaveBeenCalledOnce());
      const pending = requestAccess();
      await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
      expect((await approveConsent(0)).ok).toBe(true);
      expect((await pending).ok).toBe(true);
      expect(chrome.tabs.sendMessage).toHaveBeenCalledOnce();
      expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(
        1,
        { type: 'SOLID_STATE_CHANGED', origin: APPX.origin, webId: WEBID },
        { frameId: 0 },
      );
      const latestTrusted = [...trusted.mock.calls];
      release();
      expect((await revoke).ok).toBe(true);
      expect(chrome.tabs.sendMessage).toHaveBeenCalledOnce();
      expect(trusted.mock.calls).toEqual(latestTrusted);
    } finally {
      release();
      trusted.mockRestore();
    }
  });

  it.each([
    'logout',
    'relogin',
    'expiry',
    'revoke',
  ] as const)('requestAccess stops discovery held across %s before using stale credentials', async (change) => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async (url) => {
      if (url === WEBID) await held;
      return routeFetch(url);
    };
    let settled = false;
    const pending = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'stale-discovery',
        classes: [classGrant().dataClass],
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    ).then((result) => {
      settled = true;
      return result;
    });
    await vi.waitFor(() => expect(fetchCalls.some((call) => call.url === WEBID)).toBe(true));
    if (change === 'logout') await send({ type: 'SOLID_LOGOUT' }, EXT_SENDER);
    if (change === 'relogin') {
      const replacement = await profileCredentials('replacement');
      const session = { ...replacement.session, webId: WEBID };
      await new ProfileStore(profileDb, async () => {}).login(session, replacement.keyPair, {
        ...replacement.display,
        webId: WEBID,
      });
    }
    if (change === 'expiry') {
      const parents = storage.get('solid:origin-grants') as OriginGrant[];
      storage.set('solid:origin-grants', [{ ...parents[0], expiresAt: Date.now() - 1 }]);
    }
    if (change === 'revoke')
      await send({ type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: APPX.origin }, EXT_SENDER);
    if (change === 'logout' || change === 'revoke')
      expect(fetchCalls.find((call) => call.url === WEBID)?.init?.signal?.aborted).toBe(true);
    release();
    await vi.waitFor(() => expect(settled || createdWindows.length > 0).toBe(true));
    // Settle the vulnerable implementation too, so its failure leaves no consent timer.
    if (createdWindows.length)
      await send(
        {
          type: 'SOLID_CONSENT_DECISION',
          approvedTargets: {},
          consentId: new URL(createdWindows[0]).searchParams.get('consentId'),
        },
        EXT_SENDER,
      );
    await pending;
    expect(fetchCalls.filter((call) => call.url.includes('/settings/'))).toEqual([]);
    expect(createdWindows).toEqual([]);
  });

  it('resolves the class, opens consent, mints a PINNED grant on approve, and enforces it', async () => {
    await seedSession();
    await loadWorker();
    fetchImpl = (url) => routeFetch(url);

    // Fire requestAccess (do not await yet — it awaits the consent decision).
    const reqPromise = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'ra1',
        classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
        modes: ['read'],
        purpose: 'https://w3id.org/dpv#ServiceProvision',
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );

    // Wait for the consent window to open, then read the consentId from its URL.
    for (let i = 0; i < 50 && createdWindows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(createdWindows.length).toBe(1);
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    expect(consentId).toBeTruthy();

    // The consent window fetches the pending record to render it.
    const view = (await send(
      { type: 'SOLID_GET_PENDING_CONSENT', consentId },
      EXT_SENDER,
    )) as unknown as { classes: Array<{ targets: unknown[] }> } | null;
    expect(view?.classes[0].targets).toHaveLength(1);

    // Approve the finance class.
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: await allTargets(
          consentId,
          ['https://w3id.org/jeswr/sectors/finance#Transaction'],
          '1',
        ),
      },
      EXT_SENDER,
    );

    const res = await reqPromise;
    expect(res.ok).toBe(true);
    const grants = res.grants as Array<{ targets: Array<{ url: string; kind: string }> }>;
    expect(grants).toHaveLength(1);
    expect(grants[0].targets).toEqual([
      { url: 'https://alice.pod.example/finance/', kind: 'container' },
    ]);

    // The minted grant now ENFORCES: appx can read finance, not health.
    const ok = await sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(ok.status).toBe(200);
    const denied = await sendFetch(
      { url: 'https://alice.pod.example/health/x.ttl', stampedOrigin: APPX.origin },
      APPX,
    );
    expect(denied.status).toBe(403);
  });

  async function openTwoTargetConsent() {
    const finance = 'https://w3id.org/jeswr/sectors/finance#Transaction';
    const index = `${INDEX}
      <#archive> a solid:TypeRegistration ;
        solid:forClass <${finance}> ;
        solid:instanceContainer <https://alice.pod.example/archive/> .`;
    fetchImpl = (url) =>
      url.includes('/settings/pub.ttl')
        ? Promise.resolve(new Response(index, { status: 200 }))
        : routeFetch(url);
    const request = requestAccess();
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    const view = (await send(
      { type: 'SOLID_GET_PENDING_CONSENT', consentId },
      EXT_SENDER,
    )) as unknown as {
      classes: Array<{ targets: Array<{ id: string; url: string; source: string }> }>;
    };
    const targets = view.classes[0].targets;
    expect(targets.map((t) => t.url)).toEqual([
      'https://alice.pod.example/finance/',
      'https://alice.pod.example/archive/',
    ]);
    expect(targets.every((t) => t.source === 'type-index')).toBe(true);
    expect(new Set(targets.map((t) => t.id)).size).toBe(2);
    return { finance, request, consentId, targets };
  }

  it('pins only the targets the person selected', async () => {
    await seedSession();
    await loadWorker();
    const { finance, request, consentId, targets } = await openTwoTargetConsent();
    const decision = await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: { [finance]: [targets[1].id] },
      },
      EXT_SENDER,
    );
    expect(decision.error).toBeUndefined();
    const res = await request;
    expect(res.ok).toBe(true);
    expect((res.grants as Array<{ targets: unknown }>)[0].targets).toEqual([
      { url: 'https://alice.pod.example/archive/', kind: 'container' },
    ]);
    expect(
      (storage.get('solid:origin-grants') as OriginGrant[])[0].scope.classes?.[0].targets,
    ).toEqual([{ url: 'https://alice.pod.example/archive/', kind: 'container' }]);
    expect(
      (
        await sendFetch(
          { url: 'https://alice.pod.example/archive/a.ttl', stampedOrigin: APPX.origin },
          APPX,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await sendFetch(
          { url: 'https://alice.pod.example/finance/a.ttl', stampedOrigin: APPX.origin },
          APPX,
        )
      ).status,
    ).toBe(403);
  });

  it.each([
    ['a forged id', (ids: string[]) => [...ids, 'forged']],
    ['an id from another snapshot', (_ids: string[]) => [crypto.randomUUID()]],
    ['a non-string id', (ids: string[]) => [ids[0], 7]],
  ])('fails the whole decision closed for %s and mints no grant', async (_name, pick) => {
    await seedSession();
    await loadWorker();
    const { finance, request, consentId, targets } = await openTwoTargetConsent();
    const decision = await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: { [finance]: pick(targets.map((t) => t.id)) },
      },
      EXT_SENDER,
    );
    expect(decision.error).toBe('This consent decision did not match the request.');
    expect(await request).toMatchObject({ ok: false });
    expect(
      ((storage.get('solid:origin-grants') as OriginGrant[] | undefined) ?? []).flatMap(
        (grant) => grant.scope.classes ?? [],
      ),
    ).toEqual([]);
    // The request is settled; replaying a valid decision cannot revive it.
    expect(
      (
        await send(
          {
            type: 'SOLID_CONSENT_DECISION',
            profileId: '1',
            consentId,
            approvedTargets: { [finance]: [targets[0].id] },
          },
          EXT_SENDER,
        )
      ).error,
    ).toContain('expired');
  });

  it.each([
    { type: 'privateTypeIndex', indexOrigin: 'https://separate.pod.example' },
    { type: 'publicTypeIndex', indexOrigin: 'https://alice.pod.example' },
    { type: 'publicTypeIndex', indexOrigin: 'https://separate.pod.example' },
    { type: 'publicTypeIndex', indexOrigin: 'http://localhost:3000' },
  ])('discovers $type on $indexOrigin after real split-host pod-only consent', async ({
    type,
    indexOrigin,
  }) => {
    await seedSession();
    await loadWorker();
    const pod = 'https://separate.pod.example';
    await new ProfileStore(profileDb, async () => {}).capabilities('1', (record) => {
      record.podOrigins = [pod];
    });
    const index = `${indexOrigin}/settings/${type}.ttl`;
    const target = `${pod}/finance/`;
    const outOfScopeIndex = 'https://alice.pod.example/settings/private.ttl';
    let probeScope = false;
    fetchImpl = async (url) =>
      new Response(
        url === WEBID
          ? `<${WEBID}> <http://www.w3.org/ns/solid/terms#${type}> <${index}> .
            ${probeScope ? `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${outOfScopeIndex}> .` : ''}`
          : `<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
          <http://www.w3.org/ns/solid/terms#instanceContainer>
          <${target}> ${probeScope ? ', <https://alice.pod.example/private/>' : ''} .`,
      );
    const pending = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'split-consent',
        classes: [classGrant().dataClass],
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId: new URL(createdWindows[0]).searchParams.get('consentId'),
        approvedTargets: await allTargets(
          new URL(createdWindows[0]).searchParams.get('consentId'),
          [classGrant().dataClass],
          '1',
        ),
      },
      EXT_SENDER,
    );
    expect((await pending).ok).toBe(true);
    const parents = storage.get('solid:origin-grants') as OriginGrant[];
    expect(parents[0].scope.pods).toEqual([pod]);
    const consentWebId = fetchCalls.find((call) => call.url === WEBID);
    expect(new Headers(consentWebId?.init?.headers).has('Authorization')).toBe(false);
    expect(new Headers(consentWebId?.init?.headers).has('DPoP')).toBe(false);
    expect(consentWebId?.init?.credentials).toBe('omit');
    const consentIndex = fetchCalls.find((call) => call.url === index);
    const authenticated = type === 'privateTypeIndex';
    probeScope = true;
    fetchCalls.length = 0;
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'split-resolve',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([{ url: target, kind: 'container' }]);
    expect(fetchCalls.map((call) => call.url)).toEqual([WEBID, index, target]);
    const headers = new Headers(fetchCalls[0].init?.headers);
    expect(headers.has('Authorization')).toBe(false);
    expect(headers.has('DPoP')).toBe(false);
    expect(fetchCalls[0].init?.credentials).toBe('omit');
    expect(new Headers(fetchCalls[1].init?.headers).has('Authorization')).toBe(authenticated);
    expect(new Headers(fetchCalls[1].init?.headers).has('DPoP')).toBe(authenticated);
    expect(fetchCalls[1].init?.credentials).toBe('omit');
    expect(fetchCalls[1].init?.redirect).toBe('manual');
    expect(new Headers(consentIndex?.init?.headers).has('Authorization')).toBe(authenticated);
    expect(new Headers(consentIndex?.init?.headers).has('DPoP')).toBe(authenticated);
    expect(consentIndex?.init?.credentials).toBe('omit');
    expect(consentIndex?.init?.redirect).toBe('manual');
  });

  it.each([
    'switch',
    'remove',
    'signout',
    'relogin',
  ] as const)('binds delayed consent to its original profile through %s', async (action) => {
    await seedSession();
    await loadWorker();
    const store = new ProfileStore(profileDb, async () => {});
    const b = await profileCredentials('bob');
    await store.login(b.session, b.keyPair, { ...b.display, photoUrl: null });
    fetchImpl = (url) => routeFetch(url);
    const request = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'delayed',
        classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    for (let i = 0; i < 50 && createdWindows.length === 0; i++)
      await new Promise((r) => setTimeout(r, 5));
    expect(createdWindows).toHaveLength(1);
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    if (action === 'switch')
      await send({ type: 'SOLID_PROFILE_SET_DEFAULT', profileId: '2' }, EXT_SENDER);
    if (action === 'remove')
      await send({ type: 'SOLID_PROFILE_REMOVE', profileId: '1' }, EXT_SENDER);
    if (action === 'signout') await send({ type: 'SOLID_LOGOUT' }, EXT_SENDER);
    if (action === 'relogin') {
      const a = await profileCredentials('alice');
      const session = { ...a.session, webId: profileDb.state.records[0].profile.webId };
      await store.login(session, a.keyPair, { ...a.display, webId: session.webId, photoUrl: null });
    }
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: await allTargets(
          consentId,
          ['https://w3id.org/jeswr/sectors/finance#Transaction'],
          '1',
        ),
      },
      EXT_SENDER,
    );
    const result = await request;
    expect((await store.get('2')).classGrants).toEqual([]);
    if (action === 'switch') {
      expect(result.ok).toBe(true);
      expect(storage.get('solid:origin-grants')).toMatchObject([
        { profileId: '1', scope: { classes: [{ origin: APPX.origin }] } },
      ]);
    } else {
      expect(result.error).toMatch(/session changed/);
      expect(profileDb.state.records.every((r) => r.classGrants.length === 0)).toBe(true);
    }
  });

  it.each([
    30_000, 120_000,
  ])('new Person consent preserves Finance effective expiry (%i ms)', async (childLifetime) => {
    const now = Date.now();
    const deadline = now + 60_000;
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ expiresAt: now + childLifetime })]);
    await loadWorker();
    await send(
      { type: 'SOLID_ORIGIN_GRANT_EXPIRY', origin: APPX.origin, expiresAt: deadline },
      EXT_SENDER,
    );
    const person = 'https://schema.org/Person';
    fetchImpl = async (url) =>
      new Response(
        url.includes('/profile/card')
          ? PROFILE
          : `
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      <#person> solid:forClass <${person}> ;
        solid:instanceContainer <https://alice.pod.example/people/> .`,
      );
    const pending = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'person',
        classes: [person],
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId: new URL(createdWindows[0]).searchParams.get('consentId'),
        approvedTargets: await allTargets(
          new URL(createdWindows[0]).searchParams.get('consentId'),
          [person],
          '1',
        ),
      },
      EXT_SENDER,
    );
    expect((await pending).ok).toBe(true);
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Math.min(deadline, now + childLifetime) + 1);
    try {
      expect(
        (
          await sendFetch(
            { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin },
            APPX,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await sendFetch(
            { url: 'https://alice.pod.example/people/x.ttl', stampedOrigin: APPX.origin },
            APPX,
          )
        ).status,
      ).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it('merges consent with the current parent after a concurrent class revoke', async () => {
    await seedSession();
    storage.set('solid:class-grants', [classGrant({ grantId: 'revoked' })]);
    await loadWorker();
    fetchImpl = routeFetch;
    const pending = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'consent-race',
        classes: [classGrant().dataClass],
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    const { OriginGrantStore } = await import('../src/background/core/origin-grant');
    const update = OriginGrantStore.prototype.update;
    // Commit the revoke after consent reads the parent, before its queued update runs.
    const queued = vi
      .spyOn(OriginGrantStore.prototype, 'update')
      .mockImplementationOnce(async function (this: InstanceType<typeof OriginGrantStore>, change) {
        expect(
          (
            await send(
              {
                type: 'SOLID_REVOKE_GRANT',
                grantId: 'revoked',
                stampedOrigin: APPX.origin,
              },
              APPX,
            )
          ).ok,
        ).toBe(true);
        return update.call(this, change);
      });
    try {
      await send(
        {
          type: 'SOLID_CONSENT_DECISION',
          profileId: '1',
          consentId,
          approvedTargets: await allTargets(consentId, [classGrant().dataClass], '1'),
        },
        EXT_SENDER,
      );
      expect((await pending).ok).toBe(true);
      const parents = storage.get('solid:origin-grants') as OriginGrant[];
      expect(parents[0].scope.classes).toHaveLength(1);
      expect(parents[0].scope.classes?.[0].grantId).not.toBe('revoked');
    } finally {
      queued.mockRestore();
    }
  });

  it('a DENY-all consent decision mints NO grant', async () => {
    await seedSession();
    await loadWorker();
    fetchImpl = (url) => routeFetch(url);

    const reqPromise = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'ra2',
        classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    for (let i = 0; i < 50 && createdWindows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    await send(
      { type: 'SOLID_CONSENT_DECISION', profileId: '1', consentId, approvedTargets: {} },
      EXT_SENDER,
    );

    const res = await reqPromise;
    expect(res.ok).toBe(false);
    expect(res.grants).toEqual([]);
    expect(profileDb.state.records[0]?.classGrants ?? []).toEqual([]);
  });

  it('a NON-extension sender cannot post a consent decision (fail-closed)', async () => {
    await seedSession();
    await loadWorker();
    fetchImpl = (url) => routeFetch(url);

    const reqPromise = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'ra3',
        classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
      },
      APPX,
    );
    for (let i = 0; i < 50 && createdWindows.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');

    // A WEB PAGE tries to self-approve — must be ignored (not the extension's own window).
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        profileId: '1',
        consentId,
        approvedTargets: await allTargets(
          consentId,
          ['https://w3id.org/jeswr/sectors/finance#Transaction'],
          '1',
        ),
      },
      APPX,
    );
    // The forged decision did not resolve the request; the grant store stays empty.
    await new Promise((r) => setTimeout(r, 20));
    expect(profileDb.state.records[0]?.classGrants ?? []).toEqual([]);
    void reqPromise;
  });

  it('REJECTS requestAccess with NO user gesture — opens NO consent window (residual c)', async () => {
    await seedSession();
    await loadWorker();
    fetchImpl = (url) => routeFetch(url);

    const res = await send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'rg1',
        classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        // userActivated omitted → false (an autonomous, non-gesture call).
      },
      APPX,
    );
    expect(res.error).toMatch(/user action/i);
    // No consent window was opened and no pod fetch was made.
    expect(createdWindows.length).toBe(0);
    expect(fetchCalls.length).toBe(0);
  });

  it('RATE-LIMITS rapid repeated requestAccess from ONE origin (residual c)', async () => {
    await seedSession();
    await loadWorker();
    fetchImpl = (url) => routeFetch(url);

    const base = {
      type: 'SOLID_REQUEST_ACCESS',
      classes: ['https://w3id.org/jeswr/sectors/finance#Transaction'],
      modes: ['read'],
      duration: 'P30D',
      stampedOrigin: APPX.origin,
      userActivated: true,
    } as const;

    // Fire the first 3 (the default per-origin/minute cap): each passes the throttle and opens a
    // consent window, then AWAITS its decision — so we do NOT await these promises.
    void send({ ...base, requestId: 'rl1' }, APPX);
    void send({ ...base, requestId: 'rl2' }, APPX);
    void send({ ...base, requestId: 'rl3' }, APPX);
    for (let i = 0; i < 100 && createdWindows.length < 3; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(createdWindows.length).toBe(3);

    // The 4th within the same window → RATE-LIMITED, resolves immediately, opens NO 4th window.
    const r4 = await send({ ...base, requestId: 'rl4' }, APPX);
    expect(r4.error).toMatch(/too many/i);
    expect(createdWindows.length).toBe(3);
  });
});

describe('EXT-05 explicit origin grant authority (adversarial)', () => {
  function parent(extra: Partial<OriginGrant> = {}): OriginGrant {
    return {
      origin: APPX.origin,
      profileId: '1',
      createdAt: Date.now(),
      scope: { pods: ['https://alice.pod.example'], classes: [classGrant()] },
      ...extra,
    };
  }
  function fetchFinance(extra: Record<string, unknown> = {}) {
    return sendFetch(
      { url: 'https://alice.pod.example/finance/x.ttl', stampedOrigin: APPX.origin, ...extra },
      APPX,
    );
  }
  async function boot(grants: OriginGrant[] = [parent()]) {
    await seedSession();
    storage.set('solid:origin-grants', grants);
    await loadWorker();
  }

  it('follows a gated slash redirect and caches only the final authorized URL', async () => {
    await boot();
    const original = 'https://alice.pod.example/finance/x.ttl';
    const final = `${original}/`;
    fetchImpl = async (url, init) =>
      init?.redirect === 'follow'
        ? redirectProbe(`${final}?view=1`)
        : url === original
          ? opaqueRedirect()
          : new Response('final bytes', {
              headers: { etag: 'final-etag', 'DPoP-Nonce': 'final-nonce' },
            });
    expect(await fetchFinance()).toMatchObject({
      body: 'final bytes',
      url: `${final}?view=1`,
      redirected: true,
    });
    expect(fetchCalls.map((c) => c.url)).toEqual([original, original, `${final}?view=1`]);
    expect(fetchCalls[1].init).toMatchObject({
      method: 'HEAD',
      credentials: 'omit',
      redirect: 'follow',
      headers: {},
    });
    expect([...idbMeta.values()].map((m) => m.resourceUrl)).toEqual([`${final}?view=1`]);
    expect(idbNonces.get('https://alice.pod.example')).toBe('final-nonce');

    // Scope no longer covers the final resource: neither the alias nor a direct warm
    // cache lookup may return the stored bytes.
    storage.set('solid:origin-grants', [
      parent({
        scope: {
          pods: ['https://alice.pod.example'],
          classes: [
            classGrant({
              targets: [{ url: original, kind: 'instance' }],
            }),
          ],
        },
      }),
    ]);
    fetchCalls.length = 0;
    const denied = await fetchFinance();
    expect(denied.body).toBeUndefined();
    expect(denied.error).toBe('Out of grant scope');
    expect(fetchCalls.map((c) => c.url)).toEqual([original, original]);
    fetchCalls.length = 0;
    expect((await fetchFinance({ url: `${final}?view=1` })).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
  });

  it.each([
    'GET',
    'HEAD',
  ])('reports the original URL without a redirect on a direct %s and cached revalidation', async (method) => {
    await boot();
    const url = 'https://alice.pod.example/finance/x.ttl';
    fetchImpl = async (_url, init) =>
      new Headers(init?.headers).has('if-none-match')
        ? new Response(null, { status: 304 })
        : new Response('cached bytes', { headers: { etag: 'v1' } });
    expect(await fetchFinance()).toMatchObject({ url, redirected: false, body: 'cached bytes' });
    expect(await fetchFinance({ method })).toMatchObject({
      url,
      redirected: false,
      status: 200,
      body: method === 'HEAD' ? undefined : 'cached bytes',
    });
    expect(fetchCalls).toHaveLength(2);
    expect(new Headers(fetchCalls[1].init?.headers).get('if-none-match')).toBe('v1');
  });

  it('reports the final authorized URL for a redirected HEAD without relaying a body', async () => {
    await boot();
    const original = 'https://alice.pod.example/finance/x.ttl';
    const final = `${original}/?view=1`;
    fetchImpl = async (url, init) =>
      init?.redirect === 'follow'
        ? redirectProbe(final)
        : url === original
          ? opaqueRedirect()
          : new Response('must not relay');
    expect(await fetchFinance({ method: 'HEAD' })).toMatchObject({
      status: 200,
      url: final,
      redirected: true,
      body: undefined,
    });
    expect(fetchCalls.map((call) => call.url)).toEqual([original, original, final]);
    expect(cacheStore.size).toBe(0);
  });

  it.each([
    'https://alice.pod.example/finance/x.ttl?view=1#me',
    'https://ALICE.POD.EXAMPLE:443/finance/x.ttl?view=1#me',
    'https://alice.pod.example/finance/x.ttl?view=1#',
  ])('reports a canonical document URL without a fragment for direct responses (%s)', async (url) => {
    await boot();
    fetchImpl = async () => new Response('document bytes');
    expect(await fetchFinance({ url })).toMatchObject({
      status: 200,
      url: 'https://alice.pod.example/finance/x.ttl?view=1',
      redirected: false,
      body: 'document bytes',
    });
    expect(fetchCalls.map((call) => call.url)).toEqual([url]);
  });

  it.each([
    '..%2foutside/x.ttl',
    '%2Foutside/x.ttl',
    '%252foutside/x.ttl',
    '%2E%2e/x.ttl',
    '%5Coutside/x.ttl',
    '\\x.ttl',
    './x.ttl',
    'contacts/../x.ttl',
  ])('denies ambiguous descendant requests before egress (%s)', async (path) => {
    await boot();
    expect(await fetchFinance({ url: `https://alice.pod.example/finance/${path}` })).toMatchObject({
      status: 403,
      error: 'Out of grant scope',
    });
    expect(fetchCalls).toHaveLength(0);
    expect(cacheStore.size).toBe(0);
  });

  it('does not count a DPoP nonce retry as a redirect', async () => {
    await boot();
    const url = 'https://alice.pod.example/finance/x.ttl';
    fetchImpl = async () =>
      fetchCalls.length === 1
        ? new Response(null, {
            status: 401,
            headers: {
              'WWW-Authenticate': 'DPoP error="use_dpop_nonce"',
              'DPoP-Nonce': 'retry-nonce',
            },
          })
        : new Response('retried bytes');
    expect(await fetchFinance()).toMatchObject({
      url,
      redirected: false,
      body: 'retried bytes',
    });
    expect(fetchCalls.map((call) => call.url)).toEqual([url, url]);
  });

  it('reports a redirect even when multiple hops return to the original URL', async () => {
    await boot();
    const original = 'https://alice.pod.example/finance/x.ttl';
    const middle = 'https://alice.pod.example/finance/middle';
    let resourceSends = 0;
    fetchImpl = async (url, init) => {
      if (init?.redirect === 'follow') return redirectProbe(url === original ? middle : original);
      return ++resourceSends < 3 ? opaqueRedirect() : new Response('final bytes');
    };
    expect(await fetchFinance()).toMatchObject({
      url: original,
      redirected: true,
      body: 'final bytes',
    });
    expect(fetchCalls.map((call) => call.url)).toEqual([
      original,
      original,
      middle,
      middle,
      original,
    ]);
  });

  it.each([
    ['https://evil.example/steal', /Redirect target denied/],
    ['https://idp.example/token?exchange=1', /Redirect target denied/],
    ['https://idp.example/outside-pods', /Out of grant scope/],
    ['https://alice.pod.example/private/secret', /Out of grant scope/],
    ['http://alice.pod.example/finance/secret', /Forbidden URL/],
    ['file:///etc/passwd', /Forbidden URL/],
  ])('refuses a redirect outside the full gate without target egress (%s)', async (url, error) => {
    await boot();
    fetchImpl = async (_url, init) =>
      init?.redirect === 'follow' ? redirectProbe(url) : opaqueRedirect();
    const denied = await fetchFinance();
    expect(denied.body).toBeUndefined();
    expect(denied.error).toMatch(error);
    expect(fetchCalls).toHaveLength(2);
    expect(fetchCalls.every((call) => call.url === 'https://alice.pod.example/finance/x.ttl')).toBe(
      true,
    );
    expect(cacheStore.size).toBe(0);
  });

  it('refuses the token endpoint as an original URL too', async () => {
    await boot([parent({ scope: { pods: ['https://idp.example'] } })]);
    expect((await fetchFinance({ url: 'https://idp.example/token' })).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
  });

  it.each([
    'PUT',
    'POST',
    'PATCH',
    'DELETE',
  ])('fails closed on a %s redirect with no probe or second request', async (method) => {
    await boot([
      parent({
        scope: { pods: ['https://alice.pod.example'], classes: [classGrant({ modes: ['write'] })] },
      }),
    ]);
    fetchImpl = async () => opaqueRedirect();
    const response = await fetchFinance({ method, body: 'payload' });
    expect(response.error).toBe('Redirect rejected');
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].init).toMatchObject({ method, body: 'payload', redirect: 'manual' });
  });

  it('checks live grant changes between redirect hops', async () => {
    await boot();
    fetchImpl = async () => {
      storage.set('solid:origin-grants', [
        parent({ scope: { pods: [], classes: [classGrant()] } }),
      ]);
      return opaqueRedirect();
    };
    expect((await fetchFinance()).error).toBe('Out of grant scope');
    expect(fetchCalls).toHaveLength(1);
  });

  it('rejects a profile rebinding during discovery before re-sending', async () => {
    const grant = parent();
    await boot([grant]);
    fetchImpl = async (_url, init) => {
      if (init?.redirect !== 'follow') return opaqueRedirect();
      storage.set('solid:origin-grants', [{ ...grant, profileId: '2' }]);
      return redirectProbe('https://alice.pod.example/finance/final');
    };
    const denied = await fetchFinance();
    expect(denied.error).toBe('Origin not granted access');
    expect(denied.body).toBeUndefined();
    expect(fetchCalls).toHaveLength(2);
    expect(cacheStore.size).toBe(0);
  });

  it('rechecks intermediate resource URLs before committing or relaying final bytes', async () => {
    const grant = parent();
    await boot([grant]);
    const original = 'https://alice.pod.example/finance/x.ttl';
    const middle = 'https://alice.pod.example/finance/middle';
    const final = 'https://alice.pod.example/finance/final';
    fetchImpl = async (url, init) => {
      if (init?.redirect === 'follow') return redirectProbe(url === original ? middle : final);
      if (url !== final) return opaqueRedirect();
      storage.set('solid:origin-grants', [
        {
          ...grant,
          scope: {
            pods: grant.scope.pods,
            classes: [
              classGrant({
                targets: [
                  { url: original, kind: 'instance' },
                  { url: final, kind: 'instance' },
                ],
              }),
            ],
          },
        },
      ]);
      return new Response('final bytes', { headers: { etag: 'final-etag' } });
    };
    const denied = await fetchFinance();
    expect(denied.error).toBe('Out of grant scope');
    expect(denied.body).toBeUndefined();
    expect(fetchCalls.map((call) => call.url)).toEqual([original, original, middle, middle, final]);
    expect(cacheStore.size).toBe(0);
    expect(idbMeta.size).toBe(0);
  });

  it('rechecks the final target before storing or relaying its bytes', async () => {
    await boot();
    fetchImpl = async (url, init) => {
      if (init?.redirect === 'follow')
        return redirectProbe('https://alice.pod.example/finance/next');
      if (url.endsWith('/x.ttl')) return opaqueRedirect();
      storage.set('solid:origin-grants', [
        parent({
          scope: {
            pods: ['https://alice.pod.example'],
            classes: [
              classGrant({
                targets: [{ url: 'https://alice.pod.example/finance/x.ttl', kind: 'instance' }],
              }),
            ],
          },
        }),
      ]);
      return new Response('revoked target bytes');
    };
    const denied = await fetchFinance();
    expect(denied.error).toBe('Out of grant scope');
    expect(denied.body).toBeUndefined();
    expect(cacheStore.size).toBe(0);
  });

  it.each([
    '/data/..%2foutside/',
    '/data/%2Foutside/',
    '/data/%252foutside/',
    '/data/%2E%2e/contacts/',
    '/data/%5Coutside/',
    '/data/\\contacts/',
    '/data/contacts/../other/',
  ])('refuses an unsafe SAI redirect before a credentialed resend (%s)', async (path) => {
    const pod = 'https://alice.pod.example';
    const set = `${pod}/registries`;
    const registry = `${pod}/data/`;
    const registration = `${registry}contacts/`;
    const interop = 'http://www.w3.org/ns/solid/interop#';
    const dataClass = 'http://www.w3.org/2006/vcard/ns#Individual';
    const unsafe = `${pod}${path}`;
    const docs: Record<string, string> = {
      [WEBID]: `<${WEBID}> <${interop}hasRegistrySet> <${set}> .`,
      [set]: `<${set}> <${interop}hasDataRegistry> <${registry}> .`,
      [registry]: `<${registry}> <${interop}hasDataRegistration> <${registration}> .`,
      [registration]: `<${registration}> <${interop}registeredShapeTree> <https://shapes.activitypods.org/shapetrees/as/Profile> .`,
    };
    for (const redirected of [set, registry, registration]) {
      await boot([parent({ scope: { pods: [pod] } })]);
      fetchCalls.length = 0;
      fetchImpl = async (url, init) =>
        init?.redirect === 'follow'
          ? redirectProbe(unsafe)
          : url === redirected
            ? new Response(null, { status: 302, headers: { location: unsafe } })
            : new Response(docs[url === unsafe ? redirected : url] ?? '');
      const result = await send(
        {
          type: 'SOLID_RESOLVE_CLASS',
          requestId: 'unsafe-sai-redirect',
          classIRI: dataClass,
          stampedOrigin: APPX.origin,
        },
        APPX,
      );
      expect(result.targets).toEqual([]);
      expect(fetchCalls.map(({ url }) => url)).not.toContain(unsafe);
      const probe = fetchCalls.at(-1);
      expect(probe?.url).toBe(redirected);
      expect(probe?.init).toMatchObject({
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
      });
      expect(new Headers(probe?.init?.headers).has('Authorization')).toBe(true);
    }
  });

  it.each([
    'publicTypeIndex',
    'privateTypeIndex',
  ])('follows a discovery %s slash redirect with the same credential policy', async (type) => {
    await boot([parent({ scope: { pods: ['https://alice.pod.example'] } })]);
    const index = 'https://alice.pod.example/settings/index';
    fetchImpl = async (url, init) =>
      init?.redirect === 'follow'
        ? redirectProbe(`${index}/`)
        : url === WEBID
          ? new Response(
              `<${WEBID}> <http://www.w3.org/ns/solid/terms#${type}> <${index}>, <${index}/> .`,
            )
          : url === index
            ? new Response(null, { status: 302, headers: { location: `${index}/` } })
            : new Response(`<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
              <http://www.w3.org/ns/solid/terms#instanceContainer> <finance/> .`);
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'redirect-discovery',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([{ url: `${index}/finance/`, kind: 'container' }]);
    expect(fetchCalls.map((c) => c.url)).toEqual([WEBID, index, `${index}/`, `${index}/finance/`]);
    for (const call of fetchCalls) {
      const probing = call.init?.redirect === 'follow';
      expect(call.init).toMatchObject({
        credentials: 'omit',
        redirect: probing ? 'follow' : 'manual',
      });
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(
        call.url === `${index}/finance/` ||
          (type === 'privateTypeIndex' && call.url !== WEBID && !probing),
      );
      if (probing) expect(call.init).toMatchObject({ method: 'HEAD', headers: {} });
    }
  });

  it('drops relative targets in a public type index redirected to a foreign origin', async () => {
    await boot([parent({ scope: { pods: ['https://alice.pod.example'] } })]);
    const index = 'https://alice.pod.example/settings/index';
    const final = 'https://public.example/settings/index/';
    fetchImpl = async (url, init) =>
      init?.redirect === 'follow'
        ? redirectProbe(final)
        : url === WEBID
          ? new Response(
              `<${WEBID}> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${index}> .`,
            )
          : url === index
            ? opaqueRedirect()
            : new Response(`<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
              <http://www.w3.org/ns/solid/terms#instanceContainer> <finance/> .`);
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'foreign-index-base',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([]);
    expect(fetchCalls.map((c) => c.url)).toEqual([WEBID, index]);
    for (const call of fetchCalls) {
      expect(call.init?.credentials).toBe('omit');
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(false);
      expect(new Headers(call.init?.headers).has('DPoP')).toBe(false);
    }
  });

  it.each([
    ['https://public.example/profile', false],
    ['http://alice.pod.example/profile', false],
    ['https://idp.example/token', false],
    ['data:text/plain,profile', false],
    ['opaque', false],
  ])('applies public discovery URL restrictions at every hop (%s)', async (target, allowed) => {
    await boot([parent({ scope: { pods: ['https://alice.pod.example'] } })]);
    fetchImpl = async (url, init) => {
      if (init?.redirect === 'follow') return redirectProbe(target);
      if (url !== WEBID) return new Response('');
      return target === 'opaque' ? Response.error() : opaqueRedirect();
    };
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'public-redirect',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([]);
    expect(fetchCalls.map((c) => c.url)).toEqual(allowed ? [WEBID, target] : [WEBID]);
    for (const call of fetchCalls) {
      expect(call.init).toMatchObject({ credentials: 'omit' });
      if (call.init?.redirect === 'follow')
        expect(call.init).toMatchObject({ method: 'HEAD', headers: {} });
      else expect(call.init?.redirect).toBe('manual');
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(false);
      expect(new Headers(call.init?.headers).has('DPoP')).toBe(false);
    }
  });

  it('refuses private discovery redirects outside the live parent pod scope', async () => {
    await boot([parent({ scope: { pods: ['https://alice.pod.example'] } })]);
    const index = 'https://alice.pod.example/private/index';
    fetchImpl = async (url, init) =>
      init?.redirect === 'follow'
        ? redirectProbe('https://idp.example/private')
        : url === WEBID
          ? new Response(
              `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}> .`,
            )
          : opaqueRedirect();
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'private-redirect',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([]);
    expect(fetchCalls.map((c) => c.url)).toEqual([WEBID, index]);
  });

  it('ignores standalone class/login grants and client-id declarations without a parent', async () => {
    storage.set('solid:granted-origins', [APPX.origin]);
    storage.set('solid:class-grants', [classGrant()]);
    await boot([]);
    expect(
      (
        await send(
          { type: 'SOLID_SET_CLIENT_ID', origin: APPX.origin, clientId: `${APPX.origin}/clientid` },
          APPX,
        )
      ).ok,
    ).toBe(true);
    expect((await fetchFinance()).status).toBe(403);
    expect(
      (await send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX)).webId,
    ).toBeNull();
    expect(
      (
        await send(
          { type: 'SOLID_LIST_GRANTS', requestId: 'list', stampedOrigin: APPX.origin },
          APPX,
        )
      ).grants,
    ).toEqual([]);
    expect(
      (
        await send(
          {
            type: 'SOLID_RESOLVE_CLASS',
            requestId: 'resolve',
            classIRI: 'https://schema.org/Person',
            stampedOrigin: APPX.origin,
          },
          APPX,
        )
      ).error,
    ).toBeTruthy();
    expect(
      (await send({ type: 'SOLID_LOGOUT', stampedOrigin: APPX.origin }, APPX)).error,
    ).toBeTruthy();
    expect(fetchCalls).toHaveLength(0);
    expect(registrations.size).toBe(0);
  });

  it('rejects a spoofed isolated-origin stamp with zero cache or pod access', async () => {
    await boot();
    const result = await sendFetch(
      {
        url: 'https://alice.pod.example/finance/x.ttl',
        stampedOrigin: APPX.origin,
        profileId: '1',
      },
      { origin: 'https://evil.example', url: 'https://evil.example/' },
    );
    expect(result.status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
    expect(cacheStore.size).toBe(0);
  });

  it.each([
    'SOLID_ORIGIN_GRANTS_LIST',
    'SOLID_ORIGIN_GRANT_REVOKE',
    'SOLID_ORIGIN_GRANT_PROFILE',
    'SOLID_ORIGIN_GRANT_EXPIRY',
  ])('refuses page-supplied management %s', async (type) => {
    await boot();
    expect(
      (await send({ type, origin: APPX.origin, expiresAt: Date.now() + 1 }, APPX)).error,
    ).toMatch(/extension context/);
    expect((await fetchFinance()).status).toBe(200);
  });

  it('revokes a warm origin slice, unregisters, and denies a captured patch on its next request', async () => {
    await boot();
    expect(registrations.size).toBe(1);
    expect([...registrations.values()][0].matches).toEqual([`${APPX.origin}:443/*`]);
    expect((await fetchFinance()).status).toBe(200);
    expect(cacheStore.size).toBe(1);
    expect(
      (await send({ type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: APPX.origin }, EXT_SENDER)).ok,
    ).toBe(true);
    expect(registrations.size).toBe(0);
    expect(cacheStore.size).toBe(0);
    fetchCalls.length = 0;
    expect((await fetchFinance()).status).toBe(403);
    expect(await fetchFinance({ autoDivert: true })).toEqual({
      requestId: 'r1',
      passthrough: true,
    });
    expect(fetchCalls).toHaveLength(0);
    expect((await send({ type: 'SOLID_ORIGIN_GRANTS_LIST' }, EXT_SENDER)).grants).toEqual([]);
  });

  it.each([
    true,
    false,
  ])('schedules child expiry and reconciles the sites list (overlap=%s)', async (overlap) => {
    const deadline = Date.now() + 60_000;
    const finance = classGrant({ expiresAt: deadline });
    const survivor = classGrant({
      grantId: 'later',
      expiresAt: deadline + 60_000,
      targets: overlap
        ? finance.targets
        : [{ url: 'https://alice.pod.example/people/', kind: 'container' }],
    });
    await boot([parent({ scope: { pods: parent().scope.pods, classes: [finance, survivor] } })]);
    expect((await fetchFinance()).status).toBe(200);
    expect(cacheStore.size).toBe(1);
    expect
      .soft(chrome.alarms.create)
      .toHaveBeenLastCalledWith('solid-origin-expiry', { when: deadline });
    const now = vi.spyOn(Date, 'now').mockReturnValue(deadline);
    try {
      const list = await send({ type: 'SOLID_ORIGIN_GRANTS_LIST' }, EXT_SENDER);
      expect(list.grants).toMatchObject([{ scope: { classes: [{ grantId: 'later' }] } }]);
      expect(chrome.alarms.create).toHaveBeenLastCalledWith('solid-origin-expiry', {
        when: survivor.expiresAt,
      });
      expect(cacheStore.size).toBe(overlap ? 1 : 0);
      expect(registrations.size).toBe(1);
    } finally {
      now.mockRestore();
    }
  });

  it('denies expiry immediately even if the alarm has not fired; alarm removes the persisted registration', async () => {
    const deadline = Date.now() + 60_000;
    await boot([parent({ expiresAt: deadline })]);
    expect(chrome.alarms.create).toHaveBeenCalledWith('solid-origin-expiry', { when: deadline });
    expect((await fetchFinance()).status).toBe(200);
    const now = vi.spyOn(Date, 'now').mockReturnValue(deadline);
    try {
      expect((await fetchFinance()).status).toBe(403);
      alarmListener({ name: 'solid-origin-expiry' });
      await vi.waitFor(() => expect(registrations.size).toBe(0));
      expect(cacheStore.size).toBe(0);
      expect(
        (await send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX)).webId,
      ).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it.each(
    [
      { gate: 'last egress', method: 'PUT', pruneWrite: 4 },
      { gate: 'final response', method: 'GET', pruneWrite: 6 },
    ].flatMap((stage) => ['parent', 'child'].map((expiry) => ({ ...stage, expiry }))),
  )('denies $expiry expiry during pruning in the $gate gate without an alarm', async ({
    method,
    pruneWrite,
    expiry,
  }) => {
    const deadline = Date.now() + 60_000;
    await boot([
      parent({
        expiresAt: deadline + (expiry === 'parent' ? 0 : 60_000),
        scope: {
          pods: ['https://alice.pod.example'],
          classes: [
            classGrant({
              modes: ['read', 'write'],
              expiresAt: deadline + (expiry === 'child' ? 0 : 60_000),
            }),
          ],
        },
      }),
    ]);
    fetchImpl = async () => new Response('private finance bytes');
    const now = vi.spyOn(Date, 'now').mockReturnValue(deadline - 1);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writes = 0;
    const set = chrome.storage.local.set;
    const pruning = vi.spyOn(chrome.storage.local, 'set').mockImplementation(async (items) => {
      // Gates run at entry, replica entry, egress and signed egress; a GET also gates
      // persistence before its final response. Hold the write at the requested boundary.
      if ('solid:origin-grants' in items && ++writes === pruneWrite) await held;
      return set(items);
    });
    const pending = fetchFinance({
      method,
      body: method === 'PUT' ? 'updated finance' : undefined,
    });
    try {
      await vi.waitFor(() => expect(writes).toBe(pruneWrite));
      expect(fetchCalls).toHaveLength(method === 'PUT' ? 0 : 1);
      if (method === 'GET')
        expect(new Headers(fetchCalls[0].init?.headers).get('Authorization')).toBe(
          'DPoP access-token-xyz',
        );
      // Cross the real deadline while storage is suspended, leaving the alarm unfired.
      now.mockReturnValue(deadline);
      release();
      const result = await pending;
      expect(fetchCalls).toHaveLength(method === 'PUT' ? 0 : 1);
      expect(result.status).not.toBe(200);
      expect(result.error).toBe(
        expiry === 'parent' ? 'Origin not granted access' : 'No access grant for this data',
      );
      expect(result.body).toBeUndefined();
      expect(registrations.size).toBe(1);
    } finally {
      release();
      await pending;
      pruning.mockRestore();
      now.mockRestore();
    }
  });

  it('checks the bound parent pod scope even when a child grant pins another pod', async () => {
    await boot([parent({ scope: { pods: [], classes: [classGrant()] } })]);
    expect((await fetchFinance()).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
  });

  it('rejects invalid/missing profiles and duplicate origin bindings, without falling back to the default', async () => {
    await boot([parent({ profileId: 'missing' }), parent({ profileId: '2' })]);
    expect((await fetchFinance()).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
    expect(registrations.size).toBe(0);
  });

  it('only shortens expiry through trusted management; malformed and missing origins fail closed', async () => {
    const deadline = Date.now() + 60_000;
    await boot([parent({ expiresAt: deadline })]);
    for (const expiresAt of [NaN, Date.now() - 1, deadline + 1]) {
      expect(
        (
          await send(
            { type: 'SOLID_ORIGIN_GRANT_EXPIRY', origin: APPX.origin, expiresAt },
            EXT_SENDER,
          )
        ).error,
      ).toBeTruthy();
    }
    expect(
      (
        await send(
          { type: 'SOLID_ORIGIN_GRANT_EXPIRY', origin: APPX.origin, expiresAt: deadline - 1000 },
          EXT_SENDER,
        )
      ).ok,
    ).toBe(true);
    expect((storage.get('solid:origin-grants') as OriginGrant[])[0].expiresAt).toBe(
      deadline - 1000,
    );
    expect(
      (await send({ type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: '*://*/*' }, EXT_SENDER)).error,
    ).toBeTruthy();
    expect(
      (
        await send(
          { type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: 'https://absent.example' },
          EXT_SENDER,
        )
      ).ok,
    ).toBe(false);
  });

  it('never lets a concurrent longer expiry overwrite an earlier shortening', async () => {
    const deadline = Date.now() + 60_000;
    await boot([parent({ expiresAt: deadline })]);
    // A replica commit holds the profile queue, so both managers validate against the
    // original expiry and then wait to commit in order.
    let release!: () => void;
    const gateOpen = new Promise<void>((resolve) => {
      release = resolve;
    });
    let committing!: () => void;
    const committed = new Promise<void>((resolve) => {
      committing = resolve;
    });
    const cache = await caches.open('solid-ext-replica-bytes');
    const put = cache.put.bind(cache);
    cache.put = async (request: RequestInfo | URL, response: Response) => {
      committing();
      await gateOpen;
      return put(request as Request, response);
    };
    vi.spyOn(caches, 'open').mockResolvedValue(cache);
    const pending = fetchFinance();
    await committed;
    const managers = Promise.all([
      send(
        { type: 'SOLID_ORIGIN_GRANT_EXPIRY', origin: APPX.origin, expiresAt: deadline - 10_000 },
        EXT_SENDER,
      ),
      send(
        { type: 'SOLID_ORIGIN_GRANT_EXPIRY', origin: APPX.origin, expiresAt: deadline - 1000 },
        EXT_SENDER,
      ),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    const [shorter, longer] = await managers;
    await pending;
    expect(shorter.ok).toBe(true);
    expect(longer.error).toMatch(/only be shortened/);
    expect((storage.get('solid:origin-grants') as OriginGrant[])[0].expiresAt).toBe(
      deadline - 10_000,
    );
  });

  it.each([
    'nonexistent',
    'grant-1',
  ])('class revoke %s only cancels its own origin after an actual removal', async (grantId) => {
    const appB = { origin: 'https://appy.example', url: 'https://appy.example/app' };
    await boot([
      parent(),
      parent({
        origin: appB.origin,
        scope: {
          pods: ['https://alice.pod.example'],
          classes: [classGrant({ origin: appB.origin })],
        },
      }),
    ]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async () => {
      await held;
      return new Response('private bytes');
    };
    const own = fetchFinance();
    const other = sendFetch(
      { url: 'https://alice.pod.example/finance/other.ttl', stampedOrigin: appB.origin },
      appB,
    );
    await vi.waitFor(() => expect(fetchCalls).toHaveLength(2));
    const result = await send(
      { type: 'SOLID_REVOKE_GRANT', grantId, stampedOrigin: APPX.origin },
      APPX,
    );
    expect(result.ok).toBe(grantId === 'grant-1');
    release();
    expect((await other).status).toBe(200);
    const ownResult = await own;
    if (grantId === 'grant-1') {
      expect(ownResult.body).toBeUndefined();
      expect(ownResult.error).toBeTruthy();
    } else expect(ownResult.status).toBe(200);
  });

  it('aborts a pending response on revoke before serving or persisting any bytes', async () => {
    await boot();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: (response: Response) => void;
    fetchImpl = async () => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const pending = fetchFinance();
    await started;
    await send({ type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: APPX.origin }, EXT_SENDER);
    release(new Response('private fixture bytes'));
    const result = await pending;
    expect(result.body).toBeUndefined();
    expect(result.error).toBeTruthy();
    expect(cacheStore.size).toBe(0);
  });

  it.each(
    ['WebID', 'index'].flatMap((stage) =>
      ['origin revoke', 'profile rebind', 'class revoke', 'expiry'].map((change) => ({
        stage,
        change,
      })),
    ),
  )('stops discovery held at $stage after $change', async ({ stage, change }) => {
    await boot();
    if (change === 'profile rebind') {
      const b = await profileCredentials('bob');
      await new ProfileStore(profileDb, async () => {}).login(b.session, b.keyPair, b.display);
    }
    const indexUrl = 'https://alice.pod.example/settings/private.ttl';
    const profile = `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${indexUrl}> .`;
    const index = `<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
      <http://www.w3.org/ns/solid/terms#instanceContainer> <https://alice.pod.example/finance/> .`;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fetchImpl = async (url) => {
      if ((stage === 'WebID' && url.includes('/profile/card')) || url === indexUrl) {
        entered();
        await held;
      }
      return new Response(url === indexUrl ? index : profile);
    };
    const pending = send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'discovery-race',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    await started;
    if (change === 'expiry') {
      const parents = storage.get('solid:origin-grants') as OriginGrant[];
      storage.set('solid:origin-grants', [{ ...parents[0], expiresAt: Date.now() - 1 }]);
    } else if (change === 'class revoke') {
      expect(
        (
          await send(
            { type: 'SOLID_REVOKE_GRANT', grantId: 'grant-1', stampedOrigin: APPX.origin },
            APPX,
          )
        ).ok,
      ).toBe(true);
    } else {
      expect(
        (
          await send(
            {
              type:
                change === 'origin revoke'
                  ? 'SOLID_ORIGIN_GRANT_REVOKE'
                  : 'SOLID_ORIGIN_GRANT_PROFILE',
              origin: APPX.origin,
              profileId: '2',
            },
            EXT_SENDER,
          )
        ).error,
      ).toBeUndefined();
    }
    release();
    const result = await pending;
    expect(result).toMatchObject({ requestId: 'discovery-race', error: expect.any(String) });
    expect(result.targets).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchCalls).toHaveLength(stage === 'WebID' ? 1 : 2);
    if (change !== 'expiry') expect(fetchCalls.at(-1)?.init?.signal?.aborted).toBe(true);
  });

  it.each([
    false,
    true,
  ])('confines discovery requests and targets to parent pods (nested classes: %s)', async (nested) => {
    await boot([
      parent({
        scope: {
          pods: ['https://alice.pod.example'],
          ...(nested ? { classes: [classGrant()] } : {}),
        },
      }),
    ]);
    await new ProfileStore(profileDb, async () => {}).capabilities('1', (record) => {
      record.podOrigins = ['https://other.pod.example'];
    });
    const indexA = 'https://alice.pod.example/settings/private.ttl';
    const indexB = 'https://other.pod.example/settings/private.ttl';
    fetchImpl = async (url) =>
      new Response(
        url.includes('/profile/card')
          ? `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${indexA}>, <${indexB}> .`
          : `<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
            <http://www.w3.org/ns/solid/terms#instanceContainer>
              <https://alice.pod.example/finance/>, <https://other.pod.example/finance/> .`,
      );
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'scoped-discovery',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.error).toBeUndefined();
    expect(result.targets).toEqual([
      { url: 'https://alice.pod.example/finance/', kind: 'container' },
    ]);
    expect(fetchCalls.map((call) => call.url)).toEqual([
      WEBID,
      indexA,
      'https://alice.pod.example/finance/',
    ]);
  });

  it('filters discovery targets against the live pod scope before delivery', async () => {
    await boot();
    const indexUrl = 'https://alice.pod.example/settings/private.ttl';
    fetchImpl = async (url) => {
      if (url.includes('/profile/card'))
        return new Response(
          `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${indexUrl}> .`,
        );
      const parents = storage.get('solid:origin-grants') as OriginGrant[];
      storage.set('solid:origin-grants', [
        { ...parents[0], scope: { ...parents[0].scope, pods: [] } },
      ]);
      return new Response(`<#r> <http://www.w3.org/ns/solid/terms#forClass> <${classGrant().dataClass}> ;
        <http://www.w3.org/ns/solid/terms#instanceContainer> <https://alice.pod.example/finance/> .`);
    };
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'scope-shrink',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([]);
    expect(fetchCalls).toHaveLength(2);
  });

  it('does not authenticate a discovery WebID fetch outside the parent pod scope', async () => {
    await boot([parent({ scope: { pods: [] } })]);
    const result = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'empty-scope',
        classIRI: classGrant().dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(result.targets).toEqual([]);
    expect(fetchCalls.map((call) => call.url)).toEqual([WEBID]);
    expect(new Headers(fetchCalls[0].init?.headers).has('Authorization')).toBe(false);
    expect(new Headers(fetchCalls[0].init?.headers).has('DPoP')).toBe(false);
    expect(fetchCalls[0].init?.credentials).toBe('omit');
  });

  it('selects profile 2 in consent, swaps the binding, and never transfers profile 1 targets or credentials', async () => {
    await boot();
    expect((await fetchFinance()).status).toBe(200);
    const b = await profileCredentials('bob');
    const store = new ProfileStore(profileDb, async () => {});
    await store.login(b.session, b.keyPair, b.display);
    const cls = 'https://schema.org/Person';
    fetchImpl = async (url) => {
      if (url === b.session.webId)
        return new Response(
          `<${b.session.webId}> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <https://pod.example/bob/index> .`,
        );
      if (url === 'https://pod.example/bob/index')
        return new Response(
          `<#registration> <http://www.w3.org/ns/solid/terms#forClass> <${cls}>; <http://www.w3.org/ns/solid/terms#instanceContainer> <https://pod.example/bob/private/> .`,
        );
      return new Response('fixture resource');
    };
    const request = send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'swap',
        classes: [cls],
        modes: ['read'],
        duration: 'P30D',
        stampedOrigin: APPX.origin,
        userActivated: true,
        profileId: '1',
      },
      APPX,
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    expect(await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, APPX)).toBeNull();
    expect(
      await send(
        { type: 'SOLID_GET_PENDING_CONSENT', consentId, profileId: 'unknown' },
        EXT_SENDER,
      ),
    ).toBeNull();
    const view = await send(
      { type: 'SOLID_GET_PENDING_CONSENT', consentId, profileId: '2' },
      EXT_SENDER,
    );
    expect(view.profileId).toBe('2');
    expect(view.profiles).toMatchObject([{ id: '1' }, { id: '2', label: 'bob' }]);
    expect(view.classes).toMatchObject([
      { targets: [{ url: 'https://pod.example/bob/private/' }] },
    ]);
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        consentId,
        profileId: '2',
        approvedTargets: await allTargets(consentId, [cls], '2'),
      },
      EXT_SENDER,
    );
    expect((await request).ok).toBe(true);
    expect(cacheStore.size).toBe(0);
    expect((await fetchFinance()).status).toBe(403);
    expect((await send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX)).webId).toBe(
      b.session.webId,
    );
    fetchCalls.length = 0;
    const result = await sendFetch(
      { url: 'https://pod.example/bob/private/item', stampedOrigin: APPX.origin, profileId: '1' },
      APPX,
    );
    expect(result.status).toBe(200);
    expect(new Headers(fetchCalls[0].init?.headers).get('authorization')).toBe(
      `DPoP ${b.session.accessToken}`,
    );
    expect((storage.get('solid:origin-grants') as OriginGrant[])[0]).toMatchObject({
      profileId: '2',
      scope: { classes: [{ webId: b.session.webId }] },
    });
  });
});

it('trusted profile rebinding clears old pod/class scopes and cached data before returning', async () => {
  await seedSession();
  storage.set('solid:origin-grants', [
    {
      origin: APPX.origin,
      profileId: '1',
      createdAt: 0,
      scope: { pods: ['https://alice.pod.example'], classes: [classGrant()] },
    },
  ]);
  await loadWorker();
  const b = await profileCredentials('bob');
  await new ProfileStore(profileDb, async () => {}).login(b.session, b.keyPair, b.display);
  expect(
    (
      await sendFetch(
        { url: 'https://alice.pod.example/finance/a', stampedOrigin: APPX.origin },
        APPX,
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await send(
        { type: 'SOLID_ORIGIN_GRANT_PROFILE', origin: APPX.origin, profileId: '2' },
        EXT_SENDER,
      )
    ).ok,
  ).toBe(true);
  expect(cacheStore.size).toBe(0);
  expect(storage.get('solid:origin-grants')).toMatchObject([
    { profileId: '2', scope: { pods: [], classes: [] } },
  ]);
  expect((await send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX)).webId).toBe(
    b.session.webId,
  );
  fetchCalls.length = 0;
  expect(
    (await sendFetch({ url: 'https://pod.example/private', stampedOrigin: APPX.origin }, APPX))
      .status,
  ).toBe(403);
  expect(fetchCalls).toHaveLength(0);
});

it('unregisters a revoked origin even when replica stores cannot open', async () => {
  await seedSession();
  storage.set('solid:origin-grants', [
    {
      origin: APPX.origin,
      profileId: '1',
      createdAt: 0,
      scope: { pods: ['https://alice.pod.example'], classes: [classGrant()] },
    },
  ]);
  await loadWorker();
  const open = vi.spyOn(caches, 'open').mockRejectedValue(new Error('fixture replica unavailable'));
  try {
    expect(
      (await send({ type: 'SOLID_ORIGIN_GRANT_REVOKE', origin: APPX.origin }, EXT_SENDER)).ok,
    ).toBe(true);
    expect(registrations.size).toBe(0);
    expect(
      (
        await sendFetch(
          { url: 'https://alice.pod.example/finance/a', stampedOrigin: APPX.origin },
          APPX,
        )
      ).status,
    ).toBe(403);
  } finally {
    open.mockRestore();
  }
});

// AUTHORED-BY Codex GPT-6.1-Sol
// Exercise form-fill through the actual worker router and its credential boundary.
describe('separate form-fill consent wired into the worker', () => {
  const origin = 'https://shop.example';
  const nonce = crypto.randomUUID();
  const source: CapturedSender = {
    origin,
    url: `${origin}/checkout`,
    frameId: 0,
    documentId: 'checkout-document',
    tab: { id: 7, url: `${origin}/checkout` },
  };
  const fields = [
    { field: 'name', category: 'contact' },
    { field: 'street-address', category: 'address' },
  ];
  async function prepare() {
    await seedSession();
    await loadWorker();
    chrome.tabs.get = vi.fn(async () => ({
      id: 7,
      url: source.url,
    })) as unknown as typeof chrome.tabs.get;
    chrome.tabs.sendMessage = vi.fn().mockResolvedValue(nonce);
    chrome.windows.remove = vi.fn(async () => {});
    fetchCalls = [];
    fetchImpl = async (url) =>
      new Response(
        url === WEBID
          ? `
      @prefix v: <http://www.w3.org/2006/vcard/ns#>.
      <${WEBID}> v:fn "Alex"; v:hasAddress <../private/address#home>; v:hasEmail <https://foreign.example/contact>.
    `
          : `<${WEBID}> <http://www.w3.org/2006/vcard/ns#hasAddress> <#home>.
      <#home> <http://www.w3.org/2006/vcard/ns#street-address> "42 Sample Street".`,
        { headers: { 'Content-Type': 'text/turtle' } },
      );
  }
  async function pendingFill() {
    const result = send(
      {
        type: 'SOLID_FORMFILL_REQUEST',
        nonce,
        fields,
        origin: 'https://forged.example',
        stampedOrigin: 'https://forged.example',
      },
      source,
    );
    await vi.waitFor(() =>
      expect(createdWindows.some((url) => url.includes('/formfill/preview.html'))).toBe(true),
    );
    const url = createdWindows.find((u) => u.includes('/formfill/preview.html'))!;
    const requestId = new URL(url).searchParams.get('requestId')!;
    return { result, requestId, previewSender: { ...EXT_SENDER, url, frameId: 0 } };
  }
  it('loads public data without credentials, confines private fetch, and returns only approved values', async () => {
    await prepare();
    const { result, requestId, previewSender } = await pendingFill();
    const preview = await send({ type: 'SOLID_FORMFILL_PREVIEW', requestId }, previewSender);
    expect(preview.origin).toBe(origin);
    expect(preview.values).toEqual([
      { field: 'name', category: 'contact', value: 'Alex' },
      { field: 'street-address', category: 'address', value: '42 Sample Street' },
    ]);
    const publicCall = fetchCalls.find((c) => c.url === WEBID)!;
    expect(publicCall.init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(new Headers(publicCall.init?.headers).has('Authorization')).toBe(false);
    const privateCall = fetchCalls.find(
      (c) => c.url === 'https://alice.pod.example/private/address',
    )!;
    expect(privateCall.init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(new Headers(privateCall.init?.headers).get('Authorization')).toBe(
      'DPoP access-token-xyz',
    );
    expect(new Headers(privateCall.init?.headers).get('DPoP')).toBeTruthy();
    expect(fetchCalls).toHaveLength(2);
    await send(
      {
        type: 'SOLID_FORMFILL_DECISION',
        requestId,
        profileId: preview.profileId,
        categories: ['address'],
        remember: true,
      },
      previewSender,
    );
    expect(await result).toEqual({
      origin,
      values: [{ field: 'street-address', category: 'address', value: '42 Sample Street' }],
    });
    expect(storage.get('solid:formfill-grants')).toEqual([
      expect.objectContaining({ origin, profileId: preview.profileId, categories: ['address'] }),
    ]);
    expect(
      (await send({ type: 'SOLID_GET_STATE', stampedOrigin: origin }, source)).webId,
    ).toBeNull();
    expect(storage.get('solid:origin-grants')).toEqual([]);
  });
  it.each([
    'SOLID_LOGOUT',
    'SOLID_PROFILE_REMOVE',
  ])('%s cancels the preview and removes form-fill grants', async (type) => {
    await prepare();
    const state = await send({ type: 'SOLID_PROFILES_LIST' }, EXT_SENDER);
    const id = (state.profiles as Array<{ id: string }>)[0].id;
    storage.set('solid:formfill-grants', [
      { origin, profileId: id, categories: ['contact'], createdAt: 1 },
    ]);
    const { result } = await pendingFill();
    expect((await send({ type, profileId: id }, EXT_SENDER)).error).toBeUndefined();
    expect(await result).toEqual({ values: [] });
    expect(storage.get('solid:formfill-grants')).toEqual([]);
  });
  it('rejects insecure and cross-origin iframe senders before any profile fetch', async () => {
    await prepare();
    for (const sender of [
      {
        ...source,
        origin: 'http://remote.example',
        url: 'http://remote.example',
        tab: { id: 7, url: 'http://remote.example' },
      },
      {
        ...source,
        frameId: 5,
        origin: 'https://embedded.example',
        url: 'https://embedded.example',
      },
    ])
      expect(await send({ type: 'SOLID_FORMFILL_REQUEST', nonce, fields }, sender)).toEqual({
        values: [],
      });
    expect(fetchCalls).toHaveLength(0);
    expect(createdWindows).toHaveLength(0);
  });
});

describe('worker-owned class discovery', () => {
  afterEach(() => vi.unstubAllGlobals());
  const pod = 'https://alice.pod.example';
  const solid = 'http://www.w3.org/ns/solid/terms#';
  const prefs = `${pod}/settings/prefs`;
  const privateIndex = `${pod}/settings/private`;
  const secret = 'internal RDF bytes must stay inside the resolver';
  const dataClass = classGrant().dataClass;
  function request(classes = [dataClass], sender: CapturedSender = APPX) {
    return send(
      {
        type: 'SOLID_REQUEST_ACCESS',
        requestId: 'internal',
        classes,
        modes: ['read'],
        duration: 'P1D',
        stampedOrigin: sender.origin,
        userActivated: true,
      },
      sender,
    );
  }
  async function deny() {
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    await send({ type: 'SOLID_CONSENT_DECISION', consentId, approvedTargets: {} }, EXT_SENDER);
  }

  it('samples before consent, returns the shape IRI, and never exposes member bytes or annotations to the page or replica', async () => {
    await seedSession();
    await loadWorker();
    const interop = 'http://www.w3.org/ns/solid/interop#';
    const sh = 'http://www.w3.org/ns/shacl#';
    const target = `${pod}/data/contacts/`;
    const tree = 'https://shapes.example/tree';
    const shape = 'https://shapes.example/contact#Shape';
    const docs: Record<string, string> = {
      [WEBID]: `<${WEBID}> <${interop}hasRegistrySet> <${pod}/set> .`,
      [`${pod}/set`]: `<> <${interop}hasDataRegistry> <${pod}/data/> .`,
      [`${pod}/data/`]: `<> <${interop}hasDataRegistration> <${target}> .`,
      [target]: `<> <${interop}registeredShapeTree> <${tree}>;
        <http://www.w3.org/ns/ldp#contains> <one>, <two> .`,
      [tree]: `<> <http://www.w3.org/ns/shapetrees#shape> <${shape}> .`,
      [shape]: `<${shape}> a <${sh}NodeShape>; <${sh}targetClass> <${dataClass}>;
        <${sh}property> [ <${sh}path> <https://example.org/name>; <${sh}minCount> 1 ] .`,
      [`${target}one`]: `<#contact> a <${dataClass}>; <https://example.org/name> "${secret}" .`,
      [`${target}two`]: `<#contact> a <${dataClass}> .`,
    };
    fetchImpl = async (url) =>
      new Response(docs[url] ?? '', { headers: { 'Content-Type': 'text/turtle' } });
    const pending = request();
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
    const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
    expect(view.classes).toMatchObject([{ shape, targets: [{ url: target, kind: 'container' }] }]);
    expect(fetchCalls.map((call) => call.url)).toContain(`${target}one`);
    expect(fetchCalls.map((call) => call.url)).toContain(`${target}two`);
    expect(JSON.stringify(view)).not.toContain(secret);
    await send(
      {
        type: 'SOLID_CONSENT_DECISION',
        consentId,
        profileId: '1',
        approvedTargets: await allTargets(consentId, [dataClass], '1'),
      },
      EXT_SENDER,
    );
    const granted = await pending;
    expect((granted.grants as ClassGrant[])[0].targets).toEqual([
      { url: target, kind: 'container' },
    ]);
    const page = await send(
      {
        type: 'SOLID_RESOLVE_CLASS',
        requestId: 'sampled',
        classIRI: dataClass,
        stampedOrigin: APPX.origin,
      },
      APPX,
    );
    expect(page).toEqual({
      requestId: 'sampled',
      shape,
      targets: [{ url: target, kind: 'container' }],
    });
    expect(cacheStore.size).toBe(0);
    expect(idbMeta.size).toBe(0);
    expect(idbNonces.size).toBe(0);
    expect(JSON.stringify([...storage.values(), page, granted])).not.toContain(secret);
    for (const call of fetchCalls) {
      expect(call.init?.cache).toBe('no-store');
      expect(call.init?.redirect).toBe('manual');
      expect(new Headers(call.init?.headers).has('Authorization')).toBe(
        call.url.startsWith(pod) && call.url !== WEBID,
      );
    }
  });

  it.each(
    ['refresh failure', 'logout', 'remove'].flatMap((ending) =>
      ['stream', 'nonce retry'].map((race) => ({ ending, race })),
    ),
  )('cancels a $race before $ending replica cleanup finishes', async ({ ending, race }) => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const url = `${pod}/race`;
    const cancel = vi.fn();
    let releaseResponse!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    fetchImpl = async (target) => {
      if (target === 'https://idp.example/token') return new Response(null, { status: 401 });
      if (fetchCalls.filter((call) => call.url === url).length > 1)
        return new Response('credentialed retry reached the pod', { status: 403 });
      if (race === 'nonce retry') {
        await new Promise<void>((resolve) => {
          releaseResponse = resolve;
          entered();
        });
        return new Response(new ReadableStream({ cancel }), {
          status: 401,
          headers: { 'WWW-Authenticate': 'DPoP error="use_dpop_nonce"', 'DPoP-Nonce': 'fresh' },
        });
      }
      return new Response(
        new ReadableStream<Uint8Array>({
          cancel,
          start(controller) {
            let released = false;
            releaseResponse = () => {
              if (released || cancel.mock.calls.length) return;
              released = true;
              controller.enqueue(new TextEncoder().encode(secret));
              controller.close();
            };
          },
          pull() {
            entered();
          },
        }),
        // A cold error response has no replica commit to queue behind the held purge.
        { status: 403 },
      );
    };
    let completed = false;
    const pending = sendFetch({ url, stampedOrigin: APPX.origin }, APPX).finally(() => {
      completed = true;
    });
    await started;
    const signal = fetchCalls.find((call) => call.url === url)?.init?.signal;
    expect(new Headers(fetchCalls[0].init?.headers).get('Authorization')).toBe(
      'DPoP access-token-xyz',
    );
    let releasePurge!: () => void;
    let purging!: () => void;
    const purgeStarted = new Promise<void>((resolve) => {
      purging = resolve;
    });
    const held = new Promise<void>((resolve) => {
      releasePurge = resolve;
    });
    const remove = FakeReplicaDb.prototype.deleteMetadataByWebId;
    const purge = vi
      .spyOn(FakeReplicaDb.prototype, 'deleteMetadataByWebId')
      .mockImplementationOnce(async function (this: FakeReplicaDb, webId) {
        purging();
        await held;
        return remove.call(this, webId);
      });
    const clearNonces = vi.spyOn(FakeReplicaDb.prototype, 'clearNonces');
    if (ending === 'refresh failure')
      profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const teardown =
      ending === 'refresh failure'
        ? request()
        : send(
            { type: ending === 'logout' ? 'SOLID_LOGOUT' : 'SOLID_PROFILE_REMOVE', profileId: '1' },
            EXT_SENDER,
          );
    try {
      await purgeStarted;
      expect(profileDb.state.records[0]).toMatchObject({ session: null, keyPair: null });
      expect(clearNonces).not.toHaveBeenCalled();
      // Deliver bytes/challenge while cleanup is still held. Neither may reach the page
      // or redeem the captured credentials, even if the transport ignores its signal.
      releaseResponse();
      await vi.waitFor(() =>
        expect(completed || fetchCalls.filter((call) => call.url === url).length > 1).toBe(true),
      );
      expect(fetchCalls.filter((call) => call.url === url)).toHaveLength(1);
      expect(await pending).toMatchObject({ requestId: 'r1', error: 'Fetch cancelled' });
      expect(signal?.aborted).toBe(true);
      expect(createdWindows).toHaveLength(0);
      releasePurge();
      await teardown;
      await pending;
      await vi.waitFor(() => {
        expect(clearNonces).toHaveBeenCalledOnce();
        expect(storage.get('solid:origin-grants')).toEqual([]);
      });
      expect(cacheStore.size).toBe(0);
      expect(idbMeta.size).toBe(0);
    } finally {
      releaseResponse();
      releasePurge();
      await teardown;
      purge.mockRestore();
      clearNonces.mockRestore();
    }
  });

  it('uses a short session with no refresh token only until the actual expiry', async () => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const record = profileDb.state.records[0];
    const expiresAt = Date.now() + 20_000;
    record.session = { ...record.session!, refreshToken: null, expiresAt };
    const state = () => send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX);
    expect(await state()).toMatchObject({ isActive: true, webId: WEBID });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
    try {
      expect(await state()).toMatchObject({ isActive: false, webId: null });
      expect(profileDb.state.records[0].session).toBeNull();
      expect(fetchCalls).toEqual([]);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    408,
    429,
    500,
    502,
    503,
    504,
    599,
    'online transport error',
    'timeout',
    'interrupted response',
  ])('preserves the grant while refresh is unavailable (%s), without using the expired token', async (status) => {
    vi.stubGlobal('navigator', { onLine: true });
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    profileDb.state.records[0].session = session;
    const grants = structuredClone(storage.get('solid:origin-grants'));
    fetchImpl = async () => {
      if (status === 'online transport error') throw new TypeError('Failed to fetch');
      if (status === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
      if (typeof status === 'string')
        return new Response(
          new ReadableStream({
            start(c) {
              c.error(new TypeError('Connection lost'));
            },
          }),
        );
      return status === 429
        ? new Response(null, { status })
        : Response.json({ error: 'temporarily_unavailable' }, { status });
    };
    const state = () => send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      expect(await state()).toMatchObject({ isActive: false, webId: null });
      expect(profileDb.state.records[0].session).toEqual(session);
      expect(profileDb.state.records[0].profile.sessionState).toBe('active');
      expect(storage.get('solid:origin-grants')).toEqual(grants);
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
        isActive: true,
        webId: WEBID,
        providerUnavailable: true,
      });
      expect(chrome.alarms.create).toHaveBeenCalledWith('solid-session-refresh:1', {
        when: now + 30_000,
      });
      fetchImpl = async () => Response.json({ access_token: 'fresh', expires_in: 300 });
      clock.mockReturnValue(now + 29_999);
      const page = await state();
      expect(page).toMatchObject({ isActive: false, webId: null });
      expect(page).not.toHaveProperty('providerUnavailable');
      expect(
        await sendFetch(
          { url: 'https://alice.pod.example/page', stampedOrigin: APPX.origin },
          APPX,
        ),
      ).toMatchObject({ error: 'Not authenticated' });
      expect(fetchCalls.map(({ url }) => url)).toEqual([session.tokenEndpoint]);
      clock.mockReturnValue(now + 30_000);
      expect(await state()).toMatchObject({ isActive: true, webId: WEBID });
      expect(profileDb.state.records[0].session?.accessToken).toBe('fresh');
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).not.toHaveProperty(
        'providerUnavailable',
      );
      expect(fetchCalls.map(({ url }) => url)).toEqual([
        session.tokenEndpoint,
        session.tokenEndpoint,
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it('respects Retry-After across a worker restart and retries once on the alarm', async () => {
    await seedSession();
    await loadWorker();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const name = 'solid-session-refresh:1';
    const due = now + 92_000;
    let scheduledTime: number | undefined;
    Object.assign(chrome.alarms, {
      create: async (id: string, { when }: { when: number }) => {
        if (id === name) scheduledTime = when;
      },
      get: async (id: string) =>
        id === name && scheduledTime ? { name, scheduledTime } : undefined,
    });
    try {
      profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
      fetchImpl = async () => new Response(null, { status: 503, headers: { 'retry-after': '92' } });
      const state = () => send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
      expect(await state()).toMatchObject({
        isActive: true,
        webId: WEBID,
        providerUnavailable: true,
      });
      expect(scheduledTime).toBe(due);
      clock.mockReturnValue(due - 1);
      await loadWorker();
      expect(await state()).toMatchObject({ providerUnavailable: true });
      expect(fetchCalls).toHaveLength(1);
      clock.mockReturnValue(due);
      scheduledTime = undefined;
      fetchImpl = async () => Response.json({ access_token: 'fresh', refresh_token: 'next' });
      alarmListener({ name });
      alarmListener({ name });
      await vi.waitFor(() => expect(profileDb.state.records[0].session?.refreshToken).toBe('next'));
      expect(await state()).not.toHaveProperty('providerUnavailable');
      expect(fetchCalls).toHaveLength(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a rotated reply after a local persistence failure and does not redeem twice', async () => {
    await seedSession();
    await loadWorker();
    const session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    profileDb.state.records[0].session = session;
    const state = () => send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
    vi.spyOn(profileDb, 'write').mockRejectedValueOnce(new Error('Storage unavailable'));
    fetchImpl = async () => Response.json({ access_token: 'fresh', refresh_token: 'next' });
    expect(await state()).toEqual({ error: 'Profile storage unavailable.' });
    expect(profileDb.state.records[0].session).toEqual(session);
    expect(await state()).toMatchObject({ isActive: true, webId: WEBID });
    expect(profileDb.state.records[0].session?.refreshToken).toBe('next');
    expect(fetchCalls.map(({ url }) => url)).toEqual([session.tokenEndpoint]);
  });

  it('waits after a lost token rotation, then honours invalid_grant on the next attempt', async () => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    profileDb.state.records[0].session = session;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const submitted: (string | null)[] = [];
    try {
      fetchImpl = async (_url, init) => {
        submitted.push(new URLSearchParams(init?.body as URLSearchParams).get('refresh_token'));
        if (submitted.length === 1) throw new DOMException('Reply lost', 'TimeoutError');
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      };
      const state = () => send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
      expect(await state()).toMatchObject({ isActive: true, providerUnavailable: true });
      expect(profileDb.state.records[0].session).toEqual(session);
      expect(await state()).toMatchObject({ isActive: true, providerUnavailable: true });
      expect(submitted).toEqual([session.refreshToken]);
      clock.mockReturnValue(now + 30_001);
      expect(await state()).toMatchObject({ isActive: false, webId: null });
      expect(profileDb.state.records[0]).toMatchObject({ session: null, keyPair: null });
      expect(storage.get('solid:origin-grants')).toEqual([]);
      alarmListener({ name: 'solid-session-refresh:1' });
      expect(await state()).toMatchObject({ isActive: false });
      expect(submitted).toEqual([session.refreshToken, session.refreshToken]);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps an account signed in when its token runs out without a connection', async () => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    profileDb.state.records[0].session = session;
    fetchImpl = async () => {
      throw new TypeError('Failed to fetch');
    };
    vi.stubGlobal('navigator', { onLine: false });
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: true });
    expect(await send({ type: 'SOLID_GET_STATE', stampedOrigin: APPX.origin }, APPX)).toMatchObject(
      { isActive: false, webId: null },
    );
    expect(
      await sendFetch({ url: 'https://alice.pod.example/page', stampedOrigin: APPX.origin }, APPX),
    ).toMatchObject({ error: 'Not authenticated' });
    expect(fetchCalls).toEqual([]);
    expect(profileDb.state.records[0]).toMatchObject({
      profile: { sessionState: 'active' },
      session,
    });
    // Back online, the provider is asked again and its refusal counts.
    vi.stubGlobal('navigator', { onLine: true });
    fetchImpl = async () => new Response(null, { status: 401 });
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(profileDb.state.records[0]).toMatchObject({ profile: { sessionState: 'signed-out' } });
  });

  it('resolves an offline session on reconnect with no saves waiting', async () => {
    const online: (() => void)[] = [];
    vi.stubGlobal('addEventListener', (type: string, listen: () => void) => {
      if (type === 'online') online.push(listen);
    });
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    vi.stubGlobal('navigator', { onLine: false });
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: true });
    expect(fetchCalls).toHaveLength(0);
    fetchImpl = async () => new Response(null, { status: 401 });
    vi.stubGlobal('navigator', { onLine: true });
    for (const listen of online) listen();
    await vi.waitFor(() => expect(profileDb.state.records[0].session).toBeNull());
    expect(fetchCalls).toHaveLength(1);
  });

  it('retries a refresh interrupted by going offline, without handing out the expired token', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    await seedSession();
    await loadWorker();
    const session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    profileDb.state.records[0].session = session;
    fetchImpl = async () => {
      vi.stubGlobal('navigator', { onLine: false });
      throw new TypeError('Failed to fetch');
    };
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
      isActive: true,
      webId: WEBID,
    });
    expect(profileDb.state.records[0].session).toEqual(session);
    vi.stubGlobal('navigator', { onLine: true });
    fetchImpl = async () => Response.json({ access_token: 'fresh', expires_in: 300 });
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: true });
    expect(profileDb.state.records[0].session?.accessToken).toBe('fresh');
    expect(fetchCalls.map(({ url }) => url)).toEqual([
      session.tokenEndpoint,
      session.tokenEndpoint,
    ]);
  });

  it.each([
    ['rejection', () => new Response(null, { status: 401 })],
    ['bad request', () => new Response(null, { status: 400 })],
    ['forbidden', () => new Response(null, { status: 403 })],
    ['invalid client', () => Response.json({ error: 'invalid_client' }, { status: 502 })],
    [
      'busy reply with an explicit refusal',
      () => Response.json({ error: 'invalid_grant' }, { status: 503 }),
    ],
    ['error response', () => Response.json({ error: 'invalid_grant' })],
    ['missing access token', () => Response.json({ expires_in: 300 })],
    ['expired response', () => Response.json({ access_token: 'expired', expires_in: 0 })],
    ['empty rotated token', () => Response.json({ access_token: 'fresh', refresh_token: ' ' })],
    ['invalid lifetime', () => Response.json({ access_token: 'fresh', expires_in: '300' })],
    ['null lifetime', () => Response.json({ access_token: 'fresh', expires_in: null })],
  ] as const)('ends a session on a provider %s even when the connection drops', async (_, reply) => {
    vi.stubGlobal('navigator', { onLine: true });
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    fetchImpl = async () => {
      vi.stubGlobal('navigator', { onLine: false });
      return reply();
    };
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(profileDb.state.records[0]).toMatchObject({
      profile: { sessionState: 'signed-out' },
      session: null,
      keyPair: null,
    });
  });

  it('keeps the account after a lost nonce retry until an actual refusal arrives', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    let attempts = 0;
    fetchImpl = async () => {
      if (++attempts === 1)
        return new Response(null, { status: 401, headers: { 'DPoP-Nonce': 'next' } });
      vi.stubGlobal('navigator', { onLine: false });
      throw new TypeError('Connection ended');
    };
    const session = profileDb.state.records[0].session;
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
      isActive: true,
      webId: WEBID,
    });
    expect(attempts).toBe(2);
    expect(profileDb.state.records[0].session).toEqual(session);
    vi.stubGlobal('navigator', { onLine: true });
    fetchImpl = async () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(fetchCalls).toHaveLength(3);
    expect(profileDb.state.records[0].session).toBeNull();
  });

  it.each([
    'form-fill revocation',
    'session write',
    'persistent write failure',
  ])('keeps a refused session out of use through a failure at %s', async (stage) => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    let refused = false;
    const local = vi.spyOn(chrome.storage.local, 'set').mockImplementation(async (items) => {
      if (stage === 'form-fill revocation' && !refused && 'solid:formfill-grants' in items) {
        refused = true;
        throw new Error('Cannot write');
      }
      return set(items);
    });
    const write = vi.spyOn(profileDb, 'write');
    if (stage === 'session write') write.mockRejectedValueOnce(new Error('Cannot write'));
    if (stage === 'persistent write failure') write.mockRejectedValue(new Error('Cannot write'));
    fetchImpl = async () => {
      vi.stubGlobal('navigator', { onLine: false });
      return new Response(null, { status: 401 });
    };
    try {
      const reply = await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
      if (stage === 'session write') expect(reply).toMatchObject({ isActive: false });
      else expect(reply.error).toBe('Profile storage unavailable.');
      if (stage === 'form-fill revocation') expect(refused).toBe(true);
      else expect(write).toHaveBeenCalledTimes(2);
      if (stage !== 'persistent write failure')
        expect(profileDb.state.records[0].session).toBeNull();
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
        isActive: false,
      });
      expect(await send({ type: 'SOLID_PROFILES_LIST' }, EXT_SENDER)).toMatchObject({
        profiles: [{ sessionState: 'signed-out' }],
      });
      expect(storage.get('solid:origin-grants')).toEqual([]);
      vi.stubGlobal('navigator', { onLine: true });
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
        isActive: false,
      });
      expect(fetchCalls).toHaveLength(1);
    } finally {
      write.mockRestore();
      local.mockRestore();
    }
  });

  it.each([
    ['a refusal', () => new Response(null, { status: 401 })],
    ['an invalid grant', () => Response.json({ error: 'invalid_grant' })],
    ['an empty token document', () => Response.json(null)],
    ['an unreadable token document', () => new Response('{')],
    [
      'an invalid grant with a nonce',
      () =>
        Response.json(
          { error: 'invalid_grant' },
          { status: 400, headers: { 'DPoP-Nonce': 'fresh' } },
        ),
    ],
  ] as const)('honours %s received as the last tab closes', async (_, reply) => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    fetchImpl = async () => {
      const answer = reply();
      vi.stubGlobal('navigator', { onLine: false });
      removedTab(75);
      return answer;
    };
    const result = await request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    expect(result).toMatchObject({ error: expect.any(String) });
    await vi.waitFor(() => expect(profileDb.state.records[0].session).toBeNull());
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(fetchCalls).toHaveLength(1);
  });

  it.each([
    'once',
    'until wake',
  ])('honours a refusal if the profile cannot be read %s', async (howLong) => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const read = vi.spyOn(profileDb, 'read');
    fetchImpl = async () => {
      const failed = new Error('Cannot read');
      if (howLong === 'once') read.mockRejectedValueOnce(failed);
      else read.mockRejectedValue(failed);
      vi.stubGlobal('navigator', { onLine: false });
      return new Response(null, { status: 401 });
    };
    try {
      const reply = await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
      if (howLong === 'once') {
        expect(reply.isActive).toBe(false);
        expect(profileDb.state.records[0].session).toBeNull();
      } else {
        expect(reply.error).toBe('Profile storage unavailable.');
        expect(storage.get('solid:pending-sign-outs')).toEqual(['1']);
      }
    } finally {
      read.mockRestore();
    }
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    await loadWorker();
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(profileDb.state.records[0]).toMatchObject({ session: null, keyPair: null });
    expect(storage.has('solid:pending-sign-outs')).toBe(false);
    expect(fetchCalls).toHaveLength(1);
  });

  it('finishes signing out on the next wake if the profile database could not store the refusal', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const write = vi.spyOn(profileDb, 'write').mockRejectedValue(new Error('Cannot write'));
    fetchImpl = async () => {
      vi.stubGlobal('navigator', { onLine: false });
      return new Response(null, { status: 401 });
    };
    try {
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
        error: 'Profile storage unavailable.',
      });
      expect(write).toHaveBeenCalledTimes(2);
      expect(profileDb.state.records[0].profile.sessionState).toBe('active');
      expect(storage.get('solid:pending-sign-outs')).toEqual(['1']);
    } finally {
      write.mockRestore();
    }
    await loadWorker();
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(profileDb.state.records[0]).toMatchObject({
      profile: { sessionState: 'signed-out' },
      session: null,
      keyPair: null,
    });
    expect(fetchCalls).toHaveLength(1);
    expect(storage.has('solid:pending-sign-outs')).toBe(false);
  });

  it.each([
    'set',
    'remove',
  ] as const)('finishes a refused refresh if local storage cannot %s the recovery record', async (stage) => {
    await seedSession();
    await loadWorker();
    const key = 'solid:pending-sign-outs';
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    fetchImpl = async () => new Response(null, { status: 401 });
    const area = chrome.storage.local;
    const set = area.set.bind(area);
    const remove = area.remove.bind(area);
    const failure = new Error('Storage unavailable');
    let failed = false;
    const saving = vi.spyOn(area, 'set').mockImplementation(async (items) => {
      if (stage === 'set' && key in items) {
        failed = true;
        throw failure;
      }
      return set(items);
    });
    const clearing = vi
      .spyOn(area, 'remove')
      .mockImplementation(async (item: string | string[]) => {
        if (stage === 'remove' && (typeof item === 'string' ? item === key : item.includes(key))) {
          failed = true;
          throw failure;
        }
        return remove(item);
      });
    try {
      const reply = await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER);
      if (stage === 'set') expect(reply).toMatchObject({ isActive: false });
      else expect(reply.error).toBe('Profile storage unavailable.');
      expect(failed).toBe(true);
      expect(profileDb.state.records[0]).toMatchObject({
        profile: { sessionState: 'signed-out' },
        session: null,
        keyPair: null,
      });
    } finally {
      saving.mockRestore();
      clearing.mockRestore();
    }
    await loadWorker();
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(storage.has(key)).toBe(false);
    expect(fetchCalls).toHaveLength(1);
  });

  it('does not start a second redemption while the first refusal is being recorded after tab closure', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const { ProfileStore: Store } = await import('../src/background/core/profile-store');
    const session = Store.prototype.session;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let checking = false;
    fetchImpl = async () => {
      if (checking) return Response.json({ access_token: 'replacement', expires_in: 3600 });
      vi.spyOn(Store.prototype, 'session').mockImplementationOnce(async function (
        this: ProfileStore,
        id,
      ) {
        checking = true;
        await held;
        return session.call(this, id);
      });
      return new Response(null, { status: 401 });
    };
    const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    try {
      await vi.waitFor(() => expect(checking).toBe(true));
      removedTab(75);
      expect(await pending).toHaveProperty('error');
      expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({
        isActive: false,
      });
      expect(fetchCalls).toHaveLength(1);
    } finally {
      release();
    }
    await vi.waitFor(() => expect(profileDb.state.records[0].session).toBeNull());
  });

  it('finishes a refusal when the last tab closes during the check for replacement credentials', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const { ProfileStore: Store } = await import('../src/background/core/profile-store');
    const session = Store.prototype.session;
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async () => {
      vi.spyOn(Store.prototype, 'session').mockImplementationOnce(async function (
        this: ProfileStore,
        id,
      ) {
        enter();
        await held;
        return session.call(this, id);
      });
      vi.stubGlobal('navigator', { onLine: false });
      return new Response(null, { status: 401 });
    };
    const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    try {
      await entered;
      removedTab(75);
      expect(await pending).toMatchObject({ error: expect.any(String) });
    } finally {
      release();
    }
    await vi.waitFor(() => expect(profileDb.state.records[0].session).toBeNull());
    expect(await send({ type: 'SOLID_GET_STATE' }, EXT_SENDER)).toMatchObject({ isActive: false });
    expect(fetchCalls).toHaveLength(1);
  });

  it.each([
    'form-fill revocation',
    'profile persistence',
  ])('finishes validated refresh teardown after cancelling its waiter during %s', async (stage) => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    fetchImpl = async () => new Response(null, { status: 401 });
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    const storageWrite = vi.spyOn(chrome.storage.local, 'set').mockImplementation(async (items) => {
      if (stage === 'form-fill revocation' && 'solid:formfill-grants' in items) {
        entered();
        await held;
      }
      return set(items);
    });
    const write = profileDb.write.bind(profileDb);
    const profileWrite = vi
      .spyOn(profileDb, 'write')
      .mockImplementationOnce(async (state, signal) => {
        if (stage === 'profile persistence') {
          entered();
          await held;
        }
        return write(state, signal);
      });
    const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    try {
      await started;
      // Cancellation must already have detached this refresh's own operation, before
      // either persistence seam finishes, without aborting the validated teardown.
      await vi.waitFor(() => expect(fetchCalls[0].init?.signal?.aborted).toBe(true));
      expect(await pending).toMatchObject({ requestId: 'internal', error: expect.any(String) });
      expect(fetchCalls[0].init?.signal?.aborted).toBe(true);
      release();
      await vi.waitFor(() => {
        expect(profileDb.state.records[0]).toMatchObject({
          profile: { sessionState: 'signed-out' },
          session: null,
          keyPair: null,
        });
        expect(storage.get('solid:origin-grants')).toEqual([]);
      });
      expect(fetchCalls).toHaveLength(1);
      expect(createdWindows).toHaveLength(0);
    } finally {
      release();
      await pending;
      storageWrite.mockRestore();
      profileWrite.mockRestore();
    }
  });

  it.each([
    'close tab',
    'deadline',
  ])('cancels a profile-queue wait on %s without starting preflight later', async (ending) => {
    await seedSession();
    await loadWorker();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const write = profileDb.write.bind(profileDb);
    vi.spyOn(profileDb, 'write').mockImplementationOnce(async (state) => {
      entered();
      await held;
      return write(state);
    });
    const removing = send({ type: 'SOLID_PROFILE_REMOVE', profileId: '1' }, EXT_SENDER);
    await started;
    vi.useFakeTimers();
    try {
      const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
      await vi.advanceTimersByTimeAsync(0);
      if (ending === 'close tab') removedTab(75);
      else await vi.advanceTimersByTimeAsync(10_000);
      expect(await pending).toMatchObject({ requestId: 'internal', error: expect.any(String) });
      expect(vi.getTimerCount()).toBe(0);
      release();
      expect((await removing).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchCalls).toHaveLength(0);
      expect(createdWindows).toHaveLength(0);
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it('keeps a shared refresh alive for another origin after one request closes its tab', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    let release!: (response: Response) => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetchImpl = async (url) => {
      if (url === 'https://idp.example/token') {
        started();
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return new Response('');
    };
    const first = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    await entered;
    const { ProfileStore: WorkerStore } = await import('../src/background/core/profile-store');
    const session = WorkerStore.prototype.session;
    let joined!: () => void;
    const joining = new Promise<void>((resolve) => {
      joined = resolve;
    });
    vi.spyOn(WorkerStore.prototype, 'session').mockImplementationOnce(async function (
      this: ProfileStore,
      id,
    ) {
      const result = await session.call(this, id);
      joined();
      return result;
    });
    const other = { origin: 'https://other.example', url: 'https://other.example/app' };
    const second = request([dataClass], other);
    await joining;
    // Let the second ensureSession attach to the in-flight redemption.
    await new Promise((resolve) => setTimeout(resolve, 0));
    removedTab(75);
    expect(await first).toMatchObject({ error: expect.any(String) });
    expect(fetchCalls[0].init?.signal?.aborted).toBe(false);
    release(
      Response.json({
        access_token: 'shared-access',
        refresh_token: 'shared-refresh',
        expires_in: 3600,
      }),
    );
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    await deny();
    expect((await second).ok).toBe(false);
    expect(profileDb.state.records[0].session?.accessToken).toBe('shared-access');
    expect(fetchCalls.filter((call) => call.url === 'https://idp.example/token')).toHaveLength(1);
  });

  it.each([
    'close tab',
    'deadline',
    'revoke',
  ])('cancels a stalled refresh on %s and fences its late success', async (ending) => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const before = structuredClone(profileDb.state);
    vi.useFakeTimers();
    let release!: (response: Response) => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetchImpl = async () => {
      started();
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    };
    try {
      const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
      await entered;
      const signal = fetchCalls[0].init?.signal;
      expect(fetchCalls[0].url).toBe('https://idp.example/token');
      expect(signal).toBeInstanceOf(AbortSignal);
      if (ending === 'close tab') removedTab(75);
      else if (ending === 'deadline') await vi.advanceTimersByTimeAsync(10_000);
      else await send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
      expect(await pending).toMatchObject({ requestId: 'internal', error: expect.any(String) });
      expect(signal!.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      release(
        Response.json({
          access_token: 'late-access',
          refresh_token: 'late-refresh',
          expires_in: 3600,
        }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(profileDb.state).toEqual(before);
      expect(fetchCalls).toHaveLength(1);
      expect(createdWindows).toHaveLength(0);
      expect(cacheStore.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    'close tab',
    'deadline',
    'grant expiry changed',
    'expired handoff',
  ] as const)('cancels a refresh during persistence on %s and hands the rotated chain to a later request', async (ending) => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const before = structuredClone(profileDb.state);
    const write = profileDb.write.bind(profileDb);
    let release!: () => void;
    let started!: () => void;
    let writeSignal: AbortSignal | undefined;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(profileDb, 'write').mockImplementationOnce(async (state, signal) => {
      writeSignal = signal;
      started();
      await held;
      return write(state, signal);
    });
    fetchImpl = async (url) =>
      url === 'https://idp.example/token'
        ? Response.json({
            access_token: 'rotated-access',
            refresh_token: 'rotated-refresh',
            expires_in: 3600,
          })
        : new Response('');
    vi.useFakeTimers();
    try {
      const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
      await entered;
      if (ending !== 'deadline') removedTab(75);
      else await vi.advanceTimersByTimeAsync(10_000);
      const result = await pending;
      expect(result).toMatchObject({ error: expect.any(String) });
      expect(JSON.stringify(result)).not.toContain('rotated');
      expect(writeSignal?.aborted).toBe(true);
      expect(createdWindows).toHaveLength(0);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(profileDb.state).toEqual(before);
      if (ending === 'grant expiry changed') {
        storage.set('solid:origin-grants', [
          {
            profileId: '1',
            origin: APPX.origin,
            createdAt: Date.now(),
            scope: { pods: [] },
          },
        ]);
        expect(
          await send(
            {
              type: 'SOLID_ORIGIN_GRANT_EXPIRY',
              origin: APPX.origin,
              expiresAt: Date.now() + 60_000,
            },
            EXT_SENDER,
          ),
        ).toHaveProperty('ok', true);
      }
      if (ending === 'expired handoff') {
        vi.setSystemTime(Date.now() + 3600_000);
        fetchImpl = async (url, init) => {
          if (url !== 'https://idp.example/token') return new Response('');
          expect(new URLSearchParams(init?.body as URLSearchParams).get('refresh_token')).toBe(
            'rotated-refresh',
          );
          return Response.json({
            access_token: 'next-access',
            refresh_token: 'next-refresh',
            expires_in: 3600,
          });
        };
      }
      // A completed redemption is retained only inside the worker. The next live request
      // persists it without trying to redeem the now-spent refresh token again.
      const other = { origin: 'https://recovery.example', url: 'https://recovery.example/app' };
      const next = request([dataClass], other);
      await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
      expect(profileDb.state.records[0].session?.refreshToken).toBe(
        ending === 'expired handoff' ? 'next-refresh' : 'rotated-refresh',
      );
      expect(fetchCalls.filter((call) => call.url === 'https://idp.example/token')).toHaveLength(
        ending === 'expired handoff' ? 2 : 1,
      );
      await deny();
      expect((await next).ok).toBe(false);
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it('fails the cancelled request when a token commit won the abort race and preserves that chain', async () => {
    await seedSession();
    await loadWorker();
    profileDb.state.records[0].session = { ...profileDb.state.records[0].session!, expiresAt: 0 };
    const write = profileDb.write.bind(profileDb);
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(profileDb, 'write').mockImplementationOnce(async (state) => {
      await write(state);
      started();
      await held;
    });
    fetchImpl = async (url) =>
      url === 'https://idp.example/token'
        ? Response.json({
            access_token: 'committed-access',
            refresh_token: 'committed-refresh',
            expires_in: 3600,
          })
        : new Response('');
    const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    await entered;
    removedTab(75);
    expect(await pending).toMatchObject({ error: expect.any(String) });
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(profileDb.state.records[0].session?.refreshToken).toBe('committed-refresh');
    const next = request([dataClass], {
      origin: 'https://recovery.example',
      url: 'https://recovery.example/app',
    });
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    await deny();
    expect((await next).ok).toBe(false);
    expect(fetchCalls.filter((call) => call.url === 'https://idp.example/token')).toHaveLength(1);
  });

  it.each([
    'session',
    'origin grant',
  ] as const)('bounds the final %s lookup, retains targets with truncation and fences its late continuation', async (lookup) => {
    await seedSession();
    await loadWorker();
    const { ProfileStore: WorkerStore } = await import('../src/background/core/profile-store');
    const { OriginGrantStore } = await import('../src/background/core/origin-grant');
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async (url) => {
      if (url === WEBID)
        return new Response(`<${WEBID}> <${solid}publicTypeIndex> <${privateIndex}> .`);
      if (lookup === 'session') {
        const session = WorkerStore.prototype.session;
        vi.spyOn(WorkerStore.prototype, 'session').mockImplementationOnce(async function (
          this: ProfileStore,
          id,
        ) {
          started();
          await held;
          return session.call(this, id);
        });
      } else {
        const list = OriginGrantStore.prototype.list;
        vi.spyOn(OriginGrantStore.prototype, 'list').mockImplementationOnce(async function (
          this: InstanceType<typeof OriginGrantStore>,
        ) {
          started();
          await held;
          return list.call(this);
        });
      }
      return new Response(
        `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      );
    };
    vi.useFakeTimers();
    try {
      const pending = request();
      await entered;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(createdWindows).toHaveLength(1);
      const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
      const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
      expect(view.classes).toMatchObject([
        { truncated: true, targets: [{ url: `${pod}/finance/` }] },
      ]);
      expect(fetchCalls).toHaveLength(2);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(createdWindows).toHaveLength(1);
      expect(fetchCalls).toHaveLength(2);
      await deny();
      expect((await pending).ok).toBe(false);
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it.each([
    'close tab',
    'revoke',
  ] as const)('fences cancellation during final authority lookup on %s', async (ending) => {
    await seedSession();
    await loadWorker();
    const { ProfileStore: WorkerStore } = await import('../src/background/core/profile-store');
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchImpl = async (url) => {
      if (url === WEBID)
        return new Response(`<${WEBID}> <${solid}publicTypeIndex> <${privateIndex}> .`);
      const session = WorkerStore.prototype.session;
      vi.spyOn(WorkerStore.prototype, 'session').mockImplementationOnce(async function (
        this: ProfileStore,
        id,
      ) {
        started();
        await held;
        return session.call(this, id);
      });
      return new Response(
        `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      );
    };
    const pending = request([dataClass], { ...APPX, tab: { id: 75, url: APPX.url } });
    await entered;
    if (ending === 'close tab') removedTab(75);
    else await send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
    expect(await pending).toMatchObject({ error: expect.any(String) });
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(createdWindows).toHaveLength(0);
    expect(fetchCalls).toHaveLength(2);
  });

  it.each([
    'preflight',
    'final authority',
  ] as const)('bounds the page resolveClass %s await and fences its late completion', async (phase) => {
    await seedSession();
    storage.set('solid:granted-origins', [APPX.origin]);
    await loadWorker();
    const { ProfileStore: WorkerStore } = await import('../src/background/core/profile-store');
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holdSession = () => {
      const session = WorkerStore.prototype.session;
      vi.spyOn(WorkerStore.prototype, 'session').mockImplementationOnce(async function (
        this: ProfileStore,
        id,
      ) {
        started();
        await held;
        return session.call(this, id);
      });
    };
    if (phase === 'preflight') holdSession();
    fetchImpl = async (url) => {
      if (url === WEBID)
        return new Response(`<${WEBID}> <${solid}publicTypeIndex> <${privateIndex}> .`);
      holdSession();
      return new Response(
        `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      );
    };
    vi.useFakeTimers();
    try {
      const pending = send(
        {
          type: 'SOLID_RESOLVE_CLASS',
          requestId: 'page-resolve',
          classIRI: dataClass,
          stampedOrigin: APPX.origin,
        },
        APPX,
      );
      await entered;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await pending).toMatchObject({ requestId: 'page-resolve', error: expect.any(String) });
      expect(vi.getTimerCount()).toBe(0);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchCalls).toHaveLength(phase === 'preflight' ? 0 : 2);
      expect(cacheStore.size).toBe(0);
    } finally {
      release();
      vi.useRealTimers();
    }
  });

  it('charges nonce re-sends against the same 128 network reads and discards the last challenge', async () => {
    await seedSession();
    await loadWorker();
    const attempts = new Set<string>();
    const cancelled = vi.fn();
    fetchImpl = async (url) => {
      if (url === WEBID)
        return new Response(
          `<${WEBID}> <${solid}privateTypeIndex> ${Array.from({ length: 70 }, (_, i) => `<${pod}/index${i}>`).join(', ')} .`,
        );
      if (!attempts.has(url)) {
        attempts.add(url);
        return new Response(new ReadableStream({ cancel: cancelled }), {
          status: 401,
          headers: { 'WWW-Authenticate': 'DPoP error="use_dpop_nonce"', 'DPoP-Nonce': 'fresh' },
        });
      }
      return new Response(
        `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${url}/target/> .`,
      );
    };
    const pending = request();
    await firstWindow;
    expect(createdWindows).toHaveLength(1);
    try {
      const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
      const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
      expect(view.classes).toMatchObject([{ truncated: true, targets: expect.any(Array) }]);
      expect((view.classes as { targets: unknown[] }[])[0].targets).toHaveLength(63);
      expect(fetchCalls).toHaveLength(128);
      expect(cancelled).toHaveBeenCalledTimes(64);
      expect(fetchCalls.every((call) => call.init?.signal?.aborted)).toBe(true);
    } finally {
      await deny();
    }
    expect((await pending).ok).toBe(false);
  });

  it('cleans a streamed nonce challenge and its transport before consent denial', async () => {
    await seedSession();
    await loadWorker();
    const cancel = vi.fn();
    let challenged = false;
    fetchImpl = async (url) => {
      if (url === WEBID)
        return new Response(`<${WEBID}> <${solid}privateTypeIndex> <${privateIndex}> .`);
      if (!challenged) {
        challenged = true;
        return new Response(new ReadableStream({ cancel }), {
          status: 401,
          headers: { 'WWW-Authenticate': 'DPoP error="use_dpop_nonce"', 'DPoP-Nonce': 'fresh' },
        });
      }
      expect(cancel).toHaveBeenCalledOnce();
      return new Response(
        `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      );
    };
    const pending = request();
    await firstWindow;
    expect(createdWindows).toHaveLength(1);
    await deny();
    expect((await pending).ok).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchCalls).toHaveLength(4);
    expect(fetchCalls.every((call) => call.init?.signal?.aborted)).toBe(true);
  });

  it('reads preferences before first consent, authenticates only pod documents, and exposes no bytes to page or replica', async () => {
    await seedSession();
    await loadWorker();
    const docs: Record<string, string> = {
      [WEBID]: `<${WEBID}> <http://www.w3.org/ns/pim/space#preferencesFile> <${prefs}> .`,
      [prefs]: `<${WEBID}> <${solid}privateTypeIndex> <${privateIndex}>; <${solid}publicTypeIndex> <https://public.example/index> .\n<> <https://example.test/secret> "${secret}" .`,
      [privateIndex]: `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      'https://public.example/index': '',
    };
    fetchImpl = async (url) =>
      new Response(docs[url] ?? '', { headers: { 'dpop-nonce': 'internal-nonce' } });
    const pending = request();
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    try {
      const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
      expect(await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, APPX)).toBeNull();
      const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
      expect(view.classes).toMatchObject([
        { targets: [{ url: `${pod}/finance/`, kind: 'container' }] },
      ]);
      for (const call of fetchCalls) {
        expect(call.init).toMatchObject({
          method: 'GET',
          redirect: 'manual',
          credentials: 'omit',
          cache: 'no-store',
        });
        expect(new Headers(call.init?.headers).has('Authorization')).toBe(
          call.url === prefs || call.url === privateIndex || call.url === `${pod}/finance/`,
        );
      }
      expect(cacheStore.size).toBe(0);
      expect(idbMeta.size).toBe(0);
      expect(idbNonces.size).toBe(0);
      expect(JSON.stringify([...storage.values(), view])).not.toContain(secret);
      expect(JSON.stringify([...storage.values(), view])).not.toContain('internal-nonce');
    } finally {
      await deny();
    }
    expect(await pending).toEqual({ requestId: 'internal', ok: false, grants: [] });
  });

  it.each([
    'revoke',
    'close tab',
    'navigate tab',
  ])('cancels a stalled first-consent discovery on %s', async (change) => {
    await seedSession();
    await loadWorker();
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetchImpl = async () => {
      started();
      return new Promise(() => {});
    };
    const sender = { ...APPX, tab: { id: 75, url: `${APPX.origin}/app` } };
    const pending = request([dataClass], sender);
    await entered;
    if (change === 'revoke')
      await send({ type: 'SOLID_DISCONNECT', stampedOrigin: APPX.origin }, APPX);
    else if (change === 'close tab') removedTab(75);
    else {
      updatedTab(75, { url: `${APPX.origin}/same-origin` });
      expect(fetchCalls[0].init?.signal?.aborted).toBe(false);
      updatedTab(75, { url: 'https://other.example/' });
    }
    expect(await pending).toMatchObject({ requestId: 'internal', error: expect.any(String) });
    expect(fetchCalls[0].init?.signal?.aborted).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    expect(createdWindows).toHaveLength(0);
    expect(cacheStore.size).toBe(0);
  });

  it('shares the request budget and document cache across classes and still opens truncated consent', async () => {
    await seedSession();
    await loadWorker();
    const classes = [dataClass, 'https://example.test/Second'];
    fetchImpl = async (url) =>
      new Response(
        url === WEBID
          ? `<${WEBID}> <${solid}publicTypeIndex> ${Array.from({ length: 130 }, (_, i) => `<${pod}/index${i}>`).join(', ')} .`
          : `<#r> <${solid}forClass> <${dataClass}>; <${solid}instanceContainer> <${pod}/finance/> .`,
      );
    const pending = request(classes);
    await vi.waitFor(() => expect(createdWindows).toHaveLength(1));
    try {
      const consentId = new URL(createdWindows[0]).searchParams.get('consentId');
      const view = await send({ type: 'SOLID_GET_PENDING_CONSENT', consentId }, EXT_SENDER);
      expect(view.classes).toMatchObject([
        { dataClass, truncated: true, targets: [{ url: `${pod}/finance/` }] },
        { dataClass: classes[1], truncated: true, targets: [] },
      ]);
      expect(fetchCalls).toHaveLength(128);
      expect(fetchCalls.filter((call) => call.url === WEBID)).toHaveLength(1);
      expect(cacheStore.size).toBe(0);
    } finally {
      await deny();
    }
    expect((await pending).ok).toBe(false);
  });
});
