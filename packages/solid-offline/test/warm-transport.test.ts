// AUTHORED-BY Claude Opus 5.5
/** The warming transport guard: worker session limits and the page-side handshake. */
import { createMemoryStorage } from '@jeswr/storage-client/memory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LARGE_RESOURCE_BYTES,
  WARM_REQUEST_HEADER,
  WarmLimitError,
  type WarmStartMessage,
  WorkerWarmSession,
  warmStorage,
} from '../src/warm-transport.js';
import { resolveBudget } from '../src/warmer.js';
import { failedBody } from './mocks.js';

const root = 'https://pod.example/';
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WorkerWarmSession.fetch', () => {
  it('refuses a response that arrives after the session closed', async () => {
    const session = new WorkerWarmSession(root, 1_000, 't');
    const cancel = vi.fn(async () => undefined);
    const body = new ReadableStream({ cancel });
    await expect(
      session.fetch(new Request(`${root}a`), async () => {
        session.close();
        return new Response(body);
      }),
    ).rejects.toThrow('Warming session closed');
    expect(cancel).toHaveBeenCalled();
  });

  it('skips binary media without reading it', async () => {
    const session = new WorkerWarmSession(root, 1_000, 't');
    const error = await session
      .fetch(
        new Request(`${root}photo`),
        async () => new Response('png', { headers: { 'content-type': 'image/png' } }),
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WarmLimitError);
    expect((error as WarmLimitError).observation.skipped).toBe('large-binary');
    expect(session.command({ type: 'inspect' }).bytes).toBe(0);
  });

  it('skips a resource whose declared length exceeds the per-resource limit', async () => {
    const session = new WorkerWarmSession(root, LARGE_RESOURCE_BYTES * 4, 't');
    const error = await session
      .fetch(
        new Request(`${root}big`),
        async () =>
          new Response('x', {
            headers: {
              'content-type': 'text/turtle',
              'content-length': String(LARGE_RESOURCE_BYTES + 1),
            },
          }),
      )
      .catch((e: unknown) => e);
    expect((error as WarmLimitError).observation).toMatchObject({ skipped: 'large-resource' });
    expect((error as WarmLimitError).budgetHit).toBe(false);
  });
});

/** A controller that answers the page through a real worker-side session. */
function controller(answer = true) {
  const started: WarmStartMessage[] = [];
  return {
    started,
    postMessage(message: WarmStartMessage, [port]: MessagePort[]) {
      started.push(message);
      if (!answer || !port) return;
      const session = new WorkerWarmSession(message.root, message.maxBytes, message.token);
      port.onmessage = (event: MessageEvent<{ id: number; type: 'inspect' | 'close' }>) => {
        if (event.data.id === undefined) return;
        port.postMessage({ id: event.data.id, snapshot: session.command(event.data) });
        if (event.data.type === 'close') port.close();
      };
      port.postMessage({ id: 0, snapshot: session.command({ type: 'inspect' }) });
    },
  };
}

describe('warmStorage', () => {
  it('defers listings when there is no navigator at all', async () => {
    vi.stubGlobal('navigator', undefined);
    const guarded = await warmStorage(createMemoryStorage({ root }), resolveBudget());
    await expect(guarded.storage.list(root)).rejects.toThrow('requires an active worker guard');
    expect(await guarded.close()).toBeUndefined();
  });

  it('tags listings with the session token once the worker acknowledged', async () => {
    const worker = controller();
    vi.stubGlobal('navigator', { serviceWorker: { controller: worker } });
    const storage = createMemoryStorage({ root });
    await storage.create(root, 'a', { name: 'a', contentType: 'text/plain' });
    const listAll = vi.spyOn(storage, 'listAll');
    const guarded = await warmStorage(storage, resolveBudget());
    const members: string[] = [];
    for await (const entry of guarded.storage.listAll(root)) members.push(entry.url);
    expect(members).toContain(`${root}a`);
    const headers = new Headers(listAll.mock.calls[0]?.[1]?.headers);
    expect(headers.get(WARM_REQUEST_HEADER)).toBe(worker.started[0]?.token);
    await guarded.close();
  });

  it('gives up when the worker never acknowledges the session', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { serviceWorker: { controller: controller(false) } });
    const starting = warmStorage(createMemoryStorage({ root }), resolveBudget());
    const outcome = expect(starting).rejects.toThrow('Worker warming guard unavailable');
    await vi.advanceTimersByTimeAsync(2000);
    await outcome;
  });

  it('stops a handshake still waiting when the caller aborts', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { controller: controller(false) } });
    const abort = new AbortController();
    const starting = warmStorage(createMemoryStorage({ root }), resolveBudget(), abort.signal);
    abort.abort();
    await expect(starting).rejects.toThrow('Warming session stopped');
  });
});

it('refuses a late response whose body has already failed', async () => {
  const session = new WorkerWarmSession(root, 1_000, 't');
  await expect(
    session.fetch(new Request(`${root}a`), async () => {
      session.close();
      return new Response(failedBody());
    }),
  ).rejects.toThrow('Warming session closed');
});
