// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { BlobTypeError, mediaBlobUrl } from "@jeswr/suite-ui/blob-url";

export interface AudioStatus {
  elapsed: number;
  duration: number;
  listened: number;
  playing: boolean;
  wantsPlay: boolean;
  loading: boolean;
  error: string;
}
/** Where to start a file, and whether to wait for Play. */
export interface LoadOptions {
  at?: number;
  paused?: boolean;
}
export type AudioEngine = ReturnType<typeof createAudioEngine>;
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
  const publish = () =>
    update({
      // The element can only move once the file is known; until then this is where it will start.
      elapsed: objectUrl && !startAt ? audio.currentTime : startAt,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      listened,
      playing: Boolean(objectUrl) && !audio.paused,
      wantsPlay: wanted,
      loading,
      error,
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
      release();
      controller = new AbortController();
      startAt = at;
      wanted = !paused;
      error = "";
      loading = true;
      publish();
      try {
        const { signal } = controller;
        const response = await createPodScopedFetch(storage, { fetch })(url, { signal });
        if (!response.ok) throw new Error("Audio unavailable");
        const blob = await readBlob(response, signal);
        if (request !== generation) return;
        objectUrl = mediaBlobUrl(blob);
        audio.src = objectUrl;
        loading = false;
        publish();
        if (wanted) await play();
      } catch (cause) {
        if (request !== generation) return;
        loading = false;
        wanted = false;
        error =
          cause instanceof BlobTypeError
            ? "This isn't an audio file. Try another file."
            : "Couldn't load this file from your pod. Check your connection and retry.";
        publish();
      }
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
      wanted = false;
      listened = 0;
      startAt = 0;
      release();
      loading = false;
      error = "";
      publish();
    },
    dispose() {
      ++generation;
      for (const [type, handler] of heard) audio.removeEventListener(type, handler);
      release();
      audio.remove();
    },
  };
}

/** The whole body; giving up on it also stops whatever is producing it. */
async function readBlob(response: Response, signal: AbortSignal): Promise<Blob> {
  if (!response.body) return response.blob();
  const reader = response.body.getReader();
  const stop = () => void reader.cancel(signal.reason).catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  try {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    signal.throwIfAborted();
    return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
  } finally {
    signal.removeEventListener("abort", stop);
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
