// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Mic, Pause, Send, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RequiresOnline } from "@/shell/sync/requires-online";
import { clock } from "../lib/text";
import {
  canRecordVoice,
  dropRecording,
  useVoiceRecorder,
  type VoiceRecorder,
} from "../state/recorder";
import { pausePlaying, VoicePreview } from "./player";

const never = () => () => {};
/**
 * Records a voice message. Idle it is one button; while it records, a bar with the time, how loud
 * it is, Cancel, Pause and Send takes the place of what is beside it in `.chat-compose-row`. While
 * it is paused, what was said can be listened to. Absent where the browser can't record.
 */
export function VoiceButton({
  room,
  onRecorded,
  onActive,
  disabled = false,
}: {
  /** The conversation or thread it is for: the recording waits there while another is open. */
  room: string;
  /** Send was pressed: attach the file and send it. */
  onRecorded: (file: File) => void;
  /** Whether the bar shows. */
  onActive?: ((active: boolean) => void) | undefined;
  disabled?: boolean | undefined;
}) {
  const supported = useSyncExternalStore(never, canRecordVoice, () => false);
  const { recorder, state } = useVoiceRecorder(
    room,
    onRecorded,
    (message, elsewhere) => {
      // The other one's conversation may be one that can no longer be opened.
      if (elsewhere)
        toast.error(message, { action: { label: "Discard it", onClick: dropRecording } });
      else toast.error(message);
    },
    () => toast("Your voice message is kept. Go back to its conversation to send it."),
  );
  const { phase, note } = state;
  const active = phase !== "idle";
  const holder = useRef<HTMLSpanElement>(null);
  const was = useRef(false);
  const report = useRef(onActive);
  report.current = onActive;
  useEffect(() => {
    if (phase === "idle" && !was.current) return;
    if (active !== was.current) report.current?.(active);
    was.current = active;
    // The button that was pressed may be gone: go to the one that ends this, or back to the start.
    if (document.activeElement === document.body || !document.activeElement)
      holder.current?.querySelector<HTMLElement>("[data-voice-focus]")?.focus();
  }, [active, phase]);
  if (!supported) return null;
  if (!active)
    return (
      <span ref={holder} className="chat-voice">
        <RequiresOnline>
          <IconButton
            label="Record a voice message"
            variant="ghost"
            data-voice-focus=""
            disabled={disabled}
            onClick={() => {
              pausePlaying();
              void recorder.start();
            }}
          >
            <Mic size={18} aria-hidden="true" />
          </IconButton>
        </RequiresOnline>
      </span>
    );
  const going = phase === "recording";
  return (
    <span ref={holder} className="chat-voice" data-active="">
      <IconButton
        label="Cancel voice message"
        variant="ghost"
        disabled={phase === "sending"}
        {...(phase === "asking" ? { "data-voice-focus": "" } : {})}
        onClick={recorder.cancel}
      >
        <Trash2 size={18} aria-hidden="true" />
      </IconButton>
      <span className="chat-voice-now" data-phase={phase}>
        <span className="chat-voice-status" role="status">
          {phase === "asking"
            ? "Allow the microphone to start"
            : phase === "sending"
              ? "Finishing…"
              : going
                ? "Recording"
                : (note ?? "Paused")}
        </span>
        {phase === "paused" || phase === "ended" ? (
          <VoicePreview load={recorder.soFar} length={recorder.elapsed() / 1000} />
        ) : (
          phase !== "asking" && <Elapsed recorder={recorder} going={going} />
        )}
        {going && <Level recorder={recorder} />}
      </span>
      {(going || phase === "paused") && (
        <IconButton
          label={going ? "Pause recording" : "Continue recording"}
          variant="ghost"
          onClick={() => (going ? recorder.pause() : recorder.resume())}
        >
          {going ? <Pause size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        </IconButton>
      )}
      {phase !== "asking" && <SendButton onSend={recorder.send} disabled={phase === "sending"} />}
    </span>
  );
}
function SendButton({ onSend, disabled }: { onSend: () => void; disabled: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  // Allowed: the next thing to do is to talk, then this.
  useEffect(() => button.current?.focus(), []);
  return (
    <Button
      ref={button}
      type="button"
      aria-label="Send voice message"
      data-voice-focus=""
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onSend()}
    >
      <Send className="suite-rtl-mirror" aria-hidden="true" size={18} />
      <span className="chat-send-label">Send</span>
    </Button>
  );
}
function Elapsed({ recorder, going }: { recorder: VoiceRecorder; going: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => tick((value) => value + 1), 250);
    return () => clearInterval(timer);
  }, [going]);
  return (
    <span className="chat-voice-time" role="timer" aria-label="Recorded">
      {clock(recorder.elapsed() / 1000)}
    </span>
  );
}
/** Moves with the voice, so it is plain that the microphone hears something. */
function Level({ recorder }: { recorder: VoiceRecorder }) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = requestAnimationFrame(function draw() {
      bar.current?.style.setProperty("--chat-level", recorder.level().toFixed(2));
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [recorder]);
  return <span ref={bar} className="chat-voice-level" aria-hidden="true" />;
}
