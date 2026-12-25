// AUTHORED-BY Claude Opus 5.6
import { type DragEvent, useState } from "react";

const brings = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes("Files");
/** Files dropped anywhere on an element that gets `area`. `over` while some are held above it. */
export function useFileDrop(take: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  const area = {
    // Without this the browser would leave the app to open the file.
    onDragOver(event: DragEvent) {
      if (!brings(event)) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave({ relatedTarget, currentTarget }: DragEvent) {
      if (!(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) setOver(false);
    },
    onDrop(event: DragEvent) {
      setOver(false);
      if (!brings(event)) return;
      event.preventDefault();
      take([...event.dataTransfer.files]);
    },
  };
  return { over, area };
}
