// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Where a save may send the account's token, and what is written once it gets there. */
import { createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { openRecipeStore } from '@jeswr/solid-recipe';
import { createPodClient } from '@jeswr/storage-client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverCalendars, loadRange } from '../../suite/src/apps/calendar/state/repository';
import type { FetchSession } from '../src/background/core/authenticated-fetch';
import { generateDpopKeyPair } from '../src/background/core/dpop';
import {
  calendarAudience,
  calendarEvent,
  findSaved,
  listCalendars,
  registerSaved,
  type Seen,
  saveItem,
  splitTags,
  undoSave,
} from '../src/background/save/library';
import { listedStorages, openSavePod, podFetch, type SavePod } from '../src/background/save/pod';
import type { SaveItem } from '../src/shared/save';
import { MemoryPod, POD, WEBID } from './memory-pod';
import { opaqueRedirect, redirectProbe } from './redirect-fixtures';
import { saveAccess } from './save-access';

const ORIGIN = 'https://pod.example';
const PAGE = 'https://news.example/story?id=1';
const TOKEN = 'https://issuer.example/token';
let session: FetchSession;
let pod: MemoryPod;

beforeAll(async () => {
  session = {
    accessToken: 'secret-token',
    dpopKeyPair: await generateDpopKeyPair(),
    tokenEndpoint: TOKEN,
  } as unknown as FetchSession;
});
beforeEach(() => {
  pod = new MemoryPod();
});

const options = (transport: typeof fetch = pod.fetch, webId = WEBID) => ({
  session,
  webId,
  signal: new AbortController().signal,
  current: async () => {},
  transport,
});
const open = (transport?: typeof fetch, webId?: string, origins = [ORIGIN]) =>
  openSavePod({ ...options(transport, webId), podOrigins: new Set(origins) });
const settings = { getItem: () => null, setItem: () => {} };
const bookmark = (extra: Partial<Extract<SaveItem, { kind: 'bookmark' }>> = {}) =>
  ({
    kind: 'bookmark',
    url: PAGE,
    title: 'A story',
    description: 'About it',
    note: 'Read later',
    tags: 'news, later, news',
    ...extra,
  }) as const;
const recipe = (extra: object = {}) =>
  ({
    kind: 'recipe',
    url: PAGE,
    title: 'Beans',
    description: '',
    tags: 'quick',
    recipe: {
      name: 'x',
      ingredients: ['beans'],
      instructions: ['Heat.'],
      url: 'https://p.example/',
    },
    ...extra,
  }) as unknown as SaveItem;
const event = (extra: Partial<Extract<SaveItem, { kind: 'event' }>> = {}) =>
  ({
    kind: 'event',
    url: PAGE,
    title: 'Orchestra',
    description: 'Strings',
    allDay: true,
    start: '2027-03-04',
    end: '2027-03-05',
    location: 'Town Hall',
    calendarUrl: '',
    ...extra,
  }) as const;

describe('podFetch: where the token may go', () => {
  const allowed = new Set([ORIGIN]);
  const seen = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('ok'));
  const egress = () => podFetch(options(seen as unknown as typeof fetch), allowed);
  beforeEach(() => seen.mockClear());

  it.each([
    'https://evil.example/',
    'https://pod.example.evil.example/',
    'http://pod.example/x',
    'https://pod.example:8443/x',
  ])('refuses another origin: %s', async (url) => {
    await expect(egress()(url)).rejects.toThrow();
    expect(seen).not.toHaveBeenCalled();
  });

  it('refuses the token endpoint even on an allowed origin', async () => {
    const same = podFetch(
      options(seen as unknown as typeof fetch),
      new Set([new URL(TOKEN).origin]),
    );
    await expect(same(TOKEN, { method: 'POST', body: 'x' })).rejects.toThrow('Address refused');
    expect(seen).not.toHaveBeenCalled();
  });

  it('sends the token to the pod, never the browser’s cookies or a cached answer', async () => {
    await egress()(`${POD}x`);
    const init = seen.mock.calls[0][1];
    expect(new Headers(init?.headers).get('authorization')).toBe('DPoP secret-token');
    expect(init).toMatchObject({ credentials: 'omit', cache: 'no-store' });
  });

  it('reads a public profile on another host without the token, and cannot write there', async () => {
    const elsewhere = 'https://id.example/card';
    const reader = podFetch(options(seen as unknown as typeof fetch, `${elsewhere}#me`), allowed);
    await reader(elsewhere);
    expect(new Headers(seen.mock.calls[0][1]?.headers).has('authorization')).toBe(false);
    await expect(reader(elsewhere, { method: 'PUT', body: 'x' })).rejects.toThrow('Outside');
    await expect(reader('https://id.example/other')).rejects.toThrow('Outside');
  });

  it('does not follow a redirect off the pod', async () => {
    const transport = vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.redirect === 'manual' ? opaqueRedirect() : redirectProbe('https://evil.example/'),
    );
    await expect(
      podFetch(options(transport as unknown as typeof fetch), allowed)(`${POD}x`),
    ).rejects.toThrow();
    expect(transport.mock.calls.every(([url]) => String(url).startsWith(POD))).toBe(true);
  });

  it.each([
    'manual',
    'error',
  ] as const)('never probes or signs a redirected exact read (%s)', async (redirect) => {
    const other = `${ORIGIN}/another-pod/page.ttl`;
    const transport = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.redirect === 'follow') return redirectProbe(other);
      return url === other ? new Response(null, { status: 404 }) : opaqueRedirect();
    });
    const read = podFetch(options(transport), allowed);
    await expect(read(`${POD}page.ttl`, { method: 'HEAD', redirect })).rejects.toThrow(/redirect/i);
    expect(transport.mock.calls.map(([url]) => url)).toEqual([`${POD}page.ttl`]);
  });

  it.each([
    'alias',
    'followed',
  ])('rejects a different response on an exact version check (%s)', async (kind) => {
    const cancel = vi.fn();
    const response = Object.defineProperties(
      new Response(new ReadableStream({ cancel }), { status: 404 }),
      {
        url: { value: kind === 'alias' ? `${POD}elsewhere` : `${POD}here` },
        redirected: { value: kind === 'followed' },
      },
    );
    const read = podFetch(
      options(async () => response),
      allowed,
    );
    await expect(read(`${POD}here`, { redirect: 'error' })).rejects.toThrow(/redirect/i);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('stops once the account has signed out, and refuses an oversized body', async () => {
    const gone = podFetch(
      {
        ...options(seen as unknown as typeof fetch),
        current: () => Promise.reject(new Error('signed out')),
      },
      allowed,
    );
    await expect(gone(`${POD}x`)).rejects.toThrow('signed out');
    await expect(
      egress()(`${POD}x`, { method: 'PUT', body: new Uint8Array(1_500_001) }),
    ).rejects.toThrow('Too large');
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('finding the pod', () => {
  const lists = (...values: string[]) =>
    values
      .map((value) => `<${WEBID}> <http://www.w3.org/ns/pim/space#storage> ${value} .`)
      .join('\n');

  it('takes only plain https folders the profile lists for this very account', () => {
    expect(
      listedStorages(
        WEBID,
        `${POD}profile/card`,
        `${lists(
          '<http://pod.example/>',
          '<https://pod.example/a?x=1>',
          '<https://pod.example/file>',
          '<https://u:p@pod.example/>',
          '<http://localhost:3000/>',
          '<https://127.0.0.1/>',
          '<ftp://pod.example/>',
          '<https://other.example/pod/>',
        )}
        <${POD}profile/card#you> <http://www.w3.org/ns/pim/space#storage> <https://evil.example/> .`,
      ),
    ).toEqual(['https://other.example/pod/']);
    expect(listedStorages(WEBID, `${POD}profile/card`, lists('"https://x.example/"'))).toEqual([]);
  });

  it('opens the listed pod', async () => {
    expect((await open()).storageUrl).toBe(POD);
  });

  it.each([
    [401, 'signed-out'],
    [403, 'forbidden'],
    [404, 'no-storage'],
    [429, 'busy'],
    [500, 'no-storage'],
    [507, 'full'],
  ] as const)('distinguishes a %i from the profile server from a lost connection', async (status, code) => {
    await expect(open(async () => new Response(null, { status }))).rejects.toMatchObject({ code });
  });

  it('climbs to the nearest folder its server calls a storage when none is listed', async () => {
    pod.put(`${POD}profile/card`, `<${WEBID}> <http://xmlns.com/foaf/0.1/name> "A" .`);
    expect((await open()).storageUrl).toBe(POD);
  });

  it('says so when there is no pod, or no answer', async () => {
    pod.put(`${POD}profile/card`, 'not turtle');
    pod.intercept = ({ method }) =>
      method === 'HEAD' ? new Response(null, { status: 403 }) : undefined;
    await expect(open()).rejects.toMatchObject({ code: 'no-storage' });
    await expect(open(() => Promise.reject(new TypeError()))).rejects.toMatchObject({
      code: 'unreachable',
    });
    await expect(open(undefined, 'https://id.example/card#me')).rejects.toThrow();
  });
});

describe('what is saved', () => {
  let target: SavePod;
  const suite = async () => (await createPodClient({ fetch: pod.fetch, storage: POD })).storage;
  beforeEach(async () => {
    target = await open();
  });

  it('writes a bookmark the Bookmarks app reads back, and never overwrites', async () => {
    const saved = await saveItem(target, bookmark(), settings);
    await saveItem(target, bookmark({ title: 'Again' }), settings);
    expect(saved.openUrl).toBe('https://solid-suite.vercel.app/bookmarks');
    const repository = createBookmarkRepository({
      storage: await suite(),
      fetch: pod.fetch,
      profile: WEBID,
      collectionStorage: settings,
    });
    const { items } = await repository.list();
    expect(items).toHaveLength(2);
    expect(items.map(({ data }) => data).find(({ title }) => title === 'A story')).toMatchObject({
      url: PAGE,
      description: 'About it',
      notes: 'Read later',
      tags: ['later', 'news'],
    });
    const writes = pod.requests.filter(({ method }) => method === 'PUT');
    expect(
      writes.every(({ headers }) => headers.has('if-match') || headers.has('if-none-match')),
    ).toBe(true);
  });
  it.each([
    [bookmark({ title: 'a'.repeat(301) }), /title/i],
    [bookmark({ note: 'n'.repeat(10_001) }), /note/i],
    [bookmark({ tags: 't'.repeat(61) }), /tag/i],
    [bookmark({ tags: Array.from({ length: 31 }, (_, i) => `tag${i}`).join() }), /30 tags/],
    [recipe({ description: 'd'.repeat(2_001) }), /description/i],
    [event({ location: 'l'.repeat(301) }), /location/i],
    [event({ allDay: false, start: '2027-03-04T24:00', end: '' }), /starts/],
  ] as const)('leaves text to correct before writing anything: %#', async (item, reason) => {
    await expect(saveItem(target, item, settings)).rejects.toThrow(reason);
    expect(pod.requests.filter(({ method }) => !['HEAD', 'GET'].includes(method))).toEqual([]);
  });

  it.each([
    'bookmark',
    'event',
  ] as const)('uses a later ETag for a %s only while the complete document still matches', async (kind) => {
    const item = kind === 'bookmark' ? bookmark() : event();
    for (const changed of [false, true]) {
      pod = new MemoryPod();
      const local = await open(async (input, init) => {
        const request = new Request(input, init);
        const result = await pod.fetch(request);
        if (request.method === 'PUT' && result.ok) {
          const body = pod.files.get(request.url)?.body;
          if (body?.includes('news.example/story')) {
            result.headers.delete('etag');
            if (changed) pod.put(request.url, body.replace(/About it|Town Hall/g, 'Different'));
          }
        }
        return result;
      });
      const saved = await saveItem(local, item, settings);
      if (changed) {
        expect(pod.files.get(saved.url)?.body).toContain('Different');
        expect(saved.etag).toBeNull();
      } else {
        expect(saved.etag).toBeTruthy();
        await undoSave(local, saved.url, saved.etag as string);
        expect(pod.files.has(saved.url)).toBe(false);
      }
    }
  });

  it('writes a recipe the Recipes app reads back, naming the page it really came from', async () => {
    await saveItem(target, recipe(), settings);
    const store = await openRecipeStore({ fetch: pod.fetch, storageUrl: POD, webId: WEBID });
    const { recipes, skipped } = await store.list();
    expect(skipped).toEqual([]);
    expect(recipes[0]?.data).toMatchObject({
      name: 'Beans',
      ingredients: ['beans'],
      instructions: ['Heat.'],
      keywords: ['quick'],
      url: PAGE,
    });
  });

  it('registers the bookmarks folder in the person’s private type index', async () => {
    const index = `${POD}settings/privateTypeIndex.ttl`;
    pod.put(`${POD}settings/`, '');
    pod.put(
      `${POD}profile/card`,
      `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
<${WEBID}> <http://www.w3.org/ns/pim/space#storage> <${POD}>; solid:privateTypeIndex <${index}>.`,
    );
    pod.put(
      index,
      '<> a <http://www.w3.org/ns/solid/terms#TypeIndex>, <http://www.w3.org/ns/solid/terms#UnlistedDocument>.',
    );
    await saveItem(target, bookmark(), settings);
    // Not part of the save: the worker does it once the person has been told.
    expect(pod.files.get(index)?.body).not.toContain(`${POD}bookmarks/`);
    await registerSaved(target, 'bookmark', settings);
    expect(pod.files.get(index)?.body).toContain(`${POD}bookmarks/`);
    await saveItem(target, recipe(), settings);
    expect(pod.files.get(index)?.body).not.toContain(`${POD}recipes/`);
    await registerSaved(target, 'recipe', settings);
    expect(pod.files.get(index)?.body).toContain(`${POD}recipes/`);
  });

  it('makes a first calendar and writes an event the Calendar app shows on both days', async () => {
    expect(await listCalendars(target)).toEqual({ calendars: [], incomplete: false });
    const saved = await saveItem(target, event(), settings);
    expect(saved.openUrl).toContain('2027-03-04');
    const account = { webId: WEBID, storageUrl: POD, fetch: pod.fetch, publicFetch: pod.fetch };
    const { calendars } = await discoverCalendars(account);
    expect(calendars.map(({ title }) => title)).toEqual(['My calendar']);
    const shown = JSON.stringify(
      await loadRange(
        account,
        calendars,
        new Date('2027-03-01T00:00:00Z'),
        new Date('2027-03-10T00:00:00Z'),
        'UTC',
      ),
    );
    expect(shown).toContain('Orchestra');
    // The calendar stores the day after the last one.
    expect(shown).toContain('2027-03-06');
    // A second event joins the same calendar.
    await saveItem(target, event({ title: 'Encore', calendarUrl: calendars[0].url }), settings);
    expect((await listCalendars(target)).calendars).toHaveLength(1);
  });

  // The storage client reports a folder that is already there as a taken name, which used to
  // stop every event save on a pod with an empty calendar folder. Community Solid Server says so
  // with 409, which was still an endless "we can't confirm the save".
  it('makes a first calendar in a folder that is already there', async () => {
    pod.put(`${POD}calendar/`, '');
    await saveItem(target, event(), settings);
    expect((await listCalendars(target)).calendars).toHaveLength(1);
  });

  it('refuses a calendar this account does not have', async () => {
    await saveItem(target, event(), settings);
    await expect(
      saveItem(target, event({ calendarUrl: 'https://evil.example/cal.ttl' }), settings),
    ).rejects.toThrow('Choose a calendar');
  });

  describe('which calendar, and who sees it', () => {
    const FAMILY = `${POD}calendar/family.ttl`;
    const FRIEND = 'acl:agent <https://friend.example/#me>';
    const EVERYONE = 'acl:agentClass foaf:Agent';
    const stored = () =>
      pod.documents().filter((url) => url.startsWith(POD) && /calendar\/.+\/.+/.test(url));
    const audience = async () => {
      const { calendars } = await listCalendars(target);
      return calendarAudience(target, calendars[0]);
    };
    beforeEach(async () => {
      const saved = await saveItem(target, event(), settings);
      await undoSave(target, saved.url, saved.etag as string);
      const [calendar] = (await listCalendars(target)).calendars;
      for (const [url, file] of [...pod.files])
        if (url.startsWith(calendar.container) || url === calendar.url) {
          pod.files.delete(url);
          pod.put(
            url.replace('my-calendar', 'family'),
            file.body.replaceAll('my-calendar', 'family'),
          );
        }
    });

    // An empty choice used to take the first calendar, even one other people can read.
    it('never picks an existing calendar for the person', async () => {
      pod.share(FAMILY.replace('.ttl', '/'), EVERYONE);
      await expect(saveItem(target, event(), settings)).rejects.toThrow('Choose a calendar');
      expect(stored()).toEqual([]);
    });

    it.each([
      ['private', () => {}],
      ['private', () => pod.share(FAMILY.replace('.ttl', '/'))],
      ['shared', () => pod.share(FAMILY.replace('.ttl', '/'), FRIEND)],
      ['public', () => pod.share(FAMILY.replace('.ttl', '/'), EVERYONE)],
      ['public', () => pod.share(FAMILY, EVERYONE)],
      ['public', () => pod.share(`${POD}calendar/`, EVERYONE)],
      [
        'public',
        () => {
          // No folder for the events yet: they would inherit from the one above.
          pod.files.delete(FAMILY.replace('.ttl', '/'));
          pod.share(`${POD}calendar/`, EVERYONE);
          pod.share(FAMILY);
        },
      ],
      ['unknown', () => pod.put(`${FAMILY.replace('.ttl', '/')}.acl`, '<#x> <#y> "z".')],
      [
        'unknown',
        () => {
          pod.intercept = ({ url }) =>
            url.endsWith('.acl') ? new Response(null, { status: 500 }) : undefined;
        },
      ],
    ] as const)('reads that it is %s: %#', async (expected, arrange) => {
      arrange();
      expect(await audience()).toBe(expected);
    });

    it('checks what a new event will inherit even when the folder itself is private', async () => {
      const folder = FAMILY.replace('.ttl', '/');
      pod.put(`${folder}.acl`, await saveAccess(folder, WEBID, 'folder-only'));
      expect(await audience()).toBe('unknown');
      await expect(
        saveItem(target, event({ calendarUrl: FAMILY, audience: 'private' }), settings),
      ).rejects.toMatchObject({ code: 'calendars' });
      expect(stored()).toEqual([]);
    });

    it('stops when more people can see it than the form said', async () => {
      const chosen = { calendarUrl: FAMILY };
      pod.share(FAMILY.replace('.ttl', '/'), FRIEND);
      for (const said of [undefined, 'private', 'unknown', 'nonsense', 'constructor'])
        await expect(
          saveItem(target, event({ ...chosen, audience: said as never }), settings),
        ).rejects.toThrow('More people');
      expect(stored()).toEqual([]);
      await saveItem(target, event({ ...chosen, audience: 'shared' }), settings);
      expect(stored()).toHaveLength(1);
      pod.share(FAMILY.replace('.ttl', '/'), EVERYONE);
      await expect(
        saveItem(target, event({ ...chosen, audience: 'shared' }), settings),
      ).rejects.toThrow('More people');
    });

    // "None" and "couldn't be read" used to look the same.
    it('does not make a first calendar when one exists but can’t be read', async () => {
      pod.intercept = ({ method, url }) =>
        method === 'GET' && url === FAMILY ? new Response(null, { status: 500 }) : undefined;
      expect(await listCalendars(target)).toEqual({ calendars: [], incomplete: true });
      await expect(saveItem(target, event(), settings)).rejects.toMatchObject({
        code: 'calendars',
      });
      expect(pod.documents().filter((url) => url.includes('my-calendar'))).toEqual([]);
    });
  });

  // The Suite holds back a calendar it couldn't confirm private, but only in memory: after the
  // worker restarts it is listed again.
  it('says who can see a calendar that a stopped worker had held back', async () => {
    pod.put(`${POD}calendar/`, '');
    let refuse = false;
    pod.intercept = ({ method, url }) => {
      if (method === 'PUT' && url.endsWith('my-calendar.ttl')) {
        pod.share(url, 'acl:agentClass foaf:Agent');
        refuse = true;
      }
      return method === 'DELETE' ? new Response(null, { status: 403 }) : undefined;
    };
    await expect(saveItem(target, event(), settings)).rejects.toThrow('could not be removed');
    expect(refuse).toBe(true);
    pod.intercept = undefined;
    vi.resetModules();
    const restarted = await import('../src/background/save/library');
    const { calendars } = await restarted.listCalendars(target);
    expect(calendars).toHaveLength(1);
    expect(await restarted.calendarAudience(target, calendars[0])).toBe('public');
    await expect(restarted.saveItem(target, event(), settings)).rejects.toThrow(
      'Choose a calendar',
    );
    await expect(
      restarted.saveItem(target, event({ calendarUrl: calendars[0].url }), settings),
    ).rejects.toThrow('More people');
  });

  it('writes nothing where anyone could read it', async () => {
    pod.put(
      `${POD}.acl`,
      `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#owner> a acl:Authorization; acl:agent <${WEBID}>; acl:accessTo <${POD}>; acl:default <${POD}>;
  acl:mode acl:Read, acl:Write, acl:Control.
<#all> a acl:Authorization; acl:agentClass foaf:Agent; acl:default <${POD}>; acl:mode acl:Read.`,
    );
    // The server ignores attempts to tighten access, so the folder stays readable by everyone.
    pod.intercept = ({ method, url }) =>
      method === 'PUT' && url.endsWith('.acl') ? new Response(null, { status: 403 }) : undefined;
    for (const item of [bookmark(), recipe(), event()]) {
      await expect(saveItem(target, item, settings)).rejects.toThrow();
    }
    const stored = pod.documents().map((url) => pod.files.get(url)?.body ?? '');
    expect(stored.join('\n')).not.toMatch(/news\.example|Beans|Orchestra/);
  });

  it.each([
    [bookmark({ url: 'javascript:alert(1)' })],
    [bookmark({ url: 'https://u:p@a.example/' })],
    [recipe({ title: '' })],
    [recipe({ recipe: null, title: {} })],
    [event({ title: ' ' })],
    [event({ start: '2027-02-31' })],
    [event({ start: '2027-03-04T10:00' })],
    [event({ end: '2027-03-01' })],
    [event({ allDay: false })],
    [{ kind: 'photo', url: PAGE } as unknown as SaveItem],
  ])('refuses a forged item before any request: %#', async (item) => {
    const before = pod.requests.filter(({ method }) => method === 'PUT').length;
    await expect((async () => saveItem(target, item, settings))()).rejects.toThrow();
    expect(pod.requests.filter(({ method }) => method === 'PUT')).toHaveLength(before);
  });

  it('knows a page that is already saved, and reads only what changed next time', async () => {
    const held = new Map<string, Record<string, Seen>>();
    const seen = {
      get: async (folder: string) => held.get(folder) ?? {},
      set: async (folder: string, value: Record<string, Seen>) => void held.set(folder, value),
    };
    const ask = (url: string, kind: 'bookmark' | 'recipe' = 'bookmark') =>
      findSaved(target, { kind, url }, seen);
    expect(await ask(PAGE)).toBeNull();
    await saveItem(target, bookmark(), settings);
    await saveItem(target, recipe(), settings);
    expect((await ask(PAGE))?.savedAt).toMatch(/^\d{4}-/);
    expect((await ask(PAGE, 'recipe'))?.openUrl).toContain('/recipes');
    expect(await ask('https://news.example/story?id=2')).toBeNull();
    expect([...held.keys()]).toEqual([`${POD}bookmarks/`, `${POD}recipes/`]);
  });

  // It used to remember what it had read only after reading everything, so a library too large
  // for one check started from nothing each time and never gave an answer.
  it('goes on from where a check ran out of time, and forgets what is gone', async () => {
    for (let index = 0; index < 20; index++)
      await saveItem(
        target,
        bookmark({ url: `https://news.example/${index}`, title: `${index}` }),
        settings,
      );
    const held = new Map<string, Record<string, Seen>>([
      [`${POD}bookmarks/`, { gone: ['1', null, null] }],
    ]);
    const seen = {
      get: async (folder: string) => held.get(folder) ?? {},
      set: async (folder: string, value: Record<string, Seen>) => void held.set(folder, value),
    };
    const isItem = ({ method, url }: { method: string; url: string }) =>
      method === 'GET' && /\/bookmarks\/[^/]+$/.test(url) && !url.endsWith('.acl');
    const wanted = { kind: 'bookmark', url: PAGE } as const;
    const short = new AbortController();
    let reads = 0;
    pod.intercept = (request) => {
      if (isItem(request) && ++reads === 12) short.abort();
      return undefined;
    };
    await expect(findSaved({ ...target, signal: short.signal }, wanted, seen)).rejects.toThrow();
    const kept = Object.keys(held.get(`${POD}bookmarks/`) ?? {});
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).not.toContain('gone');
    // Requests already on their way when the time ran out.
    await new Promise((resolve) => setTimeout(resolve, 20));
    reads = 0;
    expect(await findSaved(target, wanted, seen)).toBeNull();
    expect(reads).toBe(20 - kept.length);
    // An item that can't be read might be this page, so "not saved" can't be claimed.
    held.clear();
    pod.intercept = (request) =>
      isItem(request) ? new Response(null, { status: 500 }) : undefined;
    expect(await findSaved(target, wanted, seen)).toBeUndefined();
  });

  it('undoes exactly the save it made, and leaves one that has changed since', async () => {
    const saved = await saveItem(target, bookmark(), settings);
    const kept = await saveItem(target, bookmark({ title: 'Kept' }), settings);
    expect(saved.etag).toBeTruthy();
    await undoSave(target, saved.url, saved.etag as string);
    expect(pod.files.has(saved.url)).toBe(false);
    pod.put(kept.url, pod.files.get(kept.url)?.body ?? '');
    await expect(undoSave(target, kept.url, kept.etag as string)).rejects.toMatchObject({
      code: 'precondition-failed',
    });
    expect(pod.files.has(kept.url)).toBe(true);
  });
});

it('turns form values into the calendar’s own dates', () => {
  expect(calendarEvent(event({ end: '' }))).toMatchObject({
    start: '2027-03-04',
    end: '2027-03-05',
    uid: PAGE,
    description: `Strings\n\n${PAGE}`,
  });
  const timed = calendarEvent(
    event({ allDay: false, start: '2027-03-04T19:30', end: '2027-03-04T19:30' }),
  );
  expect(timed.start).toEqual(new Date('2027-03-04T19:30'));
  expect(timed.end).toBeUndefined();
  expect(timed.timeZone).toBeTruthy();
});

it('splits, trims, limits and deduplicates tags', () => {
  expect(splitTags(' b, a ,,b\nc')).toEqual(['a', 'b', 'c']);
  expect(splitTags(`one,${' '.repeat(300)}two`)).toEqual(['one', 'two']);
  expect(splitTags(Array.from({ length: 99 }, (_, i) => `t${i}`).join())).toHaveLength(30);
  expect(splitTags(7)).toEqual([]);
});
