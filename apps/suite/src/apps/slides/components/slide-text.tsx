// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Text on a slide: made to fit its box, and drawn from its Markdown. */
import { inkOnHighlight, renderSlideMarkdown } from "@jeswr/solid-slides";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { type Box, fitScale } from "../lib/design";
import { markPoints, pointsOf, type Reveal, revealMark } from "../lib/reveal";
import { slideParts, type TextMark, type TextNode } from "../lib/text/markdown";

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
function wrap({ type, attrs }: TextMark, words: ReactNode[], key: number) {
  const colour = attrs?.colour as string;
  if (type === "textColour")
    return (
      <span key={key} style={{ color: colour }}>
        {words}
      </span>
    );
  if (type === "highlight")
    return (
      <mark key={key} style={{ backgroundColor: colour, color: inkOnHighlight(colour) }}>
        {words}
      </mark>
    );
  const Element = ELEMENTS[type];
  if (Element) return <Element key={key}>{words}</Element>;
  return (
    <a key={key} href={String(attrs?.href)} rel="noopener noreferrer">
      {words}
    </a>
  );
}
/** The parser shares the same mark across a run of text. A highlight or a link stays
 * one element, even when a word inside it changes colour or becomes bold. */
function cellText(nodes: TextNode[] = []) {
  const line: ReactNode[] = [];
  const open: { mark: TextMark; children: ReactNode[] }[] = [];
  const children = () => open.at(-1)?.children ?? line;
  const close = () => {
    const last = open.pop() as (typeof open)[number];
    const parent = children();
    parent.push(wrap(last.mark, last.children, parent.length));
  };
  for (const { type, marks = [], text } of nodes) {
    let common = 0;
    while (common < open.length && open[common]?.mark === marks[common]) common++;
    while (open.length > common) close();
    for (const mark of marks.slice(common)) open.push({ mark, children: [] });
    const words = children();
    words.push(type === "hardBreak" ? <br key={words.length} /> : text);
  }
  while (open.length) close();
  return line;
}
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
            colSpan={cell.attrs?.colspan as number | undefined}
            rowSpan={cell.attrs?.rowspan as number | undefined}
            scope={Cell === "th" ? "col" : undefined}
            style={align && { textAlign: align }}
          >
            {cellText(cell.content?.[0]?.content)}
          </Cell>
        );
      })}
    </tr>
  );
  const [head, ...body] = table.content as [TextNode, ...TextNode[]];
  // HTML cannot span different row groups. Keep actual column headers in
  // the same group if a heading also covers a cell in the body.
  const crosses = head.content?.some((cell) => Number(cell.attrs?.rowspan) > 1);
  return (
    <div className="sld-markdown" {...(reveal && revealMark(before + 1, "fade", reveal))}>
      <table>
        {crosses ? (
          <tbody>{[head, ...body].map(row)}</tbody>
        ) : (
          <>
            <thead>{row(head, 0)}</thead>
            <tbody>{body.map(row)}</tbody>
          </>
        )}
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
