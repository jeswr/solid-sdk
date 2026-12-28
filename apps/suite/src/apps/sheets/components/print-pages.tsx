// AUTHORED-BY Claude Opus 5.6
"use client";
import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PrintJob } from "../lib/print/job";
import { type PageWords, PrintedPage } from "./print-page";

/** Pages made at a time, so that a long print never holds up the window. */
const STEP = 5;
/** Printing goes ahead without pictures that take longer than this. */
const PICTURES_MS = 5000;

const Some = memo(function Some({
  job,
  from,
  to,
  words,
}: {
  job: PrintJob;
  from: number;
  to: number;
  words: PageWords;
}) {
  return Array.from({ length: to - from }, (_, offset) => from + offset).map((index) => (
    <PrintedPage key={index} job={job} index={index} words={words} />
  ));
});

/**
 * The pages as the printer gets them, beside the screen's own content, which they replace on
 * paper. Nothing of them shows on the screen.
 */
export function PrintPages({
  job,
  words,
  at,
  cut,
  onStep,
  onReady,
}: {
  job: PrintJob;
  words: PageWords;
  /** Make only this many, all at once: the browser is already printing. */
  at?: number;
  /** Said on a last page where not every page is printed. */
  cut?: string | undefined;
  onStep?: (made: number) => void;
  onReady?: () => void;
}) {
  const total = Math.min(at ?? Number.POSITIVE_INFINITY, job.plan.pages.length);
  const [made, setMade] = useState(at === undefined ? Math.min(STEP, total) : total);
  const host = useRef<HTMLDivElement>(null);
  const told = useRef({ onStep, onReady });
  told.current = { onStep, onReady };
  useEffect(() => {
    if (at !== undefined) return;
    told.current.onStep?.(made);
    if (made < total) {
      const timer = setTimeout(() => setMade(Math.min(made + STEP, total)));
      return () => clearTimeout(timer);
    }
    let live = true;
    void (async () => {
      await document.fonts?.ready;
      // Pictures decode off the page; without this the first one can print blank.
      const pictures = Array.from(host.current?.querySelectorAll("img") ?? [], (image) =>
        image.decode?.(),
      );
      const enough = new Promise((resolve) => setTimeout(resolve, PICTURES_MS));
      if (pictures.length) await Promise.race([Promise.allSettled(pictures), enough]);
      if (live) told.current.onReady?.();
    })();
    return () => {
      live = false;
    };
  }, [at, made, total]);
  const { paper, landscape } = job.options;
  return createPortal(
    <div ref={host} className="sht-print" data-paper={`${paper}-${landscape ? "wide" : "tall"}`}>
      {Array.from({ length: Math.ceil(made / STEP) }, (_, index) => (
        <Some
          // biome-ignore lint/suspicious/noArrayIndexKey: pages are known by their number
          key={index}
          job={job}
          words={words}
          from={index * STEP}
          to={Math.min((index + 1) * STEP, made)}
        />
      ))}
      {cut && (
        <div
          className="sht-paper"
          style={{ width: job.plan.paper.width, height: job.plan.paper.height }}
        >
          <p className="sht-print-cut">{cut}</p>
        </div>
      )}
    </div>,
    document.body,
  );
}
