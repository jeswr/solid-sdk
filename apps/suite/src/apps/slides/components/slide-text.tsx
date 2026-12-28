// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Text on a slide: made to fit its box, and drawn from its Markdown. */
import { renderSlideMarkdown } from "@jeswr/solid-slides";
import {
  type CSSProperties,
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { type Box, fitScale } from "../lib/design";
import { markPoints, pointsOf, type Reveal, revealMark } from "../lib/reveal";
import { slideParts, type TextNode } from "../lib/text/markdown";

export const place = ({ x, y, w, h }: Box): CSSProperties => ({
  left: x,
  top: y,
  width: w,
  height: h,
});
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
/** Text whose points come one at a time, and how many points come before it. */
interface Points {
  reveal: Reveal | undefined;
  before: number;
}
function SafeMarkdown({ text, reveal, before }: { text: string } & Points) {
  const drawn = useMemo(() => renderSlideMarkdown(text), [text]);
  // Only fixed attributes are added to the sanitised text.
  const html = reveal
    ? markPoints(drawn, (point) =>
        Object.entries(revealMark(before + point, "fade", reveal))
          .map(([name, value]) => ` ${name}="${value}"`)
          .join(""),
      ).html
    : drawn;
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
function SlideTable({ table, reveal, before }: { table: TextNode } & Points) {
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
    <div className="sld-markdown" {...(reveal && revealMark(before + 1, "fade", reveal))}>
      <table>
        <thead>{row(head, 0)}</thead>
        <tbody>{body.map(row)}</tbody>
      </table>
    </div>
  );
}
export function SlideMarkdown({ text, reveal, before = 0 }: { text: string } & Partial<Points>) {
  const parts = useMemo(() => {
    let points = 0;
    return slideParts(text).map((part) => {
      const start = points;
      points += typeof part === "string" ? pointsOf(part) : 1;
      return { part, start };
    });
  }, [text]);
  return parts.map(({ part, start }, at) => {
    const points = { reveal, before: before + start };
    return typeof part === "string" ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: a part is known by its place.
      <SafeMarkdown key={at} text={part} {...points} />
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: a part is known by its place.
      <SlideTable key={at} table={part} {...points} />
    );
  });
}
