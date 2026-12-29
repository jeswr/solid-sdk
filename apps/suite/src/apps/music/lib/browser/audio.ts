// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (the next song ahead of time and without a gap, dropped connections,
// long recordings)

import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { BlobTypeError, mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  canStream,
  isWebKitPlayer,
  openVideo,
  VIDEO_START_MS,
  type VideoStream,
} from "@/apps/photos/lib/browser/video-stream";
import { alive, RecordingTooLarge, readBlob } from "../whole-file";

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
  /** Perhaps an hour of sound: played while it arrives, where that is possible. */
  long?: boolean;
}
export type AudioEngine = ReturnType<typeof createAudioEngine>;
/** Pauses between tries after a dropped connection; while the device is offline it just waits. */
const RETRY_MS = [1_000, 3_000, 8_000, 20_000];
const UNREACHABLE = "Couldn't load this file from your pod. Check your connection and retry.";
const DENIED = "You don’t have access to this recording.";
const SIGN_IN = "Sign in again to play this recording.";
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

/** A whole file, or a long recording that is read part by part while it plays. */
type Sound = Blob | VideoStream;
const isStream = (sound: Sound): sound is VideoStream => !(sound instanceof Blob);
/** What is smaller than this arrives soon enough whole, and then needs no connection. */
export const LONG_BYTES = 16 * 2 ** 20;
interface Ahead {
  readonly url: string;
  readonly controller: AbortController;
  readonly arriving: Promise<Sound>;
  file?: Sound;
  onPart?: (part: number) => void;
  /** Its address in the second element, where it waits for the end of the song before. */
  cued?: string;
  /** When it was started, just before that end, so that no silence comes between them. */
  begun?: number | undefined;
}
/**
 * Whether the next song may wait in a second element. Safari lets an element play only once it was
 * started by a tap, and may stop a page's sound on the lock screen when another one takes over, so
 * there, and in browsers this was not tried in, one element plays everything with a short pause.
 */
const gapless = () => navigator.vendor === "Google Inc.";
/** From this state on, an element has the beginning of its sound ready. */
const HAVE_CURRENT_DATA = 2;
/** How long before a song ends the next is made ready to start, in seconds. */
const WATCH_S = 1;
/** An element takes this long from being asked to being heard, until it has been measured. */
const LEAD_MS = 15;
const MAX_LEAD_MS = 150;
/** A long recording that has played on for this long has got over what stopped it before. */
const RECOVERED_S = 5;

/**
 * One private media element, and a second one for the song that comes next. Songs are held in memory
 * whole; long recordings are streamed where the browser can.
 */
export function createAudioEngine(
  fetch: typeof globalThis.fetch,
  /** The folder that a file must be in: the person's pod, or the shared list that it is from. */
  storage: string | ((url: string) => string),
  update: (status: AudioStatus) => void,
  ended: () => void,
) {
  const element = () => {
    const made = document.createElement("audio");
    made.hidden = true;
    made.preload = "metadata";
    // The clip that `prime` plays is no song, and the next song's element isn't the player yet.
    for (const [type, handler] of listeners)
      made.addEventListener(type, () => {
        if (made === audio && objectUrl) handler();
      });
    return made;
  };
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
  /** What plays now, when it is a long recording that is still being read. */
  let stream: VideoStream | undefined;
  let current: string | undefined;
  /** How often this recording broke off, and where it was then taken up again. */
  let breaks = 0;
  let resumedAt = 0;
  let lead = LEAD_MS;
  let starting: ReturnType<typeof setTimeout> | undefined;
  let cancelStart: (() => void) | undefined;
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
  const sample = (pausing = false) => {
    const now = performance.now();
    if (!audio.paused && !audio.seeking) {
      // Keep the listening clock at microsecond precision. Subtracting fractional positions
      // after a handover can otherwise leave a full second just shy of the history threshold.
      const heard = Math.max(0, Math.min(audio.currentTime - previous, (now - clock) / 1000));
      listened = Math.round((listened + heard) * 1e6) / 1e6;
    }
    previous = audio.currentTime;
    clock = now;
    if (breaks && audio.currentTime > resumedAt + RECOVERED_S) breaks = 0;
    if (!pausing) watchEnd();
    publish();
  };
  /** The next song starts by itself as this one ends, and `load` then finds it playing. */
  const watchEnd = () => {
    clearTimeout(starting);
    const left = audio.duration - audio.currentTime;
    if (
      !ahead?.cued ||
      ahead.begun !== undefined ||
      loading ||
      audio.paused ||
      audio.seeking ||
      audio.ended ||
      !(left < WATCH_S)
    )
      return;
    const wait = left * 1000 - lead;
    if (wait > 2) {
      starting = setTimeout(watchEnd, wait);
      return;
    }
    const mine = ahead;
    mine.begun = performance.now();
    // Refused, it is started again in the usual way when its turn comes.
    spare?.play().catch(() => {
      mine.begun = undefined;
    });
  };
  /** The song before did not end after all: someone paused it, or moved in it. */
  const holdBack = () => {
    clearTimeout(starting);
    if (!spare || ahead?.begun === undefined) return;
    ahead.begun = undefined;
    spare.pause();
    spare.currentTime = 0;
  };
  const play = async () => {
    cancelStart?.();
    wanted = true;
    publish();
    if (!objectUrl) return;
    const request = generation;
    try {
      const pending = audio.play();
      if (!stream || !current || audio.readyState >= HAVE_CURRENT_DATA) {
        await pending;
        return;
      }
      // WebKit can stop after its initial two-byte probe without firing an
      // error or settling play(). A paused or replaced song must stay stopped.
      const opening = stream;
      const url = current;
      const stalled = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), isWebKitPlayer() ? VIDEO_START_MS : 45_000);
        cancelStart = () => {
          clearTimeout(timer);
          resolve(false);
        };
      });
      const cancel = cancelStart;
      try {
        if ((await Promise.race([pending, stalled])) && request === generation && wanted) {
          await takeUp(url, opening, true);
        }
      } finally {
        cancel?.();
        if (cancelStart === cancel) cancelStart = undefined;
      }
    } catch {
      if (request !== generation || !wanted) return;
      error = "Playback couldn't start. Press Play to try again.";
      wanted = false;
      publish();
    }
  };
  const pause = () => {
    cancelStart?.();
    wanted = false;
    holdBack();
    sample(true);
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
    [
      "pause",
      () => {
        // The browser also says this just before the end.
        if (!audio.ended) holdBack();
        publish();
      },
    ],
    [
      "seeking",
      () => {
        holdBack();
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
        // The music stops here, or this song begins again.
        holdBack();
      },
    ],
    [
      "waiting",
      () => {
        if (!stream || audio.ended) return;
        holdBack();
        loading = true;
        publish();
      },
    ],
    [
      "playing",
      () => {
        cancelStart?.();
        if (!stream) return;
        loading = false;
        publish();
      },
    ],
    [
      "error",
      () => {
        if (stream && current) {
          void takeUp(current, stream);
          return;
        }
        error = "This browser couldn't play this audio format. Try another file.";
        broken = true;
        loading = false;
        wanted = false;
        publish();
      },
    ],
  ];
  let audio = element();
  document.body.append(audio);
  /** Where the next song waits. Outside the page, so that the page has one player. */
  let spare: HTMLAudioElement | undefined;
  async function download(
    url: string,
    signal: AbortSignal,
    progress?: (part: number) => void,
    long = false,
  ): Promise<Sound> {
    const scope = typeof storage === "string" ? storage : storage(url);
    const read = createPodScopedFetch(scope, { fetch });
    let response: Response | undefined;
    if (long && canStream()) {
      // A small file or a timed-out probe must not leave a worker listener holding its bytes.
      const probe = new AbortController();
      const until = AbortSignal.any([signal, probe.signal]);
      try {
        const opened = await alive(openVideo(read, url, until, "audio"), until);
        if (opened instanceof Blob) return opened;
        if (opened instanceof Response) response = opened;
        else if (opened && opened.size >= LONG_BYTES) {
          opened.onRefusal(() => {
            if (stream === opened && current) void takeUp(current, opened);
            else if (ahead?.file === opened) uncue(ahead);
          });
          return opened;
        } else probe.abort();
      } catch (cause) {
        probe.abort();
        throw cause;
      }
    }
    if (!response) {
      signal.throwIfAborted();
      const attempt = new AbortController();
      const until = AbortSignal.any([signal, attempt.signal]);
      try {
        response = await alive(read(url, { signal: until }), until);
      } catch (cause) {
        attempt.abort();
        throw cause;
      }
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new AnswerError(response.status);
    }
    return readBlob(response, signal, progress);
  }
  const addressOf = (sound: Sound) => (isStream(sound) ? sound.url : mediaBlobUrl(sound));
  const forget = (address: string | undefined) => {
    if (address?.startsWith("blob:")) URL.revokeObjectURL(address);
  };
  const empty = (element: HTMLAudioElement) => {
    element.pause();
    element.removeAttribute("src");
    element.load();
  };
  /** Takes the next song out of the second element. Its file is still there. */
  const uncue = (mine: Ahead) => {
    clearTimeout(starting);
    if (!spare || !mine.cued) return;
    empty(spare);
    forget(mine.cued);
    delete mine.cued;
    mine.begun = undefined;
  };
  const dropAhead = () => {
    if (ahead) uncue(ahead);
    ahead?.controller.abort();
    ahead = undefined;
    missed = undefined;
  };
  /** The next song waits in the second element, with its beginning already decoded. */
  const cue = (mine: Ahead, sound: Sound) => {
    if (!gapless()) return;
    try {
      mine.cued = addressOf(sound);
    } catch {
      // Not audio, which is said when its turn comes.
      return;
    }
    spare ??= element();
    spare.preload = isStream(sound) ? "metadata" : "auto";
    spare.volume = audio.volume;
    spare.muted = audio.muted;
    spare.src = mine.cued;
  };
  const show = (sound: Sound) => {
    const former = objectUrl;
    objectUrl = addressOf(sound);
    stream = isStream(sound) ? sound : undefined;
    // Straight from one song to the next: an element that is emptied in between loses its place on
    // the lock screen, and a phone may put the page to sleep before the next song begins.
    audio.src = objectUrl;
    forget(former);
  };
  /** The second element becomes the player, whether it plays already or is only ready to. */
  const takeOver = (mine: Ahead, sound: Sound): boolean => {
    if (!spare || !mine.cued || spare.error || spare.readyState < HAVE_CURRENT_DATA) return false;
    clearTimeout(starting);
    const [former, address] = [audio, objectUrl];
    audio = spare;
    spare = former;
    objectUrl = mine.cued;
    stream = isStream(sound) ? sound : undefined;
    if (mine.begun !== undefined && audio.currentTime > 0) {
      // Measured each time, because a busy phone needs longer than a computer.
      const took = performance.now() - mine.begun - audio.currentTime * 1000;
      lead = Math.min(MAX_LEAD_MS, Math.max(0, (lead + took) / 2));
    }
    previous = audio.currentTime;
    clock = performance.now();
    document.body.append(audio);
    empty(former);
    former.remove();
    forget(address);
    return true;
  };
  const release = () => {
    cancelStart?.();
    controller?.abort();
    forget(objectUrl);
    objectUrl = undefined;
    stream = undefined;
    empty(audio);
  };
  /** Goes on with a long recording that broke off: part by part again, or else with the whole file. */
  async function takeUp(url: string, broken: VideoStream, stalled = false): Promise<void> {
    holdBack();
    const request = ++generation;
    const at = audio.currentTime || startAt;
    const refusal = broken.refusal();
    if (refusal) {
      release();
      startAt = at;
      arrived = undefined;
      loading = false;
      reconnecting = false;
      wanted = false;
      error = refusal === "reauth" ? SIGN_IN : DENIED;
      publish();
      return;
    }
    const wait = RETRY_MS[breaks];
    // Without its length the player never understood it, so asking for parts again won't help.
    const lost = !stalled && broken.broken() && audio.duration > 0;
    breaks += 1;
    release();
    controller = new AbortController();
    const { signal } = controller;
    startAt = at;
    previous = at;
    resumedAt = at;
    arrived = undefined;
    if (wait === undefined) {
      loading = false;
      wanted = false;
      error = UNREACHABLE;
      publish();
      return;
    }
    loading = true;
    reconnecting = lost;
    publish();
    if (lost) await reconnection(wait, signal);
    if (request === generation) await open(request, url, signal, lost);
  }
  /** Fetches the sound and plays it, waiting out a connection that is gone. */
  async function open(
    request: number,
    url: string,
    signal: AbortSignal,
    long: boolean,
    mine?: Ahead,
  ): Promise<void> {
    const part = (value: number) => {
      if (request !== generation) return;
      arrived = value;
      reconnecting = false;
      publish();
    };
    const ready = mine?.file;
    for (let attempt = 0; ; attempt++) {
      try {
        if (mine && !attempt) mine.onPart = part;
        const sound =
          ready ?? (await (mine && !attempt ? mine.arriving : download(url, signal, part, long)));
        if (request !== generation) return;
        // This can be a recording fetched ahead whose next part was refused.
        const refusal = isStream(sound) && sound.refusal();
        if (refusal) throw new AnswerError(refusal === "reauth" ? 401 : 403);
        if (!(mine && takeOver(mine, sound))) {
          if (mine) uncue(mine);
          show(sound);
        }
        loading = false;
        reconnecting = false;
        publish();
        if (wanted && audio.paused) await play();
        else if (!wanted && !audio.paused) audio.pause();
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
            : cause instanceof AnswerError && cause.status === 401
              ? SIGN_IN
              : cause instanceof AnswerError && cause.status === 403
                ? DENIED
                : cause instanceof RecordingTooLarge
                  ? cause.message
                  : UNREACHABLE;
        publish();
        return;
      }
    }
  }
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
    async load(url: string, { at = 0, paused = false, long = false }: LoadOptions = {}) {
      cancelStart?.();
      const request = ++generation;
      listened = 0;
      previous = 0;
      breaks = 0;
      current = url;
      // What was fetched ahead was for this song, or for another that is no longer next.
      const mine = ahead?.url === url ? ahead : undefined;
      if (mine) ahead = undefined;
      else dropAhead();
      const ready = mine?.file;
      if (ready) controller?.abort();
      else release();
      // It waits at its beginning, and this is to start elsewhere.
      if (mine && at) uncue(mine);
      controller = mine?.controller ?? new AbortController();
      startAt = at;
      wanted = !paused;
      error = "";
      broken = false;
      reconnecting = false;
      arrived = undefined;
      loading = !ready;
      if (!ready) publish();
      await open(request, url, controller.signal, long, mine);
    },
    /** Fetch the song that comes next, so that it begins without a gap or a connection. */
    prepare(url: string | undefined, long = false) {
      // The player asks several times a second.
      if (url === (ahead?.url ?? missed)) return;
      dropAhead();
      if (!url) return;
      const next = new AbortController();
      const mine: Ahead = {
        url,
        controller: next,
        arriving: download(url, next.signal, (part) => mine.onPart?.(part), long),
      };
      ahead = mine;
      mine.arriving.then(
        (file) => {
          mine.file = file;
          if (ahead === mine) cue(mine, file);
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
      holdBack();
      startAt = 0;
      listened = 0;
      previous = 0;
      audio.currentTime = 0;
      clock = performance.now();
      publish();
      void play();
    },
    seek(seconds: number) {
      holdBack();
      audio.currentTime = seconds;
      if (!objectUrl || startAt) startAt = seconds;
      previous = seconds;
      clock = performance.now();
      publish();
    },
    volume(value: number, muted: boolean) {
      for (const element of [audio, spare]) {
        if (!element) continue;
        element.volume = value;
        element.muted = muted;
      }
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
      // Nothing is told any more: what still happens to the element is not about a song.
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
