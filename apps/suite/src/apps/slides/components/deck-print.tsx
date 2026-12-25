// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck } from "@jeswr/solid-slides";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { visibleSlides } from "../state/presentation";
import { SlideCanvas } from "./slide-canvas";

/** Printing goes ahead without pictures that take longer than this. */
const PICTURES_MS = 10_000;
/**
 * The slides as paper, one a page, kept beside the screen until printed: they have to be laid out
 * to fit their text, and their pictures loaded, before the browser takes its copy.
 */
export function DeckPrint({
  deck,
  print,
  notes = false,
  onDone,
}: {
  deck: Deck;
  /** Each slide with what to say about it, on the printer's own paper. */
  notes?: boolean;
  /** False when the browser's own Print is already running. */
  print: boolean;
  onDone: () => void;
}) {
  const pages = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const finish = () => done.current();
    addEventListener("afterprint", finish);
    let active = true;
    if (print)
      void (async () => {
        await document.fonts?.ready;
        const until = Date.now() + PICTURES_MS;
        while (active && pages.current?.querySelector("[data-sld-loading]") && Date.now() < until)
          await new Promise((resolve) => setTimeout(resolve, 80));
        // Pictures decode off the page; without this the first one can print blank.
        await Promise.allSettled(
          Array.from(pages.current?.querySelectorAll("img") ?? [], (image) => image.decode?.()),
        );
        if (active) window.print();
      })();
    return () => {
      active = false;
      removeEventListener("afterprint", finish);
    };
  }, [print]);
  const slides = visibleSlides(deck.slides);
  return createPortal(
    <div
      ref={pages}
      className="sld-print-deck"
      {...(notes ? { "data-notes": "" } : { "data-ratio": deck.aspectRatio })}
      aria-hidden="true"
      inert
    >
      {slides.map((slide, at) => (
        <div className="sld-print-page" key={slide.id}>
          <SlideCanvas slide={slide} deck={deck} mode="print" />
          {notes && (
            <div className="sld-print-notes">
              <p>
                {deck.name} · {at + 1} of {slides.length}
              </p>
              {slide.notes?.trim() && <p>{slide.notes.trim()}</p>}
            </div>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
