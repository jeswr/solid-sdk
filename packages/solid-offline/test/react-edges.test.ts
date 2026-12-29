// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
/** useOfflineResource edges: connectivity events, a missing fetch, and URL-scoped manual reloads. */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOfflineResource, useOfflineStatus } from '../src/react.js';
import { createStatusSurface } from '../src/status.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useOfflineResource edges', () => {
  it('tracks online/offline window events', async () => {
    const fetcher = vi.fn(async () => new Response('x'));
    const { result } = renderHook(() =>
      useOfflineResource('https://pod.example/doc', { fetch: fetcher }),
    );
    await waitFor(() => expect(result.current.state).toBe('success'));
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.online).toBe(false);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(result.current.online).toBe(true);
  });

  it('reports an error when no fetch exists at all', async () => {
    vi.stubGlobal('fetch', undefined);
    const { result } = renderHook(() => useOfflineResource('https://pod.example/doc'));
    await waitFor(() => expect(result.current.state).toBe('error'));
    expect(String(result.current.error)).toContain('no fetch available');
  });

  it('clears previous data, staleness and errors before rendering another URL', async () => {
    let fail!: (reason: Error) => void;
    const pending = new Promise<Response>((_, reject) => {
      fail = reject;
    });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('first', { headers: { 'x-offline': 'stale' } }))
      .mockReturnValueOnce(pending);
    const seen: unknown[] = [];
    const initialProps: { url: string | undefined } = { url: 'https://pod.example/a' };
    const { result, rerender } = renderHook(
      ({ url }) => {
        const resource = useOfflineResource(url, {
          fetch: fetcher,
          select: (response) => response.text(),
        });
        if (url !== 'https://pod.example/a') seen.push(resource.data);
        return resource;
      },
      { initialProps },
    );
    await waitFor(() => expect(result.current.data).toBe('first'));
    expect(result.current.stale).toBe(true);
    rerender({ url: 'https://pod.example/b' });
    expect(result.current).toMatchObject({ state: 'loading', data: undefined, stale: false });
    const error = new Error('offline');
    fail(error);
    await waitFor(() => expect(result.current.error).toBe(error));
    expect(result.current.data).toBeUndefined();
    rerender({ url: undefined });
    expect(result.current).toMatchObject({
      state: 'idle',
      data: undefined,
      stale: false,
      error: undefined,
    });
    expect(seen).not.toContain('first');
  });

  it('drops a pending manual reload when the URL changes under skip', async () => {
    let release: (() => void) | undefined;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(new Response('late'));
        }),
    );
    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useOfflineResource(url, { fetch: fetcher, skip: true }),
      { initialProps: { url: 'https://pod.example/a' } },
    );
    expect(result.current.state).toBe('idle');
    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(result.current.state).toBe('loading');
    // The manual bypass belonged to /a; /b is governed by skip again.
    rerender({ url: 'https://pod.example/b' });
    await waitFor(() => expect(result.current.state).toBe('idle'));
    await act(async () => release?.());
    expect(result.current.state).toBe('idle');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reads through the global fetch with the caller headers kept', async () => {
    const global = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('accept')).toBe('application/ld+json');
      return new Response('g');
    });
    vi.stubGlobal('fetch', global);
    const { result } = renderHook(() =>
      useOfflineResource('https://pod.example/doc', {
        init: { headers: { accept: 'application/ld+json' } },
      }),
    );
    await waitFor(() => expect(result.current.state).toBe('success'));
    expect(global).toHaveBeenCalledTimes(1);
  });

  it('assumes online when rendered without a navigator', async () => {
    vi.stubGlobal('navigator', undefined);
    const { result } = renderHook(() =>
      useOfflineResource('https://pod.example/doc', { fetch: async () => new Response('x') }),
    );
    expect(result.current.online).toBe(true);
    await waitFor(() => expect(result.current.state).toBe('success'));
  });

  it.each([
    'fetch resolves',
    'select resolves',
    'fetch rejects',
  ] as const)('ignores a read superseded before its %s', async (stage) => {
    let settle: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/old') && stage !== 'select resolves') {
        await gate;
        if (stage === 'fetch rejects') throw new Error('late failure');
      }
      return new Response(url);
    });
    const select = vi.fn(async (response: Response) => {
      const text = await response.text();
      if (text.endsWith('/old') && stage === 'select resolves') await gate;
      return text;
    });
    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useOfflineResource(url, { fetch: fetcher, select }),
      { initialProps: { url: 'https://pod.example/old' } },
    );
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    if (stage === 'select resolves') await waitFor(() => expect(select).toHaveBeenCalledTimes(1));
    rerender({ url: 'https://pod.example/new' });
    await waitFor(() => expect(result.current.data).toBe('https://pod.example/new'));
    await act(async () => {
      settle?.();
      await gate;
    });
    expect(result.current.state).toBe('success');
    expect(result.current.data).toBe('https://pod.example/new');
    expect(result.current.error).toBeUndefined();
  });
});

describe('hydration', () => {
  it('starts both hooks from their server snapshots, then reads the resource', async () => {
    const surface = createStatusSurface();
    const fetcher = vi.fn(async () => new Response('x'));
    const seen: unknown[] = [];
    try {
      const { result } = renderHook(
        () => {
          const { pending } = useOfflineStatus(surface);
          const { state, outdated } = useOfflineResource('https://pod.example/doc', {
            fetch: fetcher,
          });
          seen.push({ pending, state, outdated });
          return state;
        },
        { hydrate: true },
      );
      expect(seen[0]).toEqual({ pending: 0, state: 'loading', outdated: false });
      await waitFor(() => expect(result.current).toBe('success'));
    } finally {
      surface.close();
    }
  });
});
