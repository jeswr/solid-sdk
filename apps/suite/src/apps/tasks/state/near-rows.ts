// AUTHORED-BY Claude Opus 5.6
import { useCallback, useEffect, useRef, useState } from "react";

/** Rows at the top of a table that are always complete, so a short list never changes.
 * Every change to a task draws the complete rows again, so more of them make each one slower. */
export const FIRST_ROWS = 30;
/** How far beyond the visible part of the list rows are completed, about a screen. */
const MARGIN = "800px 0px";

/**
 * A full row carries menus, popovers and drag and drop, which makes a change to a list of a
 * thousand rows take seconds to draw. Rows far down the page are therefore drawn as a title and
 * date (`LightRow`) until the reader comes near. Once completed, a row stays complete: turning it
 * back could lose an open menu or a half-typed title.
 */
export function useNearRows() {
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const completed = useRef(new Set<string>());
  const observer = useRef<IntersectionObserver | undefined>(undefined);
  const rendered = useRef<readonly string[]>([]);
  useEffect(() => {
    for (const url of rendered.current) completed.current.add(url);
  });
  useEffect(() => () => observer.current?.disconnect(), []);
  /** Ref for a light row: asks for the full row once the light one comes near. */
  const watch = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    observer.current ??= new IntersectionObserver(
      (entries) => {
        const urls = entries.flatMap(({ isIntersecting, target }) =>
          isIntersecting ? ((target as HTMLElement).dataset.tskRow ?? []) : [],
        );
        if (urls.length) setNear((near) => new Set([...near, ...urls]));
      },
      { root: node.closest("main"), rootMargin: MARGIN },
    );
    observer.current.observe(node);
    return () => observer.current?.unobserve(node);
  }, []);
  /** The rows of this table to draw in full. */
  const complete = (urls: readonly string[]): ReadonlySet<string> => {
    const full =
      typeof IntersectionObserver === "undefined"
        ? urls
        : urls.filter(
            (url, index) => index < FIRST_ROWS || near.has(url) || completed.current.has(url),
          );
    rendered.current = full;
    return new Set(full);
  };
  return { complete, watch };
}
