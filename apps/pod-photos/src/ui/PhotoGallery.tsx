// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// (library truncation note by Claude Opus 5.5)
//
// The Pod Photos gallery VIEW — one photo-grid screen over a Solid container:
// folder tiles first (click to descend), then a thumbnail grid of the photos in
// the current container, with a breadcrumb to climb back.
//
// This component is FRAMEWORK-AGNOSTIC React (no Next.js import, no "use client"
// pragma): it drops straight into a create-solid-app Next.js shell's
// `components/` or any React app. It renders ONLY — it never touches RDF or
// fetch directly; all data flows through `usePhotoGallery`, which calls the data
// layer. Styling is plain class names (`pod-photos-*`) so the host app's CSS
// owns the look; the component ships no styles of its own.
//
// AUTH SEAM: the `fetch` prop is the injected authenticated fetch, threaded to
// `usePhotoGallery` → the data layer. See usePhotoGallery.ts for the full note.

import { useState } from 'react';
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
  /** The root is a media-store library: also list its `<yyyy>/<mm>/` shard containers. */
  aggregateShards?: boolean;
}

/**
 * One grid tile image. The binary is requested by the browser without the session's
 * credentials, so a private image answers 401 and fails to load; show the same
 * placeholder as a photo with no `contentUrl` instead of a broken image.
 */
function Thumb({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className="pod-photos-thumb-missing" role="img" aria-label={alt}>
        🖼️
      </div>
    );
  }
  return (
    <img
      className="pod-photos-thumb"
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

/** Pod documents are untrusted: only http(s) image IRIs may reach an <img src>. */
function safeImageSrc(value: string): string | undefined {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Render a Solid photo container as a navigable thumbnail gallery. Sub-folders
 * are buttons (click to descend); photos are figures with the image binary
 * (`schema:contentUrl`) as the thumbnail, a title caption, and optional pixel
 * dimensions. Empty / loading / error / access-denied states are all handled.
 */
export function PhotoGallery({ rootUrl, fetch, title, aggregateShards }: PhotoGalleryProps) {
  const { listing, loading, error, isAccessError, currentUrl, navigate, refresh } = usePhotoGallery(
    rootUrl,
    { ...(fetch ? { fetch } : {}), ...(aggregateShards ? { aggregateShards } : {}) },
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

      {!loading && !error && listing?.truncated ? (
        // The aggregated walk stopped at a bound: say so instead of implying the
        // library holds only these photos.
        <p className="pod-photos-truncated" role="note">
          Showing the newest {photos.length} photos; older photos in this library are not listed.
        </p>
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
                    <Thumb src={src} alt={photoAltText(entry.url, entry.photo)} />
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
