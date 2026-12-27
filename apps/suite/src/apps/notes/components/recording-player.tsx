// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input, toast } from "@jeswr/suite-ui";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  type EditorEvents,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from "@tiptap/react";
import { Download, LoaderCircle, Pause, Pencil, Play, Trash2 } from "lucide-react";
import {
  type FocusEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { clock, readLabel, readRecording, recordingLabel, spokenLength } from "../lib/recordings";
import { downloadBlob } from "../lib/ui/download";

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
      if (abort.signal.aborted) return;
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
      if (!abort.signal.aborted) setRead(error?.status === 403 ? "forbidden" : "failed");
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
  }, [wanted, src, fetchImpl, preview, play, cancel]);

  const toggle = () => {
    if (on) return audio.current?.pause();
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
                if (file.current) downloadBlob(`${name}.${src.split(".").pop()}`, file.current);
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

/** A recording in the text of a note, which whoever may change the note can name and take out. */
function RecordingInNote({
  node,
  editor,
  updateAttributes,
  deleteNode,
  getPos,
  selected,
  fetchImpl,
}: NodeViewProps & { fetchImpl: typeof fetch }) {
  const label = String(node.attrs.alt ?? "");
  const { name, seconds } = readLabel(label);
  const [naming, setNaming] = useState<string>();
  const rename = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const editable = editor.isEditable;
  const isNaming = naming !== undefined;
  useEffect(() => {
    if (isNaming) {
      field.current?.focus();
      field.current?.select();
    }
  }, [isNaming]);
  const done = (keep: boolean, returnFocus = true) => {
    if (naming === undefined) return;
    setNaming(undefined);
    const next = recordingLabel(naming, seconds);
    if (keep && editor.isEditable && next !== label) updateAttributes({ alt: next });
    if (returnFocus) requestAnimationFrame(() => rename.current?.focus());
  };
  const leaveName = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) done(true, false);
  };
  // Back can remove the whole editor without moving focus out of the name field first.
  const changed = isNaming && recordingLabel(naming, seconds) !== label;
  const saveName = useEffectEvent(() => {
    if (editor.isDestroyed || !editor.isEditable) return false;
    done(true, false);
    return true;
  });
  useEffect(() => {
    if (!changed) return;
    const save = () => saveName();
    const release = warnBeforeLeaving(undefined, { save: async () => save() });
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      release();
    };
  }, [changed]);
  return (
    <NodeViewWrapper
      className="notes-recording"
      contentEditable={false}
      data-selected={selected || undefined}
    >
      <RecordingPlayer src={String(node.attrs.src)} label={label} fetchImpl={fetchImpl}>
        {editable && !isNaming && (
          <>
            <IconButton
              ref={rename}
              label={`Rename ${name}`}
              variant="ghost"
              onClick={() => setNaming(name)}
            >
              <Pencil size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={`Remove ${name}`}
              variant="ghost"
              onClick={() => {
                if (!editor.isEditable) return;
                const pos = getPos();
                if (pos === undefined) return;
                // Follow this gap through later typing. Undoing the last editor command
                // here could otherwise erase words the person just added.
                const count = () => {
                  let copies = 0;
                  editor.state.doc.descendants((other) => {
                    if (other.type === node.type && other.attrs.src === node.attrs.src) copies++;
                  });
                  return copies;
                };
                const before = count();
                deleteNode();
                editor.commands.focus();
                let gap = pos;
                const follow = ({
                  transaction,
                  appendedTransactions,
                }: EditorEvents["transaction"]) => {
                  for (const applied of [transaction, ...appendedTransactions])
                    gap = applied.mapping.map(gap, -1);
                };
                editor.on("transaction", follow);
                const release = () => {
                  editor.off("transaction", follow);
                };
                toast.success("Recording removed", {
                  className: "notes-recording-removed",
                  onDismiss: release,
                  onAutoClose: release,
                  action: {
                    label: "Undo",
                    onClick: () => {
                      release();
                      if (!editor.isDestroyed && editor.isEditable && count() < before)
                        editor.commands.insertContentAt(gap, node.toJSON());
                    },
                  },
                });
              }}
            >
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </RecordingPlayer>
      {isNaming && (
        <span className="notes-voice-rename" data-undo-scope="native">
          <Input
            ref={field}
            aria-label="Name of the recording"
            value={naming}
            maxLength={120}
            onBlur={leaveName}
            onChange={(event) => setNaming(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !["Enter", "Escape"].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              done(event.key === "Enter");
            }}
          />
          <Button
            variant="outline"
            onMouseDown={(event) => {
              // Hiding the keyboard on press can move Save before the click arrives.
              if (document.documentElement.hasAttribute("data-phone-keyboard"))
                event.preventDefault();
            }}
            onClick={() => done(true)}
            onBlur={leaveName}
          >
            Save name
          </Button>
        </span>
      )}
    </NodeViewWrapper>
  );
}

export function recordingNodeView(fetchImpl: typeof fetch) {
  return ReactNodeViewRenderer(
    (props: NodeViewProps) => <RecordingInNote {...props} fetchImpl={fetchImpl} />,
    {
      // Another recording in the same place is another player.
      update: ({ oldNode, newNode, updateProps }) => {
        if (newNode.type !== oldNode.type || newNode.attrs.src !== oldNode.attrs.src) return false;
        updateProps();
        return true;
      },
    },
  );
}
