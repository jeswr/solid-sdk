// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6 (redesign: shared player, full-screen view, sleep timer)
// AUTHORED-BY Codex GPT-6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Slider,
} from "@jeswr/suite-ui";
import {
  AudioLines,
  ChevronUp,
  GripVertical,
  ListMusic,
  Mic2,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import Link from "next/link";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { UnplayableMedia } from "@/components/unplayable-media";
import { useReorder } from "@/lib/reorder";
import type { MusicTrack } from "../lib/data/library";
import { formatDuration } from "../lib/library";
import { currentLineAt } from "../lib/lyrics";
import { artistHref, songHref } from "../lib/navigation";
import { atQueueEnd } from "../lib/queue";
import { songs } from "../lib/words";
import { MAX_TRACKS } from "../playback/memory";
import type { SleepTimer } from "../playback/player";
import { useMusic } from "../state/music-context";
import { useElapsed, usePlayer, usePlayerFailure, useQueueSync } from "../state/player-context";
import { Artwork } from "./artwork";
import { useDrawnAround } from "./drawn";
import { Like } from "./like";

const time = (seconds: number) => formatDuration(Math.floor(Math.max(0, seconds)));

export function PlayTrack({ track }: { track: MusicTrack }) {
  const player = usePlayer();
  if (!track.contentUrl) return null;
  const active = player.current?.id === track.id && player.active;
  return (
    <IconButton
      variant="ghost"
      label={`${active ? "Pause" : "Play"} ${track.title}`}
      onClick={() => {
        if (player.current?.id === track.id) player.toggle();
        else player.playTracks([track]);
      }}
    >
      {active ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
    </IconButton>
  );
}

/** Whether what is playing came from this collection: Play then pauses it instead of restarting. */
export function usePlayingHere(tracks: readonly MusicTrack[]) {
  const { current, queue } = usePlayer();
  // The usual answer, without looking through the queue for every card on a page.
  if (!current || !tracks.some((track) => track.id === current.id)) return false;
  const queued = new Set(queue.entries.map((entry) => entry.track.id));
  // Songs, not places: a playlist can hold the same song twice.
  const playable = new Set(tracks.filter((track) => track.contentUrl).map((track) => track.id));
  return playable.size === queued.size && [...playable].every((id) => queued.has(id));
}
export function PlayCollection({
  tracks,
  total = tracks.length,
  children,
}: {
  tracks: readonly MusicTrack[];
  total?: number;
  children?: ReactNode;
}) {
  const player = usePlayer();
  const here = usePlayingHere(tracks);
  const playable = tracks.filter((track) => track.contentUrl);
  const missing = total - playable.length;
  const { snapshot } = useMusic();
  return (
    <div className="mus-collection-play">
      <Button
        disabled={!playable.length}
        onClick={() => (here ? player.toggle() : player.playTracks(playable))}
      >
        {here && player.active ? (
          <Pause size={16} aria-hidden="true" />
        ) : (
          <Play size={16} aria-hidden="true" />
        )}
        {here && player.active ? "Pause" : "Play"}
      </Button>
      <Button
        variant="outline"
        disabled={!playable.length}
        onClick={() => player.playTracks(playable, { shuffle: true })}
      >
        <Shuffle size={16} aria-hidden="true" />
        Shuffle
      </Button>
      {children}
      {missing > 0 && (
        <span className="mus-muted">
          {snapshot?.offline
            ? `${songs(missing)} not downloaded.`
            : `${missing === 1 ? "1 song has" : `${missing} songs have`} no audio file to play.`}
        </span>
      )}
    </div>
  );
}

function PlayerIdentity({ onLeave = () => {} }: { onLeave?: () => void }) {
  const { current } = usePlayer();
  if (!current) return null;
  return (
    <div className="mus-player-credit">
      <Link className="mus-player-title" href={songHref(current)} onClick={onLeave}>
        {current.title}
      </Link>
      <Link
        className="mus-player-artist"
        href={current.shared ? songHref(current) : artistHref(current.artistId)}
        onClick={onLeave}
      >
        {current.artist}
      </Link>
    </div>
  );
}
function CurrentArtwork() {
  const { current } = usePlayer();
  return current ? (
    <Artwork
      key={current.albumId}
      name={current.albumTitle}
      identity={current.albumId}
      image={current.imageUrl}
    />
  ) : null;
}
function PlayPause({ size = 21 }: { size?: number }) {
  const player = usePlayer();
  return (
    <IconButton
      className="mus-play-pause"
      label={player.active ? "Pause" : "Play"}
      onClick={player.toggle}
    >
      {player.active ? (
        <Pause size={size} aria-hidden="true" fill="currentColor" />
      ) : (
        <Play size={size} aria-hidden="true" fill="currentColor" />
      )}
    </IconButton>
  );
}
function NextSong() {
  const { next, queue } = usePlayer();
  return (
    <IconButton label="Next song" variant="ghost" disabled={atQueueEnd(queue)} onClick={next}>
      <SkipForward size={19} aria-hidden="true" />
    </IconButton>
  );
}
function Transport({ size }: { size?: number }) {
  const player = usePlayer();
  const { repeat, unshuffledOrder } = player.queue;
  const shuffled = unshuffledOrder !== null;
  return (
    <div className="mus-transport">
      <IconButton
        label="Shuffle"
        variant="ghost"
        aria-pressed={shuffled}
        onClick={() =>
          player.dispatch({
            type: "shuffle",
            enabled: !shuffled,
            seed: Math.floor(Math.random() * 0x100000000),
          })
        }
      >
        <Shuffle size={17} aria-hidden="true" />
      </IconButton>
      <IconButton label="Previous song" variant="ghost" onClick={player.previous}>
        <SkipBack size={19} aria-hidden="true" />
      </IconButton>
      <PlayPause {...(size ? { size } : {})} />
      <NextSong />
      <IconButton
        label={`Repeat: ${repeat === "one" ? "this song" : repeat === "all" ? "all songs" : "off"}`}
        variant="ghost"
        aria-pressed={repeat !== "off"}
        onClick={() =>
          player.dispatch({
            type: "repeat",
            mode: repeat === "off" ? "all" : repeat === "all" ? "one" : "off",
          })
        }
      >
        {repeat === "one" ? (
          <Repeat1 size={17} aria-hidden="true" />
        ) : (
          <Repeat size={17} aria-hidden="true" />
        )}
      </IconButton>
    </div>
  );
}
function Seek() {
  const player = usePlayer();
  const elapsed = useElapsed();
  // While a hand is on the slider it shows where the hand is; the song moves when it lets go.
  const [held, setHeld] = useState<number>();
  const holding = useRef(false);
  const release = () => {
    holding.current = false;
    setHeld(undefined);
  };
  const duration = player.audio.duration || player.current?.durationSeconds || 0;
  const at = Math.min(held ?? elapsed, duration);
  const slider = useRef<HTMLDivElement>(null);
  const spoken = `${time(at)} of ${time(duration)}`;
  // The shared slider has no way to pass words on to its handle, which is what is read out.
  useEffect(() => {
    slider.current?.querySelector("[role='slider']")?.setAttribute("aria-valuetext", spoken);
  }, [spoken]);
  return (
    <div className="mus-seek" ref={slider}>
      <span>{time(at)}</span>
      <Slider
        aria-label="Seek"
        value={[at]}
        min={0}
        max={Math.max(1, duration)}
        step={1}
        disabled={!duration || player.audio.loading}
        onPointerDown={() => {
          holding.current = true;
        }}
        onPointerUp={release}
        onPointerCancel={release}
        // The keyboard moves the song at once, so only a pointer has a place to show meanwhile.
        onValueChange={([seconds]) => {
          if (holding.current) setHeld(seconds);
        }}
        onValueCommit={([seconds]) => player.seek(seconds ?? 0)}
      />
      <span>{time(duration)}</span>
    </div>
  );
}
function Volume() {
  const player = usePlayer();
  const silent = player.muted || player.volume === 0;
  return (
    <div className="mus-volume">
      <IconButton
        label={silent ? "Unmute" : "Mute"}
        variant="ghost"
        onClick={() => player.setMuted(!silent)}
      >
        {silent ? (
          <VolumeX size={18} aria-hidden="true" />
        ) : (
          <Volume2 size={18} aria-hidden="true" />
        )}
      </IconButton>
      <Slider
        aria-label="Volume"
        value={[player.muted ? 0 : player.volume]}
        min={0}
        max={1}
        step={0.01}
        onValueChange={([value]) => player.setVolume(value ?? 0)}
      />
    </div>
  );
}

const SLEEP_MINUTES = [15, 30, 45, 60];
function sleepLabel(sleep: SleepTimer, now: number): string {
  if (sleep.kind === "off") return "Sleep timer";
  if (sleep.kind === "song") return "Sleep timer: stops after this song";
  const minutes = Math.max(1, Math.ceil((sleep.until - now) / 60_000));
  return `Sleep timer: ${minutes} ${minutes === 1 ? "minute" : "minutes"} left`;
}
function Sleep() {
  const { sleep, setSleep } = usePlayer();
  const [now, setNow] = useState(() => Date.now());
  const timed = sleep.kind === "time";
  useEffect(() => {
    if (!timed) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [timed]);
  const label = sleepLabel(sleep, now);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={label} variant="ghost" aria-pressed={sleep.kind !== "off"}>
          <Moon size={18} aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{sleep.kind === "off" ? "Stop playing after" : label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={sleep.kind === "time" ? String(sleep.minutes) : sleep.kind}
          onValueChange={(choice) => {
            if (choice === "off" || choice === "song") setSleep({ kind: choice });
            else {
              const minutes = Number(choice);
              setNow(Date.now());
              setSleep({ kind: "time", until: Date.now() + minutes * 60_000, minutes });
            }
          }}
        >
          <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
          {SLEEP_MINUTES.map((value) => (
            <DropdownMenuRadioItem key={value} value={String(value)}>
              {value === 60 ? "1 hour" : `${value} minutes`}
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="song">End of this song</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Also shown outside the queue when saving needs a decision or a retry. */
function QueueStatus({ detail = false }: { detail?: boolean }) {
  const { resume, notice } = useQueueSync();
  const { current, queue } = usePlayer();
  const music = useMusic();
  if (!resume) return null;
  const { status, other } = notice;
  const normal = status === "saved" || status === "saving" || status === "empty";
  if (normal && !detail) return null;
  const saved = other?.queue;
  // The choice buttons disappear. Leave the keyboard in the player, or on the
  // current song inside its open queue, without moving it away from a new focus.
  const choose = (apply: typeof resume.takeSaved) => {
    const dialog = document.activeElement?.closest('[role="dialog"]');
    apply(notice);
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const next =
        dialog?.querySelector<HTMLButtonElement>(
          '.mus-queue [aria-current="true"] .mus-queue-song',
        ) ??
        document.querySelector<HTMLButtonElement>(".mus-player-cover") ??
        document.querySelector<HTMLElement>(".mus-content h1");
      next?.focus();
    });
  };
  const title =
    saved &&
    music.snapshot?.library.tracks.find((track) => track.id === saved.tracks[saved.index])?.title;
  const shared = queue.entries.some((entry) => entry.track.shared);
  const message = {
    saved: "Queue and position saved privately in your pod.",
    saving: "Saving your queue and position…",
    empty: "Play to save your queue and position privately in your pod.",
    unavailable: "Couldn’t sync your queue and position with your pod. Check your connection.",
    denied:
      "You don’t have access to the saved queue. Check that you’re signed in to the right account.",
    full: "Your pod is full. Free up some space to save your queue and position.",
    private:
      "Couldn’t confirm that your queue is private. Check sharing in your pod before trying again.",
    invalid: "Music can’t confirm the saved queue or its version. Check again before syncing.",
    missing: "The song saved on another device isn’t in this library. Check for new songs.",
    changed: saved
      ? `Another device saved ${title ? `“${title}” at ${time(saved.elapsed)}` : "a different queue"}. Using it here will pause playback.`
      : "Another device cleared the queue. Clear it here too?",
  }[status];
  return (
    <div className={`mus-queue-status${detail ? "" : " mus-queue-alert"}`}>
      <p role={normal ? undefined : "status"}>
        {normal && current?.shared ? "Shared songs stay on this device." : message}
        {detail && !current?.shared && shared ? " Shared songs are left out." : ""}
        {detail && queue.entries.length > MAX_TRACKS
          ? ` Up to ${MAX_TRACKS} songs are saved, including the current one.`
          : ""}
      </p>
      {status === "changed" && (
        <Button variant="outline" onClick={() => choose(resume.takeSaved)}>
          {saved ? "Use saved queue" : "Clear here too"}
        </Button>
      )}
      {(status === "changed" || (status === "missing" && current)) && !current?.shared && (
        <Button variant="outline" onClick={() => choose(resume.keepHere)}>
          {current ? "Save this queue instead" : "Keep the queue closed"}
        </Button>
      )}
      {status !== "changed" && status !== "saving" && (
        <Button
          variant={normal ? "ghost" : "outline"}
          onClick={() => {
            if (status === "missing") void music.refresh();
            resume.refresh();
          }}
        >
          {normal ? "Check for changes" : "Check again"}
        </Button>
      )}
    </div>
  );
}

function QueueList() {
  const player = usePlayer();
  const { entries, currentId } = player.queue;
  /** Puts back what was just cleared. A message with Undo would be out of reach under this panel. */
  const [undo, setUndo] = useState<() => void>();
  const list = useRef<HTMLOListElement>(null);
  const clear = useRef<HTMLButtonElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const moving = useRef(false);
  useEffect(() => {
    list.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "center" });
  }, []);
  function focus(id: string | undefined) {
    requestAnimationFrame(() => {
      (
        Array.from(
          list.current?.querySelectorAll<HTMLButtonElement>("[data-queue-handle]") ?? [],
        ).find((button) => button.dataset.queueHandle === id) ?? clear.current
      )?.focus();
    });
  }
  function move(id: string, index: number) {
    player.dispatch({ type: "move", id, toIndex: index });
    setAnnouncement(`Moved song to position ${index + 1}`);
    focus(id);
  }
  const { landing, start } = useReorder(list, (from, to) => {
    const entry = entries[from];
    if (entry) move(entry.id, to);
  });
  const playing = entries.findIndex((entry) => entry.id === currentId);
  const { from, to, end, earlier } = useDrawnAround(entries.length, playing);
  const left = entries.slice(playing + 1).reduce((s, e) => s + (e.track.durationSeconds ?? 0), 0);
  return (
    <>
      <p role="status" className="mus-sr-only">
        {announcement}
      </p>
      {entries.length ? (
        <>
          <QueueStatus detail />
          <div className="mus-queue-head">
            <span className="mus-muted">
              {entries.length - playing - 1
                ? `${entries.length - playing - 1} next · ${formatDuration(left)}`
                : "Last song"}
            </span>
            {entries.length > 1 ? (
              <Button
                ref={clear}
                variant="ghost"
                onClick={() => {
                  const back = player.keepCurrent();
                  setUndo(() => back);
                  setAnnouncement("Queue cleared");
                }}
              >
                Clear queue
              </Button>
            ) : (
              <span>
                {undo && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      undo();
                      setUndo(undefined);
                      setAnnouncement("Queue restored");
                      focus(undefined);
                    }}
                  >
                    Undo
                  </Button>
                )}
                <Button ref={clear} variant="ghost" onClick={player.clear}>
                  Close player
                </Button>
              </span>
            )}
          </div>
          {from > 0 && (
            <Button variant="ghost" onClick={earlier}>
              Show earlier songs
            </Button>
          )}
          <ol className="mus-queue" ref={list} aria-label="Songs in the queue">
            {entries.slice(from, to).map((entry, index) => {
              const i = from + index;
              const { track } = entry;
              const current = entry.id === currentId;
              return (
                <li
                  key={entry.id}
                  aria-posinset={i + 1}
                  aria-setsize={entries.length}
                  aria-current={current ? "true" : undefined}
                  data-played={i < playing ? "" : undefined}
                  data-row={i}
                  data-over={landing?.index === i ? landing.side : undefined}
                >
                  <IconButton
                    data-queue-handle={entry.id}
                    className="mus-handle"
                    label={`Reorder ${track.title}, position ${i + 1}`}
                    variant="ghost"
                    onPointerDown={(event) => start(event, i)}
                    onKeyDown={(event) => {
                      const to = i + (event.key === "ArrowUp" ? -1 : 1);
                      if (
                        event.altKey &&
                        ["ArrowUp", "ArrowDown"].includes(event.key) &&
                        entries[to]
                      ) {
                        event.preventDefault();
                        move(entry.id, to);
                      }
                    }}
                  >
                    <GripVertical size={16} aria-hidden="true" />
                  </IconButton>
                  <button
                    type="button"
                    className="mus-queue-song"
                    onClick={() => player.jump(entry.id)}
                  >
                    <span className="mus-sr-only">Play </span>
                    <Artwork
                      name={track.albumTitle}
                      identity={track.albumId}
                      image={track.imageUrl}
                    />
                    <span className="mus-queue-title">
                      <strong>{track.title}</strong>
                      <small>{track.artist}</small>
                    </span>
                    {current ? (
                      <AudioLines size={16} aria-hidden="true" />
                    ) : (
                      <span className="mus-number mus-muted">
                        {formatDuration(track.durationSeconds)}
                      </span>
                    )}
                  </button>
                  <DropdownMenu
                    onOpenChange={(open) => {
                      if (open) moving.current = false;
                    }}
                  >
                    <DropdownMenuTrigger asChild>
                      <IconButton label={`More actions for ${track.title}`} variant="ghost">
                        <MoreHorizontal size={17} aria-hidden="true" />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      onCloseAutoFocus={(event) => {
                        if (moving.current) event.preventDefault();
                      }}
                    >
                      <DropdownMenuItem
                        disabled={i === 0}
                        onSelect={() => {
                          moving.current = true;
                          move(entry.id, i - 1);
                        }}
                      >
                        Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={i === entries.length - 1}
                        onSelect={() => {
                          moving.current = true;
                          move(entry.id, i + 1);
                        }}
                      >
                        Move down
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          moving.current = true;
                          player.dispatch({ type: "remove", id: entry.id });
                          setAnnouncement(`Removed ${track.title}`);
                          focus(entries[i + 1]?.id ?? entries[i - 1]?.id);
                        }}
                      >
                        Remove from queue
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
            {to < entries.length && <li ref={end} className="mus-rows-end" aria-hidden="true" />}
          </ol>
        </>
      ) : (
        <p className="mus-muted">Your queue is empty. Play a song or add one from its menu.</p>
      )}
    </>
  );
}
function LyricsText() {
  const player = usePlayer();
  const elapsed = useElapsed();
  const list = useRef<HTMLOListElement>(null);
  const line = player.lyrics && currentLineAt(player.lyrics, elapsed * 1000);
  const index =
    line && player.lyrics?.kind !== "plain" ? (player.lyrics?.lines.indexOf(line) ?? -1) : -1;
  useEffect(() => {
    if (index < 0) return;
    const calm = matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    list.current?.children[index]?.scrollIntoView?.({
      block: "center",
      behavior: calm ? "auto" : "smooth",
    });
  }, [index]);
  if (!player.current?.lyricsUrl)
    return <p className="mus-muted">There are no lyrics for this song.</p>;
  if (player.lyricsError) return <p role="alert">{player.lyricsError}</p>;
  if (!player.lyrics) return <p role="status">Loading lyrics…</p>;
  if (player.lyrics.kind === "plain")
    return <p className="mus-lyrics-plain">{player.lyrics.text}</p>;
  return (
    <ol className="mus-lyrics" ref={list}>
      {player.lyrics.lines.map((entry, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: LRC cues are immutable and can share timestamps and text.
        <li key={`${entry.timeMs}-${i}`} aria-current={i === index ? "true" : undefined}>
          <button type="button" onClick={() => player.seek(entry.timeMs / 1000)}>
            {entry.text || "♪"}
          </button>
        </li>
      ))}
    </ol>
  );
}

function SidePanel({
  title,
  description,
  trigger,
  children,
}: {
  title: string;
  description: string;
  trigger: ReactNode;
  children: ReactNode;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className="mus-player-sheet" data-music-player="">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}

type Panel = "artwork" | "lyrics" | "queue";
/** The whole screen for one song: where phones control the music. */
function NowPlaying({ trigger }: { trigger: ReactNode }) {
  const player = usePlayer();
  const { current } = player;
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>("artwork");
  const close = () => setOpen(false);
  const content = useRef<HTMLDivElement>(null);
  if (!current) return null;
  const toggle = (next: Panel) => setPanel((now) => (now === next ? "artwork" : next));
  return (
    <Sheet
      open={open}
      backLayer
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setPanel("artwork");
      }}
    >
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        ref={content}
        side="bottom"
        className="mus-now"
        data-music-player=""
        // Starting on the heart would show its tooltip over the picture.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.focus();
        }}
      >
        <SheetHeader>
          <SheetTitle>Now playing</SheetTitle>
          <SheetDescription className="mus-truncate">{current.albumTitle}</SheetDescription>
        </SheetHeader>
        <div className="mus-now-panel" data-panel={panel}>
          {panel === "artwork" ? (
            <CurrentArtwork />
          ) : panel === "lyrics" && current.lyricsUrl ? (
            <LyricsText />
          ) : (
            <QueueList />
          )}
        </div>
        <div className="mus-now-song">
          <PlayerIdentity onLeave={close} />
          {!current.shared && <Like track={current} />}
        </div>
        <Seek />
        <Transport size={28} />
        <PlayerMessage />
        <div className="mus-now-options">
          {current.lyricsUrl && (
            <IconButton
              label="Lyrics"
              variant="ghost"
              aria-pressed={panel === "lyrics"}
              onClick={() => toggle("lyrics")}
            >
              <Mic2 size={20} aria-hidden="true" />
            </IconButton>
          )}
          <Sleep />
          <IconButton
            label="Queue"
            variant="ghost"
            aria-pressed={panel === "queue"}
            onClick={() => toggle("queue")}
          >
            <ListMusic size={20} aria-hidden="true" />
          </IconButton>
        </div>
      </SheetContent>
    </Sheet>
  );
}
function PlayerMessage() {
  const player = usePlayer();
  const [slow, setSlow] = useState(false);
  const { loading, error, arrived, reconnecting, original } = player.audio;
  // Most songs start at once; only a wait worth explaining is mentioned.
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 1500);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);
  if (original)
    return (
      <div className="mus-player-message">
        <UnplayableMedia
          key={player.queue.currentId}
          app="Music"
          kind="song"
          startFailed={player.audio.startFailed}
          original={original}
        >
          <Button variant="outline" onClick={player.toggle}>
            Retry playback
          </Button>
        </UnplayableMedia>
      </div>
    );
  if (error)
    return (
      <p className="mus-player-message" role="alert">
        {error}{" "}
        <Button variant="outline" onClick={player.toggle}>
          Retry playback
        </Button>
      </p>
    );
  if (reconnecting)
    return (
      <p className="mus-player-message" role="status">
        No connection to your pod. Trying again…
      </p>
    );
  return loading && slow ? (
    <p className="mus-player-message">
      <span role="status">Loading song…</span>
      {arrived ? <span aria-hidden="true"> {Math.round(arrived * 100)}%</span> : null}
    </p>
  ) : null;
}

/**
 * The player takes room from the page when it appears, and again when it has something to say, such
 * as that the song is loading. What was just pressed stays in view.
 */
function useKeepInView(shown: boolean, bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const player = bar.current;
    const content = player?.parentElement?.querySelector(".mus-content");
    if (!shown || !player || !content) return;
    let edge = content.getBoundingClientRect().bottom + player.offsetHeight;
    const keep = () => {
      const before = edge;
      edge = content.getBoundingClientRect().bottom;
      const pressed = content.contains(document.activeElement)
        ? document.activeElement
        : content.querySelector(".mus-row[data-state]");
      if (!pressed) return;
      const { top, bottom } = pressed.getBoundingClientRect();
      // Only what the player has covered just now, not what was already out of sight.
      if (bottom > edge && top < before) pressed.scrollIntoView?.({ block: "nearest" });
    };
    keep();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(keep);
    sizes.observe(content);
    return () => sizes.disconnect();
  }, [shown, bar]);
}

export function MusicPlayer() {
  const player = usePlayer();
  const { current } = player;
  const bar = useRef<HTMLElement>(null);
  useKeepInView(Boolean(current), bar);
  const { failed, retry } = usePlayerFailure();
  return (
    <>
      {failed && (
        <section className="mus-player" aria-label="Music player">
          <p className="mus-player-message" role="alert">
            Couldn’t load the music player. Check your connection.{" "}
            <Button variant="outline" onClick={retry}>
              Retry
            </Button>
          </p>
        </section>
      )}
      <p role="status" className="mus-sr-only">
        {current && player.active ? `Now playing: ${current.title}, ${current.artist}` : ""}
      </p>
      <QueueStatus />
      {current ? (
        <section ref={bar} className="mus-player" aria-label="Music player">
          <div className="mus-player-identity">
            <NowPlaying
              trigger={
                <button type="button" className="mus-player-cover" aria-label="Expand player">
                  <CurrentArtwork />
                  <ChevronUp size={20} aria-hidden="true" />
                </button>
              }
            />
            <PlayerIdentity />
            {!current.shared && <Like track={current} />}
          </div>
          <div className="mus-player-middle">
            <Transport />
            <Seek />
          </div>
          <div className="mus-player-options">
            {current.lyricsUrl && (
              <SidePanel
                title="Lyrics"
                description={current.title}
                trigger={
                  <IconButton label="Lyrics" variant="ghost">
                    <Mic2 size={18} aria-hidden="true" />
                  </IconButton>
                }
              >
                <LyricsText />
              </SidePanel>
            )}
            <SidePanel
              title="Play queue"
              description="Drag a song to move it, or use its menu."
              trigger={
                <IconButton label="Open queue" variant="ghost">
                  <ListMusic size={18} aria-hidden="true" />
                </IconButton>
              }
            >
              <QueueList />
            </SidePanel>
            <Sleep />
            <Volume />
          </div>
          <div className="mus-mini-controls">
            <PlayPause />
            <NextSong />
          </div>
          <PlayerMessage />
        </section>
      ) : null}
    </>
  );
}
