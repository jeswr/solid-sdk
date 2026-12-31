// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
/** What is playing, and songs being added or copied for others, on every page outside Music. It takes room of its own instead of covering any. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { Download, Pause, Play, Share2, SkipForward, Upload, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useLayoutEffect, useSyncExternalStore } from "react";
import { playbackProblem, UnplayableMedia } from "@/components/unplayable-media";
import { songHref } from "../lib/navigation";
import { atQueueEnd } from "../lib/queue";
import { Cover } from "./cover";
import type { Player } from "./player";
import type { PlaybackStore } from "./store";
import "./now-playing-bar.css";

const nothing = () => () => {};
export function NowPlayingBar({ store }: { store: PlaybackStore }) {
  const player = useSyncExternalStore(
    store.subscribe,
    () => store.player,
    () => undefined,
  );
  const state = useSyncExternalStore(
    player?.subscribe ?? nothing,
    player?.getState ?? (() => undefined),
    () => undefined,
  );
  const work = store.adding;
  const { adding } = useSyncExternalStore(work.subscribe, work.getState, work.getState);
  const { sharing } = store;
  const copying = useSyncExternalStore(sharing.subscribe, sharing.getState, sharing.getState);
  const plays = Boolean(state?.current && state.started);
  const works = adding ?? copying;
  const kind = works ? (plays ? "both" : "adding") : plays ? "player" : undefined;
  // The page above gives up this much height, so none of its controls end up underneath.
  useLayoutEffect(() => {
    if (!kind) return;
    const { dataset } = document.documentElement;
    dataset.musicBar = kind;
    return () => {
      delete dataset.musicBar;
    };
  }, [kind]);
  if (!kind) return null;
  return (
    <div className="mus-bars">
      {adding ? (
        <WorkBar
          label="Adding music"
          icon={<Upload size={16} aria-hidden="true" />}
          href="/music"
          progress={adding}
          stop="Stop adding music"
          stopping={adding.stopping}
          onStop={work.stop}
        >
          {adding.stopping ? "Stopping…" : `Adding music: ${adding.done} of ${adding.total}`}
        </WorkBar>
      ) : (
        copying && (
          <WorkBar
            label="Copying songs to share"
            icon={<Share2 size={16} aria-hidden="true" />}
            href={copying.href}
            progress={copying}
            stop="Stop copying"
            onStop={sharing.stop}
          >
            {`Copying “${copying.name}” to share: ${copying.done} of ${copying.total}`}
          </WorkBar>
        )
      )}
      {player && plays && <PlayerBar player={player} />}
    </div>
  );
}

/** Work that goes on, with the way back to where it was begun. */
function WorkBar({
  label,
  icon,
  href,
  progress: { done, total },
  stop,
  stopping = false,
  onStop,
  children,
}: {
  label: string;
  icon: ReactNode;
  href: string;
  progress: { readonly done: number; readonly total: number };
  stop: string;
  stopping?: boolean;
  onStop: () => void;
  children: ReactNode;
}) {
  return (
    <section className="mus-bar mus-bar-adding" aria-label={label}>
      <span className="mus-bar-progress" aria-hidden="true">
        <span style={{ inlineSize: `${(done / Math.max(1, total)) * 100}%` }} />
      </span>
      {icon}
      <Link className="mus-bar-song" href={href}>
        {children}
      </Link>
      <Button variant="ghost" disabled={stopping} onClick={onStop} aria-label={stop}>
        Stop
      </Button>
    </section>
  );
}

function PlayerBar({ player }: { player: Player }) {
  const { current, active, audio, queue, preferences } = useSyncExternalStore(
    player.subscribe,
    player.getState,
    player.getState,
  );
  if (!current) return null;
  return (
    <section className="mus-bar" aria-label="Now playing">
      <Progress player={player} duration={audio.duration || current.durationSeconds || 0} />
      {audio.original && (
        <Dialog key={queue.currentId}>
          <DialogTrigger asChild>
            <IconButton variant="outline" label="Download or open song in another app">
              <Download size={20} aria-hidden="true" />
            </IconButton>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>{current.title}</DialogTitle>
            <UnplayableMedia
              app="Music"
              kind="song"
              startFailed={audio.startFailed}
              original={audio.original}
            />
          </DialogContent>
        </Dialog>
      )}
      <Link className="mus-bar-song" href={songHref(current)}>
        {!audio.original && (
          <span className="mus-bar-cover" aria-hidden="true">
            <Cover
              key={current.albumId}
              identity={current.albumId}
              image={current.imageUrl}
              session={player.session}
              preferences={preferences}
            />
          </span>
        )}
        <span className="mus-bar-name">
          <strong>{current.title}</strong>
          <span role={audio.error ? "alert" : undefined}>
            {audio.original
              ? playbackProblem("Music", "song")
              : audio.error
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
