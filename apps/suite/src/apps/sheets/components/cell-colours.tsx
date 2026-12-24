// AUTHORED-BY Claude Opus 5.6
"use client";
import { CELL_FILLS, CELL_INKS } from "@jeswr/solid-sheets";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import type { SheetEngine } from "../lib/contract";
import { type CellLook, FONT_SIZES } from "../lib/engine/commands";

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
  const group = (
    name: string,
    colours: Record<string, string | null>,
    look: (value: string | null) => CellLook,
  ) => (
    <fieldset className="sht-colours">
      <legend>{name}</legend>
      {Object.entries(colours).map(([label, value]) => (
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
        {group("Fill", CELL_FILLS, (fill) => ({ fill }))}
        {group("Text", CELL_INKS, (text) => ({ text }))}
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
