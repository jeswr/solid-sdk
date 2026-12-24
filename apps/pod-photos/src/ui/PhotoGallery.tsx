// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (private thumbnails through the session fetch)
// AUTHORED-BY Claude Opus 5.5 (thumbnail scope check through guarded-fetch)
//
// The Pod Photos gallery VIEW — one photo-grid screen over a Solid container:
// folder tiles first (click to descend), then a thumbnail grid of the photos in
// the current container, with a breadcrumb to climb back.
//
// This component is FRAMEWORK-AGNOSTIC React (no Next.js import, no "use client"
// pragma): it drops straight into a create-solid-app Next.js shell's
// `components/` or any React app. It renders ONLY — it never touches RDF or
// fetch directly; all data flows through `usePhotoGallery`, which calls the data
// layer. The one exception is a thumbnail the browser could not load by itself
// (a private image binary): it is fetched with the injected session fetch. Styling is plain class names (`pod-photos-*`) so the host app's CSS
// owns the look; the component ships no styles of its own.
//
// AUTH SEAM: the `fetch` prop is the injected authenticated fetch, threaded to
// `usePhotoGallery` → the data layer. See usePhotoGallery.ts for the full note.

import { createPodScopedFetch, podScopedUrl } from '@jeswr/guarded-fetch';
import { useEffect, useState } from 'react';
import { breadcrumbFor } from './breadcrumb.js';
import { photoAltText, photoDimensions, photoTitle } from './format.js';
import { usePhotoGallery } from './usePhotoGallery.js';

/** Props for {@link PhotoGallery}. */
export interface PhotoGalleryProps {
  /** The container URL to open first (the gallery root). */
  rootUrl: string;
  /**
   * The authenticated fetch for pod reads, passed through to the data layer.
   * Omit to use the unauthenticated global fetch; tests may inject a stub.
   */
  fetch?: typeof fetch;
  /** Optional heading rendered above the gallery. */
  title?: string;
}

/** Pod documents are untrusted: only http(s) image IRIs may reach an <img src>. */
function safeImageSrc(value: string): string | undefined {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Largest private image binary buffered for one thumbnail. */
export const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;

/** A blob: URL opened on its own is a page of this app's origin, so only pixel formats get one. */
const PIXEL_IMAGE = /^\s*image\/(?:png|apng|jpe?g|gif|webp|avif|bmp|hei[cf]|tiff)\s*(?:;|$)/i;

/**
 * Read one image through the session fetch, refusing anything that is not a pixel
 * image or is larger than {@link MAX_THUMBNAIL_BYTES} (checked against the
 * declared length first, then while reading, so no oversized body is buffered).
 */
async function loadImage(
  url: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  const response = await fetchImpl(url, { headers: { accept: 'image/*' }, signal });
  const type = response.headers.get('content-type') ?? '';
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (!response.ok || !response.body || !PIXEL_IMAGE.test(type) || declared > MAX_THUMBNAIL_BYTES) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks, { type });
    size += value.byteLength;
    if (size > MAX_THUMBNAIL_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
}

/**
 * A thumbnail. The browser loads it directly first (public images need nothing
 * else); an `<img>` request never carries the session's DPoP credential, so if
 * that fails and the image lies inside the gallery root, it is read once with the
 * session fetch into an object URL. Images elsewhere (checked on the parsed URL by
 * guarded-fetch's `podScopedUrl`) are never requested with it.
 */
function PhotoThumbnail(props: {
  src: string;
  alt: string;
  rootUrl: string;
  fetch?: typeof fetch;
}) {
  const { src, alt, rootUrl, fetch: sessionFetch } = props;
  const [failed, setFailed] = useState(false);
  const [objectUrl, setObjectUrl] = useState<string>();
  // The parsed, dot-segment-resolved address, or undefined when it leaves the gallery root (other
  // origin, `../`, `%2e%2e`, an encoded `/` or `\`, userinfo). The checked URL is the one fetched.
  const scoped = failed && sessionFetch !== undefined ? podScopedUrl(rootUrl, src) : undefined;

  useEffect(() => {
    if (!scoped || !sessionFetch) return;
    const controller = new AbortController();
    let created: string | undefined;
    // Every redirect hop is checked against the root too, before the session fetch follows it.
    loadImage(scoped, createPodScopedFetch(rootUrl, { fetch: sessionFetch }), controller.signal)
      .then((blob) => {
        if (!blob || controller.signal.aborted) return;
        created = URL.createObjectURL(blob);
        setObjectUrl(created);
      })
      // A failed private read leaves the browser's broken-image state as it was.
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (created) URL.revokeObjectURL(created);
    };
  }, [scoped, sessionFetch, rootUrl]);

  return (
    <img
      className="pod-photos-thumb"
      src={objectUrl ?? src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

/**
 * Render a Solid photo container as a navigable thumbnail gallery. Sub-folders
 * are buttons (click to descend); photos are figures with the image binary
 * (`schema:contentUrl`) as the thumbnail, a title caption, and optional pixel
 * dimensions. Empty / loading / error / access-denied states are all handled.
 */
export function PhotoGallery({ rootUrl, fetch, title }: PhotoGalleryProps) {
  const { listing, loading, error, isAccessError, currentUrl, navigate, refresh } = usePhotoGallery(
    rootUrl,
    fetch ? { fetch } : {},
  );

  const crumbs = breadcrumbFor(currentUrl, rootUrl);
  const folders = listing?.folders ?? [];
  const photos = listing?.photos ?? [];
  const isEmpty = folders.length === 0 && photos.length === 0;

  return (
    <section className="pod-photos-gallery" aria-label={title ?? 'Pod Photos gallery'}>
      {title ? <h2 className="pod-photos-title">{title}</h2> : null}

      <nav className="pod-photos-breadcrumb" aria-label="Breadcrumb">
        <ol>
          {crumbs.map((crumb, index) => {
            const isLast = index === crumbs.length - 1;
            return (
              <li key={crumb.url}>
                {isLast ? (
                  <span aria-current="page">{crumb.label}</span>
                ) : (
                  <button type="button" onClick={() => navigate(crumb.url)}>
                    {crumb.label}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {loading ? (
        // <output> is the semantic live-status element (implicit role="status"),
        // so a screen reader announces the load without a redundant ARIA role.
        <output className="pod-photos-loading">Loading…</output>
      ) : null}

      {error ? (
        <div className="pod-photos-error" role="alert">
          <p>{error}</p>
          {!isAccessError ? (
            <button type="button" onClick={refresh}>
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {!loading && !error && isEmpty ? (
        <p className="pod-photos-empty">No photos here yet.</p>
      ) : null}

      {!error && folders.length > 0 ? (
        <ul className="pod-photos-folders" aria-label="Folders">
          {folders.map((folder) => (
            <li key={folder.url} className="pod-photos-folder">
              <button
                type="button"
                className="pod-photos-folder-link"
                onClick={() => navigate(folder.url)}
              >
                <span aria-hidden="true">📁</span> {folder.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!error && photos.length > 0 ? (
        <ul className="pod-photos-grid" aria-label="Photos">
          {photos.map((entry) => {
            const heading = photoTitle(entry.url, entry.photo);
            const dimensions = photoDimensions(entry.photo);
            const src = safeImageSrc(entry.photo.contentUrl);
            return (
              <li key={entry.url} className="pod-photos-tile">
                <figure>
                  {src ? (
                    <PhotoThumbnail
                      src={src}
                      alt={photoAltText(entry.url, entry.photo)}
                      rootUrl={rootUrl}
                      fetch={fetch}
                    />
                  ) : (
                    // A photo description with no image binary — render a
                    // placeholder rather than a broken <img> with an empty src.
                    <div className="pod-photos-thumb-missing" aria-hidden="true">
                      🖼️
                    </div>
                  )}
                  <figcaption className="pod-photos-caption">
                    <span className="pod-photos-name">{heading}</span>
                    {dimensions ? (
                      <span className="pod-photos-dimensions"> {dimensions}</span>
                    ) : null}
                  </figcaption>
                </figure>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
