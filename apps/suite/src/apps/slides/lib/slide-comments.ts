// AUTHORED-BY Claude Opus 5.6
import type { CommentAnchor, CommentThread, DocumentComment } from "@jeswr/solid-docs/comments";
import type { Deck, Slide } from "@jeswr/solid-slides";

const titleOf = (slide: Slide) =>
  slide.title?.replace(/\s+/g, " ").trim().slice(0, 200) || "Untitled";
/** A comment is about a whole slide. The title says which one if the slide is later deleted. */
export const slideAnchor = (slide: Slide): CommentAnchor => ({
  exact: titleOf(slide),
  prefix: "",
  suffix: "",
  start: slide.id,
  end: slide.id,
});
/** The slide a comment is about, if it is still in the presentation. */
export const commentedSlide = (deck: Deck, comment: DocumentComment): Slide | undefined =>
  deck.slides.find(({ id }) => id === comment.anchor?.start);

/** The conversations in slide order, each headed by its slide as it is called now. */
export function threadsBySlide(deck: Deck, threads: readonly CommentThread[]): CommentThread[] {
  const place = ({ root }: CommentThread) =>
    commentedSlide(deck, root)?.position ?? Number.MAX_SAFE_INTEGER;
  return [...threads]
    .sort((a, b) => place(a) - place(b))
    .map((thread) => {
      const { root } = thread;
      const slide = commentedSlide(deck, root);
      return slide && root.anchor
        ? {
            ...thread,
            root: {
              ...root,
              anchor: { ...root.anchor, exact: `Slide ${slide.position + 1}: ${titleOf(slide)}` },
            },
          }
        : thread;
    });
}
/** How many conversations are still open on each slide. */
export function openComments(threads: readonly CommentThread[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { root } of threads) {
    const slide = root.anchor?.start;
    if (slide && !root.resolved) counts.set(slide, (counts.get(slide) ?? 0) + 1);
  }
  return counts;
}
