// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
//
// Hook-level tests for the gallery data hook — focused on the STALE-RESPONSE
// guard the component tests can't easily reach: when a slow earlier load (a GET
// for container A) resolves AFTER the user has navigated to container B, its
// result/error must be DROPPED, never overwriting B's state. Driven by gated
// fetches so the resolution order is deterministic.

import { act, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { usePhotoGallery } from '../../src/ui/index.js';

const A = `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<https://pod.example/a/> a ldp:Container ;
  ldp:contains <https://pod.example/a/x.ttl> .
<https://pod.example/a/x.ttl> a ldp:Resource .
`;
const A_EMPTY = `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<https://pod.example/a/> a ldp:Container .
`;
const A_PHOTO = `
@prefix schema: <https://schema.org/> .
<https://pod.example/a/x.ttl#it> a schema:Photograph ; schema:name "A photo" .
`;
const B = `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<https://pod.example/b/> a ldp:Container ;
  ldp:contains <https://pod.example/b/y.ttl> .
<https://pod.example/b/y.ttl> a ldp:Resource .
`;
const B_PHOTO = `
@prefix schema: <https://schema.org/> .
<https://pod.example/b/y.ttl#it> a schema:Photograph ; schema:name "B photo" .
`;

function turtle(url: string, body: string): Response {
  const res = new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/turtle', etag: '"v1"' },
  });
  Object.defineProperty(res, 'url', { value: url });
  return res;
}

/**
 * A fetch whose response for a given URL is gated on a manually-released
 * promise, so a test can force container A's GET to resolve AFTER navigating to
 * B. `bodies` maps URL → Turtle; `gates` maps URL → the gate to await first.
 */
function gatedFetch(
  bodies: Record<string, string>,
  gates: Record<string, Promise<void>>,
): typeof globalThis.fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    const gate = gates[url];
    if (gate) await gate;
    const body = bodies[url];
    if (body === undefined) {
      const res = new Response(null, { status: 404 });
      Object.defineProperty(res, 'url', { value: url });
      return res;
    }
    return turtle(url, body);
  }) as unknown as typeof globalThis.fetch;
}

describe('usePhotoGallery — stale-response guard', () => {
  it('drops a slow earlier listing that resolves after a navigation (then-branch)', async () => {
    // A completed listing may already be queued for delivery when navigation
    // aborts the earlier request. Exercise this independently of fetch cancellation.
    const gallery = await import('../../src/ui/gallery.js');
    const first = 'https://pod.example/a/';
    const second = 'https://pod.example/b/';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = vi.spyOn(gallery, 'listGallery').mockImplementation(async (url) => {
      if (url === first) await gate;
      return { url, photos: [], folders: [] };
    });
    try {
      const { result } = renderHook(() => usePhotoGallery(first));
      act(() => result.current.navigate(second));
      await waitFor(() => expect(result.current.listing?.url).toBe(second));
      await act(async () => {
        release();
        await gate;
      });
      expect(result.current.listing?.url).toBe(second);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('clears the previous listing on navigate so no stale grid shows under the new breadcrumb', async () => {
    let releaseB: () => void = () => {};
    const gateB = new Promise<void>((r) => {
      releaseB = r;
    });
    // A resolves immediately; B is gated, so between navigate and B's resolve the
    // hook must expose listing=null (not A's photos under B's breadcrumb).
    const fetch = gatedFetch(
      {
        'https://pod.example/a/': A,
        'https://pod.example/a/x.ttl': A_PHOTO,
        'https://pod.example/b/': B,
        'https://pod.example/b/y.ttl': B_PHOTO,
      },
      { 'https://pod.example/b/': gateB },
    );

    const committed: ReturnType<typeof usePhotoGallery>[] = [];
    const { result } = renderHook(() => {
      const state = usePhotoGallery('https://pod.example/a/', { fetch });
      useLayoutEffect(() => {
        committed.push(state);
      }, [state]);
      return state;
    });
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/a/'));

    act(() => {
      result.current.navigate('https://pod.example/b/');
    });
    expect(committed.find((state) => state.currentUrl === 'https://pod.example/b/')).toMatchObject({
      loading: true,
      listing: null,
    });
    // Breadcrumb is already on B, but the listing is cleared — no stale A grid.
    expect(result.current.currentUrl).toBe('https://pod.example/b/');
    expect(result.current.listing).toBeNull();

    await act(async () => {
      releaseB();
    });
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/b/'));
  });

  it('navigating to the URL already shown is a no-op (does NOT blank the gallery)', async () => {
    const fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const map: Record<string, string> = {
        'https://pod.example/a/': A,
        'https://pod.example/a/x.ttl': A_PHOTO,
      };
      const body = map[url];
      if (body === undefined) {
        const res = new Response(null, { status: 404 });
        Object.defineProperty(res, 'url', { value: url });
        return res;
      }
      return turtle(url, body);
    }) as unknown as typeof globalThis.fetch;

    const { result } = renderHook(() => usePhotoGallery('https://pod.example/a/', { fetch }));
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/a/'));

    // Re-navigate to the SAME container (slashless form normalises to the same
    // URL): setCurrentUrl is a no-op, the effect does not re-run, and the
    // gallery stays populated rather than being cleared to null forever.
    await act(async () => {
      result.current.navigate('https://pod.example/a');
    });
    expect(result.current.listing?.url).toBe('https://pod.example/a/');
    expect(result.current.listing?.photos.map((p) => p.photo.name)).toEqual(['A photo']);
  });

  it('drops a slow earlier ERROR that resolves after a navigation (catch-branch)', async () => {
    let releaseA: () => void = () => {};
    const gateA = new Promise<void>((r) => {
      releaseA = r;
    });
    // A's container is absent (→ 404 error) and gated; B resolves fine.
    const fetch = gatedFetch(
      {
        'https://pod.example/b/': B,
        'https://pod.example/b/y.ttl': B_PHOTO,
      },
      { 'https://pod.example/a/': gateA },
    );

    const { result } = renderHook(() => usePhotoGallery('https://pod.example/a/', { fetch }));

    act(() => {
      result.current.navigate('https://pod.example/b/');
    });
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/b/'));

    // Let A's gated GET resolve to a 404 — the stale catch-branch must return
    // without surfacing an error over B's good state.
    await act(async () => {
      releaseA();
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.listing?.url).toBe('https://pod.example/b/');
  });

  it('resets navigation + listing when the rootUrl prop changes', async () => {
    const fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const map: Record<string, string> = {
        'https://pod.example/a/': A,
        'https://pod.example/a/x.ttl': A_PHOTO,
        'https://pod.example/b/': B,
        'https://pod.example/b/y.ttl': B_PHOTO,
      };
      const body = map[url];
      if (body === undefined) {
        const res = new Response(null, { status: 404 });
        Object.defineProperty(res, 'url', { value: url });
        return res;
      }
      return turtle(url, body);
    }) as unknown as typeof globalThis.fetch;

    const { result, rerender } = renderHook(
      ({ root }: { root: string }) => usePhotoGallery(root, { fetch }),
      { initialProps: { root: 'https://pod.example/a/' } },
    );
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/a/'));

    // A new root prop must reset navigation to that container (the in-render
    // prevRoot reset), not strand the view on the previous root.
    rerender({ root: 'https://pod.example/b/' });
    expect(result.current.currentUrl).toBe('https://pod.example/b/');
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/b/'));
    expect(result.current.listing?.photos.map((p) => p.photo.name)).toEqual(['B photo']);
  });

  it('normalises a slashless rootUrl to a trailing slash before loading', async () => {
    const fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const map: Record<string, string> = {
        'https://pod.example/a/': A,
        'https://pod.example/a/x.ttl': A_PHOTO,
      };
      const body = map[url];
      if (body === undefined) {
        const res = new Response(null, { status: 404 });
        Object.defineProperty(res, 'url', { value: url });
        return res;
      }
      return turtle(url, body);
    }) as unknown as typeof globalThis.fetch;

    // A slashless root must drive a slash-terminated container GET (the false
    // arm of ensureTrailingSlash).
    const { result } = renderHook(() => usePhotoGallery('https://pod.example/a', { fetch }));
    expect(result.current.currentUrl).toBe('https://pod.example/a/');
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/a/'));
  });

  it('surfaces a 401 as a login-flavoured access error', async () => {
    const fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const res = new Response(null, { status: 401 });
      Object.defineProperty(res, 'url', { value: url });
      return res;
    }) as unknown as typeof globalThis.fetch;

    const { result } = renderHook(() => usePhotoGallery('https://pod.example/p/', { fetch }));
    await waitFor(() => expect(result.current.isAccessError).toBe(true));
    expect(result.current.error).toContain('log in');
  });

  it('refresh() re-fetches the current container', async () => {
    const spy = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const map: Record<string, string> = {
        'https://pod.example/a/': A,
        'https://pod.example/a/x.ttl': A_PHOTO,
      };
      const body = map[url];
      if (body === undefined) {
        const res = new Response(null, { status: 404 });
        Object.defineProperty(res, 'url', { value: url });
        return res;
      }
      return turtle(url, body);
    });
    const fetch = spy as unknown as typeof globalThis.fetch;

    const { result } = renderHook(() => usePhotoGallery('https://pod.example/a/', { fetch }));
    await waitFor(() => expect(result.current.listing?.url).toBe('https://pod.example/a/'));
    const callsAfterFirst = spy.mock.calls.length;

    await act(async () => {
      result.current.refresh();
    });
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(callsAfterFirst));
    expect(result.current.listing?.url).toBe('https://pod.example/a/');
  });
});

it('reloads the gallery when the current folder becomes its root', async () => {
  const child = 'https://pod.example/b/';
  const fetch = gatedFetch(
    {
      'https://pod.example/a/': A_EMPTY,
      [child]: B,
      'https://pod.example/b/y.ttl': B_PHOTO,
    },
    {},
  );
  const { result, rerender } = renderHook((root) => usePhotoGallery(root, { fetch }), {
    initialProps: 'https://pod.example/a/',
  });
  act(() => result.current.navigate(child));
  await waitFor(() => expect(result.current.listing?.url).toBe(child));
  rerender(child);
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.listing?.photos[0]?.photo.name).toBe('B photo'));
});
