// AUTHORED-BY Claude Opus 5.5
/** Outbox edges: invalid input, IndexedDB failures, cross-tab channel faults, abort timing. */
import { type StorageClient, StorageError } from '@jeswr/storage-client';
import { createMemoryStorage } from '@jeswr/storage-client/memory';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOutbox,
  type Outbox,
  type OutboxOperation,
  type ReplayDelegate,
  withOutbox,
} from '../src/outbox.js';

const root = 'https://pod.example/';
const url = `${root}file.bin`;
const webId = `${root}profile#me`;
const dbName = `solid-offline-outbox:${encodeURIComponent(webId)}`;
const writeOptions = { contentType: 'application/octet-stream', ifMatch: '"old"' };
const failure = (code: ConstructorParameters<typeof StorageError>[0], extra = {}) =>
  new StorageError(code, { url, method: 'PUT', ...extra });
let idb: IDBFactory;
let boxes: Outbox[];

function box(): Outbox {
  const outbox = createOutbox({ webId, idb, now: () => 1000 });
  boxes.push(outbox);
  return outbox;
}
function storage() {
  const client = createMemoryStorage({ root });
  const write = vi.spyOn(client, 'write').mockResolvedValue({ url, etag: '"new"', created: false });
  const create = vi
    .spyOn(client, 'create')
    .mockResolvedValue({ url, etag: '"new"', created: true });
  const head = vi.spyOn(client, 'head');
  const parentOf = vi.spyOn(client, 'parentOf');
  return { client, write, create, head, parentOf };
}
async function conflict(
  outbox: Outbox,
  client: StorageClient,
  operation: Partial<OutboxOperation>,
) {
  await outbox.enqueue({ op: 'write', url, body: 'local', ...writeOptions, ...operation });
  vi.mocked(client.write).mockRejectedValueOnce(
    failure('precondition-failed', { status: 412, etag: '"remote"' }),
  );
  await outbox.replay(client);
  return outbox.conflicts()[0]?.id as string;
}

beforeEach(() => {
  idb = new IDBFactory();
  boxes = [];
});
afterEach(() => {
  for (const outbox of boxes) outbox.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('outbox input validation', () => {
  it('rejects an operation kind it cannot deliver', async () => {
    const outbox = box();
    await outbox.ready;
    await expect(
      outbox.enqueue({ op: 'patch', url } as unknown as OutboxOperation),
    ).rejects.toThrow('invalid operation');
    expect(outbox.pending()).toEqual([]);
  });

  it.each([
    'a\u007fb',
    'a\u0085b',
  ])('refuses a create name with the C1/DEL control %j', async (name) => {
    const outbox = box();
    await expect(
      outbox.enqueue({ op: 'create', url: root, container: root, name, body: 'x' }),
    ).rejects.toThrow();
    expect(outbox.pending()).toEqual([]);
  });

  it('refuses an unknown conflict strategy without delivering anything', async () => {
    const outbox = box();
    const client = storage();
    const id = await conflict(outbox, client.client, {});
    client.write.mockClear();
    await expect(outbox.resolve(id, 'newest' as 'mine')).rejects.toThrow(
      'invalid conflict strategy',
    );
    expect(client.write).not.toHaveBeenCalled();
    expect(outbox.conflicts()).toHaveLength(1);
  });
});

describe('outbox IndexedDB failures', () => {
  it('rejects ready when the queue database cannot be opened', async () => {
    // A newer schema version than the outbox knows makes open() fail with VersionError.
    await new Promise<void>((resolve, reject) => {
      const request = idb.open(dbName, 2);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    await expect(box().ready).rejects.toMatchObject({ name: 'VersionError' });
  });

  it('rejects ready when the hydration transaction aborts', async () => {
    const original = IDBObjectStore.prototype.getAll;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['getAll']>
    ) {
      const request = original.apply(this, args);
      this.transaction.abort();
      return request;
    });
    await expect(box().ready).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('outbox cross-tab channel', () => {
  it('works where BroadcastChannel does not exist', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const outbox = box();
    await outbox.enqueue({ op: 'write', url, body: 'x', ...writeOptions });
    expect(outbox.pending()).toHaveLength(1);
  });

  it('keeps a committed enqueue when the channel cannot post', async () => {
    class BrokenChannel extends EventTarget {
      postMessage(): void {
        throw new DOMException('channel closed', 'InvalidStateError');
      }
      close(): void {}
    }
    vi.stubGlobal('BroadcastChannel', BrokenChannel);
    const outbox = box();
    const changed = vi.fn();
    outbox.on('change', changed);
    await outbox.enqueue({ op: 'write', url, body: 'x', ...writeOptions });
    expect(outbox.pending()).toHaveLength(1);
    expect(changed).toHaveBeenCalled();
  });

  it('ignores channel messages that are not queue events', async () => {
    const outbox = box();
    await outbox.ready;
    const changed = vi.fn();
    outbox.on('change', changed);
    const peer = new BroadcastChannel(dbName);
    peer.postMessage({ event: 'hello' });
    peer.postMessage(null);
    // A real event posted after the foreign ones proves they were delivered and dropped.
    const seen = new Promise<void>((resolve) => outbox.on('conflict', () => resolve()));
    peer.postMessage({ event: 'conflict' });
    await seen;
    peer.close();
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('outbox bodies and abort timing', () => {
  it('replays and resolves a body-less write as an empty body', async () => {
    const outbox = box();
    const client = storage();
    await outbox.enqueue({ op: 'write', url, body: null, ...writeOptions });
    await outbox.replay(client.client);
    expect(client.write).toHaveBeenCalledWith(url, new Uint8Array(), expect.anything());

    const id = await conflict(outbox, client.client, { body: null, contentType: undefined });
    client.head.mockResolvedValue({ etag: '"latest"' } as Awaited<
      ReturnType<StorageClient['head']>
    >);
    await outbox.resolve(id, 'mine');
    expect(client.write).toHaveBeenLastCalledWith(url, new Uint8Array(), {
      contentType: 'application/octet-stream',
      ifMatch: '"latest"',
      keepalive: undefined,
      signal: expect.any(AbortSignal),
    });
  });

  it('refuses keep-both when the conflicted resource has no parent container', async () => {
    const outbox = box();
    const client = storage();
    const id = await conflict(outbox, client.client, {});
    client.parentOf.mockResolvedValue(null as unknown as string);
    await expect(outbox.resolve(id, 'both')).rejects.toThrow('no parent container');
    expect(client.create).not.toHaveBeenCalled();
  });

  it('keeps an item waiting when replay is aborted while its request fails', async () => {
    const outbox = box();
    const client = storage();
    await outbox.enqueue({ op: 'write', url, body: 'x', ...writeOptions });
    const controller = new AbortController();
    client.write.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error('server error');
    });
    await outbox.replay(client.client, { signal: controller.signal });
    expect(outbox.pending()[0]?.status).toBe('waiting');
  });

  it('writes a body-less request straight through when online', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    const outbox = box();
    const client = storage();
    const wrapped = withOutbox(client.client, outbox);
    await wrapped.write(url, null as unknown as string, { ...writeOptions, offline: 'queue' });
    expect(client.write).toHaveBeenCalledWith(url, new Uint8Array(), {
      ...writeOptions,
      signal: expect.any(AbortSignal),
    });
  });

  it('rethrows a network failure instead of queueing once the caller aborted', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    const outbox = box();
    const client = storage();
    const wrapped = withOutbox(client.client, outbox);
    const controller = new AbortController();
    client.write.mockImplementationOnce(async () => {
      controller.abort();
      throw failure('network');
    });
    await expect(
      wrapped.write(url, 'x', { ...writeOptions, offline: 'queue', signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'network' });
    expect(outbox.pending()).toEqual([]);
  });

  it('queues offline when the caller passes a live signal', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const outbox = box();
    const client = storage();
    const wrapped = withOutbox(client.client, outbox);
    const controller = new AbortController();
    await expect(
      wrapped.write(url, 'x', { ...writeOptions, offline: 'queue', signal: controller.signal }),
    ).resolves.toMatchObject({ queued: true });
    expect(outbox.pending()).toHaveLength(1);
  });

  it('passes the caller signal to a guarded delivery, combined with the session', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    const outbox = box();
    const client = storage();
    const wrapped = withOutbox(client.client, outbox);
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const delegate = vi.fn<ReplayDelegate>(async (_delivery, ctx) => {
      seen = ctx.signal;
      expect(ctx.signal.aborted).toBe(false);
      controller.abort();
      return { url, etag: '"g"', created: false };
    });
    outbox.registerDelegate('app.policy-v1', delegate);
    await wrapped.write(url, 'x', {
      ...writeOptions,
      guard: { tag: 'app.policy-v1' },
      signal: controller.signal,
    });
    expect(seen?.aborted).toBe(true);
  });
});

describe('outbox guarded conflict defaults', () => {
  it('resolves a guarded delete without a content type as an octet stream', async () => {
    const outbox = box();
    const client = storage();
    client.head.mockResolvedValue({ etag: '"latest"' } as Awaited<
      ReturnType<StorageClient['head']>
    >);
    const delegate = vi
      .fn<ReplayDelegate>()
      .mockRejectedValueOnce(failure('precondition-failed', { status: 412 }))
      .mockResolvedValue(undefined);
    outbox.registerDelegate('app.policy-v1', delegate);
    await outbox.enqueue({ op: 'delete', url, ifMatch: '"old"', guard: { tag: 'app.policy-v1' } });
    await outbox.replay(client.client);
    await outbox.resolve(outbox.conflicts()[0]?.id as string, 'mine');
    expect(delegate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        op: 'delete',
        contentType: 'application/octet-stream',
        ifMatch: '"latest"',
        purpose: 'resolve-mine',
      }),
      expect.anything(),
    );
    expect(outbox.pending()).toEqual([]);
  });
});

describe('outbox direct deletes and peer refresh failures', () => {
  it('sends a queueable delete straight through when online', async () => {
    vi.stubGlobal('navigator', { onLine: true });
    const outbox = box();
    const { client } = storage();
    const remove = vi.spyOn(client, 'delete').mockResolvedValue(undefined);
    const wrapped = withOutbox(client, outbox);
    await wrapped.delete(url, { ifMatch: '"old"', offline: 'queue' });
    expect(remove).toHaveBeenCalledExactlyOnceWith(url, {
      ifMatch: '"old"',
      signal: expect.any(AbortSignal),
    });
    expect(outbox.pending()).toEqual([]);
  });

  it('stays usable and silent when a peer change cannot be read back', async () => {
    const outbox = box();
    await outbox.enqueue({ op: 'write', url, body: 'x', ...writeOptions });
    const changed = vi.fn();
    outbox.on('change', changed);
    const failing = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementationOnce(() => {
      throw new Error('store unavailable');
    });
    const peer = new BroadcastChannel(dbName);
    peer.postMessage({ event: 'change' });
    await vi.waitFor(() => expect(failing).toHaveBeenCalled());
    // The next event reads normally; only that one is announced.
    peer.postMessage({ event: 'change' });
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    peer.close();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(outbox.pending()).toHaveLength(1);
  });
});
