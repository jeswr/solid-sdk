// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** What a save uses again from the moment before, for how long, and what it always asks anew. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateBookmark } from '../src/background/save/edit';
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
import { saveAccess } from './save-access';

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

  it('keys a Request by its method and the address without the fragment', async () => {
    const read = view();
    await read(new Request(`${card}#me`, { method: 'HEAD' }));
    await read(card, { method: 'head' });
    await read(new Request(card));
    expect(sent()).toEqual([`HEAD ${card}`, `GET ${card}`]);
  });

  it('drops the oldest answers as their count and combined size grow', async () => {
    const read = view();
    await read(card);
    for (let i = 0; i < 96; ++i) await read(`${POD}missing-${i}`);
    pod.requests.length = 0;
    await read(`${POD}missing-0`);
    await read(card);
    expect(sent()).toEqual([`GET ${card}`]);

    const send = vi.fn(async () => new Response(new Uint8Array(900_000)));
    const large = view(send);
    for (let i = 0; i < 5; ++i) await large(`${POD}large-${i}`);
    send.mockClear();
    await large(`${POD}large-1`);
    await large(`${POD}large-0`);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]).toContain(`${POD}large-0`);
  });

  it('retries after an unsuccessful read ahead', async () => {
    const form = reads.view(POD, async () => {
      throw new TypeError('offline');
    });
    form.ahead(POD);
    await settle();
    expect((await view()(POD, { method: 'HEAD' })).ok).toBe(true);
    expect(sent()).toEqual([`HEAD ${POD}`]);
  });

  it('separates a fresh view from earlier reads in the same millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await view()(card);
    const fresh = reads.view(POD, pod.fetch, true);
    await fresh.fetch(card);
    await fresh.fetch(card);
    expect(pod.requests).toHaveLength(2);
  });

  it('keeps reads inside the pod and refuses redirects even when reading ahead', async () => {
    const send = vi.fn(pod.fetch);
    const form = reads.view(POD, send);
    for (const url of [
      `${POD}../elsewhere/`,
      `${POD}x%2fy/`,
      `${POD}x?y`,
      'https://other.example/',
    ])
      form.ahead(url);
    expect(send).not.toHaveBeenCalled();
    await form.fetch(card, { redirect: 'error' });
    expect(send.mock.calls[0][1]?.redirect).toBe('error');
  });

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
    expect(sent().at(-1)).toBe(`PUT ${card}`);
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

  it('can still read the document if the stream fails to close at the size limit', async () => {
    const cancel = vi.fn(async () => {
      throw new Error('Disconnected');
    });
    const send = vi
      .fn(async () => new Response('fetched again'))
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start: (stream) => stream.enqueue(new Uint8Array(1_000_001)),
            cancel,
          }),
        ),
      );
    expect(await (await view(send)(card)).text()).toBe('fetched again');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('honours cancellation as the request starts and lets another reader use the answer', async () => {
    const controller = new AbortController();
    const send = vi.fn(async () => {
      controller.abort(new Error('Closed'));
      return new Response('ok');
    });
    const read = view(send);
    await expect(read(card, { signal: controller.signal })).rejects.toThrow('Closed');
    expect(await (await read(card)).text()).toBe('ok');
    expect(send).toHaveBeenCalledOnce();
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
    vi.useFakeTimers({ toFake: ['Date'] });
    await saveItem(open(), { ...ITEMS[kind], title: 'Before' } as SaveItem, settings);
    await prepareSave(open(), kind);
    await settle();
    pod.share(folder, EVERYONE);
    const before = pod.documents().length;
    await expect(saveItem(open(), ITEMS[kind], settings)).rejects.toThrow();
    expect(text()).not.toContain('Mine');
    expect(pod.documents()).toHaveLength(before);
  });

  it('checks a changed rule even if its document has an unusual address', async () => {
    await saveItem(open(), { ...ITEMS[kind], title: 'Before' } as SaveItem, settings);
    const rules = `${POD}rules/folder`;
    pod.share(folder);
    const transport: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url === rules) return pod.fetch(`${folder}.acl`);
      const response = await pod.fetch(request);
      if (request.url === folder) response.headers.set('link', `<${rules}>; rel="acl"`);
      return response;
    };
    const current = () => reads.view(POD, transport);
    await current().fetch(rules);
    pod.share(folder, EVERYONE);
    await expect(saveItem({ ...open(), ...current() }, ITEMS[kind], settings)).rejects.toThrow();
    expect(text()).not.toContain('Mine');
  });

  it.each([
    folder,
    POD,
  ])('reads access at %s again after reserving an empty file', async (target) => {
    const initial = { ...ITEMS[kind], title: 'Before' } as SaveItem;
    await saveItem(open(), initial, settings);
    reads = new RecentReads();
    pod.requests.length = 0;
    pod.intercept = ({ method, url }) => {
      if (method === 'POST' && url === folder) pod.share(target, EVERYONE);
      return undefined;
    };
    await expect(saveItem(open(), ITEMS[kind], settings)).rejects.toThrow();
    expect(written()).toBeGreaterThan(-1);
    expect(sent().slice(written())).toContain(`GET ${target}.acl`);
    expect(text()).not.toContain('Mine');
    expect(pod.requests.slice(written()).some(({ method }) => method === 'PUT')).toBe(false);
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

  it('rechecks a linked root policy outside the folder after reservation', async () => {
    await saveItem(open(), { ...ITEMS[kind], title: 'Before' } as SaveItem, settings);
    reads = new RecentReads();
    const rules = `${POD}rules/unusual`;
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.url === rules) return pod.fetch(`${POD}.acl`);
      const response = await pod.fetch(request);
      if (request.url === POD) response.headers.set('link', `<${rules}>; rel="acl"`);
      if (request.method === 'POST') pod.share(POD, EVERYONE);
      return response;
    };
    await expect(
      saveItem({ ...open(), ...reads.view(POD, send) }, ITEMS[kind], settings),
    ).rejects.toThrow();
    expect(text()).not.toContain('Mine');
  });
});

it('reads who can see a calendar again at the save, even just after the form did', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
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

/**
 * Release every request that was ready together in one round. Counting batches of replies
 * instead of elapsed milliseconds keeps the budget independent of CPU speed and network load.
 */
function rounds() {
  let count = 0;
  let pending: Promise<void> | undefined;
  const send: typeof fetch = async (input, init) => {
    pending ??= new Promise<void>((resolve) => {
      setImmediate(() => {
        count++;
        pending = undefined;
        resolve();
      });
    });
    await pending;
    return pod.fetch(input, init);
  };
  const account = (fresh = false) =>
    quickly(
      {
        webId: WEBID,
        storageUrl: POD,
        fetch: send,
        signal: new AbortController().signal,
        reads,
      },
      fresh,
    );
  const reset = async () => {
    // Finish the reads that opening the form started.
    do {
      await new Promise<void>((resolve) => setImmediate(resolve));
    } while (pending);
    count = 0;
  };
  const within = (label: string, limit: number) => {
    if (process.env.EXTENSION_SAVE_ROUNDS === '1') console.log(label, count, 'rounds');
    expect(count, label).toBeGreaterThan(0);
    expect(count, label).toBeLessThanOrEqual(limit);
  };
  return { account, within, reset };
}

it.each([
  ['bookmark', 5, 3],
  ['recipe', 6, 4],
  ['event', 17, 2],
] as const)('keeps %s saves within %i rounds the first time and %i thereafter', async (kind, first, next) => {
  const network = rounds();
  for (const limit of [first, next]) {
    reads = new RecentReads();
    const form = network.account();
    let item = ITEMS[kind];
    if (item.kind === 'event') {
      const [calendar] = (await listCalendars(form)).calendars;
      if (calendar)
        item = {
          ...item,
          calendarUrl: calendar.url,
          audience: await calendarAudience(form, calendar),
        };
      network.within('Opening the event form', calendar ? 5 : 2);
    } else await prepareSave(form, kind);
    await network.reset();
    const saved = await saveItem(network.account(), item, settings);
    network.within(`${limit === first ? 'First' : 'Next'} ${kind}`, limit);
    expect(pod.files.get(saved.url)?.body).toContain('Mine');
    await network.reset();
  }
});

it.each([
  'bookmark',
  'recipe',
] as const)('keeps a first %s within six rounds when Save beats the form reads', async (kind) => {
  const network = rounds();
  const saved = await saveItem(network.account(), ITEMS[kind], settings);
  network.within(`Immediate ${kind}`, 6);
  expect(pod.files.get(saved.url)?.body).toContain('Mine');
  await network.reset();
});

it('checks the current version and access while editing in at most three rounds', async () => {
  const network = rounds();
  const saved = await saveItem(network.account(), ITEMS.bookmark, settings);
  await network.reset();
  const target = { url: saved.url, etag: saved.etag! };
  await updateBookmark(network.account(true), target, { title: 'Edited' }, settings);
  network.within('Edit bookmark', 3);
  expect(pod.files.get(saved.url)?.body).toContain('Edited');
});

it.each([
  POD,
  `${POD}recipes/`,
  `${POD}meal-plans/`,
])('keeps recipe discovery and privacy checks when the profile is also a required folder at %s', async (document) => {
  const webId = `${document}#me`;
  if (document !== POD) pod.put(document, '');
  pod.put(`${POD}.acl`, await saveAccess(POD, webId, 'owner'));
  const saved = await saveItem({ ...open(), webId }, ITEMS.recipe, settings);
  expect(pod.files.get(saved.url)?.body).toContain('Mine');
  expect(sent()).toContain(`HEAD ${document}`);
  expect(sent()).toContain(`GET ${POD}.acl`);
});

it.each([
  'bookmark',
  'recipe',
  'event',
] as const)('reads just the %s back for Undo when the pod omits the final PUT ETag', async (kind) => {
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await pod.fetch(request);
    if (request.method === 'PUT' && pod.files.get(request.url)?.body.includes('Mine'))
      return new Response(null, { status: request.headers.has('if-match') ? 205 : 201 });
    return response;
  };
  const saved = await saveItem({ ...open(), ...reads.view(POD, send) }, ITEMS[kind], settings);
  await settle();
  const last = sent().lastIndexOf(`PUT ${saved.url}`);
  expect(last).toBeGreaterThan(-1);
  expect(saved.etag).toBeTruthy();
  expect(sent().slice(last + 1)).toEqual([`GET ${saved.url}`]);
});

it.each([
  'bookmark',
  'recipe',
  'event',
] as const)('saves a %s without Undo if neither the write nor the readback gives a strong version', async (kind) => {
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await pod.fetch(request);
    if (pod.files.get(request.url)?.body.includes('Mine')) {
      if (request.method === 'PUT') response.headers.delete('etag');
      else response.headers.set('etag', 'W/"weak"');
    }
    return response;
  };
  const saved = await saveItem({ ...open(), ...reads.view(POD, send) }, ITEMS[kind], settings);
  expect(pod.files.get(saved.url)?.body).toContain('Mine');
  expect(saved.etag).toBeNull();
  expect(sent().filter((call) => call === `PUT ${saved.url}`)).toHaveLength(1);
});

it.each([
  'bookmark',
  'recipe',
  'event',
] as const)('keeps Undo off a later edit when a %s PUT omitted the ETag', async (kind) => {
  let replaced = false;
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await pod.fetch(request);
    if (request.method === 'PUT' && pod.files.get(request.url)?.body.includes('Mine')) {
      pod.put(request.url, '');
      replaced = true;
      return new Response(null, { status: request.headers.has('if-match') ? 205 : 201 });
    }
    return response;
  };
  const saved = await saveItem({ ...open(), ...reads.view(POD, send) }, ITEMS[kind], settings);
  expect(replaced).toBe(true);
  expect(saved.etag).toBeNull();
  expect(pod.files.get(saved.url)?.body).toBe('');
  expect(sent()).not.toContain(`DELETE ${saved.url}`);
});
