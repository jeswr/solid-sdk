// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
/** useOfflineResource edges: connectivity events, a missing fetch, and URL-scoped manual reloads. */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOfflineResource } from '../src/react.js';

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
});
