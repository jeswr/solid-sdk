// AUTHORED-BY Claude Opus 5.6
/** Sending that meets a storage which hangs, refuses for now, or commits without answering. */
import { type StorageClient, StorageError } from '@jeswr/storage-client';
import { createMemoryStorage } from '@jeswr/storage-client/memory';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOutbox,
  discardQuarantined,
  type Outbox,
  outboxStoreLock,
  quarantinedRecords,
  withOutbox,
} from '../src/outbox.js';

const root = 'https://pod.example/';
const url = `${root}file.txt`;
const webId = `${root}profile#me`;
const contentType = 'text/plain';
const done = { url, etag: '"new"', created: false };
const failure = (code: ConstructorParameters<typeof StorageError>[0], extra = {}) =>
  new StorageError(code, { url, method: 'PUT', ...extra });
const refusal = (status: number, extra = {}) => failure('server', { status, ...extra });
const hang = () => new Promise<never>(() => {});
const text = (value: string) => new TextEncoder().encode(value);

let idb: IDBFactory;
let boxes: Outbox[];
type Options = Partial<Parameters<typeof createOutbox>[0]>;
function box(options: Options = {}): Outbox {
  const outbox = createOutbox({ webId, idb, automaticRetry: true, ...options });
  boxes.push(outbox);
  return outbox;
}
function storage() {
  const client = createMemoryStorage({ root, protocol: 'solid' });
  return {
    client,
    write: vi.spyOn(client, 'write').mockResolvedValue(done),
    create: vi.spyOn(client, 'create').mockResolvedValue({ ...done, created: true }),
    remove: vi.spyOn(client, 'delete').mockResolvedValue(undefined),
    head: vi.spyOn(client, 'head'),
    read: vi.spyOn(client, 'read'),
  };
}
const holds = (body: string, type: string | null = contentType) =>
  ({ bytes: async () => text(body), contentType: type }) as Awaited<
    ReturnType<StorageClient['read']>
  >;
const save = (outbox: Outbox, body: string, target = url) =>
  outbox.enqueue({ op: 'write', url: target, body, contentType, ifMatch: '"old"' });
const bodies = (write: { mock: { calls: unknown[][] } }) =>
  write.mock.calls.map((call) => new TextDecoder().decode(call[1] as Uint8Array));
const statuses = (outbox: Outbox) => outbox.pending().map((item) => item.status);
/** Let IndexedDB (setImmediate) and promises finish without moving the faked clock. */
async function settle() {
  for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve));
}
async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('navigator', { onLine: true });
  idb = new IDBFactory();
  boxes = [];
});
afterEach(() => {
  for (const outbox of boxes) outbox.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a request that never answers', () => {
  it('does not stop a new save from being stored, in this tab or another', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockImplementationOnce(hang);
    await save(outbox, 'first');
    void outbox.replay(client);
    await settle();
    expect(write).toHaveBeenCalledTimes(1);

    const item = await save(outbox, 'second', `${root}other.txt`);
    const otherTab = box();
    await save(otherTab, 'third', `${root}third.txt`);

    expect(item).toMatchObject({ status: 'waiting', url: `${root}other.txt` });
    // Closing the tab now loses nothing.
    const reopened = box();
    await reopened.ready;
    expect(reopened.pending()).toHaveLength(3);
  });

  it('ends at its deadline, stays waiting, and is sent again by itself', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockImplementationOnce(hang);
    await save(outbox, 'first');
    const replay = outbox.replay(client);
    await settle();
    await pass(59_999);
    expect(statuses(outbox)).toEqual(['replaying']);
    await pass(2);
    await replay;
    expect(write.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
    expect(statuses(outbox)).toEqual(['waiting']);
    await pass(5_000);
    expect(write).toHaveBeenCalledTimes(2);
    expect(outbox.pending()).toEqual([]);
  });

  it('gives a large body longer, and accepts an application limit', async () => {
    const { client, write } = storage();
    write.mockImplementation(hang);
    const outbox = box();
    await save(outbox, 'x'.repeat(320_000));
    void outbox.replay(client);
    await settle();
    await pass(69_000);
    expect(statuses(outbox)).toEqual(['replaying']);
    await pass(1_001);
    expect(statuses(outbox)).toEqual(['waiting']);

    const quick = box({ namespace: 'quick', sendTimeout: () => 50 });
    await save(quick, 'x');
    void quick.replay(client);
    await settle();
    await pass(51);
    expect(statuses(quick)).toEqual(['waiting']);
  });

  it('is queued when a direct online save hangs', async () => {
    const outbox = box({ sendTimeout: () => 50 });
    const { client, write, read } = storage();
    write.mockImplementationOnce(hang);
    const saving = withOutbox(client, outbox).write(url, 'typed', {
      contentType,
      ifMatch: '"old"',
      offline: 'queue',
    });
    await settle();
    await pass(50);
    expect(await saving).toMatchObject({ queued: true });
    expect(statuses(outbox)).toEqual(['waiting']);
    // The hung request had in fact been stored: no conflict with the person's own change.
    write.mockRejectedValueOnce(refusal(412, {}));
    read.mockResolvedValueOnce(holds('typed'));
    await pass(5_000);
    expect(outbox.conflicts()).toEqual([]);
    expect(outbox.pending()).toEqual([]);
  });

  it('leaves a direct save that did not opt in to its caller', async () => {
    const outbox = box({ sendTimeout: () => 50 });
    const { client, write } = storage();
    let answer = (_: typeof done) => {};
    write.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    outbox.registerDelegate('app.test', (delivery, ctx) =>
      ctx.storage.write(delivery.url, 'x', { contentType, ifMatch: '*' }),
    );
    const saving = withOutbox(client, outbox).write(url, 'x', {
      contentType,
      ifMatch: '*',
      guard: { tag: 'app.test' },
    });
    await settle();
    await pass(60_000);
    answer(done);
    expect(await saving).toEqual(done);
  });

  it('lets go of the queue when a conflict cannot be resolved in time', async () => {
    const outbox = box({ sendTimeout: () => 50 });
    const { client, write, head } = storage();
    await save(outbox, 'mine');
    write.mockRejectedValueOnce(refusal(412));
    await outbox.replay(client);
    head.mockImplementationOnce(hang);
    const id = outbox.conflicts()[0]?.id as string;
    const resolving = expect(outbox.resolve(id, 'mine')).rejects.toThrow('did not answer in time');
    await settle();
    await pass(50);
    await resolving;
    expect(outbox.conflicts()).toHaveLength(1);
    await outbox.resolve(id, 'theirs');
    expect(outbox.pending()).toEqual([]);
  });

  it('does not delay discarding an unreadable record', async () => {
    const outbox = box();
    const { client, write } = storage();
    await save(outbox, 'bad');
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = idb.open(`solid-offline-outbox:${encodeURIComponent(webId)}`);
      open.onsuccess = () => resolve(open.result as unknown as IDBDatabase);
    });
    await new Promise<void>((resolve) => {
      const tx = db.transaction('items', 'readwrite');
      tx.objectStore('items').put({ order: 1, item: 'bad' });
      tx.oncomplete = () => resolve();
    });
    db.close();
    await save(outbox, 'good', `${root}good.txt`);
    write.mockImplementationOnce(hang);
    void outbox.replay(client);
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    await discardQuarantined(outbox, quarantinedRecords(outbox)[0]?.id as string);
    expect(quarantinedRecords(outbox)).toEqual([]);
    expect(outbox.pending()).toHaveLength(1);
  });
});

const mayExist =
  'The storage did not confirm this new item, so it may already be there. Check before you retry.';
const unnamedCreate = {
  op: 'create' as const,
  url: root,
  container: root,
  body: 'new',
  contentType,
};

describe('a create whose name the server picks', () => {
  it.each([
    ['no connection', () => Promise.reject(failure('network'))],
    ['a gateway timeout', () => Promise.reject(refusal(504))],
    ['no answer in time', hang],
  ])('is not sent again by itself after %s', async (_, answer) => {
    const outbox = box({ sendTimeout: () => 50 });
    const { client, create, write } = storage();
    create.mockImplementation(answer);
    await outbox.enqueue(unnamedCreate);
    await save(outbox, 'other');
    const replay = outbox.replay(client);
    await settle();
    await pass(50);
    await replay;
    await pass(3_600_000);
    await outbox.replay(client);
    expect(create).toHaveBeenCalledTimes(1);
    expect(bodies(write)).toEqual(['other']);
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: mayExist }]);
  });

  it('is sent again after 429, which says that nothing was made', async () => {
    const outbox = box();
    const { client, create } = storage();
    create.mockRejectedValueOnce(refusal(429));
    await outbox.enqueue(unnamedCreate);
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['waiting']);
    await pass(5_000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(outbox.pending()).toEqual([]);
  });

  it('is kept for the person when a direct online create gets no answer', async () => {
    const outbox = box();
    const { client, create } = storage();
    Object.defineProperty(client, 'protocol', { value: 'lws' });
    create.mockRejectedValueOnce(failure('network'));
    const result = await withOutbox(client, outbox).create(root, 'new', {
      contentType,
      name: 'hint',
      offline: 'queue',
    });
    expect(result).toMatchObject({ queued: true });
    await pass(3_600_000);
    expect(create).toHaveBeenCalledTimes(1);
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: mayExist, size: 3 }]);
  });
});

describe('a storage that keeps refusing', () => {
  const day = 24 * 60 * 60_000;

  it('shows the reason while waiting, and fails the change after a day', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValue(refusal(500, { message: 'The server broke' }));
    await save(outbox, 'refused');
    await outbox.replay(client);
    expect(outbox.pending()).toMatchObject([{ status: 'waiting', error: 'The server broke' }]);
    for (let hour = 0; hour < 23; hour++) await pass(3_600_000);
    expect(statuses(outbox)).toEqual(['waiting']);
    for (let hour = 0; hour < 2; hour++) await pass(3_600_000);
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: 'The server broke' }]);
    const sent = write.mock.calls.length;
    await pass(3_600_000);
    expect(write).toHaveBeenCalledTimes(sent);

    // A retry starts the count again.
    await outbox.retry();
    expect(statuses(outbox)).toEqual(['waiting']);
    write.mockResolvedValue(done);
    await pass(5 * 60_000);
    expect(outbox.pending()).toEqual([]);
  });

  it('does not give up after two refusals that happen to be days apart', async () => {
    let time = 10 * day;
    const outbox = box({ now: () => time });
    const { client, write } = storage();
    write.mockRejectedValue(refusal(503));
    await save(outbox, 'refused');
    await outbox.replay(client);
    time += 3 * day;
    await outbox.replay(client);
    expect(write).toHaveBeenCalledTimes(2);
    expect(statuses(outbox)).toEqual(['waiting']);
  });

  it('never gives up because of the connection alone', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValue(failure('network'));
    await save(outbox, 'offline');
    await outbox.replay(client);
    for (let hour = 0; hour < 50; hour++) await pass(3_600_000);
    expect(write.mock.calls.length).toBeGreaterThan(40);
    expect(outbox.pending()).toMatchObject([{ status: 'waiting' }]);
    expect(outbox.pending()[0]).not.toHaveProperty('error');
  });

  it('drops the last refusal once the change is a conflict', async () => {
    const outbox = box();
    const { client, write } = storage();
    await save(outbox, 'mine');
    write.mockRejectedValueOnce(refusal(503)).mockRejectedValueOnce(refusal(412));
    await outbox.replay(client);
    await pass(5_000);
    expect(outbox.pending()).toMatchObject([{ status: 'conflict' }]);
    expect(outbox.pending()[0]).not.toHaveProperty('error');
  });
});

describe("a delegate's storage", () => {
  it('ends with the deadline, so nothing is written after the change is discarded', async () => {
    const outbox = box({ sendTimeout: () => 50 });
    const { client, head } = storage();
    const written = vi.spyOn(client, 'write').mockImplementation(async (_url, _body, opts) => {
      opts.signal?.throwIfAborted();
      return done;
    });
    let answer = () => {};
    head.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve(holds('')))),
    );
    let finished: Promise<unknown> | undefined;
    outbox.registerDelegate('app.test', (delivery, { storage: bound }) => {
      const run = async () => {
        await bound.head(delivery.url);
        return bound.write(delivery.url, 'late', { contentType, ifMatch: '"old"' });
      };
      finished = run();
      return finished as Promise<typeof done>;
    });
    const item = await outbox.enqueue({ op: 'write', url, guard: { tag: 'app.test' } });
    const replay = outbox.replay(client);
    await settle();
    await pass(50);
    await replay;
    await outbox.discard(item.id);
    answer();
    await expect(finished).rejects.toThrow('did not answer in time');
    expect(written.mock.calls[0]?.[2].signal?.aborted).toBe(true);
  });

  it("keeps the caller's own signal, and the members that take none", async () => {
    const outbox = box();
    const { client, head } = storage();
    head.mockResolvedValue(holds(''));
    const own = new AbortController();
    outbox.registerDelegate('app.test', async (_delivery, { storage: bound }) => {
      expect(bound.root).toBe(root);
      expect(bound.isWithinStorage(url)).toBe(true);
      await bound.head(url, { revalidate: true, signal: own.signal });
    });
    await outbox.enqueue({ op: 'write', url, guard: { tag: 'app.test' } });
    await outbox.replay(client);
    expect(outbox.pending()).toEqual([]);
    const options = head.mock.calls[0]?.[1];
    expect(options?.revalidate).toBe(true);
    expect(options?.signal?.aborted).toBe(false);
    own.abort();
    expect(options?.signal?.aborted).toBe(true);
  });
});

describe('order and single delivery', () => {
  it('sends each change once when two tabs send at the same time', async () => {
    const first = box();
    const second = box();
    await save(first, 'one');
    await save(second, 'two', `${root}two.txt`);
    const { client, write } = storage();
    let active = 0;
    write.mockImplementation(async () => {
      expect(++active).toBe(1);
      await settle();
      active--;
      return done;
    });
    await Promise.all([first.replay(client), second.replay(client)]);
    expect(bodies(write)).toEqual(['one', 'two']);
    expect(first.pending()).toEqual([]);
    expect(second.pending()).toEqual([]);
  });

  it('sends an earlier change first again after a lost connection', async () => {
    const outbox = box();
    const { client, create, remove } = storage();
    const order: string[] = [];
    create.mockImplementationOnce(() => Promise.reject(failure('network')));
    create.mockImplementation(async () => {
      order.push('create copy');
      return done;
    });
    remove.mockImplementation(async () => {
      order.push('delete original');
    });
    await outbox.enqueue({ ...unnamedCreate, createOptions: { contentType, name: 'copy.txt' } });
    await outbox.enqueue({ op: 'delete', url, ifMatch: '"old"' });
    await outbox.replay(client);
    await pass(5_000);
    expect(order).toEqual(['create copy', 'delete original']);
  });

  it('holds a sending lock per queue across tabs, which enqueue never asks for', async () => {
    const request = vi.fn((_name: string, run: () => Promise<unknown>) => run());
    vi.stubGlobal('navigator', { onLine: true, locks: { request } });
    const outbox = box();
    await save(outbox, 'one');
    const sending = `solid-offline-outbox:${encodeURIComponent(outbox.webId)}`;
    const names = () => request.mock.calls.map(([name]) => name);
    // Storing has a lock of its own, so that nobody deletes the database underneath it.
    expect(new Set(names())).toEqual(new Set([outboxStoreLock(sending)]));
    request.mockClear();
    await outbox.replay(storage().client);
    expect(names()).toEqual([sending]);
  });

  it('sends a change made to the same resource during a send after it, in the same pass', async () => {
    const outbox = box();
    const { client, write } = storage();
    let answer = () => {};
    write.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({ ...done, etag: '"one"' }))),
    );
    await save(outbox, 'one');
    const replay = outbox.replay(client);
    await settle();
    await save(outbox, 'two');
    expect(bodies(write)).toEqual(['one']);
    // The second change was made against the version before the first, so the storage refuses it.
    write.mockRejectedValueOnce(refusal(412, { etag: '"one"' }));
    answer();
    await replay;
    expect(bodies(write)).toEqual(['one', 'two']);
    expect(write.mock.calls.map((call) => call[2]?.ifMatch)).toEqual(['"old"', '"old"']);
    // Never overwritten in silence and never dropped: the person chooses.
    const [conflict] = outbox.conflicts();
    expect(conflict).toMatchObject({ url, localEtag: '"old"', remoteEtag: '"one"' });
    expect(await outbox.localBody(conflict?.id as string)).toEqual(text('two'));
  });

  it('queues a direct save behind an earlier waiting change to the same resource', async () => {
    const outbox = box();
    const { client, write } = storage();
    const queued = withOutbox(client, outbox);
    const options = { contentType, ifMatch: '"old"', offline: 'queue' as const };
    await save(outbox, 'one');
    expect(await queued.write(url, 'two', options)).toMatchObject({ queued: true });
    expect(await queued.write(`${root}other.txt`, 'free', options)).toEqual(done);
    expect(bodies(write)).toEqual(['free']);
    await pass(5_000);
    expect(bodies(write)).toEqual(['free', 'one', 'two']);
  });

  it('returns the queued item even if another tab sent it at once', async () => {
    const outbox = box();
    await outbox.ready;
    const getAll = IDBObjectStore.prototype.getAll;
    let reads = 0;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (
      this: IDBObjectStore,
      ...args
    ) {
      if (++reads === 2) this.clear();
      return getAll.apply(this, args);
    });
    expect(await save(outbox, 'gone')).toMatchObject({ url, status: 'waiting' });
    expect(outbox.pending()).toEqual([]);
  });
});

it('sends nothing for a change another tab discards as its send begins', async () => {
  const outbox = box();
  const { client, write } = storage();
  await save(outbox, 'one');
  const getAll = IDBObjectStore.prototype.getAll;
  let reads = 0;
  vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    // The first read opens the pass; the second follows marking the record.
    if (++reads === 2) this.clear();
    return getAll.apply(this, args);
  });
  await outbox.replay(client);
  expect(write).not.toHaveBeenCalled();
});

describe('a tab closed while sending', () => {
  /** Leave a record marked as being sent, as a closed tab does. */
  async function interrupted(operation: Parameters<Outbox['enqueue']>[0]) {
    const closing = box();
    const first = storage();
    for (const method of [first.write, first.create, first.remove]) method.mockImplementation(hang);
    await closing.enqueue(operation);
    void closing.replay(first.client);
    await settle();
    closing.close();
    // A closed tab's lock is released by the browser; a new factory entry stands in for it.
    idb = Object.assign(Object.create(idb), {}) as IDBFactory;
    const outbox = box();
    await outbox.ready;
    expect(statuses(outbox)).toEqual(['replaying']);
    return outbox;
  }
  const writeOf = (body: string) => ({
    op: 'write' as const,
    url,
    body,
    contentType,
    ifMatch: '"old"',
  });

  it('sends the change again when the request never arrived', async () => {
    const outbox = await interrupted(writeOf('typed'));
    const { client, write, read } = storage();
    await outbox.replay(client);
    expect(bodies(write)).toEqual(['typed']);
    expect(read).not.toHaveBeenCalled();
    expect(outbox.pending()).toEqual([]);
  });

  it('reports no conflict when the storage already holds exactly that change', async () => {
    const outbox = await interrupted(writeOf('typed'));
    const { client, write, read } = storage();
    write.mockRejectedValueOnce(refusal(412));
    read.mockResolvedValueOnce(holds('typed'));
    await outbox.replay(client);
    expect(read).toHaveBeenCalledWith(url, {
      maxBytes: 6,
      revalidate: true,
      signal: expect.any(AbortSignal),
    });
    expect(outbox.pending()).toEqual([]);
  });

  it.each([
    ['other bytes', () => Promise.resolve(holds('TYPED'))],
    ['a longer file', () => Promise.reject(failure('payload-too-large'))],
    ['a shorter file', () => Promise.resolve(holds('t'))],
  ])('keeps the conflict when the storage holds %s', async (_, answer) => {
    const outbox = await interrupted(writeOf('typed'));
    const { client, write, read } = storage();
    write.mockRejectedValueOnce(refusal(412));
    read.mockImplementationOnce(answer);
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['conflict']);
  });

  it('keeps a change waiting when that check gets no answer', async () => {
    const outbox = await interrupted(writeOf('typed'));
    const { client, write, read } = storage();
    write.mockRejectedValue(refusal(412));
    read.mockRejectedValueOnce(failure('network')).mockRejectedValueOnce(refusal(503));
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['waiting']);
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['waiting']);
  });

  it('does not look at the storage for a first send that is refused', async () => {
    const outbox = box();
    const { client, write, read } = storage();
    await save(outbox, 'typed');
    write.mockRejectedValueOnce(refusal(412));
    await outbox.replay(client);
    expect(read).not.toHaveBeenCalled();
    expect(statuses(outbox)).toEqual(['conflict']);
  });

  it('treats a delete whose resource is gone as done', async () => {
    const remove = { op: 'delete' as const, url, ifMatch: '"old"' };
    const gone = await interrupted(remove);
    const first = storage();
    first.remove.mockRejectedValueOnce(failure('not-found', { status: 404 }));
    first.head.mockRejectedValueOnce(failure('not-found', { status: 404 }));
    await gone.replay(first.client);
    expect(gone.pending()).toEqual([]);

    const changed = await interrupted(remove);
    const second = storage();
    second.remove.mockRejectedValueOnce(refusal(412));
    second.head.mockResolvedValueOnce(holds(''));
    await changed.replay(second.client);
    expect(statuses(changed)).toEqual(['conflict']);
  });

  it('recognises its own named file, and any folder of that name', async () => {
    const create = { op: 'create' as const, url: root, container: root, body: 'new' };
    const file = await interrupted({ ...create, createOptions: { contentType, name: 'a.txt' } });
    const first = storage();
    first.create.mockRejectedValueOnce(refusal(412));
    first.read.mockResolvedValueOnce(holds('new'));
    await file.replay(first.client);
    expect(file.pending()).toEqual([]);

    const folder = await interrupted({
      ...create,
      body: null,
      createOptions: { name: 'folder', kind: 'container' },
    });
    const second = storage();
    second.create.mockRejectedValueOnce(refusal(412));
    await folder.replay(second.client);
    expect(folder.pending()).toEqual([]);
  });

  it('keeps the conflict of a create the server names that is refused', async () => {
    const outbox = box();
    const { client, create } = storage();
    await outbox.enqueue(unnamedCreate);
    create.mockRejectedValueOnce(refusal(412));
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['conflict']);
  });

  it('never sends an interrupted create again whose name the server picks', async () => {
    const outbox = await interrupted(unnamedCreate);
    await save(outbox, 'other');
    const { client, create, write } = storage();
    await outbox.replay(client);
    await pass(3_600_000);
    expect(create).not.toHaveBeenCalled();
    expect(bodies(write)).toEqual(['other']);
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: mayExist }]);
    // The person may send it, and only once.
    await outbox.retry();
    expect(create).toHaveBeenCalledTimes(1);
    expect(outbox.pending()).toEqual([]);
  });

  it.each([
    ['the same bytes under another type', contentType, 'text/html', 'conflict'],
    ['the same bytes under no type', contentType, null, 'conflict'],
    [
      'a type that differs only in case and parameters',
      contentType,
      'Text/Plain; charset=UTF-8',
      '',
    ],
    ['another RDF syntax name', 'text/turtle', 'text/n3', ''],
    ['no RDF type for an RDF change', 'text/turtle', contentType, 'conflict'],
  ])('compares the type of what the storage holds: %s', async (_, wanted, stored, left) => {
    const outbox = await interrupted({ ...writeOf('typed'), contentType: wanted });
    const { client, write, read } = storage();
    write.mockRejectedValueOnce(refusal(412));
    read.mockResolvedValueOnce(holds('typed', stored));
    await outbox.replay(client);
    expect(statuses(outbox).join()).toBe(left);
  });

  it('compares bytes alone for a create that named no type', async () => {
    const outbox = await interrupted({
      op: 'create',
      url: root,
      container: root,
      body: 'new',
      createOptions: { name: 'a.bin' },
    });
    const { client, create, read } = storage();
    create.mockRejectedValueOnce(refusal(412));
    read.mockResolvedValueOnce(holds('new', 'application/octet-stream'));
    await outbox.replay(client);
    expect(outbox.pending()).toEqual([]);
  });

  it('keeps the conflict of an empty write that differs', async () => {
    const empty = await interrupted({ op: 'write', url, contentType, ifMatch: '"old"' });
    const second = storage();
    second.write.mockRejectedValueOnce(refusal(412));
    second.read.mockResolvedValueOnce(holds('x'));
    await empty.replay(second.client);
    expect(statuses(empty)).toEqual(['conflict']);
  });

  it('never sends a create again that did commit', async () => {
    const outbox = box();
    const { client, create } = storage();
    create.mockRejectedValue(refusal(503, { committedUrl: `${root}made` }));
    await outbox.enqueue({ op: 'create', url: root, container: root, body: 'new', contentType });
    await outbox.replay(client);
    expect(create).toHaveBeenCalledTimes(1);
    expect(outbox.pending()).toEqual([]);

    // A delegate's create may still have work to do, so the person sees it.
    outbox.registerDelegate('app.test', () =>
      Promise.reject(refusal(503, { committedUrl: `${root}made` })),
    );
    await save(outbox, 'guarded');
    await outbox.discard(outbox.pending()[0]?.id as string);
    await outbox.enqueue({ op: 'write', url, guard: { tag: 'app.test' } });
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['failed']);
  });
});

describe('temporary refusals', () => {
  it.each([
    408, 429, 500, 502, 503, 504,
  ])('waits and sends again by itself after %i', async (status) => {
    const outbox = box();
    const { client, write } = storage();
    await save(outbox, 'one');
    await save(outbox, 'two', `${root}two.txt`);
    write.mockRejectedValueOnce(refusal(status));
    await outbox.replay(client);
    // The pass stopped: the second change was not thrown at a storage asking for a pause.
    expect(write).toHaveBeenCalledTimes(1);
    expect(outbox.pending()).toMatchObject([{ status: 'waiting' }, { status: 'waiting' }]);
    // Nor does another trigger send before the pause is over.
    await outbox.replay(client);
    expect(write).toHaveBeenCalledTimes(1);
    await pass(5_000);
    expect(write).toHaveBeenCalledTimes(3);
    expect(outbox.pending()).toEqual([]);
  });

  it('honours Retry-After in every tab, up to a limit', async () => {
    const outbox = box();
    const other = box();
    const { client, write } = storage();
    await save(outbox, 'one');
    write.mockRejectedValueOnce(refusal(429, { retryAfterMs: 120_000 }));
    await outbox.replay(client);
    await other.replay(client);
    await pass(119_000);
    expect(write).toHaveBeenCalledTimes(1);
    write.mockRejectedValueOnce(refusal(503, { retryAfterMs: 86_400_000 }));
    await pass(1_001);
    expect(write).toHaveBeenCalledTimes(2);
    await pass(15 * 60_000 + 1);
    expect(outbox.pending()).toEqual([]);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('backs off further each time, and lets the person send at once', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValue(refusal(503));
    await save(outbox, 'one');
    await outbox.replay(client);
    await pass(5_000);
    expect(write).toHaveBeenCalledTimes(2);
    await pass(9_999);
    expect(write).toHaveBeenCalledTimes(2);
    await pass(2);
    expect(write).toHaveBeenCalledTimes(3);
    write.mockResolvedValue(done);
    await outbox.retry();
    expect(outbox.pending()).toEqual([]);
  });

  it('is not held by a pause set under a clock that has since moved back', async () => {
    let time = 10_000_000;
    const outbox = box({ now: () => time });
    const { client, write } = storage();
    await save(outbox, 'one');
    write.mockRejectedValueOnce(refusal(503));
    await outbox.replay(client);
    time = 0;
    await outbox.replay(client);
    expect(outbox.pending()).toEqual([]);
  });

  it.each([400, 401, 403, 404, 409, 501, 507])('still reports %i as failed', async (status) => {
    const outbox = box();
    const { client, write } = storage();
    await save(outbox, 'one');
    write.mockRejectedValueOnce(refusal(status));
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['failed']);
  });

  it('still reports a refusal as failed where nothing would send it again', async () => {
    const outbox = box({ automaticRetry: false });
    const { client, write } = storage();
    await save(outbox, 'one');
    write.mockRejectedValueOnce(refusal(503));
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['failed']);
    await pass(3_600_000);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('does not let one resource the storage keeps refusing hold up the others', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockImplementation(async (target) => {
      if (target === url) throw refusal(500);
      return done;
    });
    await save(outbox, 'refused');
    await save(outbox, 'after refused');
    await save(outbox, 'fine', `${root}fine.txt`);
    await outbox.replay(client);
    await pass(5_000);
    expect(bodies(write)).toEqual(['refused', 'fine', 'refused']);
    expect(outbox.pending().map((item) => item.url)).toEqual([url, url]);
  });

  it('keeps a file behind the refused folder it goes into, and a folder delete behind its file', async () => {
    const outbox = box();
    const { client, write, create, remove } = storage();
    create.mockRejectedValue(refusal(500));
    await outbox.enqueue({
      op: 'create',
      url: root,
      container: root,
      createOptions: { name: 'folder', kind: 'container' },
    });
    await save(outbox, 'inside', `${root}folder/a.txt`);
    await outbox.replay(client);
    await pass(5_000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
    await outbox.purge();

    write.mockRejectedValue(refusal(500));
    await save(outbox, 'inside', `${root}folder/a.txt`);
    await outbox.enqueue({ op: 'delete', url: `${root}folder/` });
    await outbox.replay(client);
    await pass(15 * 60_000);
    expect(remove).not.toHaveBeenCalled();
  });

  it('does not count a create the server names as a change to its whole container', async () => {
    const outbox = box();
    const { client, write, create } = storage();
    create.mockRejectedValue(refusal(500));
    await outbox.enqueue({ op: 'create', url: root, container: root, body: 'a', contentType });
    await save(outbox, 'free');
    await outbox.replay(client);
    await pass(5_000);
    expect(bodies(write)).toEqual(['free']);
  });

  it("uses a delegate's own status, and ignores one that is not a number", async () => {
    const outbox = box();
    const { client } = storage();
    const deliver = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 503 }))
      .mockRejectedValueOnce(Object.assign(new Error('odd'), { status: '503' }))
      .mockRejectedValueOnce('not an error');
    outbox.registerDelegate('app.test', deliver);
    await outbox.enqueue({ op: 'write', url, guard: { tag: 'app.test' } });
    await outbox.replay(client);
    expect(statuses(outbox)).toEqual(['waiting']);
    await pass(5_000);
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: 'odd' }]);
    await outbox.retry();
    expect(outbox.pending()).toMatchObject([{ status: 'failed', error: 'not an error' }]);
  });
});

describe('the retry timer', () => {
  it('sends a change queued while online without waiting for a reconnection', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await withOutbox(client, outbox).write(url, 'blip', {
      contentType,
      ifMatch: '"old"',
      offline: 'queue',
    });
    expect(statuses(outbox)).toEqual(['waiting']);
    await pass(5_000);
    expect(outbox.pending()).toEqual([]);
  });

  it('sends nothing while the browser is offline, after its session ended, or once closed', async () => {
    const { client, write } = storage();
    write.mockRejectedValue(failure('network'));
    const outbox = box();
    await save(outbox, 'one');
    await outbox.replay(client);
    vi.stubGlobal('navigator', { onLine: false });
    await pass(5_000);
    expect(write).toHaveBeenCalledTimes(1);

    vi.stubGlobal('navigator', { onLine: true });
    const session = new AbortController();
    await outbox.replay(client, { signal: session.signal });
    session.abort();
    await pass(3_600_000);
    expect(write).toHaveBeenCalledTimes(2);

    await outbox.replay(client);
    outbox.close();
    await pass(3_600_000);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('survives closing between the timer and the pass', async () => {
    const { client, write } = storage();
    write.mockRejectedValue(failure('network'));
    const outbox = box();
    await save(outbox, 'one');
    await outbox.replay(client);
    vi.advanceTimersByTime(5_000);
    outbox.close();
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('keeps the sooner of two retries', async () => {
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValueOnce(failure('network')).mockRejectedValueOnce(failure('network'));
    await save(outbox, 'one');
    await outbox.replay(client);
    await outbox.replay(client);
    await pass(5_000);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('works where timers are plain numbers, as in browsers', async () => {
    const real = globalThis.setTimeout;
    vi.stubGlobal('setTimeout', (...args: Parameters<typeof setTimeout>) => Number(real(...args)));
    const outbox = box();
    const { client, write } = storage();
    write.mockRejectedValueOnce(failure('network'));
    await save(outbox, 'one');
    await outbox.replay(client);
    await pass(5_000);
    expect(outbox.pending()).toEqual([]);
  });
});
