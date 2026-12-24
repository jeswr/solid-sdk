// AUTHORED-BY Claude Opus 5.6
"use client";
/** The choices that need more than a list: a colour, borders, and the size of rows and columns. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { Ban, Check } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import {
  COLOUR_ROWS,
  type Colour,
  colourName,
  readColour,
  recentColours,
  rememberColour,
} from "../lib/colours";
import type { SheetEngine } from "../lib/contract";
import type { CellLook } from "../lib/engine/bar";
import {
  BORDER_LINES,
  BORDERS,
  type BorderLine,
  type BorderPlace,
  type SheetAction,
} from "../lib/engine/commands";

const ACROSS = 10;

/** Swatches with one Tab stop; the arrow keys move between them. */
function Swatches({
  label,
  colours,
  value,
  pick,
}: {
  label: string;
  colours: Colour[];
  value: string | undefined;
  pick: (value: string) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const chosen = colours.findIndex((colour) => colour.value === value);
  const [at, setAt] = useState(Math.max(0, chosen));
  const move = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -ACROSS, ArrowDown: ACROSS }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = at + step;
    if (next < 0 || next >= colours.length) return;
    setAt(next);
    group.current?.querySelectorAll<HTMLElement>("button")[next]?.focus();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons, not form fields
    <div ref={group} className="sht-swatches" role="group" aria-label={label} onKeyDown={move}>
      {colours.map((colour, index) => (
        <button
          key={colour.value}
          type="button"
          tabIndex={index === at ? 0 : -1}
          aria-label={colour.name}
          aria-pressed={colour.value === value}
          title={colour.name}
          style={{ background: colour.value }}
          onFocus={() => setAt(index)}
          onClick={() => pick(colour.value)}
        >
          {colour.value === value && <Check aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** Palette, recent colours, one of the person's own, and none. */
export function ColourPanel({
  value,
  none,
  pick,
}: {
  value: string | undefined;
  /** What it is called to have no colour. Left out where one is needed. */
  none?: string;
  pick: (value: string | undefined) => void;
}) {
  const id = useId();
  const current = readColour(value);
  const [recent] = useState(recentColours);
  const [own, setOwn] = useState(current ?? "#000000");
  const typed = readColour(own);
  const choose = (colour: string) => {
    rememberColour(colour);
    pick(colour);
  };
  return (
    <div className="sht-colours">
      {none && (
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={!current}
          onClick={() => pick(undefined)}
          className="sht-colour-none"
        >
          <Ban aria-hidden="true" />
          {none}
        </Button>
      )}
      <Swatches label="Colours" colours={COLOUR_ROWS.flat()} value={current} pick={choose} />
      {recent.length > 0 && (
        <>
          <h3>Recent</h3>
          <Swatches
            label="Recent colours"
            colours={recent.map((colour) => ({ value: colour, name: colourName(colour) }))}
            value={current}
            pick={choose}
          />
        </>
      )}
      <form
        className="sht-colour-own"
        onSubmit={(event) => {
          event.preventDefault();
          if (typed) choose(typed);
        }}
      >
        <label htmlFor={`${id}-own`}>Your own</label>
        <input
          type="color"
          aria-label="Pick your own colour"
          value={typed ?? "#000000"}
          onChange={(event) => setOwn(event.target.value)}
        />
        <Input
          id={`${id}-own`}
          value={own}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!typed}
          onChange={(event) => setOwn(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!typed}>
          Use
        </Button>
      </form>
    </div>
  );
}

/** Which lines of a 2 by 2 block each choice draws. */
const DRAWN: Record<BorderPlace, string> = {
  all: "M2 2H14V14H2ZM8 2V14M2 8H14",
  inside: "M8 2V14M2 8H14",
  horizontal: "M2 8H14",
  vertical: "M8 2V14",
  outside: "M2 2H14V14H2Z",
  left: "M2 2V14",
  top: "M2 2H14",
  right: "M14 2V14",
  bottom: "M2 14H14",
  none: "",
};

export function BorderIcon({ place }: { place: BorderPlace }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d={DRAWN.all} strokeOpacity="0.45" strokeDasharray="1 2" />
      <path d={DRAWN[place]} strokeWidth="1.75" />
    </svg>
  );
}

/** Lines are drawn as soon as a place is chosen, in the line and colour shown. */
export function BorderPanel({ engine }: { engine: SheetEngine | null }) {
  const id = useId();
  const [line, setLine] = useState<BorderLine>("Thin");
  const [colour, setColour] = useState("#000000");
  const [colours, setColours] = useState(false);
  return (
    <div className="sht-borders">
      {/* biome-ignore lint/a11y/useSemanticElements: buttons, not form fields */}
      <div role="group" aria-label="Where to draw lines" className="sht-border-places">
        {(Object.keys(BORDERS) as BorderPlace[]).map((place) => (
          <Button
            key={place}
            variant="ghost"
            size="icon"
            aria-label={BORDERS[place]}
            title={BORDERS[place]}
            onClick={() => void engine?.change?.({ kind: "borders", place, line, colour })}
          >
            <BorderIcon place={place} />
          </Button>
        ))}
      </div>
      <div className="sht-border-look">
        <label htmlFor={`${id}-line`}>Line</label>
        <select
          id={`${id}-line`}
          value={line}
          onChange={(event) => setLine(event.target.value as BorderLine)}
        >
          {Object.keys(BORDER_LINES).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={colours}
          onClick={() => setColours(!colours)}
        >
          <span className="sht-colour-dot" style={{ background: colour }} aria-hidden="true" />
          Line colour
        </Button>
      </div>
      {colours && (
        <ColourPanel
          value={colour}
          pick={(next) => {
            if (next) setColour(next);
            setColours(false);
          }}
        />
      )}
    </div>
  );
}

export type FormatDialogName =
  | "textColour"
  | "fillColour"
  | "borders"
  | "rowHeight"
  | "columnWidth";

const TITLES: Record<FormatDialogName, string> = {
  textColour: "Text colour",
  fillColour: "Fill colour",
  borders: "Borders",
  rowHeight: "Row height",
  columnWidth: "Column width",
};

/** A colour for the selected cells' text or background. */
export function pickColour(
  engine: SheetEngine | null,
  kind: "textColour" | "fillColour",
  colour: string | undefined,
) {
  if (colour) return engine?.change?.({ kind, colour });
  return engine?.run?.(kind === "textColour" ? "noTextColour" : "noFillColour");
}

function SizeForm({
  rows,
  look,
  engine,
  close,
}: {
  rows: boolean;
  look: CellLook | undefined;
  engine: SheetEngine | null;
  close: () => void;
}) {
  const id = useId();
  const [size, setSize] = useState(
    String(Math.round((rows ? look?.rowHeight : look?.columnWidth) ?? (rows ? 24 : 88))),
  );
  const pixels = Number(size);
  const fits = pixels >= 2 && pixels <= 2000;
  const fit: SheetAction = rows ? "fitRows" : "fitColumns";
  return (
    <form
      className="sht-size-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!fits) return;
        void engine?.change?.({ kind: rows ? "rowHeight" : "columnWidth", pixels });
        close();
      }}
    >
      <label htmlFor={id}>{rows ? "Height in pixels" : "Width in pixels"}</label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={2}
        max={2000}
        value={size}
        onChange={(event) => setSize(event.target.value)}
        onFocus={(event) => event.target.select()}
      />
      <div className="sht-size-buttons">
        <Button
          variant="outline"
          onClick={() => {
            void engine?.run?.(fit);
            close();
          }}
        >
          Fit to data
        </Button>
        <Button type="submit" disabled={!fits}>
          Set {rows ? "height" : "width"}
        </Button>
      </div>
    </form>
  );
}

/** The same choices from the menus, where a phone reaches them too. */
export function FormatDialog({
  open,
  onClose,
  engine,
  look,
}: {
  open: FormatDialogName | undefined;
  onClose: () => void;
  engine: SheetEngine | null;
  look: CellLook | undefined;
}) {
  const sizes = open === "rowHeight" || open === "columnWidth";
  const count = open === "rowHeight" ? look?.rows : look?.columns;
  return (
    <Dialog open={open !== undefined} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="sht-format-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine?.focus?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>{open && TITLES[open]}</DialogTitle>
          <DialogDescription>
            {sizes && (count ?? 1) > 1
              ? `For the ${(count as number).toLocaleString()} selected ${open === "rowHeight" ? "rows" : "columns"}.`
              : `For the selected ${sizes ? (open === "rowHeight" ? "row" : "column") : "cells"}.`}
          </DialogDescription>
        </DialogHeader>
        {(open === "textColour" || open === "fillColour") && (
          <ColourPanel
            value={open === "textColour" ? look?.textColour : look?.fillColour}
            none={open === "textColour" ? "Automatic" : "No fill"}
            pick={(colour) => {
              void pickColour(engine, open, colour);
              onClose();
            }}
          />
        )}
        {open === "borders" && <BorderPanel engine={engine} />}
        {sizes && (
          <SizeForm
            key={open}
            rows={open === "rowHeight"}
            look={look}
            engine={engine}
            close={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
