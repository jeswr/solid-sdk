// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useAppSearchItems } from "@/shell/search/search-context";
import { searchOffers } from "../lib/data/search";
import type { usePhotos } from "./photos-context";
import { usePlaceNames } from "./places";

/** Lets the header's box offer places, keywords, months and albums while someone types. */
export function usePhotosSearchItems(state: ReturnType<typeof usePhotos>) {
  const { photos, albums, favourites, session, status } = state;
  // The names of places are loaded only for someone who searches.
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const focused = ({ target }: FocusEvent) => {
      if (target instanceof HTMLInputElement && target.type === "search") setSearching(true);
    };
    document.addEventListener("focusin", focused);
    return () => document.removeEventListener("focusin", focused);
  }, []);
  const { places } = usePlaceNames(session, photos, searching);
  const items = useMemo(() => {
    if (!searching || status !== "ready") return undefined;
    const about = { type: "data", app: "photos" } as const;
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
    ];
  }, [searching, status, photos, albums, favourites, places]);
  // Photos themselves are found in the storage, by the shell.
  useAppSearchItems(session.webId, "photos", items, true);
}
