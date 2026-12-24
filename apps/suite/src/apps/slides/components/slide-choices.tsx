// AUTHORED-BY Claude Opus 5.6
"use client";
/** Choosing a layout or theme by what it looks like. */
import {
  type Deck,
  FONT_PAIRS,
  FONTS,
  isColour,
  LAYOUTS,
  PALETTES,
  type Slide,
  THEME_FONTS,
  THEMES,
  TRANSITIONS,
} from "@jeswr/solid-slides";
import { Label, RadioGroup, RadioGroupItem } from "@jeswr/suite-ui";
import { Check, Pipette } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useId } from "react";
import {
  ACCENTS,
  FONTS_LABELS,
  LAYOUT_LABELS,
  type Look,
  type Regions,
  regions,
  slideHeight,
  THEME_LABELS,
  TRANSITION_LABELS,
} from "../lib/design";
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
/** A change to how the whole presentation looks; undefined goes back to the theme's own. */
export type LookChange = Partial<{
  [Field in "theme" | "fonts" | "accent" | "transition"]: Deck[Field] | undefined;
}>;
export function ThemeChoices({
  deck,
  onLook,
}: {
  deck: Look;
  onLook: (change: LookChange) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser.
    <div className="sld-choices" role="group" aria-label="Theme" onKeyDown={moveWithin}>
      {THEMES.map((theme) => (
        <button
          key={theme}
          type="button"
          className="sld-choice"
          aria-pressed={deck.theme === theme}
          onClick={() => onLook({ theme })}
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
export function FontChoices({ deck, onLook }: Parameters<typeof ThemeChoices>[0]) {
  const id = useId();
  const chosen = deck.fonts ?? THEME_FONTS[deck.theme];
  return (
    <div className="sld-look">
      <h3 id={id}>Fonts</h3>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a grid in every browser. */}
      <div className="sld-fonts" role="group" aria-labelledby={id} onKeyDown={moveWithin}>
        {FONTS.map((fonts) => (
          <button
            key={fonts}
            type="button"
            aria-pressed={chosen === fonts}
            onClick={() => onLook({ fonts })}
          >
            <span aria-hidden="true">
              <b data-typeface={FONT_PAIRS[fonts].heading}>A</b>
              <span data-typeface={FONT_PAIRS[fonts].body}>a</span>
            </span>
            <span>{FONTS_LABELS[fonts]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
export function AccentChoices({ deck, onLook }: Parameters<typeof ThemeChoices>[0]) {
  const id = useId();
  const own = isColour(deck.accent) ? deck.accent.toLowerCase() : undefined;
  const custom = own !== undefined && !ACCENTS.some(([, colour]) => colour === own);
  return (
    <div className="sld-look">
      <h3 id={id}>Accent colour</h3>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a flex row in every browser. */}
      <div className="sld-accents" role="group" aria-labelledby={id}>
        <button
          type="button"
          data-own=""
          aria-pressed={own === undefined}
          onClick={() => onLook({ accent: undefined })}
        >
          From theme
        </button>
        {ACCENTS.map(([name, colour]) => (
          <button
            key={colour}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={own === colour}
            style={{ "--swatch": colour } as CSSProperties}
            onClick={() => onLook({ accent: colour })}
          >
            {own === colour && <Check aria-hidden="true" size={16} strokeWidth={3} />}
          </button>
        ))}
        <label
          title="Your own colour"
          data-chosen={custom || undefined}
          style={custom ? ({ "--swatch": own } as CSSProperties) : undefined}
        >
          <Pipette aria-hidden="true" size={15} />
          <input
            type="color"
            aria-label="Your own colour"
            value={own ?? PALETTES[deck.theme].accent}
            onChange={(event) => onLook({ accent: event.target.value })}
          />
        </label>
      </div>
    </div>
  );
}
const AT_ONCE = "none";
export function TransitionChoice({
  value,
  onLook,
}: {
  value: Deck["transition"];
  onLook: (change: LookChange) => void;
}) {
  const id = useId();
  return (
    <fieldset className="sld-ratio">
      <legend>Moving between slides when presenting</legend>
      <RadioGroup
        value={value ?? AT_ONCE}
        onValueChange={(chosen) =>
          onLook({ transition: TRANSITIONS.find((transition) => transition === chosen) })
        }
      >
        {([AT_ONCE, ...TRANSITIONS] as const).map((choice) => (
          <div key={choice}>
            <RadioGroupItem id={`${id}-${choice}`} value={choice} />
            <Label htmlFor={`${id}-${choice}`}>
              {choice === AT_ONCE ? "At once" : TRANSITION_LABELS[choice]}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
