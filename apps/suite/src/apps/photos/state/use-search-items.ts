// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { startTransition, useEffect, useMemo, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useAppSearchItems } from "@/shell/search/search-context";
import { photoHref } from "../components/photo-grid";
import { searchOffers } from "../lib/data/search";
import type { usePhotos } from "./photos-context";
import { usePlaceNames } from "./places";

const about = { type: "data", app: "photos" } as const;

/** Lets the header's box find albums, places, keywords, months and photos while someone types. */
export function usePhotosSearchItems(state: ReturnType<typeof usePhotos>) {
  const { photos, albums, favourites, session, status } = state;
  // The names of places are loaded only for someone who searches.
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const focused = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target.matches("input[data-global-search]"))
        // The list is long, so typing goes first.
        startTransition(() => setSearching(true));
    };
    document.addEventListener("focusin", focused);
    return () => document.removeEventListener("focusin", focused);
  }, []);
  const ready = searching && (status === "ready" || status === "empty");
  const { places } = usePlaceNames(session, photos, ready);
  // Place names arrive later. A new offer, favourite or album doesn't change any photo links.
  const entries = useMemo(
    () =>
      ready
        ? photos.map((photo) => ({
            ...about,
            id: photo.ref,
            title: photo.name,
            body: [photo.description, ...photo.keywords].join(" "),
            parent: photo.kind === "video" ? "Video" : "Photo",
            href: photoHref(photo.ref, "/photos"),
          }))
        : undefined,
    [ready, photos],
  );
  const items = useMemo(() => {
    if (!entries) return undefined;
    return [
      ...albums.map(({ url, name }) => ({
        ...about,
        id: url,
        title: name,
        parent: "Album",
        href: `/photos/a/${encodeRef(url)}`,
      })),
      ...searchOffers(photos, { albums, favourites, places }).map(({ label, query, kind }) => ({
        ...about,
        id: `photos-search:${encodeURIComponent(query)}`,
        title: label,
        parent: kind,
        href: `/photos/search?q=${encodeURIComponent(query)}`,
      })),
      ...entries,
    ];
  }, [entries, photos, albums, favourites, places]);
  // With everything here, the shell need not read the whole storage to search in Photos.
  useAppSearchItems(session.webId, "photos", items);
}
