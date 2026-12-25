// AUTHORED-BY Claude Opus 5.6
"use client";
/** Drawings in Notes: the button, the drawing surface, and changing a drawing that is there. */
import { IconButton } from "@jeswr/suite-ui";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Brush, Pencil } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { insertionAnchor } from "@/apps/docs/lib/editor/insertion-anchor";
import { DRAWING_BYTES, strokesIn } from "../../lib/drawing/png";
import type { Drawing } from "../../lib/drawing/strokes";
import { readCappedBlob } from "../../lib/images";
import type { CaptureImage } from "../../lib/ui/capture";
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
      if (!response.ok) return;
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
  children,
}: {
  image: CaptureImage;
  number: number;
  disabled: boolean;
  fetchImpl: typeof fetch;
  onOpen: (open: OpenDrawing<CaptureImage>) => void;
  children: ReactNode;
}) {
  const drawing = useDrawingAt(image.picture ?? mayBeDrawing(image.src), fetchImpl);
  return (
    <span className="notes-captured-drawing">
      {children}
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
) {
  const [picked, setPicked] = useState<Picked>();
  /** Pressed while its strokes were not read yet. */
  const [pressed, setPressed] = useState<string>();
  const [open, setOpen] = useState<OpenDrawing<Picked>>();
  const anchor = useRef<ReturnType<typeof insertionAnchor>>(undefined);
  const drawing = useDrawingAt(enabled && picked ? mayBeDrawing(picked.src) : undefined, fetchImpl);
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
    const src = file ? await upload(file) : undefined;
    if (!editor || editor.isDestroyed || !editor.isEditable) throw new Error("The note is closed");
    const of = open?.of;
    let changed = false;
    editor.commands.command(({ tr, state }) => {
      state.doc.descendants((node, position) => {
        if (!of || node.type.name !== "image" || node.attrs.src !== of.src) return;
        // A height that was stored belongs to the old shape.
        const attrs = { ...node.attrs, alt, ...(src ? { src, height: null } : {}) };
        tr.setNodeMarkup(position, undefined, attrs);
        changed = true;
      });
      return changed;
    });
    if (changed || !src) return;
    // After what is selected, which stays as it is. Also when somebody took the old one out.
    const at = anchor.current;
    at?.insert(() =>
      editor.commands.insertContentAt(at.selection.to, { type: "image", attrs: { src, alt } }),
    );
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
          setOpen(undefined);
          // Where the writing was, unless a phone would bring up its keyboard for it.
          if (!matchMedia("(pointer: coarse)").matches) editor?.commands.focus();
        }}
      />
    ),
  };
}
