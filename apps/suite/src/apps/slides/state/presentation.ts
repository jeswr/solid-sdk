// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { type Deck, decodeDeck, type Slide } from "@jeswr/solid-slides";
import { lastClick, revealClicks } from "../lib/reveal";

const FORWARD = ["ArrowRight", "ArrowDown", " ", "Enter", "PageDown"];
const BACK = ["ArrowLeft", "ArrowUp", "Backspace", "PageUp"];
/** What a key does. `#4` is slide 4, chosen from the list or typed as a number and Enter. */
export function presentationStep(
  key: string,
  current: number,
  length: number,
): number | "exit" | "black" | undefined {
  if (key === "Escape") return "exit";
  const chosen = /^#(\d{1,5})$/.exec(key);
  if (chosen) return Math.min(Math.max(0, length - 1), Math.max(0, Number(chosen[1]) - 1));
  if (key === "b" || key === "B" || key === ".") return "black";
  if (key === "Home") return 0;
  if (key === "End") return Math.max(0, length - 1);
  if (FORWARD.includes(key)) return Math.min(Math.max(0, length - 1), current + 1);
  if (BACK.includes(key)) return Math.max(0, current - 1);
}
/** A place in the presentation: a slide, and how many clicks of it have been shown. */
export interface Place {
  index: number;
  click: number;
}
/**
 * What a key does where slides show things one click at a time. Forward shows what is next, on this
 * slide or the one after; back hides it again, and finds an earlier slide complete. Going straight
 * to a slide opens it at its start.
 */
export function revealStep(
  key: string,
  { index, click }: Place,
  slides: readonly Slide[],
): Place | "exit" | "black" | undefined {
  const next = presentationStep(key, index, slides.length);
  if (typeof next !== "number") return next;
  const current = slides[index];
  const clicks = current ? revealClicks(current) : [0];
  if (FORWARD.includes(key)) {
    const later = clicks.find((at) => at > click);
    if (later !== undefined) return { index, click: later };
    return next === index ? { index, click } : { index: next, click: 0 };
  }
  if (BACK.includes(key)) {
    const earlier = clicks.findLast((at) => at < click);
    if (earlier !== undefined) return { index, click: earlier };
    return next === index
      ? { index, click }
      : { index: next, click: lastClick(slides[next] as Slide) };
  }
  return { index: next, click: 0 };
}
/** What is on the screen, for telling whether the newest of it should play its way in. */
export interface Showing extends Place {
  id: string;
  black: boolean;
  arriving: boolean;
}
/** Only going forward plays anything: not going back, nor the end of a black screen. */
export function showNext(before: Showing, now: Omit<Showing, "arriving">): Showing {
  const { id, index, click, black } = now;
  const arriving =
    id !== before.id
      ? index >= before.index && click === 0
      : click === before.click
        ? before.arriving && !black
        : click > before.click;
  return { id, index, click, black, arriving };
}
/** What the presenting window tells presenter view after every change. */
export interface Shown extends Place {
  deck: Deck;
  url: string;
  started: number;
  black: boolean;
}
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;
/** Undefined for anything else that other pages on this site may send. */
export function readShown(data: string): Shown | undefined {
  try {
    const { deck, url, index, click, started, black } = JSON.parse(data);
    if (!isCount(index) || !isCount(click) || !Number.isFinite(started)) return;
    return {
      deck: decodeDeck(JSON.stringify(deck)),
      url: safeHttpIri(url) ?? "",
      index,
      click,
      started,
      black: black === true,
    };
  } catch {
    return;
  }
}
/** Where presenting starts: the slide being edited, or the next one that isn't skipped. */
export function startingSlide(slides: readonly Slide[], selected: string | undefined): number {
  const at = slides.findIndex((slide) => slide.id === selected);
  const before = visibleSlides(slides.slice(0, Math.max(0, at))).length;
  return Math.min(before, Math.max(0, visibleSlides(slides).length - 1));
}
/**
 * Where a slide is now that others may have added, moved or deleted some. If it is gone, the next
 * of the slides there were in `order` that is still there, or else the one before.
 */
export function placeOf(
  slides: readonly Pick<Slide, "id">[],
  { id, order }: { id: string | undefined; order: readonly string[] },
): number {
  const find = (wanted: string | undefined) => slides.findIndex((slide) => slide.id === wanted);
  const old = order.indexOf(id ?? "");
  const near = [id, ...order.slice(old + 1), ...order.slice(0, Math.max(0, old)).reverse()];
  return Math.max(0, find(near.find((wanted) => find(wanted) >= 0)));
}
/** How far a finger must travel, mostly sideways, to turn the page. */
const SWIPE = 48;
export function swipeStep(dx: number, dy: number): "ArrowRight" | "ArrowLeft" | undefined {
  if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  return dx < 0 ? "ArrowRight" : "ArrowLeft";
}
export function visibleSlides(slides: readonly Slide[]) {
  return slides.filter((slide) => !slide.hidden);
}
export function elapsedTime(started: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
export function isPresenterCommand(value: unknown): value is { key: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "key" in value &&
    typeof value.key === "string" &&
    presentationStep(value.key, 0, 1) !== undefined
  );
}
/**
 * Collects the digits typed while presenting, so that a number and Enter goes to that slide.
 * Gives the key to act on, or nothing while a number is being typed.
 */
export function slideNumberKeys(): (key: string) => string | undefined {
  let typed = "";
  return (key) => {
    if (/^\d$/.test(key)) {
      typed = `${typed}${key}`.slice(-5);
      return;
    }
    // On some keyboards digits are typed with Shift.
    if (key === "Shift" || key === "CapsLock") return;
    const number = typed;
    typed = "";
    return key === "Enter" && number ? `#${number}` : key;
  };
}
/** A place on the slide, as fractions of its width and height. */
export interface LaserPoint {
  x: number;
  y: number;
}
/** Where on a slide the pointer is; null beside it. */
export function laserAt(
  slide: Pick<DOMRect, "left" | "top" | "width" | "height">,
  at: { clientX: number; clientY: number },
): LaserPoint | null {
  const x = (at.clientX - slide.left) / slide.width;
  const y = (at.clientY - slide.top) / slide.height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
/** The pointer's place as sent by presenter view; undefined if the message is something else. */
export function readLaser(value: unknown): LaserPoint | null | undefined {
  if (typeof value !== "object" || value === null || !("laser" in value)) return;
  const point = value.laser;
  if (typeof point !== "object" || point === null) return null;
  const { x, y } = point as Partial<LaserPoint>;
  const inside = (part: unknown) => typeof part === "number" && part >= 0 && part <= 1;
  return inside(x) && inside(y) ? { x: x as number, y: y as number } : null;
}
const ACTIVATES =
  "button, a[href], input, select, textarea, summary, [contenteditable=''], [contenteditable='true'], [role='button'], [role='checkbox'], [role='switch'], [role='option'], [role='menuitem'], [role='tab']";
const EDITS = "input, select, textarea, [contenteditable=''], [contenteditable='true']";
/**
 * Whether a presenter shortcut should leave the key to the focused control: Space and
 * Enter activate buttons and links, and text fields keep every key.
 */
export function keepsKey(key: string, target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return Boolean(target.closest(key === " " || key === "Enter" ? ACTIVATES : EDITS));
}
/**
 * What a key pressed while presenting means, or nothing if it is for the control in use. `numbered`
 * is from `slideNumberKeys`: a number and Enter goes to that slide even when a button, such as the
 * one for the next slide, was pressed before.
 */
export function presentingKey(
  numbered: (key: string) => string | undefined,
  { key, target }: Pick<KeyboardEvent, "key" | "target">,
): string | undefined {
  if (keepsKey("1", target)) return;
  const meant = numbered(key);
  return meant === key && keepsKey(key, target) ? undefined : meant;
}
/** The presenter window's channel, from its `?presenter=` query; null in a normal window. */
export function presenterChannel(search: string): string | null {
  return new URLSearchParams(search).get("presenter") || null;
}
