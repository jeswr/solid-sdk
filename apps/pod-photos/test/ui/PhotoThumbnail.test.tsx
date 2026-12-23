// @vitest-environment jsdom
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5 (dot-segment and encoded-separator cases)
//
// Private thumbnails: an <img> request carries no session credential, so a private
// image binary fails to load. The gallery then reads it once with the injected
// session fetch — only inside the gallery root, only images, only up to a size cap.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_THUMBNAIL_BYTES, PhotoGallery } from '../../src/ui/PhotoGallery.js';

const ROOT = 'https://pod.example/photos/';
const IMAGE = `${ROOT}sunset.jpg`;

function listing(contentUrl: string): Record<string, string> {
  return {
    [ROOT]: `
@prefix ldp: <http://www.w3.org/ns/ldp#> .
<${ROOT}> a ldp:Container ; ldp:contains <${ROOT}sunset.ttl> .
<${ROOT}sunset.ttl> a ldp:Resource .
`,
    [`${ROOT}sunset.ttl`]: `
@prefix schema: <https://schema.org/> .
<${ROOT}sunset.ttl#it> a schema:Photograph ;
  schema:name "Sunset" ;
  schema:contentUrl <${contentUrl}> .
`,
  };
}

/** A session fetch serving the Turtle documents, and `image` for anything else. */
function sessionFetch(contentUrl: string, image: () => Response | Promise<Response>) {
  const documents = listing(contentUrl);
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = documents[url];
    if (body === undefined) return image();
    const res = new Response(body, { headers: { 'content-type': 'text/turtle', etag: '"v1"' } });
    Object.defineProperty(res, 'url', { value: url });
    return res;
  });
}
const jpeg = (bytes: number, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/jpeg', ...headers } });
const imageRequests = (fetch: ReturnType<typeof sessionFetch>) =>
  fetch.mock.calls.filter(([input]) => !String(input).endsWith('.ttl') && String(input) !== ROOT);

const createObjectURL = vi.fn(() => 'blob:thumbnail');
const revokeObjectURL = vi.fn();
beforeEach(() => {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  Object.assign(URL, { createObjectURL, revokeObjectURL });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function brokenThumbnail(fetch: ReturnType<typeof sessionFetch> | undefined, rootUrl = ROOT) {
  const view = render(
    <PhotoGallery rootUrl={rootUrl} fetch={fetch as unknown as typeof globalThis.fetch} />,
  );
  const img = await screen.findByRole('img', { name: 'Sunset' });
  fireEvent.error(img);
  return { ...view, img };
}

describe('private thumbnails', () => {
  it('does not use the session fetch for an image the browser loads by itself', async () => {
    const fetch = sessionFetch(IMAGE, () => jpeg(4));
    render(<PhotoGallery rootUrl={ROOT} fetch={fetch as unknown as typeof globalThis.fetch} />);
    const img = await screen.findByRole('img', { name: 'Sunset' });
    expect(img).toHaveAttribute('src', IMAGE);
    expect(imageRequests(fetch)).toEqual([]);
  });

  it('reads a private image with the session fetch once the browser fails to load it', async () => {
    const fetch = sessionFetch(IMAGE, () => jpeg(4));
    // A slashless root is the same root.
    const { img, unmount } = await brokenThumbnail(fetch, ROOT.slice(0, -1));
    await waitFor(() => expect(img).toHaveAttribute('src', 'blob:thumbnail'));
    const request = imageRequests(fetch)[0];
    expect(request?.[0]).toBe(IMAGE);
    expect(new Headers(request?.[1]?.headers).get('accept')).toBe('image/*');
    const blob = (createObjectURL.mock.calls as unknown[][])[0]?.[0] as Blob;
    expect(blob.size).toBe(4);
    expect(blob.type).toBe('image/jpeg');
    // A second error (for the object URL itself) does not fetch again.
    fireEvent.error(img);
    expect(imageRequests(fetch)).toHaveLength(1);
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:thumbnail');
  });

  it.each([
    'https://other.example/sunset.jpg',
    'https://pod.example/private/sunset.jpg',
    'https://pod.example/photos-evil/sunset.jpg',
    // Raw-string prefixes that leave the root once the URL is parsed or decoded.
    'https://pod.example/photos/../../bob/private/secret.jpg',
    'https://pod.example/photos/x/../../../.well-known/whoami?x=.jpg',
    'https://pod.example/photos/%2e%2e/private/sunset.jpg',
    'https://pod.example/photos/..%2f..%2fprivate/sunset.jpg',
    'https://pod.example/photos/..%5cprivate/sunset.jpg',
    'https://user:pass@pod.example/photos/sunset.jpg',
    'http://pod.example/photos/sunset.jpg',
  ])('never requests an image outside the gallery root with the session fetch: %s', async (url) => {
    const fetch = sessionFetch(url, () => jpeg(4));
    const { img } = await brokenThumbnail(fetch);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(imageRequests(fetch)).toEqual([]);
    expect(img).toHaveAttribute('src', url);
  });

  it('requests the resolved address of an image whose dot segments stay inside the root', async () => {
    const fetch = sessionFetch(`${ROOT}album/../sunset.jpg`, () => jpeg(4));
    const { img } = await brokenThumbnail(fetch);
    await waitFor(() => expect(img).toHaveAttribute('src', 'blob:thumbnail'));
    expect(imageRequests(fetch).map(([input]) => String(input))).toEqual([IMAGE]);
  });

  it('does not follow a redirect that leaves the gallery root', async () => {
    const fetch = sessionFetch(IMAGE, () =>
      new Response(null, { status: 302, headers: { location: 'https://pod.example/private/x.jpg' } }),
    );
    const { img } = await brokenThumbnail(fetch);
    await waitFor(() => expect(imageRequests(fetch)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(imageRequests(fetch).map(([input]) => String(input))).toEqual([IMAGE]);
    expect(imageRequests(fetch)[0]?.[1]?.redirect).toBe('manual');
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(img).toHaveAttribute('src', IMAGE);
  });

  it('does nothing without an injected session fetch', async () => {
    const documents = listing(IMAGE);
    const global = vi.spyOn(globalThis, 'fetch').mockImplementation((async (
      input: string | URL | Request,
    ) => {
      const url = String(input);
      const res = new Response(documents[url], {
        headers: { 'content-type': 'text/turtle', etag: '"v1"' },
      });
      Object.defineProperty(res, 'url', { value: url });
      return res;
    }) as typeof fetch);
    const { img } = await brokenThumbnail(undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(global.mock.calls.map(([input]) => String(input))).not.toContain(IMAGE);
    expect(img).toHaveAttribute('src', IMAGE);
  });

  it.each([
    ['a failed response', () => new Response(null, { status: 403 })],
    [
      'a response without a body',
      () => new Response(null, { headers: { 'content-type': 'image/png' } }),
    ],
    [
      'a non-image body',
      () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    ],
    [
      'an image format that can hold a document',
      () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
    ],
    ['a body with no content type', () => new Response(new Uint8Array(4))],
    [
      'a declared length over the cap',
      () => jpeg(4, { 'content-length': String(MAX_THUMBNAIL_BYTES + 1) }),
    ],
    ['a rejected request', () => Promise.reject(new Error('offline'))],
  ] as const)('keeps the plain image for %s', async (_name, image) => {
    const fetch = sessionFetch(IMAGE, image as () => Response);
    const { img } = await brokenThumbnail(fetch);
    await waitFor(() => expect(imageRequests(fetch)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(img).toHaveAttribute('src', IMAGE);
  });

  it('stops reading a body that grows past the cap without a declared length', async () => {
    const cancel = vi.fn();
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(MAX_THUMBNAIL_BYTES / 2 + 1));
      },
      cancel,
    });
    const fetch = sessionFetch(
      IMAGE,
      () => new Response(body, { headers: { 'content-type': 'image/jpeg' } }),
    );
    const { img } = await brokenThumbnail(fetch);
    await waitFor(() => expect(cancel).toHaveBeenCalled());
    expect(pulls).toBeLessThan(5);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(img).toHaveAttribute('src', IMAGE);
  });

  it('drops an image that arrives after the gallery unmounted', async () => {
    let resolve: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((done) => {
      resolve = done;
    });
    const fetch = sessionFetch(IMAGE, () => pending);
    const { unmount } = await brokenThumbnail(fetch);
    await waitFor(() => expect(imageRequests(fetch)).toHaveLength(1));
    const signal = imageRequests(fetch)[0]?.[1]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    resolve(jpeg(4));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });
});
