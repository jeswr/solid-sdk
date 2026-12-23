// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { Heart } from "lucide-react";
import type { MusicTrack } from "../lib/data/library";
import { useMusic } from "../state/music-context";

export function Like({ track, tabIndex }: { track: MusicTrack; tabIndex?: number }) {
  const music = useMusic();
  // A queued song keeps the details it was queued with; the library knows its heart now.
  const loved =
    music.snapshot?.library.tracks.find((entry) => entry.id === track.id)?.loved ?? track.loved;
  return (
    <IconButton
      className="mus-like"
      label={`${loved ? "Unlike" : "Like"} ${track.title}`}
      variant="ghost"
      aria-pressed={loved}
      onClick={() => music.like(track.id, !loved)}
      {...(tabIndex === undefined ? {} : { tabIndex })}
    >
      <Heart size={17} aria-hidden="true" fill={loved ? "currentColor" : "none"} />
    </IconButton>
  );
}
