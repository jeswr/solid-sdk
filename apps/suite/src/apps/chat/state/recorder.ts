// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { MAX_ATTACHMENT_BYTES } from "../lib/model";

/** The longest voice message. At `VOICE_BITS` it is well inside what a room takes. */
export const MAX_VOICE_MS = 15 * 60_000;
/** Some browsers ignore the bit rate asked for: the recording also ends before it is too large. */
export const MAX_VOICE_BYTES = MAX_ATTACHMENT_BYTES - 2 * 1024 * 1024;
const VOICE_BITS = 32_000;
/** What browsers record, best first, and the ending each is saved under. */
const FORMATS = [
  ["audio/webm;codecs=opus", "webm"],
  ["audio/webm", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/ogg;codecs=opus", "ogg"],
] as const;

const format = () => FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type));
/** Without the codec: that is how the file is stored, and what it is played as. */
const fileType = () => (format()?.[0] ?? "").split(";")[0] as string;
/**
 * Whether this browser can record. The phone app declares no microphone permission, and iOS ends
 * an app that asks without one, so it never offers this.
 */
export function canRecordVoice(): boolean {
  return (
    process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined" &&
    format() !== undefined
  );
}

/** "Voice message 2026-12-24 20.15.webm", in the sender's own time. */
export function voiceFileName(at: Date, ending: string): string {
  const two = (value: number) => String(value).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `Voice message ${day} ${two(at.getHours())}.${two(at.getMinutes())}.${ending}`;
}

function refusal(error: unknown): string {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Chat can't use your microphone. Allow it for this site in your browser's settings, then try again.";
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
  chunks: Blob[];
  size: number;
  /** The browser delivers pause events in order, even on a quick resume and pause. */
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
/** The one recording in this tab: two composers can't both listen. */
let active: VoiceRecorder | undefined;

export class VoiceRecorder {
  private state: RecorderState = { phase: "idle" };
  private readonly listeners = new Set<() => void>();
  private run: Run | undefined;
  private release: (() => void) | undefined;
  constructor(
    /** Set again by the composer that shows this: it may be another one by the time of sending. */
    public recorded: (file: File) => void,
    public problem: (message: string, elsewhere?: boolean) => void,
    readonly room = "",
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
      // It is kept while someone moves about in Chat, and nowhere else.
    } else this.release ??= warnBeforeLeaving(undefined, { within: "/chat" });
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
      this.problem("Send or cancel your other voice message first.", true);
      return;
    }
    active = this;
    const run: Run = {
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
        mimeType: format()?.[0] ?? "",
        audioBitsPerSecond: VOICE_BITS,
      });
      run.recorder = recorder;
      recorder.addEventListener("dataavailable", ({ data }) => {
        run.chunks.push(data);
        run.size += data.size;
        if (run.size >= MAX_VOICE_BYTES && this.run === run && this.state.phase === "recording")
          this.end("That is the longest a voice message can be.");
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
      this.problem(refusal(error));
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
    run.timer = setTimeout(
      () => this.end("Voice messages can be up to 15 minutes long."),
      MAX_VOICE_MS - run.before,
    );
    this.set({ phase: "recording" });
  }
  private hold(run: Run) {
    run.before = this.elapsed();
    run.since = undefined;
    clearTimeout(run.timer);
  }
  private readonly hidden = () => {
    if (document.visibilityState === "hidden")
      this.pause("Paused while Chat was out of view. Nothing was recorded then.");
  };
  pause = (note?: string): void => {
    const { run } = this;
    if (!run?.recorder || this.state.phase !== "recording") return;
    run.paused = new Promise<void>((resolve) => run.pauses.push(resolve));
    run.recorder.pause();
    this.hold(run);
    this.set({ phase: "paused", ...(note ? { note } : {}) });
  };
  resume = (): void => {
    if (!this.run || this.state.phase !== "paused") return;
    delete this.run.paused;
    this.run.recorder?.resume();
    this.go(this.run);
  };
  private end(note: string) {
    const { run } = this;
    if (!run) return;
    if (run.since !== undefined) this.hold(run);
    this.set({ phase: "ended", note });
    if (run.recorder && run.recorder.state !== "inactive") run.recorder.stop();
    this.silence(run);
  }
  /**
   * What was said so far, to listen to before it is sent. Nothing while it records, nor once this
   * recording is over.
   */
  soFar = async (): Promise<Blob | undefined> => {
    const { run } = this;
    const { recorder } = run ?? {};
    const { phase } = this.state;
    if (!run || !recorder || (phase !== "paused" && phase !== "ended")) return undefined;
    const { paused } = run;
    if (phase === "paused") {
      // Earlier one-second chunks may still be queued. Only after the pause event can the
      // next dataavailable be the last part we ask the recorder for.
      await paused;
      if (this.run !== run || run.paused !== paused || this.state.phase === "sending")
        return undefined;
    }
    if (!run.whole)
      await new Promise<void>((resolve) => {
        const ended = recorder.state === "inactive";
        // Up to a second of it is still with the browser. One that is ending hands that over itself.
        recorder.addEventListener(ended ? "stop" : "dataavailable", () => resolve(), {
          once: true,
        });
        if (!ended) recorder.requestData();
      });
    if (this.run !== run || run.paused !== paused || !run.size) return undefined;
    return new Blob(run.chunks, { type: fileType() });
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
    if (phase !== "ended")
      this.end("Recording stopped when you left this conversation. What you said is kept.");
    return true;
  };
  cancel = (): void => {
    if (this.run) this.leave();
  };
  private deliver(run: Run) {
    const ending = format()?.[1] ?? "";
    this.leave();
    if (!run.size) {
      this.problem("Nothing was recorded. Try again.");
      return;
    }
    this.recorded(new File(run.chunks, voiceFileName(run.started, ending), { type: fileType() }));
  }
  /** Stop listening, whatever the outcome. */
  private leave() {
    const run = this.run as Run;
    this.run = undefined;
    if (active === this) active = undefined;
    document.removeEventListener("visibilitychange", this.hidden);
    clearTimeout(run.timer);
    if (run.recorder && run.recorder.state !== "inactive") run.recorder.stop();
    this.silence(run);
    this.set({ phase: "idle" });
  }
  private silence(run: Run) {
    for (const track of run.stream?.getTracks() ?? []) track.stop();
    void run.sound?.close().catch(() => {});
    run.meter = undefined;
  }
}

/** Leaving Chat or the account gives up a recording that was not sent. */
export function dropRecording(): void {
  active?.cancel();
}

/** A recorder for one room. A recording started there earlier and not sent yet is still in it. */
export function useVoiceRecorder(
  room: string,
  recorded: (file: File) => void,
  problem: (message: string, elsewhere?: boolean) => void,
  /** The room was left with a recording in it. */
  left: () => void = () => {},
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a recording belongs to its room
  const recorder = useMemo(
    () => (active?.room === room ? active : new VoiceRecorder(recorded, problem, room)),
    [room],
  );
  useLayoutEffect(() => {
    recorder.recorded = recorded;
    recorder.problem = problem;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: only leaving the room is the trigger
  useEffect(() => () => void (recorder.away() && left()), [recorder]);
  const state = useSyncExternalStore(recorder.subscribe, recorder.snapshot, recorder.snapshot);
  return { recorder, state };
}
