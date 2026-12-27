// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Saves made without a connection: what is kept, for whom, and when it is sent. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCalendar } from '../../suite/src/apps/calendar/state/repository';
import { PALETTE } from '../../suite/src/apps/calendar/state/view';
import { NoAnswerError, SaveError } from '../src/background/save/errors';
import { MAX_WAITING, SaveQueue, WAITING } from '../src/background/save/queue';
import { RecentReads } from '../src/background/save/recent';
import { SaveWorker } from '../src/background/save/worker';
import type {
  SaveCheckResponse,
  SaveCommitResponse,
  SaveItem,
  SaveRequest,
  SaveWaitingResponse,
} from '../src/shared/save';
import { MemoryPod, POD, WEBID } from './memory-pod';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ROOT = `chrome-extension://${ID}`;
const popup = { id: ID, origin: ROOT, url: `${ROOT}/popup/popup.html` };
const PAGE = 'https://news.example/story';
const CALENDAR = `${POD}calendar/my-calendar.ttl`;
let pod: MemoryPod;
let local: Map<string, unknown>;
let session: Map<string, unknown>;
let accounts: { id: string; webId: string; label: string; sessionState: string }[];
/** What the pod says it belongs to, by account. */
let podOf: Record<string, string>;
let down: boolean;
let used: string[];
let worker: SaveWorker;
let online: (() => void) | undefined;

const area = (map: Map<string, unknown>) => ({
  get: async (key: string) => (map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}),
  set: async (items: object) => {
    for (const [key, value] of Object.entries(items))
      map.set(key, JSON.parse(JSON.stringify(value)));
  },
  remove: async (key: string) => void map.delete(key),
});
const connection = (onLine: boolean) => vi.stubGlobal('navigator', { onLine });
const start = (reads?: RecentReads) =>
  new SaveWorker({
    profiles: async () => ({ profiles: accounts as never, defaultProfileId: '1' }),
    defaults: async () => ({ suggest: true, tags: '' }),
    withPod: async (id, task) => {
      used.push(id);
      if (accounts.find((account) => account.id === id)?.sessionState !== 'active') return null;
      return task({
        webId: podOf[id],
        storageUrl: POD,
        reads,
        signal: new AbortController().signal,
        fetch: async (input, init) => {
          if (down) throw new NoAnswerError();
          return pod.fetch(input, init);
        },
      });
    },
  });

beforeEach(() => {
  pod = new MemoryPod();
  local = new Map();
  session = new Map();
  accounts = [{ id: '1', webId: WEBID, label: 'Alex', sessionState: 'active' }];
  podOf = { 1: WEBID };
  down = false;
  used = [];
  connection(true);
  vi.stubGlobal('chrome', {
    runtime: { id: ID, onInstalled: { addListener() {} } },
    storage: { session: area(session), local: area(local) },
  });
  vi.stubGlobal('addEventListener', (type: string, listener: () => void) => {
    if (type === 'online') online = listener;
  });
  worker = start();
});
afterEach(() => vi.unstubAllGlobals());

const item = (extra = {}) =>
  ({
    kind: 'bookmark',
    url: PAGE,
    title: 'A story',
    description: '',
    note: '',
    tags: '',
    ...extra,
  }) as SaveItem;
const event = (extra = {}) =>
  item({
    kind: 'event',
    title: 'Orchestra',
    allDay: true,
    start: '2027-03-04',
    end: '',
    location: '',
    calendarUrl: '',
    ...extra,
  });
const ask = <T>(message: SaveRequest) =>
  worker.handle(message, popup as chrome.runtime.MessageSender) as Promise<T>;
const commit = (saved = item(), profileId = '1') =>
  ask<SaveCommitResponse>({ type: 'SOLID_SAVE_COMMIT', profileId, item: saved });
const waiting = async (action: 'list' | 'send' | 'remove' = 'list', id?: string) =>
  ask<SaveWaitingResponse>({ type: 'SOLID_SAVE_WAITING', action, id });
const list = async () => (await waiting()).waiting ?? [];
const saved = (folder = 'bookmarks') =>
  pod.documents().filter((url) => url.includes(`/${folder}/`));
const offline = async (kept = item()) => {
  connection(false);
  const reply = await commit(kept);
  connection(true);
  return reply;
};

describe('what is kept', () => {
  it('keeps a save made offline and asks nothing of the pod', async () => {
    expect(await offline()).toEqual({ ok: true, waiting: 'offline' });
    expect(used).toEqual([]);
    expect(await list()).toEqual([
      { id: expect.any(String), profileId: '1', title: 'A story', account: 'Alex', webId: WEBID },
    ]);
  });

  it.each([
    'check',
    'write',
  ])('leaves kept items waiting through a provider outage at %s', async (stage) => {
    await offline(item({ note: 'My private note' }));
    await offline(item({ url: `${PAGE}/two`, note: 'Second note' }));
    const check = vi.fn(async () => ({ checked: true }));
    const save = vi.fn(async () => ({}));
    (stage === 'check' ? check : save).mockRejectedValueOnce(new SaveError('provider'));
    const queue = new SaveQueue({
      profiles: async () => ({ profiles: accounts as never }),
      check,
      save,
    });
    await queue.run();
    expect(check).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledTimes(stage === 'write' ? 1 : 0);
    const kept = await queue.list();
    expect(kept).toHaveLength(2);
    expect(kept[0].reason).toMatch(/couldn’t reach your sign-in provider.*try again/i);
    expect(kept[0].signedOut).toBeUndefined();
    // A later refusal requires sign-in. Do not promise to retry while signed out.
    accounts[0].sessionState = 'signed-out';
    expect((await queue.list())[0].signedOut).toBe(true);
    expect((await queue.list())[0].reason).toBeUndefined();
    accounts[0].sessionState = 'active';
    await queue.run();
    expect(await queue.list()).toEqual([]);
    expect(save).toHaveBeenCalledWith(
      '1',
      WEBID,
      expect.objectContaining({ note: 'My private note' }),
    );
    expect(save).toHaveBeenCalledWith('1', WEBID, expect.objectContaining({ note: 'Second note' }));
  });
  it('keeps a save when the pod gave no answer before any write', async () => {
    down = true;
    expect(await commit()).toEqual({ ok: true, waiting: 'unreachable' });
    expect(await list()).toHaveLength(1);
  });
  it('sends a page when the connection comes back just before the local save finishes', async () => {
    connection(false);
    const put = chrome.storage.local.set;
    chrome.storage.local.set = (async (entries: object) => {
      connection(true);
      await put(entries);
    }) as typeof put;
    expect(await commit()).toEqual({ ok: true, waiting: 'reconnecting' });
    await vi.waitFor(async () => expect(await list()).toEqual([]));
    expect(saved()).toHaveLength(1);
  });
  it('counts a page’s storage in bytes, including text that needs more than one', async () => {
    expect((await offline(item({ note: '界'.repeat(70_000) }))).error).toMatch(/too large/);
    expect(await list()).toEqual([]);
  });

  it('keeps separate events at the same time for two different calendars', async () => {
    await offline(event({ calendarUrl: CALENDAR, audience: 'private' }));
    await offline(event({ calendarUrl: `${POD}calendar/work.ttl`, audience: 'private' }));
    expect(await list()).toHaveLength(2);
    expect((await offline(event({ calendarUrl: CALENDAR, audience: 'unknown' }))).error).toMatch(
      /who can see/,
    );
  });
  it('does not keep one whose write left without an answer', async () => {
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const response = await send(input, init);
      if (init?.method === 'PUT' && /\/bookmarks\/.+/.test(String(input)))
        throw new NoAnswerError();
      return response;
    };
    expect(await commit()).toMatchObject({ unconfirmed: true });
    expect(await list()).toEqual([]);
  });
  it('does not keep one the pod refused', async () => {
    pod.intercept = () => new Response(null, { status: 403 });
    expect(await commit()).toHaveProperty('error');
    expect(await list()).toEqual([]);
  });
  it('does not retry a refusal when another read loses its connection', async () => {
    worker = start(new RecentReads());
    let reads = 0;
    pod.intercept = ({ url, method }) => {
      if (!reads && (method !== 'HEAD' || !url.endsWith('/bookmarks/'))) return undefined;
      if (++reads === 1) return new Response(null, { status: 403 });
      throw new NoAnswerError();
    };
    expect(await commit()).toHaveProperty('error');
    expect(reads).toBeGreaterThan(1);
    expect(await list()).toEqual([]);
  });
  it('checks the item before keeping it', async () => {
    expect(await offline(item({ url: 'javascript:alert(1)' }))).toHaveProperty('error');
    expect(await offline(event({ start: 'soon' }))).toHaveProperty('error');
    expect(await list()).toEqual([]);
  });
  it('keeps an event only with a calendar whose readers were shown', async () => {
    expect((await offline(event({ calendarUrl: CALENDAR }))).waiting).toBeUndefined();
    expect(await offline(event({ calendarUrl: CALENDAR, audience: 'private' }))).toHaveProperty(
      'waiting',
    );
  });
  it('keeps the later version of the same page', async () => {
    await offline();
    await offline(item({ title: 'Better title' }));
    expect((await list()).map(({ title }) => title)).toEqual(['Better title']);
  });
  it('says when there is no room', async () => {
    for (let i = 0; i < MAX_WAITING; i++) await offline(item({ url: `${PAGE}/${i}` }));
    expect((await offline()).error).toMatch(/no room/);
    expect(await list()).toHaveLength(MAX_WAITING);
    expect((await offline(item({ note: 'x'.repeat(300_000) }))).error).toMatch(/too large/);
  });
  it('keeps the previous version when Chrome cannot store a replacement', async () => {
    await offline();
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(
      new Error('Storage quota exceeded'),
    );
    expect((await offline(item({ title: 'Revised' }))).error).toMatch(/no room/);
    expect(await list()).toMatchObject([{ title: 'A story' }]);
    await offline(item({ title: 'Revised' }));
    expect(await list()).toMatchObject([{ title: 'Revised' }]);
  });
  it('uses addresses for missing labels and hides saves when the account is being removed', async () => {
    accounts[0].label = ' ';
    await offline(item({ title: ' ' }));
    expect(await list()).toMatchObject([{ title: PAGE, account: WEBID }]);
    accounts[0].sessionState = 'removing';
    expect(await list()).toEqual([]);
    accounts.length = 0;
    expect(await list()).toEqual([]);
    expect(used).toEqual([]);
  });
  it('asks a signed-out account to sign in rather than keeping anything for it', async () => {
    accounts[0].sessionState = 'signed-out';
    expect(await offline()).toMatchObject({ signedOut: true });
    expect(local.has(WAITING)).toBe(false);
  });
});

describe('sending', () => {
  it('sends when the connection returns, once, and forgets it', async () => {
    worker.register();
    await offline();
    online?.();
    online?.();
    await vi.waitFor(() => expect(local.has(WAITING)).toBe(false));
    await worker.queue.run();
    expect(saved()).toHaveLength(1);
  });
  it('sends when the extension next runs, or a save surface opens', async () => {
    await offline();
    worker = start();
    worker.register();
    await vi.waitFor(async () => expect(await list()).toEqual([]));
    await offline(item({ url: `${PAGE}/2` }));
    await ask({ type: 'SOLID_SAVE_WAITING', action: 'open' });
    await vi.waitFor(async () => expect(await list()).toEqual([]));
    expect(saved()).toHaveLength(2);
  });
  it('keeps waiting while the pod gives no answer, and stops at the first', async () => {
    await offline();
    await offline(item({ url: `${PAGE}/2` }));
    down = true;
    await worker.queue.run();
    expect(await list()).toHaveLength(2);
    expect(new Set(used).size).toBe(1);
    down = false;
    await worker.queue.run();
    expect(await list()).toEqual([]);
    expect(saved()).toHaveLength(2);
  });
  it('sends one at a time', async () => {
    await offline();
    await offline(item({ url: `${PAGE}/2` }));
    let now = 0;
    let most = 0;
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      if (init?.method !== 'PUT' || !/\/bookmarks\/.+/.test(String(input)))
        return send(input, init);
      most = Math.max(most, ++now);
      await new Promise((resolve) => setTimeout(resolve, 5));
      now--;
      return send(input, init);
    };
    const [first] = await list();
    await Promise.all([worker.queue.run(), worker.queue.run(), waiting('send', first.id)]);
    expect(most).toBe(1);
    expect(saved()).toHaveLength(2);
  });
  it('makes no second copy of a page that is already there, unless the person asks', async () => {
    await commit();
    await offline();
    await worker.queue.run();
    const [held] = await list();
    expect(held.reason).toMatch(/^You already saved this page/);
    expect(saved()).toHaveLength(1);
    await waiting('send', held.id);
    expect(saved()).toHaveLength(2);
    expect(await list()).toEqual([]);
  });
  it('finds a page that reached the pod just before the worker stopped', async () => {
    await commit();
    await offline();
    // What the list holds while a send is under way.
    const all = local.get(WAITING) as Record<string, object[]>;
    all['1'][0] = { ...all['1'][0], unsure: true };
    worker = start();
    down = true;
    await worker.queue.run();
    expect(await list()).toHaveLength(1);
    down = false;
    await worker.queue.run();
    expect(await list()).toEqual([]);
    expect(saved()).toHaveLength(1);
  });

  it.each([
    ['bookmark', item({ note: 'By the river', tags: 'reports, travel' })],
    [
      'recipe',
      item({
        kind: 'recipe',
        recipe: { name: 'Beans', ingredients: ['Beans'], instructions: ['Heat.'] },
      }),
    ],
    ['event', event({ location: 'Central Hall' })],
  ] as const)('settles an interrupted %s only when the copy in the pod has the same edits', async (_kind, first) => {
    const kept = { ...first, description: 'My description' };
    expect(await commit(kept)).toMatchObject({ ok: true });
    for (const description of ['My description', 'A different description']) {
      await offline({ ...kept, description });
      const all = local.get(WAITING) as Record<string, object[]>;
      all['1'][0] = { ...all['1'][0], unsure: true };
      await worker.queue.run();
      if (description === 'My description') expect(await list()).toEqual([]);
      else {
        expect(await list()).toMatchObject([
          { reason: expect.stringMatching(/^You already saved/) },
        ]);
        expect(JSON.stringify(local.get(WAITING))).toContain(description);
      }
    }
  });

  it('asks before repeating a send interrupted before it got an answer', async () => {
    await offline();
    const all = local.get(WAITING) as Record<string, object[]>;
    all['1'][0] = { ...all['1'][0], unsure: true };
    await worker.queue.run();
    expect(saved()).toEqual([]);
    const [held] = await list();
    expect(held.reason).toMatch(/save it again/);
    await waiting('send', held.id);
    expect(saved()).toHaveLength(1);
  });
  it('holds a send that lost its answer, and later finds that it arrived', async () => {
    await offline();
    const send = pod.fetch;
    (pod as { fetch: typeof fetch }).fetch = async (input, init) => {
      const response = await send(input, init);
      if (init?.method === 'PUT' && /\/bookmarks\/.+/.test(String(input)))
        throw new NoAnswerError();
      return response;
    };
    await worker.queue.run();
    expect((await list())[0].reason).toMatch(/can’t confirm/);
    (pod as { fetch: typeof fetch }).fetch = send;
    await worker.queue.run();
    expect(await list()).toEqual([]);
    expect(saved()).toHaveLength(1);
  });
  it.each([
    [403, /refused/],
    [507, /full/],
  ])('shows a %d refusal and leaves it to the person', async (status, reason) => {
    await offline();
    pod.intercept = ({ method }) =>
      method === 'GET' || method === 'HEAD' ? undefined : new Response(null, { status });
    await worker.queue.run();
    const [held] = await list();
    expect(held.reason).toMatch(reason);
    const { length } = pod.requests;
    await worker.queue.run();
    expect(pod.requests).toHaveLength(length);
    pod.intercept = undefined;
    await waiting('send', held.id);
    expect(await list()).toEqual([]);
  });
  it('says so when asked to send while offline', async () => {
    await offline();
    const [{ id }] = await list();
    connection(false);
    expect(await waiting('send', id)).toMatchObject({ error: 'You’re still offline.' });
    expect(used).toEqual([]);
  });
  it('removes one the person no longer wants', async () => {
    await offline();
    await offline(item({ url: `${PAGE}/2`, title: 'Two' }));
    const [{ id }] = await list();
    expect((await waiting('remove', id)).waiting).toMatchObject([{ title: 'Two' }]);
  });
});

describe('when a send is interrupted', () => {
  const withReplies = () => {
    const check = vi.fn<() => Promise<SaveCheckResponse>>().mockResolvedValue({ checked: true });
    const save = vi.fn(async () => {});
    const queue = new SaveQueue({
      profiles: async () => ({ profiles: accounts as never }),
      save,
      check,
    });
    return { queue, check, save };
  };

  it('protects a save in progress from removal while allowing another item to be removed', async () => {
    const { queue, check, save } = withReplies();
    await queue.add('1', item());
    await queue.add('1', item({ url: `${PAGE}/2` }));
    const [first, second] = await queue.list();
    check.mockImplementationOnce(async () => {
      expect((await queue.list())[0].sending).toBe(true);
      await expect(queue.remove(first.id)).rejects.toThrow(/being saved/);
      await queue.remove(second.id);
      return { checked: true };
    });
    await queue.run();
    expect(save).toHaveBeenCalledExactlyOnceWith('1', WEBID, item());
    expect(await queue.list()).toEqual([]);
  });

  it('asks before sending a duplicate even if Send was pressed before the first check', async () => {
    const { queue, check, save } = withReplies();
    await queue.add('1', item());
    const [{ id }] = await queue.list();
    check.mockResolvedValue({ saved: { openUrl: PAGE } });
    await queue.sendNow(id);
    expect(save).not.toHaveBeenCalled();
    expect((await queue.list())[0].reason).toMatch(/already saved/);
    await queue.sendNow(id);
    expect(save).toHaveBeenCalledOnce();
    expect(await queue.list()).toEqual([]);
  });

  it('keeps an interrupted send until a complete check confirms the same contents', async () => {
    const { queue, check, save } = withReplies();
    await queue.add('1', item());
    const all = local.get(WAITING) as Record<string, object[]>;
    Object.assign(all['1'][0], { unsure: true });
    check.mockResolvedValue({ more: true });
    await queue.run();
    expect(check).toHaveBeenCalledTimes(10);
    const [first] = await queue.list();
    expect(first.reason).toMatch(/can’t confirm/);
    check.mockResolvedValue({});
    await queue.run();
    check.mockRejectedValueOnce(new SaveError('busy'));
    await queue.run();
    expect(await queue.list()).toEqual([first]);
    expect(save).not.toHaveBeenCalled();
    check.mockResolvedValue({ saved: { openUrl: PAGE }, matches: true });
    await queue.run();
    expect(await queue.list()).toEqual([]);
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps the last check error visible until the next try', async () => {
    const { queue, check, save } = withReplies();
    await queue.add('1', item());
    check.mockRejectedValueOnce(new SaveError('busy'));
    await queue.run();
    expect((await queue.list())[0].reason).toMatch(/busy/);
    expect(save).not.toHaveBeenCalled();
    await queue.run();
    expect(save).toHaveBeenCalledOnce();
    expect(await queue.list()).toEqual([]);
  });

  it.each([
    'offline',
    'signed-out',
    'busy',
  ] as const)('waits for another chance after the send reports %s', async (code) => {
    const { queue, save } = withReplies();
    await queue.add('1', item());
    save.mockRejectedValueOnce(new SaveError(code));
    await queue.run();
    const [kept] = await queue.list();
    if (code === 'busy') expect(kept.reason).toMatch(/busy/);
    else expect(kept.reason).toBeUndefined();
    expect(save).toHaveBeenCalledOnce();
    await queue.run();
    expect(save).toHaveBeenCalledTimes(2);
    expect(await queue.list()).toEqual([]);
  });

  it('remembers an earlier unconfirmed send if a manual retry meets a busy pod', async () => {
    const { queue, check, save } = withReplies();
    await queue.add('1', item());
    save
      .mockRejectedValueOnce(new SaveError('unconfirmed'))
      .mockRejectedValueOnce(new SaveError('busy'));
    await queue.run();
    const [{ id }] = await queue.list();
    check.mockResolvedValue({});
    await queue.sendNow(id);
    await queue.run();
    expect((await queue.list())[0].reason).toMatch(/can’t confirm/);
    expect(save).toHaveBeenCalledTimes(2);
    check.mockResolvedValue({ saved: { openUrl: PAGE }, matches: true });
    await queue.run();
    expect(await queue.list()).toEqual([]);
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('events', () => {
  it('sends both copies of one event to their chosen calendars', async () => {
    await commit(event({ url: `${PAGE}/first` }));
    const other = await createCalendar(
      { webId: WEBID, storageUrl: POD, fetch: pod.fetch.bind(pod) },
      'Work',
      PALETTE[1],
    );
    for (const calendarUrl of [CALENDAR, other])
      await offline(event({ calendarUrl, audience: 'private' }));
    await worker.queue.run();
    expect(await list()).toEqual([]);
    expect(saved('my-calendar')).toHaveLength(2);
    expect(saved('work')).toHaveLength(1);
  });
  it('stores the event in the calendar the person was shown', async () => {
    await commit(event({ url: `${PAGE}/first` }));
    await offline(event({ calendarUrl: CALENDAR, audience: 'private' }));
    await worker.queue.run();
    expect(await list()).toEqual([]);
    expect(saved('my-calendar')).toHaveLength(2);
  });
  it('holds it back when more people can see the calendar now', async () => {
    await commit(event({ url: `${PAGE}/first` }));
    await offline(event({ calendarUrl: CALENDAR, audience: 'private' }));
    pod.share(CALENDAR, 'acl:agentClass foaf:Agent');
    await worker.queue.run();
    const [held] = await list();
    expect(held.reason).toMatch(/^More people may be able to see this calendar/);
    await waiting('send', held.id);
    expect(await list()).toHaveLength(1);
    expect(saved('my-calendar')).toHaveLength(1);
  });
  it('does not pick a calendar made since', async () => {
    await offline(event());
    await commit(event({ url: `${PAGE}/first` }));
    await worker.queue.run();
    expect((await list())[0].reason).toMatch(/^You have a calendar now/);
  });
  it('keeps the moment of a timed event when the computer changes time zone', async () => {
    const zone = process.env.TZ;
    try {
      process.env.TZ = 'Europe/London';
      await offline(event({ allDay: false, start: '2027-03-04T19:30' }));
      process.env.TZ = 'America/New_York';
      await worker.queue.run();
      expect(await list()).toEqual([]);
      const [url] = saved('my-calendar');
      expect(pod.files.get(url)?.body).toContain('2027-03-04T19:30:00');
    } finally {
      process.env.TZ = zone;
    }
  });
});

describe('accounts', () => {
  beforeEach(() => {
    accounts.push({
      id: '2',
      webId: 'https://b.example/#me',
      label: 'Bea',
      sessionState: 'active',
    });
    podOf['2'] = 'https://b.example/#me';
  });
  it('sends with the account it was saved with only', async () => {
    await offline();
    accounts[0].sessionState = 'signed-out';
    await worker.queue.run();
    expect(used).toEqual([]);
    expect(await list()).toMatchObject([{ signedOut: true, account: 'Alex' }]);
    accounts[0].sessionState = 'active';
    podOf['1'] = 'https://someone-else.example/#me';
    await worker.queue.run();
    expect(pod.requests).toEqual([]);
    expect(saved()).toEqual([]);
    expect(await list()).toHaveLength(1);
  });
  it('never displays or checks one account’s save for another WebID with the same profile id', async () => {
    await offline();
    const [entry] = await list();
    accounts[0].webId = podOf['1'] = 'https://someone-else.example/#me';
    expect(await list()).toEqual([]);
    await worker.queue.sendNow(entry.id);
    await worker.queue.run();
    expect(used).toEqual([]);
    expect(local.has(WAITING)).toBe(false);
  });

  it('does not send a forgotten item after its duplicate check completes', async () => {
    const save = vi.fn();
    const queue = new SaveQueue({
      profiles: async () => ({ profiles: accounts as never }),
      save,
      check: async () => {
        await queue.forget('1');
        return { checked: true };
      },
    });
    await queue.add('1', item());
    await queue.run();
    expect(save).not.toHaveBeenCalled();
    expect(await queue.list()).toEqual([]);
  });
  it('outlives a session that ended, and goes when the account signs out', async () => {
    await offline();
    connection(false);
    await commit(item({ title: 'Bea’s' }), '2');
    await worker.forget('1');
    expect(await list()).toHaveLength(2);
    await worker.queue.forget('1');
    expect(await list()).toMatchObject([{ title: 'Bea’s' }]);
    expect(JSON.stringify([...local])).not.toContain('A story');
  });
  it('drops what belongs to an account that no longer exists', async () => {
    await offline();
    accounts.shift();
    await worker.queue.run();
    expect(local.has(WAITING)).toBe(false);
  });
});
