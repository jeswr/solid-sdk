// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import type { SheetEngine } from "../lib/contract";
import { type CellLook, FONT_SIZES } from "../lib/engine/commands";

const FILLS: [string, string | null][] = [
  ["No fill", null],
  ["Yellow", "#fff2cc"],
  ["Green", "#d9ead3"],
  ["Blue", "#cfe2f3"],
  ["Purple", "#e0d7f0"],
  ["Pink", "#f9d5df"],
  ["Red", "#f4cccc"],
  ["Orange", "#fce5cd"],
  ["Grey", "#d9d9d9"],
  ["Black", "#1f1f1f"],
];
const INKS: [string, string | null][] = [
  ["Automatic", null],
  ["Black", "#000000"],
  ["Grey", "#666666"],
  ["Red", "#c00000"],
  ["Orange", "#b45f06"],
  ["Green", "#256d1b"],
  ["Blue", "#1155cc"],
  ["Purple", "#674ea7"],
  ["Pink", "#a61c5c"],
  ["White", "#ffffff"],
];

/** The colours and the size of the selected cells, for menus and for phones, with no toolbar. */
export function CellColours({
  engine,
  onClose,
}: {
  engine: SheetEngine | null;
  onClose: () => void;
}) {
  const choose = (look: CellLook) => {
    void engine?.setLook?.(look);
    onClose();
  };
  const group = (name: string, colours: typeof FILLS, look: (value: string | null) => CellLook) => (
    <fieldset className="sht-colours">
      <legend>{name}</legend>
      {colours.map(([label, value]) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={label}
          data-none={value === null || undefined}
          style={{ background: value ?? undefined }}
          onClick={() => choose(look(value))}
        />
      ))}
    </fieldset>
  );
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        // Back to the cells, where Ctrl+Z takes the colour away again.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine?.focus?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>Colours and size</DialogTitle>
          <DialogDescription>For the cells you selected.</DialogDescription>
        </DialogHeader>
        {group("Fill", FILLS, (fill) => ({ fill }))}
        {group("Text", INKS, (text) => ({ text }))}
        <fieldset className="sht-colours sht-sizes">
          <legend>Text size</legend>
          {FONT_SIZES.map((size) => (
            <button key={size} type="button" onClick={() => choose({ size })}>
              {size}
            </button>
          ))}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
