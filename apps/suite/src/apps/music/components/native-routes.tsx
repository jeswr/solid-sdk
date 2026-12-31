// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { decodeIdentifierRef } from "@/lib/refs";
import { usePageRouteParams } from "@/lib/route-params";
import { MusicScreen } from "./music-screen";
import { SharedListScreen } from "./shared-list";

const PATTERNS = {
  album: "/music/a/[ref]",
  artist: "/music/ar/[ref]",
  playlist: "/music/p/[ref]",
} as const;

/** Read the ref on the client, so the native export's placeholder page works too. */
export function MusicRefRoute({ view }: { view: keyof typeof PATTERNS }) {
  const params = usePageRouteParams<{ ref: string }>(PATTERNS[view]);
  const song = useSearchParams().get("song");
  if (!params) return <LoadingSkeleton preset="grid" />;
  let songId: string | undefined;
  if (song && view === "album") {
    try {
      songId = decodeIdentifierRef(song);
    } catch {
      // A broken song link must still open the album.
    }
  }
  return <MusicScreen view={view} reference={params.ref} songId={songId} />;
}

/** A list that someone else shared, at its own address. */
export function SharedListRoute() {
  const params = usePageRouteParams<{ ref: string }>("/music/shared/[ref]");
  if (!params) return <LoadingSkeleton preset="grid" />;
  return <SharedListScreen reference={params.ref} />;
}

/** The query comes from the URL on the client, so the page can be exported statically. */
export function MusicSearchRoute() {
  return <MusicScreen view="search" query={useSearchParams().get("q") ?? ""} />;
}
