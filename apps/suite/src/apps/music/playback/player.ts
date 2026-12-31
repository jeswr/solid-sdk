// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * The one music player: queue, audio, lyrics, sleep timer and listening history. It is a plain
 * object above every app, so songs keep playing while pages come and go; React only watches it.
 */
import { createPodScopedFetch, podScopedUrl } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import type { MediaOriginal } from "@/components/unplayable-media";
import type { PodSession } from "@/lib/session/pod-session";
import {
  type AudioEngine,
  type AudioStatus,
  createAudioEngine,
  mediaPlaybackState,
  mediaPosition,
  mediaSession,
} from "../lib/browser/audio";
import { acquireCoverUrl, pixelCover } from "../lib/browser/object-url";
import { coverImage } from "../lib/cover";
import { downloadStore, keptFirst } from "../lib/data/downloads";
import { type Library, type MusicTrack, musicRoot } from "../lib/data/library";
import { recordOwnedPlay, shouldRecordPlay } from "../lib/data/playback";
import { type Lyrics, parseLrc } from "../lib/lyrics";
import { artworkUrl, historyShard, type MusicPreferences } from "../lib/model";
import {
  createPlayQueue,
  type PlayQueue,
  type QueueAction,
  reducePlayQueue,
  withoutEntries,
} from "../lib/queue";
import { sourceOf } from "../lib/shared/open";
import {
  DEFAULT_VOLUME,
  onSignOutElsewhere,
  type QueueMemory,
  type SavedQueue,
  savedVolume,
  saveVolume,
} from "./memory";
import type { QueueSync } from "./resume";

export interface QueueItem {
  /** One place in the queue: the same song can be queued twice. */
  readonly id: string;
  readonly track: MusicTrack;
}
export type SleepTimer =
  | { readonly kind: "off" }
  | { readonly kind: "time"; readonly until: number; readonly minutes: number }
  | { readonly kind: "song" };
export type PlayerAudio = Omit<AudioStatus, "elapsed" | "listened"> & {
  /** The file for a failed playback attempt, never for a denied or failed storage read. */
  readonly original?: MediaOriginal;
  /** A rejected play() can also mean the browser blocked autoplay. */
  readonly startFailed?: boolean;
};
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
  /** The song in the list to begin with; the rest follows, shuffled if the queue was. */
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
  /** Leave only the current song in the queue. The answer puts the others back around it. */
  keepCurrent(): () => void;
  /** Put back a remembered queue, paused where it stopped. Only an unused player takes it. */
  restore(saved: SavedQueue, tracks: readonly MusicTrack[]): void;
}
export interface Player extends PlayerActions {
  readonly resume: QueueSync | undefined;
  /** Stop playback and forget only this device's copy. */
  signOut(): void;
  readonly session: Pick<PodSession, "webId" | "storageUrl" | "fetch" | "mode">;
  getState(): PlayerState;
  subscribe(listener: () => void): () => void;
  /** Seconds into the song, which changes too often to be part of the state. */
  getElapsed(): number;
  subscribeElapsed(listener: () => void): () => void;
  setArtworkPolicy(preferences: MusicPreferences | undefined): void;
  /** Follow the library: songs it no longer holds leave the queue, the rest get its details. */
  follow(library: Pick<Library, "tracks" | "albums">): void;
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
  volume: DEFAULT_VOLUME,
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
/** The system moves its own clock along; it is told again now and then, and after a jump. */
const TELL_EVERY_S = 5;
/** The next song is fetched once this one is really being listened to, not just skipped through. */
const AHEAD_AFTER_S = 3;
/** Duration is in the library. The player checks the actual byte count before streaming. */
const longRecording = (track: MusicTrack) => (track.durationSeconds ?? 0) >= 10 * 60;

/** What the player uses of a song; its heart is always read from the library. */
const USED = [
  "title",
  "artist",
  "artistId",
  "albumId",
  "albumTitle",
  "durationSeconds",
  "contentUrl",
  "imageUrl",
  "lyricsUrl",
] as const satisfies readonly (keyof MusicTrack)[];
const same = (a: MusicTrack, b: MusicTrack) => USED.every((key) => a[key] === b[key]);

export function createPlayer({
  session,
  resume,
  memory = resume,
  onListen,
}: {
  /** The account's current session: its fetch is replaced when the person signs in again. */
  session: () => PodSession;
  memory?: QueueMemory | undefined;
  resume?: QueueSync;
  /** A play has just been added to the listening history. */
  onListen: () => void;
}): Player {
  const { webId, storageUrl } = session();
  const fetch: typeof globalThis.fetch = (input, init) => session().fetch(input, init);
  const listeners = new Set<() => void>();
  const clocks = new Set<() => void>();
  let state: PlayerState = { ...EMPTY_STATE, volume: savedVolume() };
  let elapsed = 0;
  let disposed = false;
  let installing = false;
  let libraryTracks: readonly MusicTrack[] = [];
  /** The play in progress, recorded at most once however often the audio reports. */
  let occurrence: { iri: string; startTime: Date; track: MusicTrack; saved: boolean } | undefined;
  let loadedUrl: string | undefined;
  /** Set while a remembered or finished song waits for Play. */
  let waiting: { at: number } | undefined;
  let endLyrics: (() => void) | undefined;
  let endMedia: (() => void) | undefined;
  let sleeping: ReturnType<typeof setTimeout> | undefined;
  let starting: ReturnType<typeof setTimeout> | undefined;
  let rememberedAt = 0;
  let toldAt = 0;
  /** Songs that had to be passed over since one last played, so that a queue of them ends. */
  const passed = new Set<string>();
  /** The queue before it was cleared, for as long as that can be undone. */
  let cleared: { queue: PlayQueue<QueueItem> } | undefined;
  /** Whether the queue reached this song by itself, rather than someone asking for it. */
  let moved = false;

  const update = (change: Partial<PlayerState>) => {
    if (disposed) return;
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const remember = (progressOnly = false) => {
    rememberedAt = Date.now();
    if (!memory || installing || disposed || state.current?.shared) return;
    const { queue } = state;
    // A friend's list is not in this person's library. Never copy its addresses to their pod.
    const entries = queue.entries.filter((entry) => !entry.track.shared);
    const index = entries.findIndex((entry) => entry.id === queue.currentId);
    if (index < 0) memory.clear();
    else {
      const places = queue.unshuffledOrder && new Map(entries.map(({ id }, i) => [id, i]));
      memory.save(
        {
          tracks: entries.map((entry) => entry.track.id),
          index,
          elapsed: Math.floor(waiting ? waiting.at : elapsed),
          repeat: queue.repeat,
          order: queue.unshuffledOrder?.flatMap((id) => places?.get(id) ?? []),
        },
        progressOnly,
      );
    }
  };

  const downloads = downloadStore(webId, storageUrl);
  /** Someone else's shared songs are read as their list was opened, everything else as our own. */
  const source = (url: string) => {
    const { mode } = session();
    return sourceOf({ webId, storageUrl, mode, fetch }, url);
  };
  const fetchSong: typeof fetch = (input, init) => source(String(input)).fetch(input, init);
  const readSong = keptFirst(downloads, fetchSong, storageUrl);
  function originalOf(track: MusicTrack, url: string): MediaOriginal {
    const extension = /\.[a-z0-9]{2,5}$/i.exec(new URL(url).pathname)?.[0] ?? "";
    return {
      name: track.title.toLowerCase().endsWith(extension.toLowerCase())
        ? track.title
        : track.title + extension,
      active: () =>
        !disposed &&
        state.current?.contentUrl === url &&
        session().webId === webId &&
        session().storageUrl === storageUrl &&
        session().active?.() !== false,
      read: (signal) =>
        createPodScopedFetch(source(url).storageUrl, { fetch: readSong })(url, {
          signal,
          cache: "no-store",
        }),
    };
  }
  const engine: AudioEngine = createAudioEngine(
    readSong,
    (url) => source(url).storageUrl,
    (status) => {
      const { elapsed: at, listened, ...audio } = status;
      if (at !== elapsed) {
        elapsed = at;
        for (const listener of clocks) listener();
        if (Date.now() - rememberedAt > REMEMBER_EVERY_MS) remember(true);
      }
      if (
        audio.duration !== state.audio.duration ||
        audio.playing !== state.audio.playing ||
        at < toldAt ||
        at >= toldAt + TELL_EVERY_S
      ) {
        toldAt = at;
        mediaPosition(at, audio.duration);
      }
      const changed = (Object.keys(audio) as (keyof typeof audio)[]).some(
        (key) => audio[key] !== state.audio[key],
      );
      if (changed) {
        const active = audio.playing || (audio.loading && audio.wantsPlay);
        if (active !== state.active) mediaPlaybackState(active);
        const stopped = state.active && !active;
        const track = state.current;
        // play() can stay pending after the read finished, even with no
        // media error. Never count time spent fetching, reconnecting or paused.
        clearTimeout(starting);
        if (
          track?.contentUrl &&
          audio.wantsPlay &&
          !audio.playing &&
          !audio.loading &&
          !audio.reconnecting &&
          !audio.error
        ) {
          const url = track.contentUrl;
          const entry = state.queue.currentId;
          starting = setTimeout(() => {
            if (disposed || state.queue.currentId !== entry || state.current?.contentUrl !== url)
              return;
            const position = elapsed;
            engine.stop();
            loadedUrl = undefined;
            waiting = { at: position };
            update({
              active: false,
              audio: {
                ...SILENT,
                error: "This browser can't play this song.",
                original: originalOf(track, url),
              },
            });
          }, 15_000);
        }
        // The engine also marks a missing file as broken. Only its playback
        // and format errors are about a file that was actually read.
        const startFailed = audio.error.includes("couldn't start");
        const playbackError = audio.error.includes("audio format") || startFailed;
        const display =
          playbackError && track?.contentUrl
            ? { ...audio, startFailed, original: originalOf(track, track.contentUrl) }
            : audio;
        update({ audio: display, active });
        if (stopped) remember();
        if (audio.playing) passed.clear();
        else if (audio.broken && moved && passOver()) return;
      }
      if (
        audio.playing &&
        (at >= AHEAD_AFTER_S || (audio.duration > 0 && audio.duration <= AHEAD_AFTER_S))
      )
        prepareNext();
      if (
        occurrence &&
        !occurrence.saved &&
        // The history is about the person's own library.
        !occurrence.track.shared &&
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
        rest();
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
    else if (longRecording(track)) void engine.load(track.contentUrl, { long: true, at });
    else if (at) void engine.load(track.contentUrl, { at });
    else void engine.load(track.contentUrl);
    loadedUrl = track.contentUrl;
  }
  /** The song that follows this one, unless the music stops here or begins this song again. */
  let follows: { queue: PlayerState["queue"]; track: MusicTrack | undefined } | undefined;
  function following(): MusicTrack | undefined {
    const { queue, sleep } = state;
    if (sleep.kind === "song") return undefined;
    // Asked several times a second, while a queue can hold thousands of songs.
    if (follows?.queue !== queue) {
      const { currentId } = reducePlayQueue(queue, { type: "ended" });
      const next = queue.entries.find((entry) => entry.id === currentId);
      follows = { queue, track: currentId === queue.currentId ? undefined : next?.track };
    }
    return follows.track;
  }
  function prepareNext() {
    const next = following();
    // A repeat reuses the same file and element.
    if (!next || next.contentUrl === state.current?.contentUrl) engine.prepare(undefined);
    else if (longRecording(next)) engine.prepare(next.contentUrl, true);
    else engine.prepare(next.contentUrl);
  }
  /** Go on after a song that can't be played, instead of leaving someone in silence. */
  function passOver(): boolean {
    const { currentId, entries } = state.queue;
    const current = entries.find((entry) => entry.id === currentId);
    if (!current) return false;
    passed.add(current.id);
    const next = reducePlayQueue(state.queue, { type: "skip" });
    if (!next.currentId || passed.has(next.currentId)) return false;
    toast.error(`“${current.track.title}” can’t be played, so it was skipped.`);
    show(next);
    start();
    remember();
    return true;
  }
  /** The current song has finished: it stays, and Play begins it again. */
  function rest(): void {
    waiting = { at: 0 };
    for (const listener of clocks) listener();
  }
  function show(queue: PlayQueue<QueueItem>): void {
    const former = state.current;
    const sameSong = queue.currentId && queue.currentId === state.queue.currentId;
    const current = queue.entries.find((entry) => entry.id === queue.currentId)?.track;
    update({ queue, current });
    // A timer may already be about to start the old next song. Don't wait for a timeupdate.
    if (sameSong && state.audio.playing) prepareNext();
    if (current?.id !== former?.id || current?.lyricsUrl !== former?.lyricsUrl) readLyrics();
    if (current !== former) announce();
  }
  function apply(action: QueueAction<QueueItem>): void {
    if (action.type === "shuffle") action = { ...action, apart: ({ track }) => track.artistId };
    if (action.type === "remove") {
      if (state.queue.entries.some((entry) => entry.id === action.id))
        leaveOut(withoutEntries(state.queue, new Set([action.id])));
      return;
    }
    const moves = ["skip", "previous", "ended"].includes(action.type);
    const queue = reducePlayQueue(state.queue, action);
    if (moves && !queue.currentId) {
      // Nothing follows. The last song stays, so the player and its queue can still be used.
      if (action.type === "ended") rest();
    } else {
      show(queue);
      if (moves) {
        moved = action.type !== "previous";
        start();
      }
    }
    remember();
  }
  /** Go on with a shorter queue. Only music that was playing carries on by itself. */
  function leaveOut(queue: PlayQueue<QueueItem>): void {
    const { queue: before, active } = state;
    const place = (id: string | null) => before.entries.findIndex((entry) => entry.id === id);
    const goesOn =
      active && (before.repeat === "all" || place(queue.currentId) > place(before.currentId));
    show(queue);
    if (queue.currentId !== before.currentId) {
      if (goesOn) start();
      else {
        occurrence = undefined;
        loadedUrl = undefined;
        engine.stop();
        if (queue.currentId) rest();
        else waiting = undefined;
      }
    }
    remember();
  }
  function begin(queue: PlayQueue<QueueItem>): void {
    moved = false;
    passed.clear();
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
    const from = source(url);
    void createPodScopedFetch(from.storageUrl, { fetch: from.fetch })(url, { signal })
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
    const from = source(track.imageUrl ?? storageUrl);
    const local =
      track.imageUrl && podScopedUrl(from.storageUrl, track.imageUrl, { allowRoot: false });
    const { preferences } = state;
    tell(
      (!local && preferences && artworkUrl(track.imageUrl, preferences)) ||
        coverImage(track.albumId),
    );
    // Lock screens want a picture made of pixels, which a drawn cover is not.
    let pixels: string | undefined;
    if (!local && !(preferences && artworkUrl(track.imageUrl, preferences)))
      void pixelCover(coverImage(track.albumId)).then(
        (url) => {
          if (!live) return URL.revokeObjectURL(url);
          pixels = url;
          tell(url);
        },
        () => {},
      );
    const cover = local ? acquireCoverUrl(from.fetch, from.storageUrl, local) : undefined;
    cover?.promise.then(
      (url) => {
        if (live) tell(url);
      },
      () => {},
    );
    endMedia = () => {
      live = false;
      end();
      if (pixels) URL.revokeObjectURL(pixels);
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

  function install(saved: SavedQueue | null, tracks: readonly MusicTrack[], chosen: boolean) {
    if (state.started && !chosen) return "busy" as const;
    const known = new Map(tracks.map((track) => [track.id, track]));
    const entries: QueueItem[] = [];
    const places = new Map<number, string>();
    let currentId: string | null = null;
    for (const [index, id] of saved?.tracks.entries() ?? []) {
      const track = known.get(id);
      if (!track?.contentUrl || track.shared) continue;
      const entry = item(track);
      if (index === saved?.index) currentId = entry.id;
      places.set(index, entry.id);
      entries.push(entry);
    }
    if (saved && !currentId) return "missing" as const;
    // Pausing or stopping an old song emits a final time update. That is not a new choice.
    installing = true;
    try {
      if (state.current) {
        clearTimeout(sleeping);
        occurrence = undefined;
        loadedUrl = undefined;
        cleared = undefined;
        engine.stop();
        update({ started: false, active: false, audio: SILENT, sleep: { kind: "off" } });
      }
      const duration = entries.find((entry) => entry.id === currentId)?.track.durationSeconds;
      waiting = saved
        ? { at: duration && saved.elapsed >= duration ? 0 : saved.elapsed }
        : undefined;
      const order = saved?.order?.flatMap((place) => places.get(place) ?? []);
      show({ entries, currentId, repeat: saved?.repeat ?? "off", unshuffledOrder: order ?? null });
      for (const listener of clocks) listener();
    } finally {
      installing = false;
    }
    return "ready" as const;
  }
  const leave = () => {
    // Before a song is back in the queue there is nothing newer than what is remembered.
    if (state.current && state.started) remember();
  };
  const hide = () => {
    if (document.visibilityState === "hidden") leave();
  };
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", hide);
  const endSignOut = onSignOutElsewhere({ webId, storageUrl }, () => player.signOut());

  const player: Player = {
    resume,
    signOut() {
      resume?.signOut();
      player.clear();
    },
    session: { webId, storageUrl, fetch, mode: session().mode },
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
    playTracks(tracks, { shuffle = false, from } = {}) {
      // Songs without a file keep their place in the page but cannot join the queue.
      const playable = tracks.filter((track) => track.contentUrl);
      if (!playable.length) return;
      engine.prime();
      const chosen = from !== undefined && tracks[from]?.contentUrl ? from : 0;
      const index = tracks.slice(0, chosen).filter((track) => track.contentUrl).length;
      const entries = playable.map(item);
      const first = shuffle ? Math.floor(Math.random() * entries.length) : index;
      const queue: PlayQueue<QueueItem> = {
        ...createPlayQueue(entries),
        currentId: (entries[first] as QueueItem).id,
        repeat: state.queue.repeat,
      };
      begin(
        // Someone listening to shuffled music who picks a song wants the rest shuffled too.
        shuffle || (from !== undefined && state.queue.unshuffledOrder !== null)
          ? reducePlayQueue(queue, {
              type: "shuffle",
              enabled: true,
              seed: seed(),
              apart: ({ track }) => track.artistId,
            })
          : queue,
      );
    },
    enqueue(tracks, next) {
      const added = [tracks].flat().filter((track) => track.contentUrl);
      if (!added.length) return;
      if (!state.current) {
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
      if (waiting) start(waiting.at);
      // A song that could not be read is tried again from where it was to begin.
      else if (state.audio.error) start(elapsed);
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
      saveVolume(volume);
    },
    setMuted(muted) {
      // Turned all the way down, there is nothing to hear without this.
      if (!muted && state.volume === 0) return player.setVolume(DEFAULT_VOLUME);
      update({ muted });
      engine.volume(state.volume, muted);
    },
    setSleep(sleep) {
      clearTimeout(sleeping);
      engine.volume(state.volume, state.muted);
      update({ sleep });
      if (state.audio.playing) prepareNext();
      if (sleep.kind === "time")
        sleeping = setTimeout(sleepNow, Math.max(0, sleep.until - Date.now()));
    },
    clear() {
      clearTimeout(sleeping);
      waiting = undefined;
      occurrence = undefined;
      loadedUrl = undefined;
      cleared = undefined;
      // stop() publishes the previous song at zero. Only the cleared queue should be saved.
      installing = true;
      try {
        engine.stop();
      } finally {
        installing = false;
      }
      show({ ...createPlayQueue<QueueItem>([]), repeat: state.queue.repeat });
      update({ started: false, active: false, audio: SILENT, sleep: { kind: "off" } });
      memory?.clear();
    },
    keepCurrent() {
      const { queue } = state;
      const others = queue.entries.filter((entry) => entry.id !== queue.currentId);
      show(withoutEntries(queue, new Set(others.map((entry) => entry.id))));
      remember();
      const before = { queue };
      cleared = before;
      return () => {
        if (cleared === before) cleared = undefined;
        const { queue } = before;
        const { queue: now } = state;
        const known = new Set(queue.entries.map((entry) => entry.id));
        // Another list has been played since, which is not to be mixed with this one.
        if (!now.currentId || !now.entries.some((entry) => known.has(entry.id))) return;
        const added = now.entries.filter((entry) => !known.has(entry.id));
        show({
          ...now,
          entries: [...queue.entries, ...added],
          unshuffledOrder: queue.unshuffledOrder && [
            ...queue.unshuffledOrder,
            ...added.map((entry) => entry.id),
          ],
        });
        remember();
      };
    },
    restore(saved, tracks) {
      if (state.started || state.queue.entries.length) return;
      install(saved, tracks, false);
    },
    follow({ tracks, albums }) {
      libraryTracks = tracks;
      resume?.connect((queue, chosen) => install(queue, libraryTracks, chosen));
      if (resume?.getSnapshot().status === "missing") resume.refresh();
      const { entries } = state.queue;
      if (!entries.length) return;
      const known = new Map(tracks.map((track) => [track.id, track]));
      // A song on several albums was queued from one of them, which it keeps while it is on it.
      const place = (track: MusicTrack) => `${track.albumId} ${track.id}`;
      const placed = new Map(
        albums.flatMap((album) =>
          (album.tracks as MusicTrack[]).map((track) => [place(track), track] as const),
        ),
      );
      const compare = (entries: readonly QueueItem[]) => {
        const gone = new Set<string>();
        let changed = false;
        const next = entries.map((entry) => {
          // It never was in the library, so the library can't say that it is gone.
          if (entry.track.shared) return entry;
          const fresh = known.has(entry.track.id)
            ? (placed.get(place(entry.track)) ?? known.get(entry.track.id))
            : undefined;
          if (!fresh?.contentUrl) gone.add(entry.id);
          else if (!same(fresh, entry.track)) {
            changed = true;
            return { ...entry, track: fresh };
          }
          return entry;
        });
        return { gone, changed, next };
      };
      if (cleared) {
        const { gone, next } = compare(cleared.queue.entries);
        cleared.queue = withoutEntries({ ...cleared.queue, entries: next }, gone);
      }
      const { gone, changed, next } = compare(entries);
      if (changed) show({ ...state.queue, entries: next });
      if (gone.size) leaveOut(withoutEntries(state.queue, gone));
    },
    dispose() {
      if (disposed) return;
      // Without a song there is nothing to keep, and `clear` has already forgotten the old one.
      leave();
      resume?.dispose();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hide);
      endSignOut();
      clearTimeout(sleeping);
      clearTimeout(starting);
      endLyrics?.();
      endMedia?.();
      disposed = true;
      occurrence = undefined;
      engine.dispose();
      downloads.close();
      if (state.active) mediaPlaybackState(false);
      mediaPosition(0, 0);
      listeners.clear();
      clocks.clear();
    },
  };
  return player;
}
