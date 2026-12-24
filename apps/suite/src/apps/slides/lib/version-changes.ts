// AUTHORED-BY Claude Opus 5.6
import type { Deck, Slide } from "@jeswr/solid-slides";
import { sameLook } from "./design";

/** How a slide of an earlier version stands in the current one. */
export type SlideChange = "same" | "changed" | "gone";
const slidesOf = (count: number) => (count === 1 ? "1 slide" : `${count} slides`);
/** Everything but where it comes in the order: moving one slide doesn't change the others. */
const content = ({ position: _, ...slide }: Slide) =>
  JSON.stringify(Object.entries(slide).sort(([a], [b]) => (a < b ? -1 : 1)));

/** What is different between an earlier version and the presentation now, in words and by slide. */
export function slideChanges(
  earlier: Deck,
  now: Deck,
): { slides: ReadonlyMap<string, SlideChange>; summary: string } {
  const current = new Map(now.slides.map((slide) => [slide.id, content(slide)]));
  const slides = new Map<string, SlideChange>(
    earlier.slides.map((slide) => {
      const same = current.get(slide.id);
      return [slide.id, same === undefined ? "gone" : same === content(slide) ? "same" : "changed"];
    }),
  );
  const count = (kind: SlideChange) =>
    [...slides.values()].filter((value) => value === kind).length;
  const added = now.slides.filter(({ id }) => !slides.has(id)).length;
  const kept = (deck: Deck, other: ReadonlySet<string>) =>
    deck.slides.map(({ id }) => id).filter((id) => other.has(id));
  const order = kept(earlier, new Set(current.keys())).join();
  const parts = [
    count("changed") && `${slidesOf(count("changed"))} changed`,
    added && `${slidesOf(added)} added`,
    count("gone") && `${slidesOf(count("gone"))} deleted`,
    order !== kept(now, new Set(slides.keys())).join() && "slides moved",
    earlier.name !== now.name && "renamed",
    !(sameLook(earlier, now) && earlier.transition === now.transition) && "new look",
  ].filter((part) => typeof part === "string");
  return {
    slides,
    summary: parts.length
      ? `Since this version: ${parts.join(", ")}.`
      : "Nothing has changed since this version.",
  };
}
