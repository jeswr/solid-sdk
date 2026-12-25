// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { IconButton, toast } from "@jeswr/suite-ui";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Download, LoaderCircle, Pause, Play } from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { attachmentKind, attachmentTitle, clock, spokenLength } from "../lib/text";
import { useMedia } from "../state/media";
import { FileRow, useDownload } from "./file-row";

/** What is playing in Chat. Starting something else, or a recording, pauses it. */
let playing: HTMLMediaElement | undefined;
export function pausePlaying(): void {
  playing?.pause();
}
function claim(node: HTMLMediaElement): void {
  if (playing !== node) pausePlaying();
  playing = node;
}
function useQuietAtTheEnd(element: RefObject<HTMLMediaElement | null>, src: string | undefined) {
  useEffect(() => {
    const node = element.current;
    if (!src || !node) return;
    return () => {
      node.pause();
      if (playing === node) playing = undefined;
    };
  }, [element, src]);
}

const SPEEDS = [1, 1.5, 2];
let speed = 1;
const listeners = new Set<() => void>();
const subscribeSpeed = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** One speed for every message, until Chat is closed. */
const useSpeed = () =>
  useSyncExternalStore(
    subscribeSpeed,
    () => speed,
    () => 1,
  );
function nextSpeed() {
  speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] as number;
  for (const listener of listeners) listener();
}

/** Far past the end of anything: moving there makes a browser work out where the end is. */
const PAST_THE_END = 1e7;
/** How long that may take before the message plays without a known length. */
const LENGTH_WAIT_MS = 3_000;

const unavailable = (url: string) => `Couldn't load ${attachmentTitle(url)}. Try again.`;

/** Where one is in a recording, and the way to another place in it. */
function Position({
  of,
  at,
  length,
  onSeek,
}: {
  of: string;
  at: number;
  /** Undefined until it is known. */
  length: number | undefined;
  onSeek: (seconds: number) => void;
}) {
  const keys = (event: KeyboardEvent) => {
    // The conversation uses the same keys to go from message to message.
    if (/^(?:Arrow|Page|Home$|End$)/.test(event.key)) event.stopPropagation();
    // In the message form Enter would send what is written there.
    if (event.key === "Enter") event.preventDefault();
    const step = (length ?? 0) > 60 ? 5 : 1;
    const by = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    onSeek(at + by);
  };
  return (
    <input
      type="range"
      min={0}
      max={length ?? 1}
      step="any"
      value={length === undefined ? 0 : Math.min(at, length)}
      disabled={length === undefined}
      aria-label={`Position in ${of}`}
      aria-valuetext={
        length === undefined ? "Not played yet" : `${spokenLength(at)} of ${spokenLength(length)}`
      }
      onChange={(event) => onSeek(Number(event.target.value))}
      onKeyDown={keys}
    />
  );
}

/**
 * Listens to a recording that is not sent yet. It is asked for when Play is first pressed, and let
 * go of when this goes away: going on with the recording adds to it.
 */
export function VoicePreview({
  load,
  length,
}: {
  load: () => Promise<Blob | undefined>;
  /** In seconds. */
  length: number;
}) {
  const [src, setSrc] = useState<string>();
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const loading = useRef(false);
  const here = useRef(true);
  useQuietAtTheEnd(audio, src);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => (src ? () => URL.revokeObjectURL(src) : undefined), [src]);
  const failed = () => {
    setOn(false);
    toast.error("Couldn't play it here. You can still send it.");
  };
  const play = () => {
    const node = audio.current;
    if (!node) return;
    claim(node);
    node.currentTime = at;
    void Promise.resolve(node.play()).catch((error: unknown) => {
      // Paused again before it started, or a phone that wants another tap: Play is still there.
      if (!(error instanceof DOMException && /^(?:Abort|NotAllowed)Error$/.test(error.name)))
        failed();
    });
  };
  const toggle = async () => {
    if (on) audio.current?.pause();
    else if (src) play();
    else if (!loading.current) {
      loading.current = true;
      try {
        const sound = await load();
        if (!here.current) return;
        if (sound) setSrc(mediaBlobUrl(sound));
        else toast("Nothing was recorded yet.");
      } catch {
        if (here.current) failed();
      } finally {
        loading.current = false;
      }
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: it was asked for by pressing Play
  useEffect(() => {
    if (src) play();
  }, [src]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be read as part of a form
    <span className="chat-voice-preview" role="group" aria-label="Your recording">
      <IconButton
        label={on ? "Pause your recording" : "Play your recording"}
        variant="ghost"
        onClick={() => void toggle()}
      >
        {on ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
      </IconButton>
      <span className="chat-voice-track">
        <Position
          of="your recording"
          at={at}
          length={length}
          onSeek={(seconds) => {
            const to = Math.min(length, Math.max(0, seconds));
            if (audio.current) audio.current.currentTime = to;
            setAt(to);
          }}
        />
      </span>
      <span className="chat-voice-time">
        {at > 0 ? `${clock(at)} / ${clock(length)}` : clock(length)}
      </span>
      {src && (
        // biome-ignore lint/a11y/useMediaCaption: a person's own recording has no captions to give
        <audio
          ref={audio}
          src={src}
          preload="auto"
          onTimeUpdate={(event) => setAt(Math.min(length, event.currentTarget.currentTime))}
          onPlay={() => setOn(true)}
          onPause={() => setOn(false)}
          onEnded={() => {
            setOn(false);
            setAt(0);
          }}
        />
      )}
    </span>
  );
}

/** A voice message or another sound, played inside the message. It is read when Play is pressed. */
export function VoiceNote({ url }: { url: string }) {
  const [wanted, setWanted] = useState(false);
  const media = useMedia(url, "sound", wanted);
  const [broken, setBroken] = useState(false);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState<number>();
  const audio = useRef<HTMLAudioElement>(null);
  /** Between loading the file and knowing how long it is, the element's own moves mean nothing. */
  const measuring = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wantsPlay = useRef(false);
  const rate = useSpeed();
  const src = media.status === "shown" ? media.src : undefined;
  useQuietAtTheEnd(audio, src);
  useEffect(() => () => clearTimeout(measuring.current), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a file that has just loaded needs it too
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate, src]);
  useEffect(() => {
    if (!wanted || media.status !== "failed") return;
    setWanted(false);
    toast.error(unavailable(url));
  }, [wanted, media.status, url]);
  const voice = attachmentKind(url) === "voice";
  const title = attachmentTitle(url);
  if (broken || media.status === "file")
    return <FileRow url={url} note={broken ? "Can't be played here" : undefined} />;
  if (media.status === "gone") return <FileRow url={url} gone />;

  const play = () => {
    const node = audio.current;
    if (!node) return;
    claim(node);
    node.playbackRate = rate;
    // Some phones refuse a sound that starts long after the tap: Play is there to press again.
    void Promise.resolve(node.play()).catch(() => setOn(false));
  };
  const measured = () => {
    const node = audio.current;
    if (!node || measuring.current === undefined) return;
    clearTimeout(measuring.current);
    measuring.current = undefined;
    if (Number.isFinite(node.duration)) setLength(node.duration);
    node.currentTime = 0;
    if (wantsPlay.current) play();
  };
  const loaded = () => {
    const node = audio.current as HTMLAudioElement;
    if (Number.isFinite(node.duration)) {
      setLength(node.duration);
      if (wantsPlay.current) play();
      return;
    }
    // A recording made in a browser does not say how long it is.
    measuring.current = setTimeout(measured, LENGTH_WAIT_MS);
    node.currentTime = PAST_THE_END;
  };
  const lengthened = () => {
    if (Number.isFinite(audio.current?.duration)) measured();
  };
  const busy = wanted && length === undefined && !on;
  const toggle = () => {
    if (on) {
      wantsPlay.current = false;
      audio.current?.pause();
    } else if (busy) {
      // Pressed again while it loads: it waits for another press once it is there.
      wantsPlay.current = !wantsPlay.current;
    } else {
      wantsPlay.current = true;
      if (src) play();
      else setWanted(true);
    }
  };
  const seek = (seconds: number) => {
    if (!audio.current || length === undefined) return;
    const to = Math.min(length, Math.max(0, seconds));
    audio.current.currentTime = to;
    setAt(to);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be read as part of a form
    <div className="chat-voice-note" role="group" aria-label={title}>
      <IconButton
        label={busy ? `Loading ${title}` : `${on ? "Pause" : "Play"} ${title}`}
        className="chat-voice-play"
        onClick={toggle}
      >
        {busy ? (
          <LoaderCircle size={18} aria-hidden="true" className="chat-turning" />
        ) : on ? (
          <Pause size={18} aria-hidden="true" />
        ) : (
          <Play size={18} aria-hidden="true" />
        )}
      </IconButton>
      <span className="chat-voice-track">
        <span className="chat-voice-title">{title}</span>
        <Position of={title} at={at} length={length} onSeek={seek} />
      </span>
      <span className="chat-voice-time">
        {clock(at)}
        {length !== undefined && ` / ${clock(Math.max(length, at))}`}
      </span>
      <button
        type="button"
        className="chat-voice-speed"
        aria-label={`Playback speed ${rate}×`}
        onClick={nextSpeed}
      >
        {rate}×
      </button>
      {!voice && <SaveButton url={url} />}
      {src && (
        // biome-ignore lint/a11y/useMediaCaption: a person's own recording has no captions to give
        <audio
          ref={audio}
          src={src}
          preload="auto"
          onLoadedMetadata={loaded}
          onDurationChange={() => measuring.current !== undefined && lengthened()}
          onTimeUpdate={(event) => {
            if (measuring.current !== undefined) lengthened();
            else setAt(event.currentTarget.currentTime);
          }}
          onPlay={() => setOn(true)}
          onPause={() => setOn(false)}
          onEnded={(event) => {
            setOn(false);
            // The end is where it really ended, if that was not known before.
            setLength(event.currentTarget.currentTime || length);
            event.currentTarget.currentTime = 0;
            setAt(0);
          }}
          onError={() => setBroken(true)}
        />
      )}
    </div>
  );
}

function SaveButton({ url }: { url: string }) {
  const { state, download } = useDownload(url);
  const title = attachmentTitle(url);
  return (
    <IconButton
      label={state === "gone" ? `${title} is no longer available` : `Download ${title}`}
      variant="ghost"
      disabled={state !== "ready"}
      onClick={() => void download()}
    >
      <Download size={16} aria-hidden="true" />
    </IconButton>
  );
}

/**
 * A video in an area of one fixed height. It is read when Play is pressed, or at once with `now`,
 * where it was already chosen.
 */
export function VideoNote({ url, now = false }: { url: string; now?: boolean }) {
  const [wanted, setWanted] = useState(now);
  const media = useMedia(url, "video", wanted);
  const [broken, setBroken] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const pressed = useRef(false);
  const src = media.status === "shown" ? media.src : undefined;
  useQuietAtTheEnd(video, src);
  useEffect(() => {
    // The Play button that had the focus is gone.
    const { activeElement } = document;
    if (src && pressed.current && (!activeElement || activeElement === document.body))
      video.current?.focus();
  }, [src]);
  useEffect(() => {
    if (!wanted || media.status !== "failed") return;
    setWanted(false);
    toast.error(unavailable(url));
  }, [wanted, media.status, url]);
  const title = attachmentTitle(url);
  if (broken || media.status === "file" || media.status === "gone")
    return (
      <FileRow
        url={url}
        gone={media.status === "gone"}
        note={broken ? "Can't be played here" : undefined}
      />
    );
  return (
    <div className="chat-video">
      {src ? (
        // biome-ignore lint/a11y/useMediaCaption: a person's own video has no captions to give
        <video
          ref={video}
          src={src}
          controls
          autoPlay
          playsInline
          aria-label={title}
          onPlay={(event) => claim(event.currentTarget)}
          onError={() => setBroken(true)}
        />
      ) : (
        <button
          type="button"
          aria-label={wanted ? `Loading video ${title}` : `Play video ${title}`}
          aria-disabled={wanted || undefined}
          onClick={() => {
            pressed.current = true;
            setWanted(true);
          }}
        >
          <span className="chat-video-play">
            {wanted ? (
              <LoaderCircle size={24} aria-hidden="true" className="chat-turning" />
            ) : (
              <Play size={24} aria-hidden="true" />
            )}
          </span>
          <span className="chat-video-name">{title}</span>
        </button>
      )}
    </div>
  );
}
