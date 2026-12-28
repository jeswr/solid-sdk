// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { Mic, Pause, Square } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { canRecordVoice, type RecordingWords, VoiceRecorder } from "@/lib/voice/recorder";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { clock, DEFAULT_NAME, recordingLabel } from "../lib/recordings";
import { downloadBlob, useSavingAccount } from "../lib/ui/download";
import { pausePlaying, RecordingPlayer } from "./recording-player";

const WORDS: RecordingWords = {
  app: "Notes",
  busy: "Finish your other recording first.",
  large: "That is the longest a recording can be.",
  long: "Recordings can be up to 15 minutes long.",
  left: "Recording stopped.",
  file: DEFAULT_NAME,
};
const never = () => () => {};
/** False on the server, in a browser that can't, and in the phone app, which may not ask yet. */
export const useCanRecord = () => useSyncExternalStore(never, canRecordVoice, () => false);

export interface Recorded {
  /** The same file can reach storage from the preview or later from the device queue. */
  id: string;
  file: File;
  /** Its name and length, as they stand in the note. */
  label: string;
}
/** What the box or the note around it does with a recording that is not in the note yet. */
export interface RecordingControl {
  /** Drop this recording before discarding its whole draft. */
  cancel: () => void;
  /** Stop, and put what there is in the note without waiting for the person to listen. */
  settle: () => Promise<void> | undefined;
  /** Stop, and lead the person to it. False when there is nothing that could be lost. */
  hold: () => boolean;
}

/**
 * Records with the microphone from the moment it shows, then plays the recording back for the
 * person to keep or discard. The microphone is off as soon as this is gone, whatever took it away.
 */
export function VoiceRecorderPanel({
  onKeep,
  onKeepApart,
  onClose,
  control,
  keepOnLeave = false,
  disabled = false,
}: {
  /** Puts it in the note. When this rejects, the recording stays here. */
  onKeep: (recorded: Recorded) => Promise<void>;
  /** Makes a note of its own of it, for when it can't go in this one. */
  onKeepApart?: (recorded: Recorded) => Promise<void>;
  onClose: () => void;
  control: RefObject<RecordingControl | null>;
  /** Leaving keeps what was recorded, as it keeps the words beside it. */
  keepOnLeave?: boolean;
  disabled?: boolean;
}) {
  const account = useSavingAccount();
  const [taken, setTaken] = useState<Recorded>();
  const [note, setNote] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [keeping, setKeeping] = useState(false);
  const [failed, setFailed] = useState<string>();
  const report = useCallback((error: unknown) => {
    const refusal = (error as { status?: number } | null)?.status === 403;
    setFailed(
      refusal
        ? "You don't have access. Your recording is still here."
        : "Couldn't add the recording. It's still here. Try again or save the file.",
    );
    setKeeping(false);
  }, []);
  const latest = useRef({ onKeep, taken });
  latest.current = { onKeep, taken };
  /** How long it was, taken before the recorder lets go of it. */
  const length = useRef(0);
  /** Where the recording goes once it is whole, when nobody waits to listen to it. */
  const straight = useRef<((result: Recorded | Error) => void) | undefined>(undefined);
  const settled = useRef<Promise<void> | undefined>(undefined);
  const [recorder] = useState(
    () =>
      new VoiceRecorder(
        (file) => {
          const label = recordingLabel(
            DEFAULT_NAME,
            Math.max(1, Math.round(length.current / 1000)),
          );
          const recorded = { id: crypto.randomUUID(), file, label };
          latest.current.taken = recorded;
          setTaken(recorded);
          straight.current?.(recorded);
        },
        (message) => {
          setProblem(message);
          straight.current?.(new Error(message));
        },
        "notes",
        keepOnLeave
          ? { ...WORDS, within: "/notes", save: async () => settleNow.current().then(() => true) }
          : WORDS,
      ),
  );
  const { phase, note: why } = useSyncExternalStore(
    recorder.subscribe,
    recorder.snapshot,
    recorder.snapshot,
  );
  const stop = useCallback(() => {
    length.current = recorder.elapsed();
    recorder.send();
  }, [recorder]);
  const cancel = useCallback(() => {
    // Unmount normally keeps the recording. An explicit discard must win.
    settled.current = Promise.resolve();
    straight.current = undefined;
    recorder.cancel();
  }, [recorder]);
  const settle = useCallback(() => {
    if (settled.current) return settled.current;
    const now = recorder.snapshot().phase;
    if (latest.current.taken) settled.current = latest.current.onKeep(latest.current.taken);
    else if (now === "idle" || now === "asking") recorder.cancel();
    else
      settled.current = new Promise((resolve, reject) => {
        straight.current = (result) =>
          result instanceof Error
            ? reject(result)
            : latest.current.onKeep(result).then(resolve, reject);
        if (now !== "sending") stop();
      });
    const pending = settled.current;
    if (pending) setKeeping(true);
    void pending?.catch((error) => {
      if (settled.current !== pending) return;
      settled.current = undefined;
      straight.current = undefined;
      // An empty recording has its own explanation and retry button.
      if (latest.current.taken) report(error);
      else setKeeping(false);
    });
    return pending;
  }, [recorder, stop, report]);
  const settleNow = useRef(async () => {});
  settleNow.current = async () => settle();
  const main = useRef<HTMLFieldSetElement>(null);
  const toMain = useCallback(
    () => main.current?.querySelector<HTMLElement>("[data-voice-focus]")?.focus(),
    [],
  );
  useLayoutEffect(() => {
    control.current = {
      cancel,
      settle,
      hold: () => {
        const now = recorder.snapshot().phase;
        if (!latest.current.taken && (now === "idle" || now === "asking")) {
          recorder.cancel();
          return false;
        }
        if (now !== "idle" && now !== "sending") stop();
        setNote("Add or discard the recording before leaving this note.");
        toMain();
        return true;
      },
    };
  }, [control, recorder, cancel, settle, stop, toMain]);
  const start = useCallback(() => {
    setProblem(undefined);
    setNote(undefined);
    pausePlaying();
    void recorder.start();
  }, [recorder]);
  useEffect(() => {
    // A development remount must not ask for the microphone a second time.
    let alive = true;
    queueMicrotask(() => {
      if (alive) start();
    });
    return () => {
      alive = false;
      if (keepOnLeave) void settle()?.catch(() => {});
      else recorder.cancel();
    };
  }, [start, recorder, settle, keepOnLeave]);
  // Unplugged, or as long as it can be: there is nothing left to do but listen to it.
  useEffect(() => {
    if (phase !== "ended") return;
    setNote(why);
    stop();
  }, [phase, why, stop]);
  useEffect(() => {
    if (!taken) return;
    return warnBeforeLeaving(
      undefined,
      keepOnLeave
        ? { within: "/notes", save: () => settleNow.current().then(() => true) }
        : undefined,
    );
  }, [taken, keepOnLeave]);
  const view = taken ? "listen" : problem ? "problem" : phase;
  useEffect(() => {
    if (view !== "idle" && view !== "sending") toMain();
  }, [view, toMain]);
  const keep = async (put: (recorded: Recorded) => Promise<void>) => {
    if (!taken || settled.current) return;
    setKeeping(true);
    setFailed(undefined);
    settled.current = put(taken);
    try {
      await settled.current;
    } catch (error) {
      settled.current = undefined;
      report(error);
    }
  };
  const discard = () => {
    if (settled.current) return;
    cancel();
    onClose();
  };
  const going = phase === "recording";
  const { close: askDiscard, question } = useDiscardQuestion(
    !!taken || going || phase === "paused" || phase === "sending",
    "Discard this recording? This can't be undone.",
    discard,
  );
  return (
    <fieldset ref={main} className="notes-voice" aria-label="Voice recording">
      {question}
      {taken ? (
        <>
          {note && <p role="status">{note}</p>}
          <RecordingPlayer src={taken.file.name} label={taken.label} preview={taken.file} />
          {failed && <p role="alert">{failed}</p>}
          <div className="notes-voice-actions">
            <Button variant="ghost" disabled={keeping} onClick={askDiscard}>
              Discard
            </Button>
            {(failed || disabled) && (
              <Button
                variant="outline"
                onClick={() => downloadBlob(taken.file.name, taken.file, account)}
              >
                Save file
              </Button>
            )}
            {(failed || disabled) && onKeepApart && (
              <Button variant="outline" disabled={keeping} onClick={() => void keep(onKeepApart)}>
                Keep as a new note
              </Button>
            )}
            <Button
              data-voice-focus=""
              aria-disabled={disabled || keeping || undefined}
              onClick={() => !disabled && void keep(onKeep)}
            >
              {keeping ? "Adding…" : "Add to note"}
            </Button>
          </div>
        </>
      ) : problem ? (
        <>
          <p role="alert">{problem}</p>
          <div className="notes-voice-actions">
            <Button variant="ghost" onClick={discard}>
              Close recorder
            </Button>
            <Button data-voice-focus="" variant="outline" onClick={start}>
              Try again
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="notes-voice-now" data-phase={phase}>
            <span role="status">
              {phase === "asking" || phase === "idle"
                ? "Allow the microphone to start"
                : going
                  ? "Recording"
                  : phase === "paused"
                    ? (why ?? "Paused")
                    : "Finishing…"}
            </span>
            {phase !== "asking" && phase !== "idle" && <Elapsed of={recorder} going={going} />}
            {going && <Level of={recorder} />}
          </div>
          <div className="notes-voice-actions">
            <Button
              variant="ghost"
              {...(phase === "asking" ? { "data-voice-focus": "" } : {})}
              disabled={phase === "sending"}
              onClick={() => {
                if (going || phase === "paused") stop();
                askDiscard();
              }}
            >
              Cancel recording
            </Button>
            {(going || phase === "paused") && (
              <>
                <IconButton
                  label={going ? "Pause recording" : "Continue recording"}
                  variant="ghost"
                  onClick={() => (going ? recorder.pause() : recorder.resume())}
                >
                  {going ? (
                    <Pause size={18} aria-hidden="true" />
                  ) : (
                    <Mic size={18} aria-hidden="true" />
                  )}
                </IconButton>
                <Button data-voice-focus="" onClick={stop}>
                  <Square size={14} aria-hidden="true" fill="currentColor" />
                  Stop
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}

function Elapsed({ of, going }: { of: VoiceRecorder; going: boolean }) {
  const [seconds, setSeconds] = useState(() => of.elapsed() / 1000);
  useEffect(() => {
    const read = () => setSeconds(of.elapsed() / 1000);
    read();
    if (!going) return;
    const timer = setInterval(read, 250);
    return () => clearInterval(timer);
  }, [of, going]);
  return (
    <span role="timer" aria-label="Recorded">
      {clock(seconds)}
    </span>
  );
}

/** Moves with the voice: the microphone hears something. */
function Level({ of }: { of: VoiceRecorder }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setLevel(of.level()), 80);
    return () => clearInterval(timer);
  }, [of]);
  return <meter className="notes-voice-level" min={0} max={1} value={level} aria-hidden="true" />;
}
