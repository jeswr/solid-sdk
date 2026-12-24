// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (the next song ahead of time, dropped connections)

import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { BlobTypeError, mediaBlobUrl } from "@jeswr/suite-ui/blob-url";

export interface AudioStatus {
  elapsed: number;
  duration: number;
  listened: number;
  playing: boolean;
  wantsPlay: boolean;
  loading: boolean;
  /** How much of the file has arrived, from 0 to 1, when its size is known. */
  arrived?: number | undefined;
  /** The connection dropped: the song starts by itself once the pod answers again. */
  reconnecting?: boolean | undefined;
  error: string;
  /** This file can't be played, however often it is tried. */
  broken?: boolean | undefined;
}
/** Where to start a file, and whether to wait for Play. */
export interface LoadOptions {
  at?: number;
  paused?: boolean;
}
export type AudioEngine = ReturnType<typeof createAudioEngine>;
/** No bytes for this long means that the connection is gone, whatever the browser thinks. */
const STALLED_MS = 30_000;
/** Pauses between tries after a dropped connection; while the device is offline it just waits. */
const RETRY_MS = [1_000, 3_000, 8_000, 20_000];
const BUSY = new Set([408, 425, 429, 502, 503, 504]);
class AnswerError extends Error {
  constructor(readonly status: number) {
    super("Audio unavailable");
  }
}
/** Whether another try could end differently: no answer at all, or a pod that is busy. */
const passing = (cause: unknown) =>
  cause instanceof AnswerError
    ? BUSY.has(cause.status)
    : cause instanceof TypeError && !(cause instanceof BlobTypeError);

interface Ahead {
  readonly url: string;
  readonly controller: AbortController;
  readonly arriving: Promise<Blob>;
  file?: Blob;
  onPart?: (part: number) => void;
}

/** One private media element. This cut buffers the complete authenticated blob in memory. */
export function createAudioEngine(
  fetch: typeof globalThis.fetch,
  storage: string,
  update: (status: AudioStatus) => void,
  ended: () => void,
) {
  const audio = document.createElement("audio");
  audio.hidden = true;
  audio.preload = "metadata";
  document.body.append(audio);
  let objectUrl: string | undefined;
  let controller: AbortController | undefined;
  let generation = 0;
  let wanted = false;
  let listened = 0;
  let previous = 0;
  let clock = performance.now();
  let loading = false;
  let error = "";
  let primed = false;
  let startAt = 0;
  let arrived: number | undefined;
  let reconnecting = false;
  let broken = false;
  /** The file that is expected next, fetched while this one plays. */
  let ahead: Ahead | undefined;
  /** A next file that could not be fetched. It is asked for again when its turn comes. */
  let missed: string | undefined;
  const publish = () =>
    update({
      // The element can only move once the file is known; until then this is where it will start.
      elapsed: objectUrl && !startAt ? audio.currentTime : startAt,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      listened,
      playing: Boolean(objectUrl) && !audio.paused,
      wantsPlay: wanted,
      loading,
      arrived,
      reconnecting,
      error,
      broken,
    });
  const sample = () => {
    const now = performance.now();
    if (!audio.paused && !audio.seeking)
      listened += Math.max(0, Math.min(audio.currentTime - previous, (now - clock) / 1000));
    previous = audio.currentTime;
    clock = now;
    publish();
  };
  const play = async () => {
    wanted = true;
    publish();
    if (!objectUrl) return;
    const request = generation;
    try {
      await audio.play();
    } catch {
      if (request !== generation) return;
      error = "Playback couldn't start. Press Play to try again.";
      wanted = false;
      publish();
    }
  };
  const pause = () => {
    wanted = false;
    sample();
    audio.pause();
    publish();
  };
  const listeners: [string, () => void][] = [
    ["timeupdate", sample],
    [
      "loadedmetadata",
      () => {
        if (startAt) {
          const at = startAt;
          startAt = 0;
          audio.currentTime = at;
          previous = at;
        }
        publish();
      },
    ],
    [
      "play",
      () => {
        previous = audio.currentTime;
        clock = performance.now();
        error = "";
        publish();
      },
    ],
    ["pause", publish],
    [
      "seeking",
      () => {
        previous = audio.currentTime;
        clock = performance.now();
      },
    ],
    [
      "seeked",
      () => {
        previous = audio.currentTime;
        clock = performance.now();
        publish();
      },
    ],
    [
      "ended",
      () => {
        sample();
        ended();
      },
    ],
    [
      "error",
      () => {
        error = "This browser couldn't play this audio format. Try another file.";
        broken = true;
        loading = false;
        wanted = false;
        publish();
      },
    ],
  ];
  // The silent clip that `prime` plays is not a song, so its events mean nothing here.
  const heard = listeners.map(
    ([type, handler]) =>
      [
        type,
        () => {
          if (objectUrl) handler();
        },
      ] as const,
  );
  for (const [type, handler] of heard) audio.addEventListener(type, handler);
  async function download(
    url: string,
    signal: AbortSignal,
    progress?: (part: number) => void,
  ): Promise<Blob> {
    const response = await alive(createPodScopedFetch(storage, { fetch })(url, { signal }), signal);
    if (!response.ok) throw new AnswerError(response.status);
    return readBlob(response, signal, progress);
  }
  const dropAhead = () => {
    ahead?.controller.abort();
    ahead = undefined;
    missed = undefined;
  };
  const show = (blob: Blob) => {
    const former = objectUrl;
    objectUrl = mediaBlobUrl(blob);
    // Straight from one song to the next: an element that is emptied in between loses its place on
    // the lock screen, and a phone may put the page to sleep before the next song begins.
    audio.src = objectUrl;
    if (former) URL.revokeObjectURL(former);
  };
  const release = () => {
    controller?.abort();
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  };
  return {
    /**
     * Safari only lets a page start sound during a click or key press, and a file takes longer
     * than that to arrive. Playing a moment of silence at once earns the element its permission.
     */
    prime() {
      if (primed || objectUrl) return;
      primed = true;
      const silence = mediaBlobUrl(silentClip());
      audio.src = silence;
      void Promise.resolve(audio.play())
        .catch(() => {})
        .finally(() => URL.revokeObjectURL(silence));
    },
    async load(url: string, { at = 0, paused = false }: LoadOptions = {}) {
      const request = ++generation;
      listened = 0;
      previous = 0;
      // What was fetched ahead was for this song, or for another that is no longer next.
      const mine = ahead?.url === url ? ahead : undefined;
      if (mine) ahead = undefined;
      else dropAhead();
      const ready = mine?.file;
      if (ready) controller?.abort();
      else release();
      controller = mine?.controller ?? new AbortController();
      const { signal } = controller;
      startAt = at;
      wanted = !paused;
      error = "";
      broken = false;
      reconnecting = false;
      arrived = undefined;
      loading = !ready;
      if (!ready) publish();
      const part = (value: number) => {
        if (request !== generation) return;
        arrived = value;
        reconnecting = false;
        publish();
      };
      for (let attempt = 0; ; attempt++) {
        try {
          if (mine && !attempt) mine.onPart = part;
          const blob =
            ready ?? (await (mine && !attempt ? mine.arriving : download(url, signal, part)));
          if (request !== generation) return;
          show(blob);
          loading = false;
          reconnecting = false;
          publish();
          if (wanted) await play();
          return;
        } catch (cause) {
          if (request !== generation) return;
          const wait = RETRY_MS[attempt];
          if (passing(cause) && (wait !== undefined || navigator.onLine === false)) {
            reconnecting = true;
            arrived = undefined;
            publish();
            await reconnection(wait, signal);
            if (request !== generation) return;
            continue;
          }
          // A file that was fetched ahead took over from a song that still plays.
          if (objectUrl) release();
          loading = false;
          reconnecting = false;
          wanted = false;
          broken =
            cause instanceof BlobTypeError ||
            (cause instanceof AnswerError && [404, 410].includes(cause.status));
          error =
            cause instanceof BlobTypeError
              ? "This isn't an audio file. Try another file."
              : "Couldn't load this file from your pod. Check your connection and retry.";
          publish();
          return;
        }
      }
    },
    /** Fetch the song that comes next, so that it begins without a gap or a connection. */
    prepare(url: string | undefined) {
      // The player asks several times a second.
      if (url === (ahead?.url ?? missed)) return;
      dropAhead();
      if (!url) return;
      const next = new AbortController();
      const mine: Ahead = {
        url,
        controller: next,
        arriving: download(url, next.signal, (part) => mine.onPart?.(part)),
      };
      ahead = mine;
      mine.arriving.then(
        (file) => {
          mine.file = file;
        },
        () => {
          // Tried again when its turn comes, which also says what is wrong.
          if (ahead !== mine) return;
          dropAhead();
          missed = url;
        },
      );
    },
    play,
    pause,
    restart() {
      listened = 0;
      previous = 0;
      audio.currentTime = 0;
      clock = performance.now();
      publish();
      void play();
    },
    seek(seconds: number) {
      audio.currentTime = seconds;
      if (startAt) startAt = seconds;
      previous = seconds;
      clock = performance.now();
      publish();
    },
    volume(value: number, muted: boolean) {
      audio.volume = value;
      audio.muted = muted;
    },
    stop() {
      ++generation;
      dropAhead();
      wanted = false;
      listened = 0;
      startAt = 0;
      release();
      loading = false;
      reconnecting = false;
      arrived = undefined;
      error = "";
      broken = false;
      publish();
    },
    dispose() {
      ++generation;
      dropAhead();
      for (const [type, handler] of heard) audio.removeEventListener(type, handler);
      release();
      audio.remove();
    },
  };
}

/** Wait until it is worth trying again: when the device is back online, or after a while. */
function reconnection(wait: number | undefined, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    if (navigator.onLine !== false) timer = setTimeout(done, wait);
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
  });
}
/** Gives up on an answer that does not come. */
function alive<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TypeError("The pod stopped answering")), STALLED_MS);
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    });
  });
}

/** The whole body; giving up on it also stops whatever is producing it. */
async function readBlob(
  response: Response,
  signal: AbortSignal,
  progress?: (part: number) => void,
): Promise<Blob> {
  if (!response.body) return response.blob();
  const size = Number(response.headers.get("content-length"));
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    let told = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await alive(reader.read(), signal);
      if (done) break;
      chunks.push(value);
      bytes += value.byteLength;
      const part = size > 0 ? Math.min(1, bytes / size) : 0;
      if (part - told < 0.05) continue;
      told = part;
      progress?.(part);
    }
    signal.throwIfAborted();
    return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  }
}

/** A fiftieth of a second of silence as an 8-bit WAV. */
function silentClip(): Blob {
  const samples = 160;
  const bytes = new Uint8Array(44 + samples).fill(128);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  return new Blob([bytes], { type: "audio/wav" });
}

export function mediaSession(
  track: { title: string; artist: string; albumTitle: string },
  actions: {
    play(): void;
    pause(): void;
    nexttrack(): void;
    previoustrack(): void;
    seekto(seconds: number): void;
  },
  artwork?: string,
) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return () => {};
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: track.albumTitle,
    artwork: artwork ? [{ src: artwork }] : [],
  });
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ["play", actions.play],
    ["pause", actions.pause],
    ["nexttrack", actions.nexttrack],
    ["previoustrack", actions.previoustrack],
    [
      "seekto",
      (details) => {
        if (details.seekTime !== undefined) actions.seekto(details.seekTime);
      },
    ],
  ];
  for (const [action, handler] of handlers) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      /* Older browsers implement a subset. */
    }
  }
  return () => {
    for (const [action] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        /* Unsupported action. */
      }
    }
    navigator.mediaSession.metadata = null;
  };
}

export function mediaPlaybackState(playing: boolean) {
  if ("mediaSession" in navigator)
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}

/** Where the song is, for the time and the slider that the system draws itself. */
export function mediaPosition(position: number, duration: number) {
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  if (duration > 0)
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(Math.max(0, position), duration),
      playbackRate: 1,
    });
  else navigator.mediaSession.setPositionState();
}
