// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { Slide } from "@jeswr/solid-slides";
export function presentationStep(
  key: string,
  current: number,
  length: number,
): number | "exit" | "black" | undefined {
  if (key === "Escape") return "exit";
  if (key === "b" || key === "B" || key === ".") return "black";
  if (key === "Home") return 0;
  if (key === "End") return Math.max(0, length - 1);
  if (["ArrowRight", "ArrowDown", " ", "Enter", "PageDown"].includes(key))
    return Math.min(Math.max(0, length - 1), current + 1);
  if (["ArrowLeft", "ArrowUp", "Backspace", "PageUp"].includes(key))
    return Math.max(0, current - 1);
}
/** Where presenting starts: the slide being edited, or the next one that isn't skipped. */
export function startingSlide(slides: readonly Slide[], selected: string | undefined): number {
  const at = slides.findIndex((slide) => slide.id === selected);
  const before = visibleSlides(slides.slice(0, Math.max(0, at))).length;
  return Math.min(before, Math.max(0, visibleSlides(slides).length - 1));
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
/** The presenter window's channel, from its `?presenter=` query; null in a normal window. */
export function presenterChannel(search: string): string | null {
  return new URLSearchParams(search).get("presenter") || null;
}
