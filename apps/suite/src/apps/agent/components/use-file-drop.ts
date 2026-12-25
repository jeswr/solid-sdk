// AUTHORED-BY Claude Opus 5.6
import { type DragEvent, useEffect, useState } from "react";

const brings = ({ dataTransfer }: Pick<DragEvent, "dataTransfer">) =>
  dataTransfer.types.includes("Files");
/** Files dropped anywhere on an element that gets `area`. `over` while some are held above it. */
export function useFileDrop(take: (files: File[]) => void) {
  const [over, setOver] = useState(false);
  // Beside it, the browser would leave the app to open the file, and what was typed would be lost.
  useEffect(() => {
    const refuse = (event: globalThis.DragEvent) => {
      const { dataTransfer, defaultPrevented } = event;
      if (defaultPrevented || !dataTransfer || !brings({ dataTransfer })) return;
      event.preventDefault();
      dataTransfer.dropEffect = "none";
    };
    addEventListener("dragover", refuse);
    addEventListener("drop", refuse);
    return () => {
      removeEventListener("dragover", refuse);
      removeEventListener("drop", refuse);
    };
  }, []);
  const area = {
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
