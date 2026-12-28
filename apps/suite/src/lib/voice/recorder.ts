// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

/** The longest recording. At `VOICE_BITS` it is well inside `MAX_VOICE_BYTES`. */
export const MAX_VOICE_MS = 15 * 60_000;
/** Some browsers ignore the bit rate asked for: the recording also ends before it is too large. */
export const MAX_VOICE_BYTES = 23 * 1024 * 1024;
const VOICE_BITS = 32_000;
/** What browsers record, best first, and the ending each is saved under. */
const FORMATS = [
  ["audio/webm;codecs=opus", "webm"],
  ["audio/webm", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/ogg;codecs=opus", "ogg"],
] as const;

/** What an app calls its recordings, and where the person is told about them. */
export interface RecordingWords {
  app: string;
  /** The path in which moving about loses nothing, such as "/chat"; absent when any move does. */
  within?: string;
  /** Keeps what was recorded when a move inside the suite takes the person away. */
  save?: () => Promise<boolean>;
  /** Another recording of this tab is not finished yet. */
  busy: string;
  /** It is as large as it may be. */
  large: string;
  /** It is as long as it may be. */
  long: string;
  /** Its place on the screen has gone, and what was said is kept. */
  left: string;
  /** Such as "Voice message": the file is named after it and its time. */
  file: string;
}

// The public Chat API keeps its original names, limits and wording.
const CHAT: RecordingWords = {
  app: "Chat",
  within: "/chat",
  busy: "Send or cancel your other voice message first.",
  large: "That is the longest a voice message can be.",
  long: "Voice messages can be up to 15 minutes long.",
  left: "Recording stopped when you left this conversation. What you said is kept.",
  file: "Voice message",
};
export const voiceFileName = (at: Date, ending: string) => recordingFileName(CHAT.file, at, ending);

/**
 * What this browser can record. The phone app declares no microphone permission, and iOS ends
 * an app that asks without one, so it never offers this.
 */
function format() {
  if (
    process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ||
    typeof navigator === "undefined" ||
    typeof navigator.mediaDevices?.getUserMedia !== "function" ||
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  )
    return;
  return FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type));
}
export function canRecordVoice(): boolean {
  return format() !== undefined;
}

/** "Voice message 2026-12-24 20.15.webm", in the person's own time. */
export function recordingFileName(name: string, at: Date, ending: string): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${name} ${day} ${two(at.getHours())}.${two(at.getMinutes())}.${ending}`;
}

function refusal(error: unknown, app: string): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return `${app} can't use your microphone. Allow it for this site in your browser's settings, then try again.`;
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No microphone found. Connect one, then try again.";
  if (name === "NotReadableError" || name === "AbortError")
    return "Another app is using your microphone. Close it there, then try again.";
  return "Couldn't start recording. Try again.";
}

export interface RecorderState {
  phase:
    | "idle"
    /** Waiting for the person to allow the microphone. */
    | "asking"
    | "recording"
    /** Can go on. */
    | "paused"
    /** Can only be sent or cancelled. */
    | "ended"
    /** The browser is finishing the file. */
    | "sending";
  /** Why it paused or ended, when the person did not do it. */
  note?: string;
}
interface Run {
  /** The same type is used when naming the file, even if the browser's capabilities change. */
  format: (typeof FORMATS)[number];
  chunks: Blob[];
  size: number;
  /** Pause events arrive in order, even on a quick resume and pause. */
  pauses: (() => void)[];
  paused?: Promise<void>;
  /** The browser has handed over everything. */
  whole?: boolean;
  started: Date;
  /** Recorded before the current stretch, in ms. */
  before: number;
  /** When the current stretch began. */
  since: number | undefined;
  timer?: ReturnType<typeof setTimeout>;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  sound?: AudioContext;
  meter?: AnalyserNode | undefined;
}
/** The file and its preview use the type selected at the start, without the codec. */
const fileType = (run: Run) => run.format[0].split(";")[0] as string;

/** The one recording in this tab: two of them can't both listen. */
let active: VoiceRecorder | undefined;

export class VoiceRecorder {
  onLeave?: () => void;
  private state: RecorderState = { phase: "idle" };
  private readonly listeners = new Set<() => void>();
  private run: Run | undefined;
  private release: (() => void) | undefined;
  constructor(
    /** Set again by the place that shows this: it may be another one by the time of sending. */
    public recorded: (file: File) => void,
    public problem: (message: string, elsewhere?: boolean) => void,
    readonly room = "",
    readonly words: RecordingWords = CHAT,
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private set(state: RecorderState) {
    this.state = state;
    if (state.phase === "idle") {
      this.release?.();
      this.release = undefined;
      // It is kept while someone moves about in the app, and nowhere else.
    } else {
      const { within, save } = this.words;
      this.release ??= warnBeforeLeaving(undefined, {
        ...(within ? { within } : {}),
        ...(save ? { save } : {}),
      });
    }
    for (const listener of this.listeners) listener();
  }
  /** How much is recorded so far, in ms. */
  elapsed = () => {
    const { run } = this;
    if (!run) return 0;
    return run.before + (run.since === undefined ? 0 : performance.now() - run.since);
  };
  /** How loud it is right now, from 0 to 1. */
  level = () => {
    const meter = this.run?.meter;
    if (!meter || this.state.phase !== "recording") return 0;
    const wave = new Uint8Array(meter.fftSize);
    meter.getByteTimeDomainData(wave);
    const loud = Math.sqrt(
      wave.reduce((sum, at) => sum + ((at - 128) / 128) ** 2, 0) / wave.length,
    );
    return Math.min(1, loud * 4);
  };
  start = async (): Promise<void> => {
    if (this.run) return;
    if (active) {
      if (active.words.app === this.words.app) this.problem(this.words.busy, true);
      else this.problem(`Finish your recording in ${active.words.app} first.`);
      return;
    }
    const selected = format();
    if (!selected) {
      this.problem("This browser can't record audio.");
      return;
    }
    active = this;
    const run: Run = {
      format: selected,
      chunks: [],
      size: 0,
      pauses: [],
      started: new Date(),
      before: 0,
      since: undefined,
    };
    this.run = run;
    this.set({ phase: "asking" });
    document.addEventListener("visibilitychange", this.hidden);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.run !== run) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      run.stream = stream;
      const recorder = new MediaRecorder(stream, {
        mimeType: run.format[0],
        audioBitsPerSecond: VOICE_BITS,
      });
      run.recorder = recorder;
      recorder.addEventListener("dataavailable", ({ data }) => {
        run.chunks.push(data);
        run.size += data.size;
        if (run.size >= MAX_VOICE_BYTES && this.run === run && this.state.phase === "recording")
          this.end(run, this.words.large);
      });
      recorder.addEventListener("pause", () => run.pauses.shift()?.());
      recorder.addEventListener("stop", () => {
        run.whole = true;
        for (const finish of run.pauses.splice(0)) finish();
        if (this.run !== run) return;
        if (this.state.phase === "sending") this.deliver(run);
        // Unplugged, or no longer allowed: what was said until then is kept.
        else if (this.state.phase !== "ended") {
          this.hold(run);
          this.silence(run);
          this.set({ phase: "ended", note: "The microphone stopped." });
        }
      });
      run.started = new Date();
      recorder.start(1000);
      this.listen(run, stream);
      this.go(run);
      // Allowed in a window over this one, or while another tab was in front.
      this.hidden();
    } catch (error) {
      if (this.run !== run) return;
      this.leave();
      this.problem(refusal(error, this.words.app));
    }
  };
  /** The live level is a comfort: recording works without it. */
  private listen(run: Run, stream: MediaStream) {
    try {
      const sound = new AudioContext();
      run.sound = sound;
      const meter = sound.createAnalyser();
      meter.fftSize = 512;
      sound.createMediaStreamSource(stream).connect(meter);
      run.meter = meter;
    } catch {
      // No level is shown.
    }
  }
  private go(run: Run) {
    run.since = performance.now();
    // A delayed callback must not end a later recording or a new stretch after a pause.
    const timer = setTimeout(() => {
      if (this.run === run && run.timer === timer) this.end(run, this.words.long);
    }, MAX_VOICE_MS - run.before);
    run.timer = timer;
    this.set({ phase: "recording" });
  }
  private hold(run: Run) {
    run.before = this.elapsed();
    run.since = undefined;
    clearTimeout(run.timer);
    delete run.timer;
  }
  private readonly hidden = () => {
    if (document.visibilityState === "hidden")
      this.pause(`Paused while ${this.words.app} was out of view. Nothing was recorded then.`);
  };
  pause = (note?: string): void => {
    const { run } = this;
    if (!run?.recorder || this.state.phase !== "recording" || run.recorder.state === "inactive")
      return;
    run.paused = new Promise<void>((resolve) => run.pauses.push(resolve));
    run.recorder.pause();
    this.hold(run);
    this.set({ phase: "paused", ...(note ? { note } : {}) });
  };
  resume = (): void => {
    const { run } = this;
    if (!run?.recorder || this.state.phase !== "paused" || run.recorder.state === "inactive")
      return;
    delete run.paused;
    run.recorder.resume();
    this.go(run);
  };
  private end(run: Run, note: string) {
    if (run.since !== undefined) this.hold(run);
    this.set({ phase: "ended", note });
    if (run.recorder && run.recorder.state !== "inactive") run.recorder.stop();
    this.silence(run);
  }
  /** Listen to the current pause or a finished recording before sending it. */
  soFar = async (): Promise<Blob | undefined> => {
    const { run } = this;
    const { phase } = this.state;
    if (!run?.recorder || (phase !== "paused" && phase !== "ended")) return undefined;
    const { recorder, paused } = run;
    const current = () =>
      this.run === run && run.paused === paused && this.state.phase !== "sending";
    if (phase === "paused") {
      // Wait past any one-second chunks already queued, so that the next chunk
      // really is the one requested here. The user may have resumed meanwhile.
      await paused;
      if (!current()) return undefined;
    }
    if (!run.whole)
      await new Promise<void>((resolve) => {
        const ended = recorder.state === "inactive";
        // A recorder that is stopping will hand over the rest on its own.
        recorder.addEventListener(ended ? "stop" : "dataavailable", () => resolve(), {
          once: true,
        });
        if (!ended) recorder.requestData();
      });
    if (!current() || !run.size) return undefined;
    return new Blob(run.chunks, { type: fileType(run) });
  };
  send = (): void => {
    const { run } = this;
    const { phase } = this.state;
    if (!run?.recorder || (phase !== "recording" && phase !== "paused" && phase !== "ended"))
      return;
    this.hold(run);
    if (run.whole) {
      this.deliver(run);
      return;
    }
    // The last of it comes with the recorder's stop.
    this.set({ phase: "sending" });
    if (run.recorder.state !== "inactive") run.recorder.stop();
  };
  /**
   * Its conversation is no longer on screen. What was said is kept for when the person is back, and
   * the microphone is let go of. One being sent goes on.
   */
  away = (): boolean => {
    const { run } = this;
    const { phase } = this.state;
    if (!run?.recorder) {
      this.cancel();
      return false;
    }
    if (phase === "sending") return false;
    if (phase !== "ended") this.end(run, this.words.left);
    return true;
  };
  cancel = (): void => {
    if (active === this) this.leave();
  };
  private deliver(run: Run) {
    const [, ending] = run.format;
    this.leave();
    if (!run.size) {
      this.problem("Nothing was recorded. Try again.");
      return;
    }
    const file = new File(run.chunks, recordingFileName(this.words.file, run.started, ending), {
      type: fileType(run),
    });
    this.recorded(file);
  }
  /** Stop listening, whatever the outcome. */
  private leave() {
    const run = this.run as Run;
    this.run = undefined;
    active = undefined;
    document.removeEventListener("visibilitychange", this.hidden);
    clearTimeout(run.timer);
    if (run.recorder && run.recorder.state !== "inactive") run.recorder.stop();
    this.silence(run);
    this.set({ phase: "idle" });
  }
  private silence(run: Run) {
    for (const track of run.stream?.getTracks() ?? []) track.stop();
    void run.sound?.close().catch(() => {});
    delete run.stream;
    delete run.sound;
    run.meter = undefined;
  }
}

/** Leaving Chat or its account must never discard a recording made in another app. */
export function dropRecording(): void {
  if (active?.words === CHAT) active.cancel();
}

const noop = () => {};

/** A recorder for one room. A recording started there earlier and not sent yet is still in it. */
export function useVoiceRecorder(
  room: string,
  recorded: (file: File) => void,
  problem: (message: string, elsewhere?: boolean) => void,
  /** The room was left with a recording in it. */
  left: () => void = noop,
) {
  const recorder = useMemo(
    () =>
      active?.words === CHAT && active.room === room ? active : new VoiceRecorder(noop, noop, room),
    [room],
  );
  useLayoutEffect(() => {
    recorder.recorded = recorded;
    recorder.problem = problem;
    recorder.onLeave = left;
  });
  useEffect(() => () => void (recorder.away() && recorder.onLeave?.()), [recorder]);
  const state = useSyncExternalStore(recorder.subscribe, recorder.snapshot, recorder.snapshot);
  return { recorder, state };
}
