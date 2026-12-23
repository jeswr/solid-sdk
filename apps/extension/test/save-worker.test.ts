// AUTHORED-BY Claude Opus 5.6
/** The worker side of a save: who may ask, what it keeps, and what it opens. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavePod } from '../src/background/save/pod';
import { isSaveSurface, SaveWorker } from '../src/background/save/worker';
import type { SaveCommitResponse, SaveDraftResponse, SaveRequest } from '../src/shared/save';
import { MemoryPod, POD, WEBID } from './memory-pod';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ROOT = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ROOT, url: `${ROOT}/popup/popup.html` };
const PAGE = 'https://news.example/story';
type Listener = (...args: unknown[]) => void;
let pod: MemoryPod;
let session: Map<string, unknown>;
let tab: { url?: string; title?: string } | undefined;
let active: boolean;
let worker: SaveWorker;
let windows: ReturnType<typeof vi.fn>;
let tabMessages: ReturnType<typeof vi.fn>;
let result: unknown;
let menuClick: Listener;
let command: Listener;

const area = (map: Map<string, unknown>) => ({
  get: async (key: string) => (map.has(key) ? { [key]: map.get(key) } : {}),
  set: async (items: object) => {
    for (const [key, value] of Object.entries(items)) map.set(key, structuredClone(value));
  },
  remove: async (key: string) => void map.delete(key),
});
const profile = (id: string) => ({
  id,
  webId: WEBID,
  issuer: 'https://issuer.example/',
  label: 'Alex',
  sessionState: 'active' as const,
  dpopKeyRef: id,
});

beforeEach(() => {
  pod = new MemoryPod();
  session = new Map();
  tab = { url: PAGE, title: 'A story' };
  active = true;
  result = { description: 'About', selection: '', blocks: [] };
  windows = vi.fn(async () => ({}));
  tabMessages = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: {
      id: ID,
      getURL: (path: string) => `${ROOT}/${path}`,
      onInstalled: { addListener() {} },
    },
    storage: { session: area(session), local: area(new Map()) },
    tabs: {
      get: async () => (tab ? { ...tab } : Promise.reject(new Error())),
      sendMessage: tabMessages,
    },
    scripting: { executeScript: async () => [{ result }] },
    windows: { create: windows },
    contextMenus: {
      create: vi.fn(),
      remove: (_id: string, done: () => void) => done(),
      onClicked: { addListener: (listener: Listener) => (menuClick = listener) },
    },
    commands: { onCommand: { addListener: (listener: Listener) => (command = listener) } },
  });
  worker = new SaveWorker({
    profiles: async () => ({ profiles: active ? [profile('1')] : [], defaultProfileId: '1' }),
    defaults: async () => ({ suggest: true, tags: '' }),
    withPod: async (_id, task) =>
      active
        ? task({
            webId: WEBID,
            storageUrl: POD,
            fetch: pod.fetch,
            signal: new AbortController().signal,
          } satisfies SavePod)
        : null,
  });
});

const item = (extra = {}) => ({
  kind: 'bookmark' as const,
  url: PAGE,
  title: 'A story',
  description: '',
  note: '',
  tags: '',
  ...extra,
});
const ask = <T>(message: SaveRequest) =>
  worker.handle(message, popup as chrome.runtime.MessageSender) as Promise<T>;
const commit = (extra = {}) =>
  ask<SaveCommitResponse>({ type: 'SOLID_SAVE_COMMIT', profileId: '1', item: item(extra) });

describe('who may ask', () => {
  it.each([
    'popup/popup.html',
    'sidepanel/sidepanel.html',
    'save/save.html?draft=x#y',
  ])('accepts %s', (path) => {
    expect(isSaveSurface({ ...popup, url: `${ROOT}/${path}` } as never)).toBe(true);
  });
  it.each([
    [undefined],
    [{}],
    [{ ...popup, id: 'z'.repeat(32) }],
    [{ ...popup, origin: 'https://news.example' }],
    [{ ...popup, origin: undefined }],
    [{ ...popup, url: PAGE }],
    [{ ...popup, url: `${PAGE}?${ROOT}/popup/popup.html` }],
    [{ ...popup, url: `${ROOT}/consent/consent.html` }],
    [{ ...popup, url: `${ROOT}/popup/popup.html/../../x` }],
    // Framed inside a page that could be clickjacking it.
    [{ ...popup, frameId: 4 }],
  ])('refuses %j and does nothing', async (sender) => {
    const reply = await worker.handle(
      { type: 'SOLID_SAVE_COMMIT', profileId: '1', item: item() },
      sender as never,
    );
    expect(reply).toEqual({ error: 'Saving needs the extension’s own window.' });
    expect(pod.requests).toEqual([]);
  });
});

describe('drafts', () => {
  const draft = () => ask<SaveDraftResponse>({ type: 'SOLID_SAVE_DRAFT', tabId: 1 });
  it('gives the page’s address, title and description', async () => {
    expect(await draft()).toMatchObject({
      draft: { url: PAGE, title: 'A story', description: 'About' },
      accounts: [{ id: '1', label: 'Alex', host: 'pod.example' }],
      profileId: '1',
    });
  });
  it('says why when there is no address to save', async () => {
    for (const url of [undefined, 'chrome://settings/', 'https://u:p@news.example/']) {
      tab = { url };
      expect((await draft()).error).toMatch(/private|browser page|password/);
    }
    tab = undefined;
    expect((await draft()).draft).toBeUndefined();
  });
  it('drops what it read if the tab moved to another page meanwhile', async () => {
    const urls = [PAGE, 'https://bank.example/'];
    chrome.tabs.get = (async () => ({ url: urls.shift(), title: 'T' })) as never;
    expect((await draft()).draft).toMatchObject({
      url: 'https://bank.example/',
      description: '',
      limited: true,
    });
  });
  it('still offers a bookmark on a page Chrome won’t let it read', async () => {
    chrome.scripting.executeScript = (() => Promise.reject(new Error())) as never;
    expect((await draft()).draft).toMatchObject({ url: PAGE, limited: true });
  });
  it('refuses made-up draft ids, prototype names included', async () => {
    for (const draftId of ['x', '__proto__', 'constructor', 'toString'])
      expect(
        (await ask<SaveDraftResponse>({ type: 'SOLID_SAVE_DRAFT', draftId })).error,
      ).toBeTruthy();
  });
});

describe('saving and undoing', () => {
  it('saves, undoes once, and tells no page about either', async () => {
    const saved = await commit();
    expect(saved).toMatchObject({ ok: true, openUrl: expect.stringContaining('/bookmarks') });
    const made = pod.documents().filter((url) => url.includes('/bookmarks/'));
    expect(made).toHaveLength(1);
    const undo = { type: 'SOLID_SAVE_UNDO', undoId: saved.undoId as string } as const;
    expect(await ask(undo)).toEqual({ ok: true });
    expect(pod.files.has(made[0])).toBe(false);
    expect(await ask(undo)).toEqual({ error: 'This save can no longer be undone here.' });
    expect(tabMessages).not.toHaveBeenCalled();
  });
  it('leaves a save that changed since', async () => {
    const saved = await commit();
    const [url] = pod.documents().filter((entry) => entry.includes('/bookmarks/'));
    pod.put(url, pod.files.get(url)?.body ?? '');
    const reply = await ask<{ error: string }>({
      type: 'SOLID_SAVE_UNDO',
      undoId: saved.undoId as string,
    });
    expect(reply.error).toContain('changed since it was saved');
    expect(pod.files.has(url)).toBe(true);
  });
  it('forgets what it could undo when the account signs out', async () => {
    const saved = await commit();
    await worker.forget('1');
    expect(await ask({ type: 'SOLID_SAVE_UNDO', undoId: saved.undoId as string })).toHaveProperty(
      'error',
    );
    expect(JSON.stringify([...session])).not.toContain('pod.example');
  });
  it('checks every field again, whatever the form sent', async () => {
    for (const extra of [{ url: 'javascript:alert(1)' }, { kind: 'x' }, { url: null }])
      expect(await commit(extra)).toHaveProperty('error');
    expect(pod.documents().filter((url) => url.includes('/bookmarks/'))).toEqual([]);
  });
  it('explains failures without the server’s text or address', async () => {
    pod.intercept = ({ method }) =>
      method === 'POST' ? new Response('secret stack', { status: 507 }) : undefined;
    expect(await commit()).toEqual({ error: 'Your pod is full. Free some space, then try again.' });
    active = false;
    expect(await commit()).toEqual({
      error: 'That account is signed out. Sign in again, then save.',
    });
  });
  it('says when the page is already saved', async () => {
    const check = () =>
      ask({ type: 'SOLID_SAVE_CHECK', kind: 'bookmark', profileId: '1', url: PAGE });
    expect(await check()).toEqual({ ok: true });
    await commit();
    expect(await check()).toMatchObject({ saved: { openUrl: expect.any(String) } });
  });
});

describe('right-click and shortcut', () => {
  const opened = async (): Promise<SaveDraftResponse> => {
    await vi.waitFor(() => expect(windows).toHaveBeenCalled());
    const url = new URL(windows.mock.lastCall?.[0].url);
    expect(url.origin + url.pathname).toContain('save/save.html');
    return ask({ type: 'SOLID_SAVE_DRAFT', draftId: url.searchParams.get('draft') as string });
  };
  beforeEach(() => worker.register());

  it('saves the selection as a quoted note', async () => {
    menuClick({ menuItemId: 'solid-save-selection', selectionText: 'words' }, { id: 1 });
    expect((await opened()).draft).toMatchObject({ url: PAGE, note: '“words”' });
  });
  it('saves a link by its address without fetching it', async () => {
    menuClick({ menuItemId: 'solid-save-link', linkUrl: 'https://other.example/?utm_source=x' });
    expect((await opened()).draft).toMatchObject({ url: 'https://other.example/', title: '' });
    expect(pod.requests).toEqual([]);
  });
  it('explains a link it cannot save', async () => {
    menuClick({ menuItemId: 'solid-save-link', linkUrl: 'javascript:alert(1)' });
    expect(await opened()).toHaveProperty('error');
  });
  it('answers its own shortcut and menu items only', async () => {
    command('other', { id: 1 });
    menuClick({ menuItemId: 'toString' }, { id: 1 });
    menuClick({ menuItemId: 7 }, { id: 1 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(windows).not.toHaveBeenCalled();
    command('save-page', { id: 1 });
    expect((await opened()).draft?.url).toBe(PAGE);
  });
  it('keeps only the last few drafts', async () => {
    for (let i = 0; i < 8; i++) await worker.open({ link: `https://a.example/${i}` });
    expect(Object.keys(session.get('solid:save-drafts') as object)).toHaveLength(5);
  });
});
