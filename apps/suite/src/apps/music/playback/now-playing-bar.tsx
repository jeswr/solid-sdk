// AUTHORED-BY Claude Opus 5.6
"use client";
/** What is playing, on every page outside Music. It takes room of its own instead of covering any. */
import { Button, IconButton } from "@jeswr/suite-ui";
import { Pause, Play, SkipForward, X } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { albumHref } from "../lib/navigation";
import { atQueueEnd } from "../lib/queue";
import { Cover } from "./cover";
import type { Player } from "./player";
import type { PlaybackStore } from "./store";
import "./now-playing-bar.css";

export function NowPlayingBar({ store }: { store: PlaybackStore }) {
  const player = useSyncExternalStore(
    store.subscribe,
    () => store.player,
    () => undefined,
  );
  return player ? <PlayerBar player={player} /> : null;
}

function PlayerBar({ player }: { player: Player }) {
  const { current, started, active, audio, queue, preferences } = useSyncExternalStore(
    player.subscribe,
    player.getState,
    player.getState,
  );
  const shown = Boolean(current && started);
  // The page above gives up this much height, so none of its controls end up underneath.
  useLayoutEffect(() => {
    if (!shown) return;
    const { dataset } = document.documentElement;
    dataset.musicBar = "";
    return () => {
      delete dataset.musicBar;
    };
  }, [shown]);
  if (!current || !shown) return null;
  return (
    <section className="mus-bar" aria-label="Now playing">
      <Progress player={player} duration={audio.duration || current.durationSeconds || 0} />
      <Link className="mus-bar-song" href={albumHref(current.albumId)}>
        <span className="mus-bar-cover" aria-hidden="true">
          <Cover
            key={current.albumId}
            identity={current.albumId}
            image={current.imageUrl}
            session={player.session}
            preferences={preferences}
          />
        </span>
        <span className="mus-bar-name">
          <strong>{current.title}</strong>
          <span role={audio.error ? "alert" : undefined}>
            {audio.error
              ? "Couldn’t play this song"
              : audio.reconnecting
                ? "Waiting for your pod…"
                : current.artist}
          </span>
        </span>
      </Link>
      <div className="mus-bar-controls">
        <IconButton label={active ? "Pause" : "Play"} variant="ghost" onClick={player.toggle}>
          {active ? <Pause size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
        </IconButton>
        <IconButton
          label="Next song"
          variant="ghost"
          disabled={atQueueEnd(queue)}
          onClick={player.next}
        >
          <SkipForward size={20} aria-hidden="true" />
        </IconButton>
        <Button asChild variant="ghost" className="mus-bar-open">
          <Link href="/music">Open Music</Link>
        </Button>
        <IconButton
          label="Stop and close player"
          variant="ghost"
          onClick={() => {
            player.clear();
            // The control that had the keyboard is gone; the page itself is the place to go on.
            document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
          }}
        >
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
    </section>
  );
}

function Progress({ player, duration }: { player: Player; duration: number }) {
  const elapsed = useSyncExternalStore(player.subscribeElapsed, player.getElapsed, () => 0);
  return (
    <span className="mus-bar-progress" aria-hidden="true">
      <span
        style={{ inlineSize: `${duration ? Math.min(100, (elapsed / duration) * 100) : 0}%` }}
      />
    </span>
  );
}
