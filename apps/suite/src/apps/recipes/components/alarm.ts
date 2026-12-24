// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import { type KitchenTimer, remaining } from "../lib/kitchen";

const REPEAT_MS = 4_000;
const MAX_RINGS = 15;
let audio: AudioContext | undefined;
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const ringing = new Map<string, ReturnType<typeof setTimeout>>();
/** Recipes shows its own message while it is open; elsewhere in the suite a toast does. */
let watched = 0;
export function watchAlarms(): () => void {
  watched++;
  return () => {
    watched--;
  };
}

/** Browsers only let a page make a sound after a tap, so call this from the button's handler. */
export function prepareSound() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    /* No sound here: the message still appears. */
  }
}
function beep() {
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {
    /* Not every device can. */
  }
  if (audio?.state !== "running") return;
  for (const [index, pitch] of [880, 1108, 1318].entries()) {
    const start = audio.currentTime + index * 0.18;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.4, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.55);
  }
}
function ring(id: string, count = 1) {
  beep();
  if (count < MAX_RINGS)
    ringing.set(
      id,
      setTimeout(() => ring(id, count + 1), REPEAT_MS),
    );
}
const silence = (id: string) => {
  clearTimeout(ringing.get(id));
  ringing.delete(id);
};
/**
 * Keep one alarm for each running timer. The alarms live outside the page, so a timer still goes
 * off after the cook opens another app of the suite. Timers that were stopped fall silent.
 */
export function syncAlarms(timers: readonly KitchenTimer[], now = Date.now()) {
  for (const handle of waiting.values()) clearTimeout(handle);
  waiting.clear();
  for (const id of ringing.keys())
    if (!timers.some((timer) => timer.id === id && remaining(timer, now) <= 0)) silence(id);
  for (const timer of timers) {
    const left = remaining(timer, now);
    if (timer.endsAt === undefined || left <= 0) continue;
    waiting.set(
      timer.id,
      setTimeout(() => {
        ring(timer.id);
        if (watched) return;
        toast(`${timer.label}: time's up`, {
          description: timer.recipeName,
          duration: Number.POSITIVE_INFINITY,
          onDismiss: () => silence(timer.id),
        });
      }, left),
    );
  }
}
