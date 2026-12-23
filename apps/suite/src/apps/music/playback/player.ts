// AUTHORED-BY Claude Opus 5.6
/**
 * The one music player: queue, audio, lyrics, sleep timer and listening history. It is a plain
 * object above every app, so songs keep playing while pages come and go; React only watches it.
 */
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import type { PodSession } from "@/lib/session/pod-session";
import {
  type AudioEngine,
  type AudioStatus,
  createAudioEngine,
  mediaPlaybackState,
  mediaSession,
} from "../lib/browser/audio";
import { acquireCoverUrl } from "../lib/browser/object-url";
import { coverImage } from "../lib/cover";
import { type MusicTrack, musicRoot } from "../lib/data/library";
import { recordOwnedPlay, shouldRecordPlay } from "../lib/data/playback";
import { type Lyrics, parseLrc } from "../lib/lyrics";
import { artworkUrl, historyShard, type MusicPreferences } from "../lib/model";
import {
  createPlayQueue,
  type PlayQueue,
  type QueueAction,
  type RepeatMode,
  reducePlayQueue,
} from "../lib/queue";
import type { QueueMemory, SavedQueue } from "./memory";

export interface QueueItem {
  /** One place in the queue: the same song can be queued twice. */
  readonly id: string;
  readonly track: MusicTrack;
}
export type SleepTimer =
  | { readonly kind: "off" }
  | { readonly kind: "time"; readonly until: number }
  | { readonly kind: "song" };
export type PlayerAudio = Omit<AudioStatus, "elapsed" | "listened">;
export interface PlayerState {
  readonly queue: PlayQueue<QueueItem>;
  readonly current: MusicTrack | undefined;
  readonly audio: PlayerAudio;
  /** Playing, or about to once the file has arrived. */
  readonly active: boolean;
  /** Something has been played since the page was opened (not just remembered). */
  readonly started: boolean;
  readonly volume: number;
  readonly muted: boolean;
  readonly lyrics: Lyrics | undefined;
  readonly lyricsError: string;
  readonly sleep: SleepTimer;
  /** Whether pictures kept outside the pod may be fetched; unknown until Music has said. */
  readonly preferences: MusicPreferences | undefined;
}
export interface PlayOptions {
  shuffle?: boolean;
  /** The song in the list to begin with; the rest of the list follows it. */
  from?: number;
}
export interface PlayerActions {
  playTracks(tracks: readonly MusicTrack[], options?: PlayOptions): void;
  enqueue(tracks: MusicTrack | readonly MusicTrack[], next: boolean): void;
  dispatch(action: QueueAction<QueueItem>): void;
  toggle(): void;
  next(): void;
  previous(): void;
  /** Go straight to a song that is already in the queue. */
  jump(id: string): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setSleep(sleep: SleepTimer): void;
  clear(): void;
  /** Put back a remembered queue, paused where it stopped. Only an unused player takes it. */
  restore(saved: SavedQueue, tracks: readonly MusicTrack[]): void;
}
export interface Player extends PlayerActions {
  readonly session: Pick<PodSession, "webId" | "storageUrl" | "fetch">;
  getState(): PlayerState;
  subscribe(listener: () => void): () => void;
  /** Seconds into the song, which changes too often to be part of the state. */
  getElapsed(): number;
  subscribeElapsed(listener: () => void): () => void;
  setArtworkPolicy(preferences: MusicPreferences | undefined): void;
  dispose(): void;
}

const SILENT: PlayerAudio = {
  duration: 0,
  playing: false,
  wantsPlay: false,
  loading: false,
  error: "",
};
export const EMPTY_STATE: PlayerState = {
  queue: createPlayQueue<QueueItem>([]),
  current: undefined,
  audio: SILENT,
  active: false,
  started: false,
  volume: 0.8,
  muted: false,
  lyrics: undefined,
  lyricsError: "",
  sleep: { kind: "off" },
  preferences: undefined,
};
const seed = () => Math.floor(Math.random() * 0x100000000);
const item = (track: MusicTrack): QueueItem => ({ id: crypto.randomUUID(), track });
/** The timer lowers the sound over this long instead of cutting it off. */
const SLEEP_FADE_MS = 8_000;
const REMEMBER_EVERY_MS = 5_000;

export function createPlayer({
  session,
  memory,
  onListen,
}: {
  /** The account's current session: its fetch is replaced when the person signs in again. */
  session: () => PodSession;
  memory?: QueueMemory | undefined;
  /** A play has just been added to the listening history. */
  onListen: () => void;
}): Player {
  const { webId, storageUrl } = session();
  const fetch: typeof globalThis.fetch = (input, init) => session().fetch(input, init);
  const listeners = new Set<() => void>();
  const clocks = new Set<() => void>();
  let state = EMPTY_STATE;
  let elapsed = 0;
  let disposed = false;
  /** The play in progress, recorded at most once however often the audio reports. */
  let occurrence: { iri: string; startTime: Date; track: MusicTrack; saved: boolean } | undefined;
  let loadedUrl: string | undefined;
  /** Set while a remembered or finished song waits for Play. */
  let waiting: { at: number } | undefined;
  let endLyrics: (() => void) | undefined;
  let endMedia: (() => void) | undefined;
  let sleeping: ReturnType<typeof setTimeout> | undefined;
  let rememberedAt = 0;

  const update = (change: Partial<PlayerState>) => {
    if (disposed) return;
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const remember = (now = Date.now()) => {
    rememberedAt = now;
    if (!memory) return;
    const { queue } = state;
    const index = queue.entries.findIndex((entry) => entry.id === queue.currentId);
    if (index < 0) memory.clear();
    else
      memory.save({
        tracks: queue.entries.map((entry) => entry.track.id),
        index,
        elapsed: Math.floor(waiting ? waiting.at : elapsed),
        repeat: queue.repeat,
      });
  };

  const engine: AudioEngine = createAudioEngine(
    fetch,
    storageUrl,
    (status) => {
      const { elapsed: at, listened, ...audio } = status;
      if (at !== elapsed) {
        elapsed = at;
        for (const listener of clocks) listener();
        if (Date.now() - rememberedAt > REMEMBER_EVERY_MS) remember();
      }
      const changed = (Object.keys(audio) as (keyof PlayerAudio)[]).some(
        (key) => audio[key] !== state.audio[key],
      );
      if (changed) {
        const active = audio.playing || (audio.loading && audio.wantsPlay);
        if (active !== state.active) mediaPlaybackState(active);
        const stopped = state.active && !active;
        update({ audio, active });
        if (stopped) remember();
      }
      if (
        occurrence &&
        !occurrence.saved &&
        shouldRecordPlay(listened, status.duration || occurrence.track.durationSeconds)
      ) {
        occurrence.saved = true;
        void recordOwnedPlay(fetch, storageUrl, {
          iri: occurrence.iri,
          trackIri: occurrence.track.id,
          startTime: occurrence.startTime,
        }).then(onListen, () => {
          if (!disposed) toast.error("Couldn't save this listen. Your music keeps playing.");
        });
      }
    },
    () => {
      if (state.sleep.kind === "song") {
        waiting = { at: 0 };
        update({ sleep: { kind: "off" } });
        remember();
      } else apply({ type: "ended" });
    },
  );
  engine.volume(state.volume, state.muted);

  /** Begin the queue's current song as a new listen, even when it is the same song again. */
  function start(at = 0): void {
    const track = state.current;
    waiting = undefined;
    if (!track?.contentUrl) {
      occurrence = undefined;
      loadedUrl = undefined;
      engine.stop();
      return;
    }
    const startTime = new Date();
    occurrence = {
      iri: `${historyShard(musicRoot(storageUrl), startTime)}#owned-${crypto.randomUUID()}`,
      startTime,
      track,
      saved: false,
    };
    if (!state.started) update({ started: true });
    if (loadedUrl === track.contentUrl && !state.audio.error && !at) engine.restart();
    else if (at) void engine.load(track.contentUrl, { at });
    else void engine.load(track.contentUrl);
    loadedUrl = track.contentUrl;
  }
  function show(queue: PlayQueue<QueueItem>): void {
    const current = queue.entries.find((entry) => entry.id === queue.currentId)?.track;
    const changed = current?.id !== state.current?.id;
    update({ queue, current });
    if (changed) {
      readLyrics();
      announce();
    }
  }
  function apply(action: QueueAction<QueueItem>): void {
    const before = state.queue.currentId;
    const queue = reducePlayQueue(state.queue, action);
    show(queue);
    if (["skip", "previous", "ended"].includes(action.type) || queue.currentId !== before) start();
    remember();
  }
  function begin(queue: PlayQueue<QueueItem>): void {
    show(queue);
    start();
    remember();
  }

  function readLyrics(): void {
    endLyrics?.();
    endLyrics = undefined;
    if (state.lyrics || state.lyricsError) update({ lyrics: undefined, lyricsError: "" });
    const url = state.current?.lyricsUrl;
    if (!url) return;
    const controller = new AbortController();
    const { signal } = controller;
    endLyrics = () => controller.abort();
    void createPodScopedFetch(storageUrl, { fetch })(url, { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Lyrics unavailable");
        const lyrics = parseLrc(await response.text());
        if (!signal.aborted) update({ lyrics });
      })
      .catch(() => {
        if (!signal.aborted)
          update({ lyricsError: "Couldn't load lyrics. Try playing this song again." });
      });
  }

  /** The system's media controls and lock screen. */
  function announce(): void {
    endMedia?.();
    endMedia = undefined;
    const track = state.current;
    if (!track) return;
    let live = true;
    const actions = {
      play: () => {
        if (!state.active) player.toggle();
      },
      pause: () => engine.pause(),
      nexttrack: () => player.next(),
      previoustrack: () => player.previous(),
      seekto: (seconds: number) => player.seek(seconds),
    };
    let end = () => {};
    const tell = (artwork?: string) => {
      end();
      end = mediaSession(track, actions, artwork);
    };
    const local = track.imageUrl && podScopedUrl(storageUrl, track.imageUrl, { allowRoot: false });
    const { preferences } = state;
    tell(
      (!local && preferences && artworkUrl(track.imageUrl, preferences)) ||
        coverImage(track.albumId),
    );
    const cover = local ? acquireCoverUrl(fetch, storageUrl, local) : undefined;
    cover?.promise.then(
      (url) => {
        if (live) tell(url);
      },
      () => {},
    );
    endMedia = () => {
      live = false;
      end();
      cover?.release();
    };
  }

  function sleepNow(): void {
    const from = Date.now();
    const lower = () => {
      const left = 1 - (Date.now() - from) / SLEEP_FADE_MS;
      if (left > 0 && state.active) {
        engine.volume(state.volume * left, state.muted);
        sleeping = setTimeout(lower, 200);
        return;
      }
      engine.pause();
      engine.volume(state.volume, state.muted);
      update({ sleep: { kind: "off" } });
    };
    lower();
  }

  const leave = () => remember();
  if (typeof window !== "undefined") window.addEventListener("pagehide", leave);

  const player: Player = {
    session: { webId, storageUrl, fetch },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getElapsed: () => (waiting ? waiting.at : elapsed),
    subscribeElapsed(listener) {
      clocks.add(listener);
      return () => clocks.delete(listener);
    },
    setArtworkPolicy(preferences) {
      if (preferences?.artwork === state.preferences?.artwork) return;
      update({ preferences });
      announce();
    },
    playTracks(tracks, { shuffle = false, from = 0 } = {}) {
      // Songs without a file keep their place in the page but cannot join the queue.
      const start = tracks[from];
      const playable = tracks.filter((track) => track.contentUrl);
      if (!playable.length) return;
      engine.prime();
      const index = start?.contentUrl
        ? tracks.slice(0, from).filter((track) => track.contentUrl).length
        : 0;
      const entries = playable.map(item);
      const first = shuffle ? Math.floor(Math.random() * entries.length) : index;
      let queue: PlayQueue<QueueItem> = {
        ...createPlayQueue(entries),
        currentId: (entries[first] as QueueItem).id,
        repeat: state.queue.repeat,
      };
      if (shuffle) {
        const chosen = entries.splice(first, 1);
        queue = reducePlayQueue(
          { ...queue, entries: [...chosen, ...entries] },
          { type: "shuffle", enabled: true, seed: seed() },
        );
      }
      begin(queue);
    },
    enqueue(tracks, next) {
      const added = [tracks].flat().filter((track) => track.contentUrl);
      if (!added.length) return;
      if (!state.queue.currentId) {
        player.playTracks(added);
        return;
      }
      apply({ type: next ? "play-next" : "add-to-end", entries: added.map(item) });
      const what = added.length === 1 ? "" : `${added.length} songs `;
      toast.success(
        next
          ? `${what ? `${what}playing` : "Playing"} next`
          : `${what ? `${what}added` : "Added"} to queue`,
      );
    },
    dispatch: apply,
    toggle() {
      if (state.active) {
        engine.pause();
        return;
      }
      engine.prime();
      if (!state.current) {
        if (state.queue.entries.length) apply({ type: "skip" });
      } else if (waiting) start(waiting.at);
      else if (state.audio.error) start();
      else void engine.play();
    },
    next: () => apply({ type: "skip" }),
    previous: () => apply({ type: "previous", elapsedSeconds: player.getElapsed() }),
    jump(id) {
      if (!state.queue.entries.some((entry) => entry.id === id)) return;
      if (id === state.queue.currentId) {
        if (!state.active) player.toggle();
        return;
      }
      engine.prime();
      begin({ ...state.queue, currentId: id });
    },
    seek(seconds) {
      if (waiting) {
        waiting = { at: seconds };
        for (const listener of clocks) listener();
      } else engine.seek(seconds);
      remember();
    },
    setVolume(volume) {
      update({ volume, muted: false });
      engine.volume(volume, false);
    },
    setMuted(muted) {
      update({ muted });
      engine.volume(state.volume, muted);
    },
    setSleep(sleep) {
      clearTimeout(sleeping);
      engine.volume(state.volume, state.muted);
      update({ sleep });
      if (sleep.kind === "time")
        sleeping = setTimeout(sleepNow, Math.max(0, sleep.until - Date.now()));
    },
    clear() {
      clearTimeout(sleeping);
      waiting = undefined;
      occurrence = undefined;
      loadedUrl = undefined;
      engine.stop();
      show({ ...createPlayQueue<QueueItem>([]), repeat: state.queue.repeat });
      update({ sleep: { kind: "off" } });
      memory?.clear();
    },
    restore(saved, tracks) {
      if (state.started || state.queue.entries.length) return;
      const known = new Map(tracks.map((track) => [track.id, track]));
      const entries: QueueItem[] = [];
      let currentId: string | null = null;
      for (const [index, id] of saved.tracks.entries()) {
        const track = known.get(id);
        if (!track?.contentUrl) continue;
        const entry = item(track);
        if (index === saved.index) currentId = entry.id;
        entries.push(entry);
      }
      if (!currentId) return;
      waiting = { at: saved.elapsed };
      show({ entries, currentId, repeat: saved.repeat as RepeatMode, unshuffledOrder: null });
      for (const listener of clocks) listener();
    },
    dispose() {
      if (disposed) return;
      // Without a song there is nothing to keep, and `clear` has already forgotten the old one.
      if (state.current) remember();
      window.removeEventListener("pagehide", leave);
      clearTimeout(sleeping);
      endLyrics?.();
      endMedia?.();
      disposed = true;
      occurrence = undefined;
      engine.dispose();
      if (state.active) mediaPlaybackState(false);
      listeners.clear();
      clocks.clear();
    },
  };
  return player;
}
