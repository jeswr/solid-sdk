// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Changing a bookmark that is already in the pod: what is written, and what stays as it was. */
import { parseBookmarkTtl, serializeBookmark } from '@jeswr/solid-bookmark';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { saveAccess } from './save-access';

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

// Named by a string, so that checking types here doesn't need every app of the suite built.
const suiteLinks: string = '../../suite/src/lib/app-item';
const { appItemPage } = await vi.importActual<{
  appItemPage(url: string, storageUrl: string): { href: string } | undefined;
}>(suiteLinks);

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

  it('leaves an unchanged form alone after verifying its version', async () => {
    expect(await update(await stored(), {})).toEqual({ ok: true });
    expect(writes()).toEqual([]);
    expect(body()).toBe(STORED);
  });

  it('can fill an untitled bookmark, then clear its optional fields', async () => {
    pod.put(FILE, await serializeBookmark(FILE, { url: PAGE }));
    const empty = await stored();
    expect(empty).toMatchObject({ title: '', description: '', note: '', tags: [] });
    expect(
      await update(empty, {
        title: ' ',
        description: 'A summary',
        note: 'My note',
        tags: 'sea, tides',
      }),
    ).toEqual({ ok: true });
    const filled = await stored();
    expect(filled).toMatchObject({
      title: new URL(PAGE).host,
      description: 'A summary',
      note: 'My note',
      tags: ['sea', 'tides'],
    });
    expect(await update(filled, { description: '', note: '', tags: '' })).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ description: '', note: '', tags: [] });
    expect(writes().map(({ headers }) => headers.get('if-match'))).toEqual([
      empty.etag,
      filled.etag,
    ]);
  });

  it('keeps the original when the current copy cannot be read for editing', async () => {
    const before = await stored();
    pod.intercept = ({ url, method }) =>
      url === FILE && method === 'GET' ? new Response(null, { status: 403 }) : undefined;
    expect((await update(before, { note: 'Mine' })).error).toMatch(/refused/);
    expect(body()).toBe(STORED);
    expect(writes()).toEqual([]);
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
    expect(await remove(before)).toEqual({
      changed: true,
      error: 'This is no longer in your pod.',
    });
    expect(writes()).toEqual([]);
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
    `${FILE}.acr`,
    `${FILE}%2Facl`,
    `${FILE}%252fother`,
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
    expect(await update({ url: FILE, etag: '"2"' }, { note: 'Mine' })).toMatchObject({
      changed: true,
    });
    expect(writes()).toEqual([]);
    expect(pod.files.has(FILE)).toBe(true);
  });
});

describe('removing one', () => {
  it.each([
    '*',
    'W/"1"',
    '"1", "2"',
    'other',
  ])('requires a single strong version before editing or deleting (%s)', async (etag) => {
    pod.intercept = ({ method, url }) =>
      method === 'GET' && url === FILE
        ? new Response(STORED, { headers: { etag, 'content-type': 'text/turtle' } })
        : undefined;
    expect(await stored()).toBeUndefined();
    const target = { url: FILE, etag };
    expect(await update(target, { title: 'New' })).toMatchObject({ changed: true });
    expect(await remove(target)).toMatchObject({ changed: true });
    expect(writes()).toEqual([]);
  });

  it('checks the bookmark still belongs to this page before showing private fields', async () => {
    expect(await stored()).toMatchObject({ title: 'Mine' });
    pod.intercept = ({ method, url }) =>
      method === 'GET' && url === FILE
        ? new Response(STORED.replace(PAGE, 'https://other.example/'), {
            headers: { etag: '"2"', 'content-type': 'text/turtle' },
          })
        : undefined;
    expect((await check()).saved).toBeUndefined();
  });

  it.each([
    'read',
    'incomplete',
    'missing format',
    'too large',
    'keep',
    'late change',
    'delete',
  ])('leaves the original on a failure at %s', async (stage) => {
    const bookmark = await stored();
    pod.intercept = ({ method, url }) => {
      if (url !== FILE) return;
      if (method === 'GET') {
        if (stage === 'read') return new Response(null, { status: 403 });
        if (stage === 'missing format')
          return new Response(new TextEncoder().encode(STORED), {
            headers: { etag: bookmark.etag },
          });
        if (stage === 'incomplete' || stage === 'too large')
          return new Response(stage === 'incomplete' ? STORED : `${STORED}${' '.repeat(200_000)}`, {
            status: stage === 'incomplete' ? 206 : 200,
            headers: { etag: bookmark.etag, 'content-type': 'text/turtle' },
          });
      }
      if (method === 'DELETE') {
        if (stage === 'late change') pod.put(FILE, STORED.replace('Mine', 'Theirs'));
        if (stage === 'delete') return new Response(null, { status: 403 });
      }
    };
    if (stage === 'keep')
      vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('Full'));
    const reply = await remove(bookmark);
    expect(reply.error).toBeTruthy();
    expect(reply.undoId).toBeUndefined();
    if (stage === 'keep') expect(reply.error).toContain('wasn’t removed');
    if (!['late change', 'delete'].includes(stage)) expect(writes()).toEqual([]);
    expect(body()).toEqual(stage === 'late change' ? STORED.replace('Mine', 'Theirs') : STORED);
    expect(Object.keys(session.get('solid:save-receipts') ?? {})).toEqual([]);
  });

  it.each(['access', 'write'])('keeps Undo available when restoring fails at %s', async (stage) => {
    const { undoId } = await remove(await stored());
    pod.intercept = ({ method, url }) =>
      stage === 'access'
        ? new Response(null, { status: 403 })
        : url === FILE && method === 'PUT'
          ? new Response(null, { status: 507 })
          : undefined;
    expect(await undo(undoId)).toHaveProperty('error');
    expect(pod.files.has(FILE)).toBe(false);
    pod.intercept = undefined;
    expect(await undo(undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
  });

  it('puts back exactly what was there, once', async () => {
    const { undoId, ok } = await remove(await stored());
    expect(ok).toBe(true);
    expect(pod.files.has(FILE)).toBe(false);
    expect(writes().map(({ headers }) => headers.get('if-match'))).toEqual(['"1"']);
    expect(await undo(undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
    expect(
      writes()
        .slice(1)
        .map(({ headers }) => [headers.get('if-none-match'), headers.get('if-match')]),
    ).toEqual([
      ['*', null],
      [null, '"1"'],
    ]);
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
    const folder = `${POD}bookmarks/`;
    pod.put(`${folder}.acl`, await saveAccess(folder, WEBID, 'public'));
    expect((await undo(undoId)).error).toContain('only you can see this');
    expect(pod.files.has(FILE)).toBe(false);
  });

  it('checks rules that apply to the restored file itself before sending any of its contents', async () => {
    const { undoId } = await remove(await stored());
    pod.put(`${FILE}.acl`, await saveAccess(FILE, WEBID, 'public'));
    expect((await undo(undoId)).error).toContain('only you can see this');
    expect(writes().map(({ method }) => method)).toEqual(['DELETE', 'PUT', 'DELETE']);
    expect(writes()[2].headers.get('if-match')).toBe('"1"');
    expect(pod.files.has(FILE)).toBe(false);
    pod.put(`${FILE}.acl`, await saveAccess(FILE, WEBID, 'owner'));
    expect(await undo(undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
  });

  it.each([
    'read',
    'validator',
    'access',
    'contents',
  ])('takes back only the empty file after a failure at %s', async (stage) => {
    const { undoId } = await remove(await stored());
    let failed = false;
    pod.intercept = ({ method, url, headers }) => {
      if (url !== FILE || failed) return;
      if (stage === 'validator' && method === 'GET') {
        failed = true;
        return new Response('', { headers: { etag: 'W/"1"', 'content-type': 'text/turtle' } });
      }
      if (
        (stage === 'read' && method === 'GET') ||
        (stage === 'access' && method === 'HEAD') ||
        (stage === 'contents' && method === 'PUT' && headers.has('if-match'))
      ) {
        failed = true;
        return new Response(null, { status: 403 });
      }
    };
    expect(await undo(undoId)).toHaveProperty('error');
    expect(failed).toBe(true);
    expect(pod.files.has(FILE)).toBe(false);
    expect(writes().at(-1)?.headers.get('if-match')).toBe('"1"');
    pod.intercept = undefined;
    expect(await undo(undoId)).toEqual({ ok: true });
    expect(body()).toBe(STORED);
  });

  it.each([
    'read',
    'write',
    'cleanup',
  ])('keeps another writer’s version during restore at %s', async (stage) => {
    const { undoId } = await remove(await stored());
    const other = STORED.replace('Mine', 'Theirs');
    let changed = false;
    pod.intercept = ({ method, url, headers }) => {
      if (url !== FILE || changed) return;
      const write = method === 'PUT' && headers.has('if-match');
      if (write && stage === 'cleanup') return new Response(null, { status: 507 });
      if (
        (stage === 'read' && method === 'GET') ||
        (stage === 'write' && write) ||
        (stage === 'cleanup' && method === 'DELETE')
      ) {
        changed = true;
        pod.put(FILE, other);
      }
    };
    expect(await undo(undoId)).toHaveProperty('error');
    expect(changed).toBe(true);
    expect(body()).toBe(other);
  });

  it('leaves the restored contents alone if the last reply was lost', async () => {
    const { undoId } = await remove(await stored());
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const request = new Request(input, init);
      const response = await send(request);
      if (request.method === 'PUT' && request.headers.has('if-match')) throw new TypeError();
      return response;
    };
    expect((await undo(undoId)).error).toContain('couldn’t confirm the undo');
    expect(body()).toBe(STORED);
    expect(writes().map(({ method }) => method)).toEqual(['DELETE', 'PUT', 'PUT']);
  });

  it('preserves an unversioned placeholder if its contents cannot be verified', async () => {
    const { undoId } = await remove(await stored());
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const request = new Request(input, init);
      const response = await send(request);
      if (request.url === FILE) response.headers.delete('etag');
      return response;
    };
    expect(await undo(undoId)).toHaveProperty('error');
    expect(pod.files.get(FILE)?.body).toBe('');
    expect(writes().map(({ method }) => method)).toEqual(['DELETE', 'PUT']);
    expect(JSON.stringify([...session])).toContain('Mine');
  });

  it.each([
    'unchanged',
    'recreated',
    'unreadable',
    'disconnected',
  ])('keeps the copy for Undo if removal was acknowledged but the target is %s', async (stage) => {
    const original = await stored();
    let deleted = false;
    pod.intercept = ({ method, url }) => {
      if (url !== FILE) return;
      if (method === 'DELETE') {
        deleted = true;
        if (stage === 'unchanged') return new Response(null, { status: 204 });
      }
      if (deleted && method === 'HEAD') {
        if (stage === 'recreated') pod.put(FILE, STORED.replace('Mine', 'New copy'));
        if (stage === 'unreadable') return new Response(null, { status: 403 });
        if (stage === 'disconnected') throw new TypeError('Network error');
      }
    };
    const reply = await remove(original);
    expect(reply).toMatchObject({ unconfirmed: true, undoId: expect.any(String) });
    expect(writes().map(({ method }) => method)).toEqual(['DELETE']);
    pod.intercept = undefined;
    if (stage === 'unchanged' || stage === 'recreated') {
      expect(await undo(reply.undoId)).toHaveProperty('error');
      expect(body()).toContain(stage === 'unchanged' ? 'Mine' : 'New copy');
    } else {
      expect(await undo(reply.undoId)).toEqual({ ok: true });
      expect(body()).toBe(STORED);
    }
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
    expect(editedTags(`a,${' '.repeat(300)}reading`, ['a'])).toEqual(['a', 'reading']);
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
