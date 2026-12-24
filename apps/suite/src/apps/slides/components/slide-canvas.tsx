// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Deck, renderSlideMarkdown, type Slide } from "@jeswr/solid-slides";
import {
  type CSSProperties,
  createContext,
  Fragment,
  type MouseEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import {
  BODY_SIZE,
  type Box,
  fitScale,
  isOpening,
  PALETTES,
  type Regions,
  regions,
  SLIDE_WIDTH,
  shownMedia,
  slideHeight,
  TITLE_SIZE,
} from "../lib/design";
import { slideParts, type TextNode } from "../lib/text/markdown";
import { DRAWING_ALT, type PictureMode, SlidePicture } from "./slide-picture";

const place = ({ x, y, w, h }: Box): CSSProperties => ({ left: x, top: y, width: w, height: h });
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
  deck: Pick<Deck, "theme" | "aspectRatio">;
  layout: Slide["layout"];
  children: ReactNode;
}) {
  const palette = PALETTES[deck.theme];
  const height = slideHeight(deck.aspectRatio);
  return (
    <div
      className="sld-frame"
      style={
        {
          aspectRatio: `${SLIDE_WIDTH} / ${height}`,
          "--sld-paper": palette.paper,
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
        data-theme={deck.theme}
        data-layout={layout}
        style={{ width: SLIDE_WIDTH, height }}
      >
        {children}
      </div>
    </div>
  );
}
/** For text that changes by itself, after the box around it was drawn: fits it once more. */
export const RefitContext = createContext(() => {});
/** A box whose text shrinks until it fits. `watch` is whatever changes the text's size. */
export function FitText({
  box,
  size,
  className,
  watch,
  onFit,
  children,
}: {
  box: Box;
  size: number;
  className: string;
  watch: unknown;
  onFit?: ((scale: number, fits: boolean) => void) | undefined;
  children: ReactNode;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const reported = useRef(onFit);
  reported.current = onFit;
  const { w, h } = box;
  const refit = useCallback(() => {
    const text = inner.current;
    if (!text) return;
    let fitted = true;
    const scale = fitScale((attempt) => {
      text.style.setProperty("--sld-fit", String(attempt));
      fitted = text.offsetHeight <= h + 1 && text.scrollWidth <= w + 1;
      return fitted;
    });
    reported.current?.(scale, fitted);
  }, [w, h]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: watch names what changes the text.
  useLayoutEffect(refit, [refit, watch, size]);
  useEffect(() => {
    // The first measurement may have used a fallback font.
    const { fonts } = document;
    if (!fonts || fonts.status === "loaded") return;
    let active = true;
    void fonts.ready.then(() => active && refit());
    return () => {
      active = false;
    };
  }, [refit]);
  return (
    <div className={`sld-region ${className}`} style={place(box)}>
      <div ref={inner} className="sld-fit" style={{ "--sld-size": `${size}px` } as CSSProperties}>
        <RefitContext value={refit}>{children}</RefitContext>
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
function SafeMarkdown({ text }: { text: string }) {
  const html = useMemo(() => renderSlideMarkdown(text), [text]);
  // biome-ignore lint/style/useNamingConvention: React requires the __html property.
  // biome-ignore lint/security/noDangerouslySetInnerHtml: package helper sanitises the marked output with a strict allowlist.
  return <div className="sld-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
const ELEMENTS: Record<string, "strong" | "em" | "del" | "code"> = {
  bold: "strong",
  italic: "em",
  strike: "del",
  code: "code",
};
/** One piece of a cell's text. React escapes the words, and only safe links are ever read. */
const cellText = (node: TextNode, key: number) =>
  node.type === "hardBreak" ? (
    <br key={key} />
  ) : (
    <Fragment key={key}>
      {(node.marks ?? []).reduceRight<ReactNode>((words, { type, attrs }) => {
        const Element = ELEMENTS[type];
        if (Element) return <Element key={type}>{words}</Element>;
        return (
          <a key={type} href={String(attrs?.href)} rel="noopener noreferrer">
            {words}
          </a>
        );
      }, node.text)}
    </Fragment>
  );
function SlideTable({ table }: { table: TextNode }) {
  const row = ({ content }: TextNode, key: number) => (
    <tr key={key}>
      {content?.map((cell, at) => {
        const align = cell.attrs?.align as "center" | "right" | undefined;
        const Cell = cell.type === "tableHeader" ? "th" : "td";
        return (
          <Cell
            // biome-ignore lint/suspicious/noArrayIndexKey: a cell is known by its column.
            key={at}
            style={align && { textAlign: align }}
          >
            {cell.content?.[0]?.content?.map(cellText)}
          </Cell>
        );
      })}
    </tr>
  );
  const [head, ...body] = table.content as [TextNode, ...TextNode[]];
  return (
    <div className="sld-markdown">
      <table>
        <thead>{row(head, 0)}</thead>
        <tbody>{body.map(row)}</tbody>
      </table>
    </div>
  );
}
export function SlideMarkdown({ text }: { text: string }) {
  const parts = useMemo(() => slideParts(text), [text]);
  return parts.map((part, at) =>
    typeof part === "string" ? (
      <SafeMarkdown
        // biome-ignore lint/suspicious/noArrayIndexKey: a part is known by its place.
        key={at}
        text={part}
      />
    ) : (
      <SlideTable
        // biome-ignore lint/suspicious/noArrayIndexKey: a part is known by its place.
        key={at}
        table={part}
      />
    ),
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

/** A slide as others see it. */
export const SlideCanvas = memo(function SlideCanvas({
  slide,
  deck: { theme, aspectRatio },
  mode = "stage",
}: {
  slide: Slide;
  deck: Pick<Deck, "theme" | "aspectRatio">;
  mode?: PictureMode;
}) {
  const { layout, title = "", body = "", secondBody = "" } = slide;
  const media = shownMedia(slide);
  const boxes = regions(layout, aspectRatio, { text: !!body.trim(), media: media.length });
  return (
    <SlidePaper deck={{ theme, aspectRatio }} layout={layout}>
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
          <SlideMarkdown text={body} />
        </FitText>
      )}
      {boxes.second && secondBody.trim() && (
        <FitText
          box={boxes.second}
          size={BODY_SIZE.content}
          className="sld-body"
          watch={secondBody}
        >
          <SlideMarkdown text={secondBody} />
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
    </SlidePaper>
  );
}, sameSlide);
/** Slides keep their identity until they change, and most edits touch one slide. */
function sameSlide(
  a: { slide: Slide; deck: Pick<Deck, "theme" | "aspectRatio">; mode?: PictureMode },
  b: { slide: Slide; deck: Pick<Deck, "theme" | "aspectRatio">; mode?: PictureMode },
) {
  const { position: _a, ...before } = a.slide;
  const { position: _b, ...after } = b.slide;
  return (
    a.mode === b.mode &&
    a.deck.theme === b.deck.theme &&
    a.deck.aspectRatio === b.deck.aspectRatio &&
    (a.slide === b.slide || JSON.stringify(before) === JSON.stringify(after))
  );
}
