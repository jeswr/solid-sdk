// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { Heart } from "lucide-react";
import type { MusicTrack } from "../lib/data/library";
import { useMusic } from "../state/music-context";

/** Every heart on a page asks the same library, so it is looked through once. */
const hearts = new WeakMap<readonly MusicTrack[], Map<string, boolean>>();
function lovedIn(tracks: readonly MusicTrack[] | undefined, id: string): boolean | undefined {
  if (!tracks) return undefined;
  let loved = hearts.get(tracks);
  if (!loved) {
    loved = new Map(tracks.map((track) => [track.id, track.loved]));
    hearts.set(tracks, loved);
  }
  return loved.get(id);
}

export function Like({ track, tabIndex }: { track: MusicTrack; tabIndex?: number }) {
  const music = useMusic();
  // A queued song keeps the details it was queued with; the library knows its heart now.
  const loved = lovedIn(music.snapshot?.library.tracks, track.id) ?? track.loved;
  return (
    <IconButton
      className="mus-like"
      // One name: whether it is pressed says the rest.
      label={`Like ${track.title}`}
      variant="ghost"
      aria-pressed={loved}
      onClick={() => music.like(track.id, !loved)}
      {...(tabIndex === undefined ? {} : { tabIndex })}
    >
      <Heart size={17} aria-hidden="true" fill={loved ? "currentColor" : "none"} />
    </IconButton>
  );
}
