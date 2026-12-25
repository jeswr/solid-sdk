// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
import { tokens } from "@jeswr/suite-ui";
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";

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

/** Reserve the transformed page's exact size, including when its content grows. */
export function PageCanvas({
  zoom,
  title,
  light = false,
  children,
}: {
  zoom: number;
  title: string;
  /** Keep the page light where the suite is dark. */
  light?: boolean;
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
  return (
    <div className="docs-page-wrap" data-zoom={zoom}>
      <div
        className="docs-page-scale"
        style={{ "--docs-zoom": scale, "--docs-page-height": `${height}px` } as CSSProperties}
      >
        <article
          ref={page}
          className="docs-page"
          aria-label="Document page"
          data-paper={light ? "light" : undefined}
          style={PAPER_STYLE}
        >
          <h1 className="sr-only">{title || "Untitled document"}</h1>
          {children}
        </article>
      </div>
    </div>
  );
}
