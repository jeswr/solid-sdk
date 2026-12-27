// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input, toast } from "@jeswr/suite-ui";
import { mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  type Editor,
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
  useId,
  useRef,
  useState,
} from "react";
import { usePodSessionState } from "@/lib/session/pod-session";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { accessDenied, NO_ACCESS } from "../lib/model/errors";
import {
  clock,
  readLabel,
  readRecording,
  recordingExtension,
  recordingLabel,
  spokenLength,
} from "../lib/recordings";
import { imagesHtml } from "../lib/ui/capture";
import { downloadBlob } from "../lib/ui/download";
import type { RestoreBody } from "../state/use-note-draft";

let playing: HTMLAudioElement | undefined;
/** A delayed response must not talk over a later Play or into the microphone. */
let cancelPending: (() => void) | undefined;

function useRecordingSession() {
  const state = usePodSessionState();
  return state.status === "ready" ? state.session : undefined;
}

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
  const session = useRecordingSession();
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
                if (!file.current || session?.active?.() === false) return;
                const ending = recordingExtension(file.current.type);
                downloadBlob(ending ? `${name}.${ending}` : name, file.current);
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

/** An unresolved name stays beside the recording, including when Close is pressed. */
export function reviewRecordingName(editor: Editor | null) {
  const field = editor?.view.dom.querySelector<HTMLInputElement>("[data-name-conflict] input");
  field?.focus();
  return !!field;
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
  restoreBody,
}: NodeViewProps & { fetchImpl: typeof fetch; restoreBody: RestoreBody | undefined }) {
  const session = useRecordingSession();
  const label = String(node.attrs.alt ?? "");
  const { name } = readLabel(label);
  const [naming, setNaming] = useState<{ start: string; value: string }>();
  const explanation = useId();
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
  // The node can be refreshed while the field is open. Only a change from
  // what the person started with is theirs, even when the saved name changed.
  const wanted = naming && recordingLabel(naming.value);
  const changed = isNaming && wanted !== recordingLabel(naming.start) && wanted !== name;
  const conflict = changed && naming.start !== name;
  const done = (keep: boolean, returnFocus = true, replace = false) => {
    if (!naming) return true;
    if (keep && changed) {
      if (!editor.isEditable || editor.isDestroyed) return false;
      const pos = getPos();
      const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
      if (!current || current.attrs.src !== node.attrs.src) return false;
      const latest = readLabel(String(current.attrs.alt ?? ""));
      if (latest.name !== name || (conflict && !replace)) return false;
      updateAttributes({ alt: recordingLabel(naming.value, latest.seconds) });
    }
    setNaming(undefined);
    if (returnFocus) requestAnimationFrame(() => rename.current?.focus());
    return true;
  };
  const leaveName = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) done(true, false);
  };
  // Back can remove the whole editor without moving focus out of the name field first.
  const saveName = useEffectEvent(() => done(true, false));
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
              onClick={() => setNaming({ start: name, value: name })}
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
                const original = editor.getHTML();
                deleteNode();
                const without = editor.getHTML();
                const restore = (body: string) => {
                  if (body === without) return original;
                  // The editor's gap no longer belongs to this version. Preserve
                  // all later edits and avoid duplicating an already restored file.
                  const src = String(node.attrs.src);
                  const parsed = new window.DOMParser().parseFromString(body, "text/html");
                  const copies = [...parsed.images].filter(
                    (image) => image.getAttribute("src") === src,
                  );
                  return copies.length >= before ? body : body + imagesHtml([{ src, alt: label }]);
                };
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
                    onClick: async () => {
                      release();
                      if (session?.active?.() === false) return;
                      if (!editor.isDestroyed && editor.isEditable && editor.view.dom.isConnected) {
                        if (count() < before) editor.commands.insertContentAt(gap, node.toJSON());
                        return;
                      }
                      try {
                        if (!restoreBody) throw new Error("The note has closed");
                        await restoreBody(restore);
                      } catch (error) {
                        if (session?.active?.() === false) return;
                        toast.error(
                          accessDenied(error) ? NO_ACCESS : "Couldn't restore the recording.",
                        );
                      }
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
        <span
          className="notes-voice-rename"
          data-undo-scope="native"
          data-name-conflict={conflict || undefined}
        >
          {conflict && (
            <span role="alert" id={explanation}>
              Someone else named this recording “{name}”. Which name would you like to keep?
            </span>
          )}
          <Input
            ref={field}
            aria-label="Name of the recording"
            aria-describedby={conflict ? explanation : undefined}
            value={naming.value}
            maxLength={120}
            onBlur={leaveName}
            onChange={(event) => setNaming({ ...naming, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !["Enter", "Escape"].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              done(event.key === "Enter");
            }}
          />
          {conflict && (
            <Button variant="outline" onClick={() => done(false)} onBlur={leaveName}>
              Use saved name
            </Button>
          )}
          <Button
            variant="outline"
            onMouseDown={(event) => {
              // Hiding the keyboard on press can move Save before the click arrives.
              if (document.documentElement.hasAttribute("data-phone-keyboard"))
                event.preventDefault();
            }}
            onClick={() => done(true, true, conflict)}
            onBlur={leaveName}
          >
            {conflict ? "Keep my name" : "Save name"}
          </Button>
        </span>
      )}
    </NodeViewWrapper>
  );
}

export function recordingNodeView(fetchImpl: typeof fetch, restoreBody?: RestoreBody) {
  return ReactNodeViewRenderer(
    (props: NodeViewProps) => (
      <RecordingInNote {...props} fetchImpl={fetchImpl} restoreBody={restoreBody} />
    ),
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
