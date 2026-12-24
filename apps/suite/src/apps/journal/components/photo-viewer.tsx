// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { useJournal } from "../state/journal-context";
import { Photo } from "./photo";

/** How far a finger moves sideways, in CSS pixels, to turn to another photo. */
const SWIPE = 48;

/** One entry's photos, one at a time over the whole screen. */
export function PhotoViewer({
  images,
  index,
  day,
  show,
  close,
  returnFocus,
}: {
  images: readonly string[];
  index: number;
  /** The entry's day, for the name of a saved file. */
  day: string;
  show: (index: number) => void;
  close: () => void;
  returnFocus: () => void;
}) {
  const { photo } = useJournal();
  const finger = useRef<{ x: number; y: number } | undefined>(undefined);
  const url = images[index] as string;
  const turn = (by: number) => {
    if (images[index + by]) show(index + by);
  };
  useEffect(() => {
    // The next ones are read already when they are turned to.
    for (const near of [images[index + 1], images[index - 1]])
      if (near) photo(near).catch(() => {});
  }, [images, index, photo]);
  const save = async () => {
    try {
      const blob = await photo(url);
      const type = blob.type.slice(6).replace("jpeg", "jpg");
      await saveBlob(blob, `journal-${day}-${index + 1}.${type}`, blob.type);
    } catch {
      toast.error("Couldn't download the photo. Check your connection and try again.");
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="jn-viewer"
        showCloseButton={false}
        // Focus on a button shows its name, and Escape then closes only that.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        onKeyDown={(event) => {
          // The entry behind this turns with the same keys.
          event.stopPropagation();
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.key === "ArrowLeft") turn(-1);
          else if (event.key === "ArrowRight") turn(1);
        }}
        onTouchStart={({ touches }) => {
          const touch = touches[0];
          // Two fingers zoom, and one moves about a photo that is zoomed in.
          finger.current =
            touch && touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1
              ? { x: touch.clientX, y: touch.clientY }
              : undefined;
        }}
        onTouchEnd={({ changedTouches }) => {
          const from = finger.current;
          const touch = changedTouches[0];
          finger.current = undefined;
          if (!from || !touch) return;
          const across = touch.clientX - from.x;
          if (Math.abs(across) < SWIPE || Math.abs(touch.clientY - from.y) > Math.abs(across))
            return;
          turn(across < 0 ? 1 : -1);
        }}
      >
        <header className="jn-viewer-bar">
          <IconButton label="Close photo" variant="ghost" onClick={close}>
            <X size={20} aria-hidden="true" />
          </IconButton>
          <DialogTitle className="jn-viewer-title" aria-live="polite">
            {images.length > 1 ? `Photo ${index + 1} of ${images.length}` : "Photo"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {images.length > 1
              ? "Swipe, or press the left and right arrow keys, to see the others."
              : "From your journal entry."}
          </DialogDescription>
          <IconButton label="Download photo" variant="ghost" onClick={() => void save()}>
            <Download size={20} aria-hidden="true" />
          </IconButton>
        </header>
        <div className="jn-viewer-photo">
          <Photo key={url} url={url} number={index + 1} />
        </div>
        {images.length > 1 && (
          <>
            <IconButton
              label="Previous photo"
              variant="outline"
              className="jn-viewer-previous"
              disabled={index === 0}
              onClick={() => turn(-1)}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Next photo"
              variant="outline"
              className="jn-viewer-next"
              disabled={index === images.length - 1}
              onClick={() => turn(1)}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
