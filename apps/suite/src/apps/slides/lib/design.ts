// AUTHORED-BY Claude Opus 5.6
/**
 * How a slide looks: one set of colours, sizes and positions for the editor, thumbnails,
 * presenting, print and PowerPoint. The colours belong to the presentation (`deckPalette` in
 * `@jeswr/solid-slides`), so it looks the same to everyone, whichever theme they browse in.
 */
import type { Deck, Fonts, Slide, Transition } from "@jeswr/solid-slides";

export { deckFonts, deckPalette } from "@jeswr/solid-slides";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Every slide is laid out once at this width and then scaled to where it is shown. */
export const SLIDE_WIDTH = 960;
export const slideHeight = (aspectRatio: Deck["aspectRatio"]) =>
  aspectRatio === "4:3" ? 720 : 540;
/** Text sizes at that width. */
export const TITLE_SIZE = { opening: 58, section: 52, heading: 36 } as const;
export const BODY_SIZE = { opening: 24, content: 24 } as const;
const MARGIN = 64;
const GAP = 40;

export interface Regions {
  title?: Box;
  body?: Box;
  second?: Box;
  /** One box each for the slide's picture and its drawing, in that order. */
  media: Box[];
  /** The short line under an opening or section title. */
  rule?: Box;
}
/** Whether a layout gives its title the room of an opening or section slide. */
export const isOpening = (layout: Slide["layout"]) => layout === "title" || layout === "section";
/**
 * Where a slide's parts go. `text` says whether there is body text to leave room for; `media`
 * counts the pictures and drawings shown.
 */
export function regions(
  layout: Slide["layout"],
  aspectRatio: Deck["aspectRatio"],
  { text, media }: { text: boolean; media: number },
): Regions {
  const height = slideHeight(aspectRatio);
  const inner = SLIDE_WIDTH - 2 * MARGIN;
  const stack = (area: Box): Box[] => {
    const h = media ? (area.h - GAP * 0.5 * (media - 1)) / media : 0;
    return Array.from({ length: media }, (_, index) => ({
      ...area,
      y: area.y + index * (h + GAP * 0.5),
      h,
    }));
  };
  if (layout === "blank")
    return { media: stack({ x: 32, y: 32, w: SLIDE_WIDTH - 64, h: height - 64 }) };
  if (isOpening(layout)) {
    // With a drawing the words keep to the left half.
    const w = media ? inner * 0.5 : inner;
    return {
      title: { x: MARGIN, y: height * 0.13, w, h: height * 0.45 },
      rule: { x: MARGIN, y: height * 0.625, w: 72, h: 6 },
      body: { x: MARGIN, y: height * 0.68, w, h: height * 0.23 },
      media: stack({
        x: MARGIN + inner * 0.5 + GAP,
        y: height * 0.13,
        w: inner * 0.5 - GAP,
        h: height * 0.74,
      }),
    };
  }
  const top = 146;
  const area = { x: MARGIN, y: top, w: inner, h: height - top - 44 };
  const title = { x: MARGIN, y: 40, w: inner, h: 88 };
  if (layout === "two-column") {
    const w = (inner - GAP) / 2;
    const h = media ? area.h * 0.5 : area.h;
    return {
      title,
      body: { ...area, w, h },
      second: { ...area, x: MARGIN + w + GAP, w, h },
      media: stack({ ...area, y: top + h + 16, h: area.h - h - 16 }),
    };
  }
  if (!media) return { title, body: area, media: [] };
  if (!text) return { title, media: stack(area) };
  const w = inner * 0.42;
  return {
    title,
    body: { ...area, w },
    media: stack({ ...area, x: MARGIN + w + GAP, w: inner - w - GAP }),
  };
}

/** The smallest text gets before it is better to split a slide. */
export const SMALLEST_FIT = 0.4;
/**
 * The largest scale, at most 1, at which text fits its box. `fits` tries one scale; the last call
 * is always with the scale returned, so a caller can leave it applied.
 */
export function fitScale(fits: (scale: number) => boolean): number {
  if (fits(1)) return 1;
  let low = SMALLEST_FIT;
  let high = 1;
  for (let step = 0; step < 6; step++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  fits(low);
  return low;
}

export const THEME_LABELS: Record<Deck["theme"], string> = {
  light: "Light",
  dark: "Dark",
  contrast: "High contrast",
  warm: "Warm",
  forest: "Forest",
  ocean: "Ocean",
  berry: "Berry",
  slate: "Slate",
  citrus: "Citrus",
  dusk: "Dusk",
};
export const FONTS_LABELS: Record<Fonts, string> = {
  modern: "Modern",
  editorial: "Editorial",
  classic: "Classic",
  plain: "Plain",
  technical: "Technical",
};
export const TRANSITION_LABELS: Record<Transition, string> = {
  fade: "Fade",
  slide: "Slide across",
  rise: "Rise",
};
/** Accents that suit every theme, besides any colour of one's own. */
export const ACCENTS = [
  ["Teal", "#0f766e"],
  ["Blue", "#2457c5"],
  ["Purple", "#7a3fc0"],
  ["Pink", "#c2256b"],
  ["Red", "#c43329"],
  ["Orange", "#c2590f"],
  ["Green", "#2f7d32"],
  ["Grey", "#5b6472"],
] as const;
/** What decides how every slide of a presentation looks. */
export type Look = Pick<Deck, "theme" | "aspectRatio" | "fonts" | "accent">;
export const sameLook = (a: Look, b: Look) =>
  a.theme === b.theme &&
  a.aspectRatio === b.aspectRatio &&
  a.fonts === b.fonts &&
  a.accent === b.accent;
export const LAYOUT_LABELS: Record<Slide["layout"], string> = {
  title: "Title",
  "title-and-body": "Title and text",
  "two-column": "Two columns",
  section: "Section",
  image: "Picture",
  blank: "Blank",
};
/** The pictures and drawings a slide shows. Other layouts keep a picture without showing it. */
export function shownMedia(slide: Slide): { url: string; kind: "image" | "drawing" }[] {
  return [
    ...(slide.layout === "image" && slide.image
      ? [{ url: slide.image, kind: "image" as const }]
      : []),
    ...(slide.drawing ? [{ url: slide.drawing, kind: "drawing" as const }] : []),
  ];
}
