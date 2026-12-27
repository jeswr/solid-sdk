// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Slide } from "@jeswr/solid-slides";
import { type CSSProperties, type MouseEvent, memo, type ReactNode } from "react";
import {
  BODY_SIZE,
  type Box,
  deckFonts,
  deckPalette,
  isOpening,
  type Look,
  type Regions,
  SLIDE_WIDTH,
  sameLook,
  shownMedia,
  slideHeight,
  slideRegions,
  TITLE_SIZE,
} from "../lib/design";
import { pointsOf, type Reveal } from "../lib/reveal";
import { SlideObjects } from "./slide-objects";
import { DRAWING_ALT, type PictureMode, SlidePicture } from "./slide-picture";
import { FitText, place, SlideMarkdown } from "./slide-text";

export const titleSize = (layout: Slide["layout"]) =>
  layout === "title"
    ? TITLE_SIZE.opening
    : layout === "section"
      ? TITLE_SIZE.section
      : TITLE_SIZE.heading;

/**
 * One slide's paper: laid out once at a fixed size and scaled to the width it is given, so the
 * editor, thumbnails, presenting and print all break lines in the same places.
 */
export function SlidePaper({
  deck,
  layout,
  children,
}: {
  deck: Look;
  layout: Slide["layout"];
  children: ReactNode;
}) {
  const palette = deckPalette(deck);
  const fonts = deckFonts(deck);
  const height = slideHeight(deck.aspectRatio);
  return (
    <div
      className="sld-frame"
      style={
        {
          aspectRatio: `${SLIDE_WIDTH} / ${height}`,
          "--sld-paper": palette.paper,
          "--sld-ground": layout === "section" ? palette.accent : palette.paper,
          "--sld-ink": palette.ink,
          "--sld-muted": palette.muted,
          "--sld-accent": palette.accent,
          "--sld-on-accent": palette.onAccent,
          "--sld-soft": palette.soft,
        } as CSSProperties
      }
    >
      <div
        className="sld-slide"
        data-heading={fonts.heading}
        data-text={fonts.body}
        data-layout={layout}
        style={{ width: SLIDE_WIDTH, height }}
      >
        {children}
      </div>
    </div>
  );
}
export function SlideRule({ box }: { box: Regions["rule"] }) {
  return box ? <span className="sld-rule" aria-hidden="true" style={place(box)} /> : null;
}
export function MediaBox({ box, children }: { box: Box; children: ReactNode }) {
  return (
    <div className="sld-media" style={place(box)}>
      {children}
    </div>
  );
}
/** A link on a slide opens beside the presentation instead of replacing it. */
export function openSlideLink(event: MouseEvent<HTMLElement>): boolean {
  const link = event.target instanceof Element && event.target.closest("a[href]");
  if (!link) return false;
  event.preventDefault();
  window.open((link as HTMLAnchorElement).href, "_blank", "noopener,noreferrer");
  return true;
}

interface CanvasProps {
  slide: Slide;
  deck: Look;
  mode?: PictureMode;
  /** While presenting, how many clicks of the slide to show. Everything is there without it. */
  click?: number | undefined;
  /** Whether what this click brings plays its way in, rather than being there already. */
  arriving?: boolean | undefined;
}
/** A slide as others see it. */
export const SlideCanvas = memo(function SlideCanvas({
  slide,
  deck,
  mode = "stage",
  click,
  arriving = false,
}: CanvasProps) {
  const { layout, title = "", body = "", secondBody = "" } = slide;
  const media = shownMedia(slide);
  const boxes = slideRegions(slide, deck.aspectRatio);
  const reveal: Reveal | undefined = click === undefined ? undefined : { click, arriving };
  const points = slide.pointByPoint ? reveal : undefined;
  return (
    <SlidePaper deck={deck} layout={layout}>
      <SlideObjects objects={slide.objects} behind mode={mode} reveal={reveal} />
      {boxes.title && title.trim() && (
        <FitText box={boxes.title} size={titleSize(layout)} className="sld-title" watch={title}>
          <h2>{title}</h2>
        </FitText>
      )}
      <SlideRule box={title.trim() ? boxes.rule : undefined} />
      {boxes.body && body.trim() && (
        <FitText
          box={boxes.body}
          size={isOpening(layout) ? BODY_SIZE.opening : BODY_SIZE.content}
          className="sld-body"
          watch={body}
        >
          <SlideMarkdown text={body} reveal={points} />
        </FitText>
      )}
      {boxes.second && secondBody.trim() && (
        <FitText
          box={boxes.second}
          size={BODY_SIZE.content}
          className="sld-body"
          watch={secondBody}
        >
          <SlideMarkdown
            text={secondBody}
            reveal={points}
            before={points && boxes.body ? pointsOf(body) : 0}
          />
        </FitText>
      )}
      {media.map(({ url, kind }, index) => (
        <MediaBox key={kind} box={boxes.media[index] as Box}>
          <SlidePicture
            url={url}
            kind={kind}
            mode={mode}
            alt={kind === "drawing" ? DRAWING_ALT : (slide.imageAlt ?? "")}
          />
        </MediaBox>
      ))}
      <SlideObjects objects={slide.objects} behind={false} mode={mode} reveal={reveal} />
    </SlidePaper>
  );
}, sameSlide);
/** Slides keep their identity until they change, and most edits touch one slide. */
function sameSlide(a: CanvasProps, b: CanvasProps) {
  const { position: _a, ...before } = a.slide;
  const { position: _b, ...after } = b.slide;
  return (
    a.mode === b.mode &&
    a.click === b.click &&
    a.arriving === b.arriving &&
    sameLook(a.deck, b.deck) &&
    (a.slide === b.slide || JSON.stringify(before) === JSON.stringify(after))
  );
}
