// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** The worker side of a save: who may ask, what it keeps, and what it opens. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavePod } from '../src/background/save/pod';
import { RecentReads } from '../src/background/save/recent';
import { isSaveSurface, SaveWorker } from '../src/background/save/worker';
import {
  type SaveCalendarsResponse,
  type SaveCheckResponse,
  type SaveCommitResponse,
  type SaveDraftResponse,
  type SaveRequest,
  UNCONFIRMED,
} from '../src/shared/save';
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
let accounts: (ReturnType<typeof profile> & { addedByPage?: boolean })[];
let defaultProfileId: string;
/** Ends the account's current operation, as signing out or a cancelled grant does. */
let operation: AbortController;
let reads: RecentReads;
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
  accounts = [profile('1')];
  defaultProfileId = '1';
  operation = new AbortController();
  reads = new RecentReads();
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
    profiles: async () => ({ profiles: active ? accounts : [], defaultProfileId }),
    defaults: async () => ({ suggest: true, tags: '' }),
    withPod: async (_id, task) =>
      active
        ? task({
            webId: WEBID,
            storageUrl: POD,
            fetch: pod.fetch,
            signal: operation.signal,
            reads,
          } satisfies SavePod).catch((error) => {
            if (operation.signal.aborted) return null;
            throw error;
          })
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

it('confirms a live save only if the bookmark still has the submitted fields', async () => {
  const note = 'By the river';
  expect(await commit({ note })).toMatchObject({ ok: true });
  const check = (verify: ReturnType<typeof item>) =>
    ask<SaveCheckResponse>({
      type: 'SOLID_SAVE_CHECK',
      profileId: '1',
      kind: 'bookmark',
      url: PAGE,
      verify,
    });
  expect((await check(item({ note }))).matches).toBe(true);
  expect((await check(item({ note: 'Another tab' }))).matches).toBeUndefined();
  expect((await check(item({ note, url: 'https://other.example/' }))).matches).toBeUndefined();
});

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
  // A page can start a sign-in with its own account; that account must not become where saves go.
  it('never preselects an account a website added, and says which it is', async () => {
    const added = { ...profile('2'), webId: 'https://evil.example/#me', addedByPage: true };
    accounts = [added, profile('1')];
    defaultProfileId = '2';
    expect(await draft()).toMatchObject({
      profileId: '1',
      accounts: [
        { id: '2', host: 'evil.example', addedByPage: true },
        { id: '1', host: 'pod.example' },
      ],
    });
    accounts = [added];
    expect(await draft()).toMatchObject({ profileId: null, accounts: [{ id: '2' }] });
  });
  it('tells apart accounts that share a site', async () => {
    accounts = ['alice', 'bob'].map((name, index) => ({
      ...profile(String(index + 1)),
      webId: `https://id.example/${name}#me`,
    }));
    expect((await draft()).accounts?.map(({ host }) => host)).toEqual([
      'id.example/alice',
      'id.example/bob',
    ]);
  });
  it('tells apart two people named in the same profile document', async () => {
    accounts = ['home', 'work'].map((name, index) => ({
      ...profile(String(index + 1)),
      webId: `https://id.example/profile/card#${name}`,
    }));
    expect((await draft()).accounts?.map(({ host }) => host)).toEqual(
      accounts.map(({ webId }) => webId),
    );
  });
  it('bounds the name an account gives itself, so its host stays readable', async () => {
    accounts = [{ ...profile('1'), label: `Alex\u202e${'x'.repeat(300)}` }];
    const label = (await draft()).accounts?.[0].label ?? '';
    expect(label).toHaveLength(60);
    expect(label).not.toContain('\u202e');
  });
  it('tells the person what else a recipe save stores', async () => {
    result = {
      blocks: [
        JSON.stringify({
          '@type': 'Recipe',
          name: 'Beans',
          author: 'Sam',
          image: 'https://img.example/b.jpg',
          cookTime: 'PT1H20M',
          recipeYield: '4 bowls',
        }),
      ],
    };
    const facts = Object.fromEntries((await draft()).draft?.recipeFacts ?? []);
    expect(facts).toMatchObject({
      By: 'Sam',
      Makes: '4 bowls',
      'Picture address': 'https://img.example/b.jpg',
    });
    expect(facts.Cooking).toMatch(/1 ?h.*20 ?m/);
    expect(facts).not.toHaveProperty('Preparation');
  });
  it('refuses made-up draft ids, prototype names included', async () => {
    for (const draftId of ['x', '__proto__', 'constructor', 'toString'])
      expect(
        (await ask<SaveDraftResponse>({ type: 'SOLID_SAVE_DRAFT', draftId })).error,
      ).toBeTruthy();
  });
});

describe('saving and undoing', () => {
  it.each([
    'bookmark',
    'recipe',
  ])('fills a %s when only the empty file read has a strong version', async (kind) => {
    const send = pod.fetch;
    vi.spyOn(pod, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const response = await send(request);
      if (request.method !== 'GET') response.headers.delete('etag');
      return response;
    });
    const reply = await commit({
      kind,
      recipe: { name: 'A story', ingredients: ['beans'], instructions: ['Heat.'] },
    });
    expect(reply).toMatchObject({ ok: true, undoId: expect.any(String) });
    const [file] = pod.documents().filter((url) => url.includes(`/${kind}s/`));
    expect(pod.files.get(file)?.body).toContain('A story');
  });

  it('leaves a different empty bookmark alone when it replaced the one from the POST', async () => {
    const send = pod.fetch;
    let file = '';
    vi.spyOn(pod, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const response = await send(request);
      if (request.method === 'POST') {
        file = response.headers.get('location') ?? '';
        pod.put(file, '');
      }
      return response;
    });
    expect((await commit()).error).toContain('version');
    expect(pod.files.get(file)?.body).toBe('');
    expect(
      pod.requests.filter(({ method, url }) => url === file && ['PUT', 'DELETE'].includes(method)),
    ).toEqual([]);
  });

  it.each([
    false,
    true,
  ])('cleans up only its own empty bookmark after a refused fill (replaced = %s)', async (replaced) => {
    let file = '';
    pod.intercept = ({ method, url }) => {
      if (method === 'PUT' && url.includes('/bookmarks/') && url.endsWith('.ttl')) {
        file = url;
        if (replaced) pod.put(file, '');
        return new Response(null, { status: 403 });
      }
    };
    expect((await commit()).error).toContain('refused');
    expect(file).not.toBe('');
    expect(pod.files.has(file)).toBe(replaced);
    expect(pod.requests.filter(({ method }) => method === 'DELETE')).toHaveLength(replaced ? 0 : 1);
  });

  it('does not let a wildcard on a new bookmark turn the fill into an unconditional overwrite', async () => {
    const send = pod.fetch;
    let file = '';
    vi.spyOn(pod, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === file && request.method === 'PUT' && !request.headers.has('if-match')) {
        pod.put(file, await request.text());
        return new Response(null, { status: 204 });
      }
      const response = await send(request);
      if (request.method === 'POST') file = response.headers.get('location') ?? '';
      if (request.url === file && request.method === 'GET') {
        response.headers.set('etag', '*');
        if (pod.files.get(file)?.body === '') pod.put(file, 'Another writer');
      }
      return response;
    });
    const reply = await commit();
    expect(pod.files.get(file)?.body).toBe('Another writer');
    expect(reply.error).toContain('version');
  });

  it.each([
    ['bookmark', ''],
    ['bookmark', 'W/"weak"'],
    ['bookmark', '*'],
    ['bookmark', '"1", "2"'],
    ['recipe', ''],
    ['recipe', 'W/"weak"'],
  ])('explains why a %s reservation without a safe version (%s) cannot be filled', async (kind, etag) => {
    const send = pod.fetch;
    let file = '';
    vi.spyOn(pod, 'fetch').mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const response = await send(request);
      if (request.method === 'POST') file = response.headers.get('location') ?? '';
      else if (request.url !== file) return response;
      if (etag) response.headers.set('etag', etag);
      else response.headers.delete('etag');
      return response;
    });
    const reply = await commit({
      kind,
      recipe: { name: 'A story', ingredients: ['beans'], instructions: ['Heat.'] },
    });
    expect(file).toContain(`/${kind}s/`);
    expect(pod.files.get(file)?.body).toBe('');
    expect(
      pod.requests.filter(({ method, url }) => url === file && ['PUT', 'DELETE'].includes(method)),
    ).toEqual([]);
    expect(reply).toEqual({
      error:
        'Your pod didn’t give the new file a usable version. Your entry wasn’t sent. An empty file may remain.',
    });
  });

  it('keeps an event unconfirmed when the pod only queued the PUT', async () => {
    pod.intercept = ({ method, url }) =>
      method === 'PUT' && url.includes('/calendar/my-calendar/') && url.endsWith('.ttl')
        ? new Response(null, { status: 202 })
        : undefined;
    const reply = await commit({
      kind: 'event',
      allDay: true,
      start: '2027-03-04',
      end: '',
      calendarUrl: '',
    });
    expect(pod.documents().filter((url) => url.includes('/calendar/my-calendar/'))).toEqual([]);
    expect(reply).toEqual({ error: UNCONFIRMED, unconfirmed: true });
  });

  it.each([
    'still there',
    'unreadable',
  ])('does not claim Undo succeeded when the saved file is %s', async (stage) => {
    const saved = await commit();
    const [url] = pod.documents().filter((url) => url.includes('/bookmarks/'));
    pod.intercept = (request) => {
      if (request.url !== url) return;
      if (request.method === 'DELETE') return new Response(null, { status: 204 });
      if (stage === 'unreadable' && request.method === 'HEAD')
        return new Response(null, { status: 403 });
    };
    const undo = { type: 'SOLID_SAVE_UNDO', undoId: saved.undoId as string } as const;
    expect(await ask(undo)).toHaveProperty('error');
    expect(pod.files.has(url)).toBe(true);
    pod.intercept = undefined;
    expect(await ask(undo)).toEqual({ ok: true });
    expect(pod.files.has(url)).toBe(false);
  });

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
  it('confirms a saved page without offering Undo when the receipt could not be kept', async () => {
    vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('Storage full'));
    const saved = await commit();
    expect(saved).toMatchObject({ ok: true });
    expect(saved.undoId).toBeUndefined();
    expect(pod.documents().filter((entry) => entry.includes('/bookmarks/'))).toHaveLength(1);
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
      signedOut: true,
    });
  });
  // Each of these used to say "try again", which makes a second copy.
  it.each([
    ['the answer is lost', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a gateway fails', async () => new Response(null, { status: 504 })],
  ])('says it can’t confirm a save when %s', async (_name, answer) => {
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const response = await send(input, init);
      // The bookmark itself: the package makes an empty file first and checks who can see it.
      return init?.method === 'PUT' && /\/bookmarks\/.+/.test(String(input)) ? answer() : response;
    };
    expect(await commit()).toEqual({ error: UNCONFIRMED, unconfirmed: true });
    (pod as { fetch: typeof fetch }).fetch = send;
    // It was stored, and the check the form runs next finds it.
    expect(
      await ask({ type: 'SOLID_SAVE_CHECK', kind: 'bookmark', profileId: '1', url: PAGE }),
    ).toHaveProperty('saved');
  });
  // A cancelled operation used to be reported as a sign-out.
  it('does not call a cancelled save a sign-out while the account is still signed in', async () => {
    pod.intercept = ({ method }) => {
      if (method === 'POST') operation.abort();
      return undefined;
    };
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const response = await send(input, init);
      operation.signal.throwIfAborted();
      return response;
    };
    expect(await commit()).toEqual({ error: UNCONFIRMED, unconfirmed: true });
    // Cancelled before any write left: nothing can have been stored.
    expect(await commit()).toEqual({
      error: 'The save was interrupted before anything was stored. Try again.',
    });
  });
  it('says when calendars could not be read, and who can see those that could', async () => {
    const list = () => ask<SaveCalendarsResponse>({ type: 'SOLID_SAVE_CALENDARS', profileId: '1' });
    expect(await list()).toEqual({ ok: true, calendars: [] });
    await commit({ kind: 'event', allDay: true, start: '2027-03-04', end: '', calendarUrl: '' });
    expect(await list()).toEqual({
      ok: true,
      calendars: [{ url: expect.any(String), title: 'My calendar', audience: 'private' }],
    });
    pod.intercept = ({ url }) =>
      url.endsWith('my-calendar.ttl') ? new Response(null, { status: 503 }) : undefined;
    expect(await list()).toEqual({ ok: true, calendars: [], incomplete: true });
  });
  it('writes nothing about an account down again once it has signed out', async () => {
    await commit();
    pod.intercept = ({ url, method }) => {
      if (method === 'GET' && /bookmarks\/.+/.test(url)) {
        operation.abort();
        void worker.forget('1');
      }
      return undefined;
    };
    const reply = await ask<SaveCheckResponse>({
      type: 'SOLID_SAVE_CHECK',
      kind: 'bookmark',
      profileId: '1',
      url: 'https://news.example/other',
    });
    expect(reply.saved).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(JSON.stringify([...session])).not.toContain('pod.example');
  });
  it('says when the page is already saved', async () => {
    const check = () =>
      ask({ type: 'SOLID_SAVE_CHECK', kind: 'bookmark', profileId: '1', url: PAGE });
    expect(await check()).toEqual({ ok: true, checked: true });
    await commit();
    expect(await check()).toMatchObject({ saved: { openUrl: expect.any(String) } });
  });
});

describe('what waits for a save, and what does not', () => {
  const index = `${POD}settings/privateTypeIndex.ttl`;
  const open = () =>
    ask<SaveCheckResponse>({
      type: 'SOLID_SAVE_CHECK',
      kind: 'bookmark',
      profileId: '1',
      url: PAGE,
    });

  it('only reads while the form is open, then starts writing as soon as Save is pressed', async () => {
    await commit();
    await vi.waitFor(() => expect(pod.files.get(index)?.body).toContain('bookmarks/'));
    reads = new RecentReads();
    pod.requests.length = 0;
    await open();
    expect(pod.requests.every(({ method }) => /^(?:GET|HEAD|OPTIONS)$/.test(method))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    pod.requests.length = 0;
    await commit({ title: 'Second' });
    expect(pod.requests[0]).toMatchObject({ method: 'POST', url: `${POD}bookmarks/` });
  });

  it('says it is saved before the folder is listed for other apps, and lists it after', async () => {
    const reply = await commit();
    expect(reply.ok).toBe(true);
    expect(pod.files.get(index)?.body ?? '').not.toContain('bookmarks/');
    await vi.waitFor(() => expect(pod.files.get(index)?.body).toContain('bookmarks/'));
  });

  it('is still saved, and can be undone, when listing the folder fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let refused = 0;
    pod.intercept = ({ method, url }) => {
      if (method !== 'PUT' || !url.startsWith(`${POD}settings/`)) return undefined;
      refused++;
      return new Response(null, { status: 500 });
    };
    const reply = await commit();
    await vi.waitFor(() => expect(refused).toBeGreaterThan(0));
    expect(reply).toMatchObject({ ok: true, undoId: expect.any(String) });
    // The next save tries again.
    pod.intercept = undefined;
    await commit({ title: 'Second' });
    await vi.waitFor(() => expect(pod.files.get(index)?.body).toContain('bookmarks/'));
    expect(await ask({ type: 'SOLID_SAVE_UNDO', undoId: reply.undoId as string })).toEqual({
      ok: true,
    });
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

  const resumed = {
    owner: WEBID,
    draft: { url: PAGE, title: 'A story', description: '', note: '' },
    typed: { kind: 'bookmark', values: { bookmark: { note: 'My draft' } } },
  } as const;
  const other = { ...profile('2'), webId: 'https://pod.example/other#me' };

  it('restores a typed draft only to its own pod after the default changes', async () => {
    await worker.openDraft(resumed);
    defaultProfileId = other.id;
    accounts = [other, profile('1')];
    await worker.forgetTyped(other.webId);
    expect(await opened()).toMatchObject({
      profileId: '1',
      accounts: [{ id: '1' }],
      typed: resumed.typed,
    });
    accounts = [other];
    expect(await opened()).toEqual({ error: expect.stringContaining('Sign in') });
    accounts = [other, { ...profile('1'), addedByPage: true }];
    expect(await opened()).not.toHaveProperty('typed');
    await worker.forgetTyped(WEBID);
    expect(JSON.stringify([...session])).not.toContain('My draft');
    expect(await opened()).toEqual({ error: expect.stringContaining('no longer') });
  });

  it('leaves no extra draft behind if its window failed to open', async () => {
    windows.mockRejectedValueOnce(new Error('Closed'));
    await expect(worker.openDraft(resumed)).rejects.toThrow('Closed');
    expect(JSON.stringify([...session])).not.toContain('My draft');
    accounts = [other];
    await expect(worker.openDraft(resumed)).rejects.toThrow(/signed out/);
    expect(windows).toHaveBeenCalledOnce();
  });

  it('reports a missing save window even if Chrome did not give a reason', async () => {
    windows.mockResolvedValueOnce(undefined);
    await expect(worker.openDraft(resumed)).rejects.toThrow('couldn’t open');
    expect(JSON.stringify([...session])).not.toContain('My draft');
  });

  it('keeps a selection captured on sign-in with just that account until sign-out', async () => {
    const captured = { owner: WEBID, draft: { ...resumed.draft, note: 'Selected text' } };
    accounts = [other, profile('1')];
    defaultProfileId = other.id;
    await worker.openDraft(captured);
    expect(await opened()).toMatchObject({
      profileId: '1',
      accounts: [{ id: '1' }],
      draft: captured.draft,
    });
    await worker.forgetTyped(WEBID);
    expect(JSON.stringify([...session])).not.toContain('Selected text');
    expect(await opened()).toEqual({ error: expect.stringContaining('no longer') });
  });

  it('saves the selection as a quoted note', async () => {
    menuClick({ menuItemId: 'solid-save-selection', selectionText: 'words' }, { id: 1 });
    expect((await opened()).draft).toMatchObject({ url: PAGE, note: '“words”' });
  });
  // The quote used to be filed under whichever page the tab had moved to.
  it.each([
    'before',
    'during',
  ])('keeps a selection with its own page when the tab moves on %s the read', async (when) => {
    const chosen = { id: 1, url: PAGE, title: 'A story' };
    const next = { url: 'https://bank.example/', title: 'Bank' };
    if (when === 'before') tab = next;
    else
      chrome.scripting.executeScript = (async () => {
        tab = next;
        return [{ result: { description: 'Balance', selection: '', blocks: [] } }];
      }) as never;
    menuClick({ menuItemId: 'solid-save-selection', selectionText: 'words' }, chosen);
    expect((await opened()).draft).toEqual({
      url: PAGE,
      title: 'A story',
      description: '',
      note: '“words”',
    });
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
