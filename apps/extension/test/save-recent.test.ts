// AUTHORED-BY Claude Opus 5.6
/** What a save uses again from the moment before, for how long, and what it always asks anew. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calendarAudience,
  listCalendars,
  prepareSave,
  saveItem,
} from '../src/background/save/library';
import { quickly, type SavePod } from '../src/background/save/pod';
import { MAX_AGE_MS, RecentReads } from '../src/background/save/recent';
import type { SaveItem } from '../src/shared/save';
import { MemoryPod, POD, WEBID } from './memory-pod';

const PAGE = 'https://news.example/story';
const EVERYONE = 'acl:agentClass foaf:Agent';
const settings = { getItem: () => null, setItem: () => {} };
const ITEMS = {
  bookmark: { kind: 'bookmark', url: PAGE, title: 'Mine', description: '', note: '', tags: '' },
  recipe: {
    kind: 'recipe',
    url: PAGE,
    title: 'Mine',
    description: '',
    tags: '',
    recipe: { name: 'Mine', ingredients: ['beans'], instructions: ['Heat.'] },
  },
  event: {
    kind: 'event',
    url: PAGE,
    title: 'Mine',
    description: '',
    allDay: true,
    start: '2027-03-04',
    end: '',
    location: '',
    calendarUrl: '',
  },
} as unknown as Record<'bookmark' | 'recipe' | 'event', SaveItem>;
let pod: MemoryPod;
let reads: RecentReads;
/** One operation's pod, as the worker opens it for each message. */
const open = (): SavePod =>
  quickly({
    webId: WEBID,
    storageUrl: POD,
    fetch: pod.fetch,
    signal: new AbortController().signal,
    reads,
  });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const sent = () => pod.requests.map(({ method, url }) => `${method} ${url}`);
const text = () =>
  pod
    .documents()
    .filter((url) => !url.endsWith('.acl'))
    .map((url) => pod.files.get(url)?.body)
    .join('\n');

beforeEach(() => {
  pod = new MemoryPod();
  reads = new RecentReads();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('using an answer again', () => {
  const view = (send: typeof fetch = pod.fetch) => reads.view(POD, send).fetch;
  const card = `${POD}profile/card`;

  it('does so for a minute and no longer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await view()(card);
    vi.setSystemTime(Date.now() + MAX_AGE_MS);
    expect(await (await view()(card)).text()).toBe(await first.text());
    expect(pod.requests).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1);
    await view()(card);
    expect(pod.requests).toHaveLength(2);
    // A clock set back can't make an answer last longer.
    vi.setSystemTime(Date.now() - 1_000);
    await view()(card);
    expect(pod.requests).toHaveLength(3);
  });

  it('remembers that something is missing, but not a refusal or a failure', async () => {
    for (const status of [401, 403, 500]) {
      pod.intercept = () => new Response(null, { status });
      expect((await view()(card)).status).toBe(status);
    }
    await expect(view(() => Promise.reject(new TypeError()))(card)).rejects.toThrow(TypeError);
    pod.intercept = undefined;
    expect((await view()(card)).status).toBe(200);
    pod.requests.length = 0;
    for (const _ of [1, 2]) expect((await view()(`${POD}none`)).status).toBe(404);
    expect(pod.requests).toHaveLength(1);
  });

  it('forgets what a write may have changed, and everything once a rule changes', async () => {
    const read = view();
    await read(POD);
    await read(card);
    await read(`${POD}other`);
    await read(card, { method: 'PUT', body: '<#a> <#b> "c".', headers: { 'if-match': '"1"' } });
    await settle();
    pod.requests.length = 0;
    expect(await (await read(card)).text()).toContain('"c"');
    await read(`${POD}other`);
    expect(sent()).toContain(`GET ${card}`);
    expect(sent()).not.toContain(`GET ${POD}other`);
    await read(`${POD}x.acl`, { method: 'PUT', body: '', headers: { 'if-none-match': '*' } });
    pod.requests.length = 0;
    await read(`${POD}other`);
    expect(sent()).toContain(`GET ${POD}other`);
  });

  it('forgets even when the answer to the write is lost', async () => {
    await view()(card);
    const lost: typeof fetch = async (input, init) => {
      await pod.fetch(input, init);
      throw new TypeError('lost');
    };
    const change = { method: 'PUT', body: '<#a> <#b> "c".', headers: { 'if-match': '"1"' } };
    await expect(view(lost)(card, change)).rejects.toThrow('lost');
    expect(await (await view()(card)).text()).toContain('"c"');
  });

  it('keeps the address and the headers, asks again for another format, and not for ranges', async () => {
    const answer = () => {
      const response = new Response('{}', { headers: { 'content-type': 'application/json' } });
      return Object.defineProperty(response, 'url', { value: `${card}.json` });
    };
    const send = vi.fn(async () => answer());
    const read = view(send as unknown as typeof fetch);
    for (const _ of [1, 2]) {
      const response = await read(card, { headers: { accept: 'application/json' } });
      expect(response.url).toBe(`${card}.json`);
      expect(response.headers.get('content-type')).toBe('application/json');
    }
    expect(send).toHaveBeenCalledTimes(1);
    await read(card, { headers: { accept: 'text/turtle' } });
    expect(send).toHaveBeenCalledTimes(2);
    await read(card, { headers: { range: 'bytes=0-1' } });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('passes on a large document without keeping it', async () => {
    const send = vi.fn(async () => new Response('x'.repeat(1_000_001)));
    const read = view(send as unknown as typeof fetch);
    expect(await (await read(card)).text()).toHaveLength(1_000_001);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('gives two readers one answer, and one giving up does not end the other', async () => {
    const send = vi.fn(async () => {
      await settle();
      return new Response('ok');
    });
    const read = view(send as unknown as typeof fetch);
    const short = new AbortController();
    const [first, second] = [read(card, { signal: short.signal }), read(card)];
    short.abort(new Error('time'));
    await expect(first).rejects.toThrow('time');
    expect(await (await second).text()).toBe('ok');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe.each(['bookmark', 'recipe'] as const)('a %s', (kind) => {
  const folder = `${POD}${kind}s/`;
  const written = () => pod.requests.findIndex(({ method }) => method === 'POST');

  it('gets ready without writing anything', async () => {
    await prepareSave(open(), kind);
    await settle();
    expect(pod.requests.every(({ method }) => /^(?:GET|HEAD|OPTIONS)$/.test(method))).toBe(true);
    expect(sent()).toContain(`GET ${folder}.acl`);
  });

  it('reads little once Save is pressed, and nothing twice before it writes', async () => {
    await saveItem(open(), ITEMS[kind], settings);
    await prepareSave(open(), kind);
    await settle();
    pod.requests.length = 0;
    await saveItem(open(), ITEMS[kind], settings);
    const made = written();
    // A recipe's folders are read again first; a bookmark's empty file can be taken back.
    expect(made).toBe(kind === 'bookmark' ? 0 : 6);
    expect(new Set(sent().slice(0, made)).size).toBe(made);
    const until = sent().findIndex((request) => request.startsWith('PUT'));
    expect(new Set(sent().slice(made, until)).size).toBe(until - made);
    // The write, the new file twice, and the headers and rules of it and both folders.
    expect(until - made).toBeLessThan(9);
  });

  // The folder was private when the form opened. Only what is read after Save counts.
  it('is not sent to a folder that was opened to others while the form was open', async () => {
    await saveItem(open(), { ...ITEMS[kind], title: 'Before' } as SaveItem, settings);
    await prepareSave(open(), kind);
    await settle();
    pod.share(folder, EVERYONE);
    const before = pod.documents().length;
    await expect(saveItem(open(), ITEMS[kind], settings)).rejects.toThrow();
    expect(text()).not.toContain('Mine');
    expect(pod.documents()).toHaveLength(before);
  });

  it('is not sent when the rules can no longer be read', async () => {
    await saveItem(open(), { ...ITEMS[kind], title: 'Before' } as SaveItem, settings);
    await prepareSave(open(), kind);
    await settle();
    pod.intercept = ({ url }) =>
      url.endsWith('.acl') ? new Response(null, { status: 500 }) : undefined;
    await expect(saveItem(open(), ITEMS[kind], settings)).rejects.toThrow();
    expect(text()).not.toContain('Mine');
  });
});

it('reads who can see a calendar again at the save, even just after the form did', async () => {
  await saveItem(open(), ITEMS.event, settings);
  const form = open();
  const [calendar] = (await listCalendars(form)).calendars;
  expect(await calendarAudience(form, calendar)).toBe('private');
  const chosen = { ...ITEMS.event, title: 'Second', calendarUrl: calendar.url } as SaveItem;
  pod.share(calendar.container, EVERYONE);
  await settle();
  await expect(
    saveItem(open(), { ...chosen, audience: 'private' } as SaveItem, settings),
  ).rejects.toThrow('More people');
  expect(text()).not.toContain('Second');
});
