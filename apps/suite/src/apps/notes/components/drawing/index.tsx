// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** Drawings in Notes: the button, the drawing surface, and a drawing in a new note. */
import { IconButton } from "@jeswr/suite-ui";
import { Brush, Pencil } from "lucide-react";
import { useState } from "react";
import type { Drawing } from "../../lib/drawing/strokes";
import type { CaptureImage } from "../../lib/ui/capture";
import { NoteCover } from "../note-cover";
import { DrawingDialog } from "./drawing-dialog";

export { DrawingDialog };
/** The drawing that is open: a new one, or the one of `of`. */
export interface OpenDrawing<T> {
  drawing?: Drawing;
  of?: T;
}

export function DrawButton(props: { disabled: boolean; size: number; onClick: () => void }) {
  const { size, ...button } = props;
  return (
    <IconButton label="Draw" variant="ghost" {...button}>
      <Brush size={size} aria-hidden="true" />
    </IconButton>
  );
}

/** An image of a note that is being written. A drawing opens again when it is pressed. */
export function CapturedDrawing({
  image,
  number,
  disabled,
  fetchImpl,
  onOpen,
}: {
  image: CaptureImage;
  number: number;
  disabled: boolean;
  fetchImpl: typeof fetch;
  onOpen: (open: OpenDrawing<CaptureImage>) => void;
}) {
  const [drawing, found] = useState<Drawing>();
  return (
    <span className="notes-captured-drawing">
      <NoteCover src={image.picture ?? image.src} alt="" fetchImpl={fetchImpl} onDrawing={found} />
      {drawing && (
        <IconButton
          label={`Change drawing ${number}`}
          variant="ghost"
          disabled={disabled}
          onClick={() => onOpen({ drawing, of: image })}
        >
          <Pencil size={16} aria-hidden="true" />
        </IconButton>
      )}
    </span>
  );
}
