// AUTHORED-BY Claude Opus 5.6
"use client";
import { EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Album, Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import { recentAlbums } from "../lib/data/collections";
import { searchPhotos, searchSuggestions } from "../lib/data/search";
import { usePhotos } from "../state/photos-context";
import { usePlaceNames } from "../state/places";
import { PhotoCollection } from "./collections";
import { LibraryState } from "./library-state";

export function SearchScreen() {
  const state = usePhotos();
  const query = (useSearchParams().get("q") ?? "").trim();
  const { status, places } = usePlaceNames(state.session, state.photos);
  const { photos, albums, favourites } = state;
  const found = useMemo(
    () => searchPhotos(photos, albums, query, { places, favourites }),
    [photos, albums, query, places, favourites],
  );
  const words = query.toLocaleLowerCase();
  const matching = words
    ? recentAlbums(albums, photos).filter(({ name }) => name.toLocaleLowerCase().includes(words))
    : [];
  if (!query)
    return (
      <div className="pho-page">
        <header className="pho-page-header">
          <div className="pho-header-text">
            <AppHeading>Search</AppHeading>
          </div>
        </header>
        <LibraryState>
          <Suggestions />
        </LibraryState>
      </div>
    );
  return (
    <PhotoCollection
      photos={found}
      from={`/photos/search?q=${encodeURIComponent(query)}`}
      title={`“${query}”`}
      meta={
        <p className="pho-meta" role="status">
          {found.length === 1 ? "1 result" : `${found.length} results`}
        </p>
      }
      before={
        matching.length > 0 && (
          <ul className="pho-chips" aria-label="Albums">
            {matching.slice(0, 6).map((album) => (
              <li key={album.url}>
                <Link href={`/photos/a/${encodeRef(album.url)}`}>
                  <Album size={16} aria-hidden="true" />
                  {album.name}
                </Link>
              </li>
            ))}
          </ul>
        )
      }
      empty={
        status === "loading" ? (
          // A place may still match once the names of places have loaded.
          <LoadingSkeleton preset="grid" label="Searching…" />
        ) : (
          <>
            <EmptyState
              icon={<Search size={24} />}
              title="Nothing found"
              body="Try fewer words, or one of these."
            />
            <Suggestions />
          </>
        )
      }
    />
  );
}
function Suggestions() {
  const { photos, albums, favourites, session } = usePhotos();
  const { places } = usePlaceNames(session, photos);
  const groups = useMemo(
    () => searchSuggestions(photos, { albums, favourites, places }),
    [photos, albums, favourites, places],
  );
  const recent = useMemo(() => recentAlbums(albums, photos).slice(0, 8), [albums, photos]);
  return (
    <div className="pho-suggestions">
      {groups.map(({ title, items }) => (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          <ul className="pho-chips">
            {items.map(({ label, query }) => (
              <li key={query}>
                <Link href={`/photos/search?q=${encodeURIComponent(query)}`}>{label}</Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {recent.length > 0 && (
        <section aria-label="Albums">
          <h2>Albums</h2>
          <ul className="pho-chips">
            {recent.map((album) => (
              <li key={album.url}>
                <Link href={`/photos/a/${encodeRef(album.url)}`}>
                  <Album size={16} aria-hidden="true" />
                  {album.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
