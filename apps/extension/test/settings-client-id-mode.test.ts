// AUTHORED-BY Claude Fable 5.2
//
// The trusted `clientIdMode` setting AS WIRED INTO the service worker: these drive the real
// `chrome.runtime.onMessage` listener with an in-memory `chrome.storage.local` and a
// captured `fetch`. Only this extension's own settings page may read or write the setting;
// a web page, a content script, another extension, any other extension page and a malformed
// value all leave it unchanged. A change applies to the next sign-in and leaves signed-in
// profiles as they were.

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PUBLISHED_CLIENT_ID_URL } from '../src/background/client-id';
import type { StoredDpopKeyRecord } from '../src/background/core/dpop-key-db';
import { ProfileStore } from '../src/background/core/profile-store';
import {
  CLIENT_ID_MODES,
  DEFAULT_CLIENT_ID_MODE,
  isClientIdMode,
  loadClientIdMode,
  saveClientIdMode,
} from '../src/background/session-store';
import { SAVE_DEFAULTS } from '../src/shared/save';
import { MemoryProfileDb, profileCredentials } from './profile-fixtures';

let profileDb: MemoryProfileDb;
vi.mock('../src/background/profile-db', () => ({
  ProfileDb: { open: async () => profileDb },
}));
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
class FakeReplicaDb {
  static async open() {
    return new FakeReplicaDb();
  }
  async getMetadata() {
    return undefined;
  }
  async putMetadata() {}
  async deleteMetadata() {}
  async getMetadataByWebId() {
    return [];
  }
  async deleteMetadataByWebId() {}
  async clearMetadata() {}
  async getNonce() {
    return undefined;
  }
  async setNonce() {}
  async clearNonces() {}
  close() {}
}
vi.mock('../src/background/core/replica-db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/background/core/replica-db')>();
  return { ...actual, ReplicaDb: FakeReplicaDb };
});

interface Sender {
  id?: string;
  origin?: string;
  url?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
}
type Listener = (message: unknown, sender: Sender, respond: (r: unknown) => void) => unknown;

const EXTENSION_ID = 'abcdefghijklmnopabcdefghijklmnop';
const OTHER_EXTENSION_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const ORIGIN = `chrome-extension://${EXTENSION_ID}`;
const SETTINGS_URL = `${ORIGIN}/options/options.html`;
const KEY = 'solid:client-id-mode';
const webId = 'https://alice.example/profile/card#me';
const issuer = 'https://issuer.example/';
const registrationEndpoint = `${issuer}register`;

let storage: Map<string, unknown>;
let listeners: Listener[];
let externalListeners: unknown[];
let fetchCalls: string[];
let launch: ReturnType<typeof vi.fn>;

const settingsPage: Sender = {
  id: EXTENSION_ID,
  origin: ORIGIN,
  url: SETTINGS_URL,
  frameId: 0,
  tab: { id: 7, url: SETTINGS_URL },
};
const popup: Sender = { id: EXTENSION_ID, origin: ORIGIN, url: `${ORIGIN}/popup/popup.html` };

function installChrome(): void {
  storage = new Map();
  listeners = [];
  externalListeners = [];
  fetchCalls = [];
  launch = vi.fn((_options: unknown, callback: (url?: string) => void) => callback(undefined));
  vi.stubGlobal('chrome', {
    runtime: {
      id: EXTENSION_ID,
      lastError: undefined,
      getURL: (path: string) => `${ORIGIN}/${path}`,
      onMessage: { addListener: (fn: Listener) => listeners.push(fn) },
      onMessageExternal: { addListener: (fn: unknown) => externalListeners.push(fn) },
      onConnectExternal: { addListener: (fn: unknown) => externalListeners.push(fn) },
      onInstalled: { addListener: () => {} },
      sendMessage: async () => {},
    },
    storage: {
      local: {
        get: async (key: string) => (storage.has(key) ? { [key]: storage.get(key) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, v);
        },
        remove: async (key: string) => {
          storage.delete(key);
        },
      },
    },
    tabs: { query: async () => [], get: async () => undefined, sendMessage: async () => {} },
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
    identity: {
      getRedirectURL: () => `https://${EXTENSION_ID}.chromiumapp.org/`,
      launchWebAuthFlow: launch,
    },
  });
  // Sign-in discovery fixtures. The published Client ID Document is absent (finding 1.4).
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url === webId)
        return new Response(
          `<${webId}> <http://www.w3.org/ns/solid/terms#oidcIssuer> <${issuer}>.`,
        );
      if (url === `${issuer}.well-known/openid-configuration`)
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}authorize`,
          token_endpoint: `${issuer}token`,
          jwks_uri: `${issuer}jwks`,
          registration_endpoint: registrationEndpoint,
        });
      if (url === registrationEndpoint) return Response.json({ client_id: 'fixture-dcr-client' });
      return new Response('not found', { status: 404 });
    }),
  );
}

function send(message: unknown, sender: Sender): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    for (const listener of listeners) {
      if (listener(message, sender, (r) => resolve(r as Record<string, unknown>))) return;
    }
    resolve({ error: 'no listener handled' });
  });
}
/** `from` lists the sender explicitly so that an absent sender is delivered as absent. */
const setMode = (clientIdMode: unknown, ...from: [Sender?]) =>
  send(
    { type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE', clientIdMode },
    (from.length ? from[0] : settingsPage) as Sender,
  );

async function loadWorker(): Promise<void> {
  listeners.length = 0;
  vi.resetModules();
  await import('../src/background/service-worker');
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  profileDb = new MemoryProfileDb();
  idbDpopKey = undefined;
  installChrome();
});

describe('clientIdMode storage', () => {
  it('keeps dcr as the default and round-trips each mode of the closed set', async () => {
    expect(DEFAULT_CLIENT_ID_MODE).toBe('dcr');
    expect([...CLIENT_ID_MODES].sort()).toEqual(['dcr', 'document']);
    expect(await loadClientIdMode()).toBe('dcr');
    for (const mode of CLIENT_ID_MODES) {
      await saveClientIdMode(mode);
      expect(storage.get(KEY)).toBe(mode);
      expect(await loadClientIdMode()).toBe(mode);
    }
  });

  it.each([
    undefined,
    null,
    '',
    'DCR',
    'document ',
    'none',
    0,
    true,
    ['dcr'],
    { toString: () => 'dcr' },
    new String('document'),
  ])('refuses to store the malformed value %j', async (value) => {
    expect(isClientIdMode(value)).toBe(false);
    await expect(saveClientIdMode(value)).rejects.toThrow('Invalid clientIdMode');
    expect(storage.has(KEY)).toBe(false);
  });
});

describe('settings messages (real service-worker listener)', () => {
  it('reports the default and saves each mode from the settings page', async () => {
    await loadWorker();
    expect(await send({ type: 'SOLID_SETTINGS_GET' }, settingsPage)).toEqual({
      ok: true,
      clientIdMode: 'dcr',
      saveDefaults: SAVE_DEFAULTS,
    });
    expect(storage.has(KEY)).toBe(false);
    expect(await setMode('document')).toEqual({
      ok: true,
      clientIdMode: 'document',
      saveDefaults: SAVE_DEFAULTS,
    });
    expect(storage.get(KEY)).toBe('document');
    expect(await send({ type: 'SOLID_SETTINGS_GET' }, settingsPage)).toEqual({
      ok: true,
      clientIdMode: 'document',
      saveDefaults: SAVE_DEFAULTS,
    });
    expect(await setMode('dcr')).toEqual({
      ok: true,
      clientIdMode: 'dcr',
      saveDefaults: SAVE_DEFAULTS,
    });
    expect(storage.get(KEY)).toBe('dcr');
  });

  it('accepts the settings page with a query or fragment, and without a reported tab', async () => {
    await loadWorker();
    for (const [mode, sender] of [
      ['document', { ...settingsPage, url: `${SETTINGS_URL}?from=menu#modes` }],
      ['dcr', { id: EXTENSION_ID, origin: ORIGIN, url: SETTINGS_URL }],
    ] as const) {
      expect(await setMode(mode, sender)).toEqual({
        ok: true,
        clientIdMode: mode,
        saveDefaults: SAVE_DEFAULTS,
      });
      expect(storage.get(KEY)).toBe(mode);
    }
  });

  const page = 'https://attacker.example';
  const refused: Array<[string, Sender | undefined]> = [
    ['a missing sender', undefined],
    ['an empty sender', {}],
    ['a web page', { origin: page, url: `${page}/`, tab: { id: 1, url: `${page}/` } }],
    [
      'a content script on a web page (this extension id, page origin)',
      {
        id: EXTENSION_ID,
        origin: page,
        url: `${page}/`,
        frameId: 0,
        tab: { id: 1, url: `${page}/` },
      },
    ],
    [
      'a content script that omits its origin',
      { id: EXTENSION_ID, url: `${page}/options/options.html`, tab: { id: 1, url: `${page}/` } },
    ],
    [
      'a web page whose path imitates the settings page',
      { id: EXTENSION_ID, origin: page, url: `${page}/options/options.html` },
    ],
    ['an opaque (sandboxed) frame', { id: EXTENSION_ID, origin: 'null', url: SETTINGS_URL }],
    [
      'another extension',
      {
        id: OTHER_EXTENSION_ID,
        origin: `chrome-extension://${OTHER_EXTENSION_ID}`,
        url: `chrome-extension://${OTHER_EXTENSION_ID}/options/options.html`,
      },
    ],
    [
      'another extension claiming this origin and URL',
      { id: OTHER_EXTENSION_ID, origin: ORIGIN, url: SETTINGS_URL },
    ],
    [
      'a sender with this origin and URL but no extension id',
      { origin: ORIGIN, url: SETTINGS_URL },
    ],
    [
      'a sender with this id and URL but no attested origin',
      { id: EXTENSION_ID, url: SETTINGS_URL },
    ],
    ['the popup', popup],
    ['the side panel', { ...popup, url: `${ORIGIN}/sidepanel/sidepanel.html` }],
    ['the consent window', { ...popup, url: `${ORIGIN}/consent/consent.html?consentId=1` }],
    [
      'an extension URL that only starts like the settings page',
      { ...popup, url: `${SETTINGS_URL}.evil.html` },
    ],
    [
      'an extension page naming the settings page in its query',
      { ...popup, url: `${ORIGIN}/popup/popup.html?${SETTINGS_URL}` },
    ],
    ['the settings page in a subframe', { ...settingsPage, frameId: 3 }],
    [
      'the settings page framed inside a web page tab',
      { ...settingsPage, tab: { id: 1, url: `${page}/` } },
    ],
    ['a tab whose URL Chrome does not report', { ...settingsPage, tab: { id: 1 } }],
  ];

  it.each(refused)('refuses a write and a read from %s', async (_name, sender) => {
    await loadWorker();
    for (const stored of [undefined, 'document'] as const) {
      if (stored) storage.set(KEY, stored);
      const before = new Map(storage);
      for (const mode of CLIENT_ID_MODES) {
        expect(await setMode(mode, sender as Sender)).toEqual({
          error: 'Settings require the extension settings page.',
        });
      }
      expect(await send({ type: 'SOLID_SETTINGS_GET' }, sender as Sender)).toEqual({
        error: 'Settings require the extension settings page.',
      });
      expect(storage).toEqual(before);
    }
  });

  it.each([
    undefined,
    null,
    '',
    'DCR',
    'document\n',
    '__proto__',
    1,
    ['document'],
    { mode: 'document' },
  ])('refuses the malformed value %j from the settings page', async (value) => {
    await loadWorker();
    storage.set(KEY, 'dcr');
    const reply = await setMode(value);
    expect(reply.ok).toBeUndefined();
    expect(reply.error).toContain('Invalid clientIdMode');
    expect(storage.get(KEY)).toBe('dcr');
  });

  it('ignores every other field of a settings message', async () => {
    await loadWorker();
    const reply = await send(
      {
        type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE',
        mode: 'document',
        value: 'document',
        'solid:client-id-mode': 'document',
      },
      settingsPage,
    );
    expect(reply.error).toContain('Invalid clientIdMode');
    expect(storage.has(KEY)).toBe(false);
  });

  it('reports an invalid stored value and lets the settings page repair it', async () => {
    await loadWorker();
    storage.set(KEY, 'broken');
    const reply = await send({ type: 'SOLID_SETTINGS_GET' }, settingsPage);
    expect(reply).toEqual({ error: 'Invalid clientIdMode setting; expected document or dcr.' });
    expect(await setMode('dcr')).toEqual({
      ok: true,
      clientIdMode: 'dcr',
      saveDefaults: SAVE_DEFAULTS,
    });
  });

  it('no page message can set the mode through another request type', async () => {
    await loadWorker();
    const sender = { id: EXTENSION_ID, origin: 'https://app.example', url: 'https://app.example/' };
    await send(
      { type: 'SOLID_SET_CLIENT_ID', origin: 'https://app.example', clientId: 'document' },
      sender,
    );
    await send({ type: 'SOLID_GET_STATE', clientIdMode: 'document' }, sender);
    expect(storage.has(KEY)).toBe(false);
  });

  it('never listens for messages from other extensions or web pages', async () => {
    await loadWorker();
    expect(externalListeners).toEqual([]);
    const source = readFileSync(
      new URL('../src/background/service-worker.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/onMessageExternal|onConnectExternal/);
    const manifest = JSON.parse(
      readFileSync(new URL('../src/manifest.json', import.meta.url), 'utf8'),
    );
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.options_ui).toEqual({ page: 'options/options.html', open_in_tab: true });
    expect(manifest.permissions).toEqual([
      'storage',
      'identity',
      'sidePanel',
      'contextMenus',
      'scripting',
      'alarms',
    ]);
  });
});

describe('a mode change applies to the next sign-in only', () => {
  async function seedSignedInProfile() {
    const alice = await profileCredentials('alice');
    const store = new ProfileStore(profileDb, async () => {});
    // No avatar: the toolbar icon would otherwise fetch it on every worker wake.
    await store.login(alice.session, alice.keyPair, { ...alice.display, photoUrl: null });
    return alice;
  }
  const addProfile = () => send({ type: 'SOLID_PROFILE_ADD', address: webId }, popup);
  const registrations = () => fetchCalls.filter((url) => url === registrationEndpoint);

  it('leaves a signed-in profile, its tokens and its client identity untouched', async () => {
    const alice = await seedSignedInProfile();
    await loadWorker();
    const state = () => send({ type: 'SOLID_GET_STATE' }, popup);
    const before = await state();
    expect(before).toMatchObject({ webId: alice.session.webId, isActive: true });
    const records = structuredClone(profileDb.state);
    fetchCalls.length = 0;

    expect(await setMode('document')).toEqual({
      ok: true,
      clientIdMode: 'document',
      saveDefaults: SAVE_DEFAULTS,
    });

    // No network, no re-registration, no sign-out and no rewrite of the stored session.
    expect(fetchCalls).toEqual([]);
    expect(launch).not.toHaveBeenCalled();
    expect(profileDb.state).toEqual(records);
    expect(profileDb.state.records[0].session).toMatchObject({
      clientId: alice.session.clientId,
      accessToken: alice.session.accessToken,
      refreshToken: alice.session.refreshToken,
    });
    expect(await state()).toEqual(before);

    // The same holds after the worker restarts in the new mode.
    await loadWorker();
    expect(await state()).toEqual(before);
    expect(profileDb.state.records[0].session?.clientId).toBe(alice.session.clientId);
    expect(fetchCalls).toEqual([]);
  });

  it('uses the new mode for the next sign-in, in both directions', async () => {
    const alice = await seedSignedInProfile();
    await loadWorker();

    // document: the hosted document is not published, so sign-in fails without registering.
    await setMode('document');
    expect(await addProfile()).toEqual({
      error: 'The published Client ID Document is unavailable or invalid.',
    });
    expect(fetchCalls).toContain(PUBLISHED_CLIENT_ID_URL);
    expect(registrations()).toHaveLength(0);
    expect(launch).not.toHaveBeenCalled();

    // Back to dcr: the next sign-in registers and reaches the authorization prompt.
    fetchCalls.length = 0;
    await setMode('dcr');
    expect((await addProfile()).error).toContain('Sign-in was closed');
    expect(registrations()).toHaveLength(1);
    expect(fetchCalls).not.toContain(PUBLISHED_CLIENT_ID_URL);
    expect(new URL(launch.mock.calls[0][0].url).searchParams.get('client_id')).toBe(
      'fixture-dcr-client',
    );

    // Neither failed sign-in disturbed the profile that was already signed in.
    expect(profileDb.state.records).toHaveLength(1);
    expect(profileDb.state.records[0].session).toMatchObject({
      webId: alice.session.webId,
      clientId: alice.session.clientId,
    });
    expect(await send({ type: 'SOLID_GET_STATE' }, popup)).toMatchObject({
      webId: alice.session.webId,
      isActive: true,
    });
  });
});
