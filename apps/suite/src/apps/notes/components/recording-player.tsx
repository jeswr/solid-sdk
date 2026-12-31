// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Download, LoaderCircle, Pause, Play } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  clock,
  readLabel,
  readRecording,
  recordingExtension,
  recordingLabel,
  spokenLength,
} from "../lib/recordings";
import { downloadBlob, useSavingAccount } from "../lib/ui/download";

let playing: HTMLAudioElement | undefined;
/** A delayed response must not talk over a later Play or into the microphone. */
let cancelPending: (() => void) | undefined;

export function pausePlaying() {
  cancelPending?.();
  cancelPending = undefined;
  playing?.pause();
  playing = undefined;
}

type PlayerProps = {
  src: string;
  label: string;
  children?: ReactNode;
} & ({ fetchImpl: typeof fetch; preview?: never } | { preview: File; fetchImpl?: never });

/** A new source, even one dropped in the same place, gets its own playhead and download. */
export function RecordingPlayer(props: PlayerProps) {
  return <Track key={props.src} {...props} />;
}

type Read = "idle" | "loading" | "ready" | "failed" | "forbidden" | "gone" | "not-sound" | "broken";

/** Only the account reads the file. The sound element receives a temporary local URL. */
function Track({ src, label, fetchImpl, preview, children }: PlayerProps) {
  const session = useSavingAccount();
  const { name, seconds } = readLabel(label);
  const [read, setRead] = useState<Read>(preview ? "loading" : "idle");
  const [at, setAt] = useState(0);
  const [duration, setDuration] = useState<number>();
  const [on, setOn] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [speed, setSpeed] = useState(1);
  const audio = useRef<HTMLAudioElement | null>(null);
  const file = useRef<Blob | null>(null);
  const cancel = useCallback(() => setRead("idle"), []);
  const rate = useRef(1);
  const total = duration ?? seconds;
  const play = useCallback((node: HTMLAudioElement) => {
    playing = node;
    node.playbackRate = rate.current;
    setBlocked(false);
    void node.play().catch((error) => {
      if (node !== audio.current || error?.name === "AbortError") return;
      setOn(false);
      if (error?.name === "NotSupportedError") setRead("broken");
      else setBlocked(true);
    });
  }, []);
  const wanted = read === "loading" || read === "ready" || read === "broken";
  useEffect(() => {
    if (!wanted) return;
    const abort = new AbortController();
    const node = new window.Audio();
    audio.current = node;
    let url: string | undefined;
    const load = async () => {
      const sound = fetchImpl ? await readRecording(src, fetchImpl, abort.signal) : preview;
      if (abort.signal.aborted || session?.active?.() === false) return;
      if (typeof sound === "string") return setRead(sound);
      file.current = sound;
      url = mediaBlobUrl(sound);
      // A WebM made in the browser may have no duration. Use the recorded length until
      // playback tells us more, without seeking past the end or delaying the first Play.
      node.ondurationchange = node.onloadedmetadata = () => {
        if (Number.isFinite(node.duration) && node.duration > 0) setDuration(node.duration);
      };
      node.ontimeupdate = () => setAt(node.currentTime);
      node.onplay = () => setOn(true);
      node.onpause = () => setOn(false);
      node.onended = () => {
        if (node.currentTime > 0) setDuration(node.currentTime);
        node.currentTime = 0;
        setAt(0);
        setOn(false);
      };
      node.onerror = () => setRead("broken");
      node.src = url;
      setRead("ready");
      if (cancelPending === cancel) {
        cancelPending = undefined;
        play(node);
      }
    };
    void load().catch((error) => {
      if (!abort.signal.aborted && session?.active?.() !== false)
        setRead(error?.status === 403 ? "forbidden" : "failed");
    });
    return () => {
      abort.abort();
      if (cancelPending === cancel) cancelPending = undefined;
      if (playing === node) playing = undefined;
      audio.current = null;
      file.current = null;
      node.onplay = node.onpause = node.ontimeupdate = node.onended = null;
      node.onloadedmetadata = node.ondurationchange = node.onerror = null;
      if (url) {
        node.pause();
        node.removeAttribute("src");
        URL.revokeObjectURL(url);
      }
    };
  }, [wanted, src, fetchImpl, preview, play, cancel, session]);

  const toggle = () => {
    if (on) return audio.current?.pause();
    if (session?.active?.() === false) return;
    if (read === "loading") return cancel();
    pausePlaying();
    if (audio.current && read === "ready") play(audio.current);
    else {
      cancelPending = cancel;
      setRead("loading");
    }
  };
  const seek = (time: number) => {
    if (!audio.current || !total) return;
    const position = Math.min(total, Math.max(0, time));
    audio.current.currentTime = position;
    setAt(position);
  };
  const loading = read === "loading";
  const problem =
    read === "broken"
      ? "This browser can't play this recording. Save the file to play it somewhere else."
      : read === "gone"
        ? "This recording is no longer available."
        : read === "not-sound"
          ? "This file isn't a recording."
          : undefined;
  return (
    <fieldset className="notes-voice-note" aria-label={name}>
      {problem ? (
        <>
          <span className="notes-voice-track">
            <span className="notes-voice-title">{recordingLabel(name, seconds)}</span>
            <span role="status" className="notes-voice-problem">
              {problem}
            </span>
          </span>
          {read === "broken" && (
            <IconButton
              label={`Save the file of ${name}`}
              variant="ghost"
              onClick={() => {
                if (!file.current) return;
                const ending = recordingExtension(file.current.type);
                downloadBlob(ending ? `${name}.${ending}` : name, file.current, session);
              }}
            >
              <Download size={18} aria-hidden="true" />
            </IconButton>
          )}
        </>
      ) : (
        <>
          <IconButton
            className="notes-voice-play"
            label={`${loading ? "Cancel loading" : on ? "Pause" : "Play"} ${name}`}
            variant="ghost"
            onClick={toggle}
          >
            {loading ? (
              <LoaderCircle size={18} className="notes-turning" aria-hidden="true" />
            ) : on ? (
              <Pause size={18} aria-hidden="true" />
            ) : (
              <Play size={18} aria-hidden="true" />
            )}
          </IconButton>
          <span className="notes-voice-track">
            <span className="notes-voice-title">{name}</span>
            <input
              type="range"
              min={0}
              max={total || 1}
              step="any"
              disabled={read !== "ready" || !total}
              value={total ? Math.min(at, total) : 0}
              aria-label={`Position in ${name}`}
              aria-valuetext={
                total ? `${spokenLength(at)} of ${spokenLength(total)}` : spokenLength(at)
              }
              onChange={(event) => seek(event.currentTarget.valueAsNumber)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (!/^Arrow/.test(event.key)) return;
                event.preventDefault();
                const by = (total ?? 0) > 60 ? 5 : 1;
                seek(at + (["ArrowLeft", "ArrowDown"].includes(event.key) ? -by : by));
              }}
            />
          </span>
          <span className="notes-voice-time" aria-hidden="true">
            {clock(at)}
            {total !== undefined && ` / ${clock(Math.max(at, total))}`}
          </span>
          <button
            type="button"
            className="notes-voice-speed"
            aria-label={`Playback speed ${speed}×`}
            onClick={() => {
              rate.current = speed === 2 ? 1 : speed + 0.5;
              if (audio.current) audio.current.playbackRate = rate.current;
              setSpeed(rate.current);
            }}
          >
            {speed}×
          </button>
        </>
      )}
      {children}
      {(read === "failed" || read === "forbidden" || blocked) && (
        <span role="alert" className="notes-voice-problem">
          {read === "forbidden"
            ? "You don't have access. Press Play to try again."
            : blocked
              ? "Press Play again to start."
              : "Couldn't load this recording. Press Play to try again."}
        </span>
      )}
    </fieldset>
  );
}
