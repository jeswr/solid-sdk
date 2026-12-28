// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
import { tokens } from "@jeswr/suite-ui";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PageSetup } from "../lib/editor/page-setup";
import { SHEET_GAP, sheetPixels } from "../lib/editor/paper";

const palette = Object.fromEntries(
  tokens.filter((token) => token.category === "colour").map((token) => [token.name, token.light]),
);
/**
 * The page is paper: printed, in the light theme and as a "Light page" it has the light palette.
 * On a dark screen docs.css puts the theme's own colours over these. Words on a highlight that
 * a person chose keep the paper's ink, so that is passed on under names of its own.
 */
export const PAPER_STYLE = {
  ...palette,
  "--docs-paper-ink": palette["--foreground"],
  "--docs-paper-link": palette["--primary"],
} as CSSProperties;

/** The sheets behind the text, with what is printed in their margins. */
const Sheets = memo(function Sheets({ count, setup }: { count: number; setup: PageSetup }) {
  const { header, footer, numbers, total } = setup;
  return (
    <div className="docs-sheets" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => {
        const number = total ? `${index + 1} of ${count}` : index + 1;
        const at = (place: PageSetup["numbers"]) => numbers === place && <span>{number}</span>;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a sheet is its place
          <div key={index} className="docs-sheet">
            <p>
              <span>{header}</span>
              {at("top-right")}
            </p>
            <p data-centre={numbers === "bottom-center" || undefined}>
              <span>{footer}</span>
              {at("bottom-center")}
              {at("bottom-right")}
            </p>
          </div>
        );
      })}
    </div>
  );
});
const NOTHING: PageSetup = {};

/** Reserve the transformed page's exact size, including when its content grows. */
export function PageCanvas({
  zoom,
  title,
  light = false,
  setup = NOTHING,
  pages = false,
  children,
}: {
  zoom: number;
  title: string;
  /** Keep the page light where the suite is dark. */
  light?: boolean;
  /** The document's paper, and what is in its margins. */
  setup?: PageSetup;
  /** Show separate sheets instead of one endless page. */
  pages?: boolean;
  children?: ReactNode;
}) {
  const page = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(1056);
  const scale = Math.min(200, Math.max(50, zoom)) / 100;
  useLayoutEffect(() => {
    // Measuring is an enhancement: without ResizeObserver the page keeps its
    // default Letter-height reservation instead of failing the whole editor.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setHeight(entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height + 194);
    });
    // The layout effect runs after the article ref is attached.
    observer.observe(page.current as HTMLElement);
    return () => observer.disconnect();
  }, []);
  const paper = useMemo(() => {
    // A document from before there was a choice of paper keeps its endless page.
    if (!pages && !setup.paper) return undefined;
    const { pitch, ...lengths } = sheetPixels(setup);
    return {
      pitch,
      style: Object.fromEntries(
        Object.entries(lengths).map(([name, value]) => [`--docs-sheet-${name}`, `${value}px`]),
      ),
    };
  }, [setup, pages]);
  return (
    <div className="docs-page-wrap" data-zoom={zoom}>
      <div
        className="docs-page-scale"
        data-paper={paper && (setup.paper ? "chosen" : "printed")}
        data-pages={pages ? paper?.pitch : undefined}
        style={
          {
            "--docs-zoom": scale,
            "--docs-page-height": `${height}px`,
            "--docs-sheet-gap": `${SHEET_GAP}px`,
            ...paper?.style,
          } as CSSProperties
        }
      >
        <article
          ref={page}
          className="docs-page"
          aria-label="Document page"
          data-paper={light ? "light" : undefined}
          style={PAPER_STYLE}
        >
          {pages && paper && (
            <Sheets
              count={Math.max(1, Math.round((height + SHEET_GAP) / paper.pitch))}
              setup={setup}
            />
          )}
          <h1 className="sr-only">{title || "Untitled document"}</h1>
          <div className="docs-page-flow">{children}</div>
        </article>
      </div>
    </div>
  );
}
