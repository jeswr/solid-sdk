// AUTHORED-BY Claude Opus 5.6
/** Changing a bookmark that is already in the pod: what is written, and what stays as it was. */
import { parseBookmarkTtl } from '@jeswr/solid-bookmark';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appItemPage } from '../../suite/src/lib/app-item';
import { editedTags, knownTags } from '../src/background/save/edit';
import type { Seen } from '../src/background/save/library';
import type { SavePod } from '../src/background/save/pod';
import { SaveWorker } from '../src/background/save/worker';
import { suggestTags } from '../src/save/tag-suggestions';
import type {
  SaveCheckResponse,
  SaveCommitResponse,
  SavedBookmark,
  SaveEditResponse,
  SaveRequest,
} from '../src/shared/save';
import { MemoryPod, POD, WEBID } from './memory-pod';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const PAGE = 'https://news.example/story';
const FILE = `${POD}bookmarks/one.ttl`;
const STORED = `@prefix book: <https://jeswr.org/ns/bookmark#>.
@prefix schema: <http://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.
<#it> a book:Bookmark; schema:url <${PAGE}>; dct:title "Mine"; dct:description "About";
  schema:keywords "later", "news, local"; <https://other.example/rating> 5.
<#other> <https://other.example/says> "kept".`;
let pod: MemoryPod;
let session: Map<string, unknown>;
let worker: SaveWorker;

beforeEach(async () => {
  pod = new MemoryPod();
  session = new Map();
  const area = (map: Map<string, unknown>) => ({
    get: async (key: string) => (map.has(key) ? { [key]: map.get(key) } : {}),
    set: async (items: object) => {
      for (const [key, value] of Object.entries(items)) map.set(key, structuredClone(value));
    },
    remove: async (key: string) => void map.delete(key),
  });
  vi.stubGlobal('chrome', {
    runtime: { id: ID },
    storage: { session: area(session), local: area(new Map()) },
  });
  worker = new SaveWorker({
    profiles: async () => ({
      profiles: [
        {
          id: '1',
          webId: WEBID,
          issuer: 'https://issuer.example/',
          label: 'Alex',
          sessionState: 'active',
          dpopKeyRef: '1',
        },
      ],
      defaultProfileId: '1',
    }),
    defaults: async () => ({ suggest: true, tags: '' }),
    withPod: async (_id, task) =>
      task({
        webId: WEBID,
        storageUrl: POD,
        fetch: (input, init) => pod.fetch(input, init),
        signal: new AbortController().signal,
      } satisfies SavePod),
  });
  pod.put(`${POD}bookmarks/`, '');
  pod.put(FILE, STORED);
});

const ask = <T>(message: SaveRequest) =>
  worker.handle(message, {
    id: ID,
    origin: `chrome-extension://${ID}`,
    url: `chrome-extension://${ID}/popup/popup.html`,
  } as chrome.runtime.MessageSender) as Promise<T>;
const check = (extra = {}) =>
  ask<SaveCheckResponse>({
    type: 'SOLID_SAVE_CHECK',
    kind: 'bookmark',
    profileId: '1',
    url: PAGE,
    ...extra,
  });
const stored = async () => (await check()).saved?.bookmark as SavedBookmark;
const update = (bookmark: { url: string; etag: string }, changes: object) =>
  ask<SaveEditResponse>({ type: 'SOLID_SAVE_UPDATE', profileId: '1', bookmark, changes });
const remove = (bookmark: { url: string; etag: string }) =>
  ask<SaveEditResponse>({ type: 'SOLID_SAVE_REMOVE', profileId: '1', bookmark });
const undo = (undoId = '') => ask<SaveEditResponse>({ type: 'SOLID_SAVE_UNDO', undoId });
const body = () => pod.files.get(FILE)?.body ?? '';
const writes = () =>
  pod.requests.filter(({ method, url }) => url === FILE && !/GET|HEAD/.test(method));

describe('changing a stored bookmark', () => {
  it('gives the form what is stored, and the version it read', async () => {
    expect(await stored()).toEqual({
      url: FILE,
      etag: '"1"',
      title: 'Mine',
      description: 'About',
      note: '',
      tags: ['later', 'news, local'],
    });
  });

  it('writes only the changed fields, against the version read, and keeps the rest', async () => {
    expect(
      await update(await stored(), { title: ' New ', tags: 'later, news, local, art' }),
    ).toEqual({ ok: true });
    expect(writes().map(({ headers }) => headers.get('if-match'))).toEqual(['"1"']);
    expect(await parseBookmarkTtl(FILE, body())).toMatchObject({
      url: PAGE,
      title: 'New',
      description: 'About',
      tags: ['art', 'later', 'news, local'],
    });
    expect(body()).toContain('https://other.example/rating');
    expect(body()).toContain('"kept"');
  });

  it('leaves a bookmark that changed since the form read it', async () => {
    const before = await stored();
    pod.put(FILE, STORED.replace('Mine', 'Theirs'));
    for (const reply of [await update(before, { title: 'New' }), await remove(before)])
      expect(reply).toMatchObject({ changed: true, error: expect.any(String) });
    expect(writes()).toEqual([]);
    expect(await stored()).toMatchObject({ title: 'Theirs', etag: '"2"' });
  });

  it('says that a bookmark is gone', async () => {
    const before = await stored();
    pod.files.delete(FILE);
    expect(await update(before, { title: 'New' })).toEqual({
      changed: true,
      error: 'This is no longer in your pod.',
    });
    expect((await check()).saved).toBeUndefined();
  });

  it('refuses text too long to keep whole', async () => {
    expect(await update(await stored(), { note: 'x'.repeat(100_001) })).toEqual({
      error: 'That text is too long to save.',
    });
    expect(writes()).toEqual([]);
  });

  it.each([
    `${POD}profile/card`,
    `${POD}bookmarks/`,
    `${POD}bookmarks/../profile/card`,
    `${POD}bookmarks/%2e%2e/profile/card`,
    `${FILE}.acl`,
    `${FILE}?x`,
    'https://evil.example/bookmarks/one.ttl',
    undefined,
  ])('changes and removes only the person’s bookmark files: not %s', async (url) => {
    const target = { url: url as string, etag: '"1"' };
    const before = [...pod.files.keys()];
    for (const reply of [await update(target, { title: 'x' }), await remove(target)])
      expect(reply.error).toBeTruthy();
    expect([...pod.files.keys()]).toEqual(before);
    expect(pod.requests.filter(({ method }) => !/GET|HEAD/.test(method))).toEqual([]);
  });

  it('does not touch a file in that folder that is no bookmark', async () => {
    pod.put(FILE, '<#it> <https://other.example/says> "x".');
    expect(await remove({ url: FILE, etag: '"2"' })).toMatchObject({ changed: true });
    expect(pod.files.has(FILE)).toBe(true);
  });
});

describe('removing one', () => {
  it('puts back exactly what was there, once', async () => {
    const { undoId, ok } = await remove(await stored());
    expect(ok).toBe(true);
    expect(pod.files.has(FILE)).toBe(false);
    expect(writes().map(({ headers }) => headers.get('if-match'))).toEqual(['"1"']);
    expect(await undo(undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
    expect(await undo(undoId)).toHaveProperty('error');
  });

  it('never replaces something that has taken its place', async () => {
    const { undoId } = await remove(await stored());
    pod.put(FILE, STORED.replace('Mine', 'Theirs'));
    expect((await undo(undoId)).error).toContain('already back');
    expect(body()).toContain('Theirs');
  });

  it('puts nothing back in a folder others can now read', async () => {
    const { undoId } = await remove(await stored());
    pod.share(`${POD}bookmarks/`, 'acl:agentClass foaf:Agent');
    expect((await undo(undoId)).error).toContain('only you can see this');
    expect(pod.files.has(FILE)).toBe(false);
  });

  it('can still be undone when the answer was lost', async () => {
    const bookmark = await stored();
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const response = await send(input, init);
      const { method } = new Request(input, init);
      return method === 'DELETE' ? Promise.reject(new TypeError('Failed to fetch')) : response;
    };
    const reply = await remove(bookmark);
    expect(reply).toMatchObject({ unconfirmed: true, undoId: expect.any(String) });
    expect(await undo(reply.undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
  });

  it('keeps nothing of it after signing out, or when it was not removed', async () => {
    const bookmark = await stored();
    pod.intercept = ({ method }) =>
      method === 'DELETE' ? new Response(null, { status: 403 }) : undefined;
    expect(await remove(bookmark)).toHaveProperty('error');
    expect(session.get('solid:save-receipts')).toEqual({});
    pod.intercept = undefined;
    const { undoId } = await remove(bookmark);
    await worker.forget('1');
    expect(await undo(undoId)).toHaveProperty('error');
    expect(JSON.stringify([...session])).not.toMatch(/pod\.example|later|Mine/);
  });
});

describe('the way to one saved item', () => {
  it.each([
    'recipe',
    'event',
  ] as const)('opens the %s itself in the Suite, when saved and when found again', async (kind) => {
    const base = { url: PAGE, title: 'Beans', description: '' };
    const { openUrl } = await ask<SaveCommitResponse>({
      type: 'SOLID_SAVE_COMMIT',
      profileId: '1',
      item:
        kind === 'recipe'
          ? { kind, ...base, tags: '', recipe: { name: 'x', ingredients: [], instructions: [] } }
          : {
              kind,
              ...base,
              allDay: true,
              start: '2027-03-04',
              end: '',
              location: '',
              calendarUrl: '',
            },
    });
    const file = pod
      .documents()
      .find((url) => (kind === 'recipe' ? /recipes\/./ : /calendar\/.+\//).test(url)) as string;
    const page = new URL(openUrl as string);
    expect(page.pathname).toBe(kind === 'recipe' ? '/recipes' : '/calendar/day');
    expect(atob((page.searchParams.get(kind) ?? '').replace(/-/g, '+').replace(/_/g, '/'))).toBe(
      file,
    );
    if (kind === 'recipe') expect(page.pathname + page.search).toBe(appItemPage(file, POD)?.href);
    expect((await check({ kind, start: '2027-03-04' })).saved?.openUrl).toBe(openUrl);
  });
});

describe('tags to offer', () => {
  it('counts the tags of the bookmarks read, and offers them with the check', async () => {
    pod.put(
      `${POD}bookmarks/two.ttl`,
      STORED.replace(PAGE, `${PAGE}2`).replace('"news, local"', '"art"'),
    );
    // One with a comma can't be typed in this field, so it isn't offered.
    expect((await check({ url: `${PAGE}3` })).tags).toEqual(['later', 'art']);
    // Recipes have the same kind of field, and use what is already known.
    expect((await check({ kind: 'recipe' })).tags).toEqual(['later', 'art']);
    await worker.forget('1');
    expect(JSON.stringify([...session])).not.toContain('later');
  });
  it('puts the most used first, then by name', () => {
    const seen = (...tags: string[]): Seen => ['1', null, null, tags];
    expect(knownTags({ a: seen('b', 'c'), b: seen('c', 'a'), c: ['1', null, null] })).toEqual([
      'c',
      'a',
      'b',
    ]);
  });
  it('keeps a stored tag with a comma whole until it is taken out', () => {
    expect(editedTags('a, b, c, ', ['b, c'])).toEqual(['a', 'b, c']);
    expect(editedTags('a, b', ['b, c'])).toEqual(['a', 'b']);
  });
  it('completes the tag being typed, and adds to finished ones', () => {
    const known = ['later', 'reading', 'art', 'read'];
    expect(suggestTags('', known, true)).toEqual({ done: [], offered: known });
    expect(suggestTags('Later, AR', known, true)).toEqual({ done: ['Later'], offered: ['art'] });
    expect(suggestTags('art', known, true)).toEqual({
      done: ['art'],
      offered: ['later', 'reading', 'read'],
    });
    expect(suggestTags('read', known, true)).toEqual({ done: [], offered: ['reading'] });
    expect(suggestTags('read', known, false).done).toEqual(['read']);
    expect(suggestTags('zzz', known, true)).toEqual({ done: [], offered: [] });
  });
});
