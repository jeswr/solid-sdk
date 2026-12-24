// AUTHORED-BY Claude Opus 5.6
"use client";
/** Choosing a layout or theme by what it looks like. */
import { type Deck, LAYOUTS, type Slide, THEMES } from "@jeswr/solid-slides";
import type { KeyboardEvent } from "react";
import { LAYOUT_LABELS, type Regions, regions, slideHeight, THEME_LABELS } from "../lib/design";
import { SlideCanvas } from "./slide-canvas";

/** Arrow keys move between the pictures; Tab leaves them, as in any toolbar. */
function moveWithin(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  const next = buttons.indexOf(document.activeElement as HTMLButtonElement) + step;
  event.preventDefault();
  buttons[(next + buttons.length) % buttons.length]?.focus();
}
/** A layout as grey shapes: where the title, text and picture go. */
function LayoutPicture({ layout }: { layout: Slide["layout"] }) {
  const boxes: Regions = regions(layout, "16:9", {
    text: layout !== "image",
    media: layout === "image" ? 1 : 0,
  });
  const height = slideHeight("16:9");
  const line = { title: 58, section: 58 }[layout as "title"] ?? 34;
  return (
    <svg
      viewBox={`0 0 960 ${height}`}
      className="sld-layout-picture"
      data-layout={layout}
      aria-hidden="true"
    >
      {boxes.title && (
        <rect
          className="sld-shape-title"
          x={boxes.title.x}
          y={
            layout === "title" || layout === "section"
              ? boxes.title.y + boxes.title.h - line - 10
              : boxes.title.y + (boxes.title.h - line) / 2
          }
          width={boxes.title.w * 0.62}
          height={line}
        />
      )}
      {[boxes.body, boxes.second].map(
        (box, column) =>
          box &&
          [0, 1, 2, 3].slice(0, layout === "title" || layout === "section" ? 1 : 4).map((row) => (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed decorative rows.
              key={`${column}-${row}`}
              className="sld-shape-text"
              x={box.x}
              y={box.y + 14 + row * 74}
              width={box.w * (0.92 - (row % 3) * 0.12)}
              height={26}
            />
          )),
      )}
      {layout === "image" && boxes.media[0] && (
        <g className="sld-shape-picture">
          <rect
            x={boxes.media[0].x}
            y={boxes.media[0].y}
            width={boxes.media[0].w}
            height={boxes.media[0].h}
          />
          <path d="M150 480l210-190 130 110 90-70 220 150z" />
          <circle cx="700" cy="240" r="36" />
        </g>
      )}
    </svg>
  );
}
export function LayoutChoices({
  label,
  value,
  onChoose,
}: {
  label: string;
  value?: Slide["layout"] | undefined;
  onChoose: (layout: Slide["layout"]) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser.
    <div className="sld-choices" role="group" aria-label={label} onKeyDown={moveWithin}>
      {LAYOUTS.map((layout) => (
        <button
          key={layout}
          type="button"
          className="sld-choice"
          aria-pressed={value === undefined ? undefined : value === layout}
          onClick={() => onChoose(layout)}
        >
          <LayoutPicture layout={layout} />
          <span>{LAYOUT_LABELS[layout]}</span>
        </button>
      ))}
    </div>
  );
}
const SPECIMEN: Slide = {
  id: "specimen",
  position: 0,
  layout: "title-and-body",
  title: "Heading",
  body: "- First point\n- Second point",
};
export function ThemeChoices({
  value,
  onChoose,
}: {
  value: Deck["theme"];
  onChoose: (theme: Deck["theme"]) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser.
    <div className="sld-choices" role="group" aria-label="Theme" onKeyDown={moveWithin}>
      {THEMES.map((theme) => (
        <button
          key={theme}
          type="button"
          className="sld-choice"
          aria-pressed={value === theme}
          onClick={() => onChoose(theme)}
        >
          <span aria-hidden="true" inert>
            <SlideCanvas slide={SPECIMEN} deck={{ theme, aspectRatio: "16:9" }} mode="thumbnail" />
          </span>
          <span>{THEME_LABELS[theme]}</span>
        </button>
      ))}
    </div>
  );
}
