// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** Drawings in Notes: the button, the drawing surface, and changing a drawing that is there. */
import { IconButton } from "@jeswr/suite-ui";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Brush, Pencil } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { insertionAnchor } from "@/apps/docs/lib/editor/insertion-anchor";
import { DRAWING_BYTES, strokesIn } from "../../lib/drawing/png";
import type { Drawing } from "../../lib/drawing/strokes";
import { noteImageSource, readCappedBlob } from "../../lib/images";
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

/** The drawing in the picture at this address. Undefined for other pictures, and until it is read. */
function useDrawingAt(src: string | undefined, fetchImpl: typeof fetch): Drawing | undefined {
  const [found, setFound] = useState<{ src: string; drawing: Drawing | undefined }>();
  const http = useRef(fetchImpl);
  http.current = fetchImpl;
  useEffect(() => {
    if (!src) return;
    const abort = new AbortController();
    const { signal } = abort;
    const read = async () => {
      const response = await http.current(src, { signal, redirect: "error" });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      const drawing = await strokesIn(await readCappedBlob(response, DRAWING_BYTES));
      if (!signal.aborted) setFound({ src, drawing });
    };
    // It stays a picture. Selecting it again asks again.
    void read().catch(() => {});
    return () => abort.abort();
  }, [src]);
  return found?.src === src ? found?.drawing : undefined;
}
/** Drawings are kept as PNG, so no other picture is read to look for one. */
const mayBeDrawing = (src: string) => (/\.png$/i.test(src) ? src : undefined);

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

interface Picked {
  src: string;
  alt: string;
}
const pickedIn = (editor: Editor): Picked | undefined => {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") return;
  return { src: String(selection.node.attrs.src), alt: String(selection.node.attrs.alt ?? "") };
};

/**
 * Drawing in an open note. A press on a drawing opens it, and so does `change`, which is there
 * while one is selected. A changed drawing is a new picture that takes the old one's place, so
 * whoever has the note gets the new one and loses the old one, as with any picture.
 */
export function useNoteDrawing(
  editor: Editor | null,
  enabled: boolean,
  fetchImpl: typeof fetch,
  upload: (file: File) => Promise<string>,
  podRoot: string,
) {
  const [picked, setPicked] = useState<Picked>();
  /** Pressed while its strokes were not read yet. */
  const [pressed, setPressed] = useState<string>();
  const [open, setOpen] = useState<OpenDrawing<Picked>>();
  const anchor = useRef<ReturnType<typeof insertionAnchor>>(undefined);
  const src = enabled && picked && noteImageSource(picked.src, podRoot);
  const drawing = useDrawingAt(src ? mayBeDrawing(src) : undefined, fetchImpl);
  const start = useCallback(
    (next: OpenDrawing<Picked>) => {
      if (!editor) return;
      anchor.current?.release();
      anchor.current = insertionAnchor(editor);
      setPressed(undefined);
      setOpen(next);
    },
    [editor],
  );
  useEffect(() => {
    if (!editor) return;
    const follow = () => {
      const next = pickedIn(editor);
      setPicked((now) => (now?.src === next?.src && now?.alt === next?.alt ? now : next));
      if (!next) setPressed(undefined);
    };
    // A note that starts with a drawing opens with it selected.
    follow();
    const { dom } = editor.view;
    const press = (event: MouseEvent) => {
      const next = pickedIn(editor);
      if (next && (event.target as Element).matches("img")) setPressed(next.src);
    };
    editor.on("transaction", follow);
    dom.addEventListener("click", press);
    return () => {
      editor.off("transaction", follow);
      dom.removeEventListener("click", press);
      anchor.current?.release();
    };
  }, [editor]);
  useEffect(() => {
    if (enabled && drawing && picked && pressed === picked.src) start({ drawing, of: picked });
  }, [enabled, drawing, picked, pressed, start]);
  const save = async (file: File | undefined, alt: string) => {
    const at = anchor.current;
    if (!editor?.isEditable || !at) throw new Error("The note is closed");
    const src = file ? await upload(file) : undefined;
    if (editor.isDestroyed || !editor.isEditable || anchor.current !== at)
      throw new Error("The note is closed");
    const of = open?.of;
    // The same PNG may be in this note twice. Follow the selected copy through edits.
    const selected = at.selection;
    if (
      of &&
      selected instanceof NodeSelection &&
      selected.node.type.name === "image" &&
      selected.node.attrs.src === of.src &&
      (selected.node.attrs.alt ?? "") === of.alt
    ) {
      const attrs = { ...selected.node.attrs, alt, ...(src ? { src, height: null } : {}) };
      editor.view.dispatch(editor.state.tr.setNodeMarkup(selected.from, undefined, attrs));
      return;
    }
    // Keep intervening changes. Insert beside the selection, even if another writer
    // replaced our original while we were drawing or changing its description.
    at.insert(() => {
      if (
        !editor.commands.insertContentAt(at.selection.to, {
          type: "image",
          attrs: { src: src ?? of?.src, alt },
        })
      )
        throw new Error("Couldn't insert drawing");
    });
  };
  return {
    draw: () => start({}),
    change: drawing && picked ? () => start({ drawing, of: picked }) : undefined,
    dialog: open && (
      <DrawingDialog
        drawing={open.drawing}
        alt={open.of?.alt}
        onSave={save}
        onClose={() => {
          anchor.current?.release();
          anchor.current = undefined;
          setOpen(undefined);
          // Where the writing was, unless a phone would bring up its keyboard for it.
          if (!window.matchMedia("(pointer: coarse)").matches) editor?.commands.focus();
        }}
      />
    ),
  };
}
