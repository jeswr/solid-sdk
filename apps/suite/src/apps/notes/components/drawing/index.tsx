// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** Drawings in Notes: the button, the drawing surface, and changing a drawing that is there. */
import { IconButton, toast } from "@jeswr/suite-ui";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Brush, Pencil } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { insertionAnchor } from "@/apps/docs/lib/editor/insertion-anchor";
import { editorDrawing } from "../../editor/drawing-images";
import { DRAWING_BYTES, strokesIn } from "../../lib/drawing/png";
import type { Drawing } from "../../lib/drawing/strokes";
import { ByteLimitError, noteImageSource, readCappedBlob } from "../../lib/images";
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

/** The selected picture may be an ordinary PNG, or its strokes may still be on their way. */
function useDrawingAt(
  src: string | undefined,
  fetchImpl: typeof fetch,
  version?: Promise<Drawing | undefined>,
) {
  const [found, setFound] = useState<{
    src: string;
    version?: Promise<Drawing | undefined> | undefined;
    drawing?: Drawing | undefined;
    problem?: string;
  }>();
  const [retrying, setRetrying] = useState<{ src: string; version: typeof version }>();
  const http = useRef(fetchImpl);
  http.current = fetchImpl;
  useEffect(() => {
    if (!src) return;
    const abort = new AbortController();
    const { signal } = abort;
    const read = async () => {
      if (version && version !== retrying?.version) return version;
      const response = await http.current(src, {
        signal,
        redirect: "error",
        cache: retrying?.src === src ? "reload" : "default",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw response;
      }
      return strokesIn(await readCappedBlob(response, DRAWING_BYTES));
    };
    void read()
      .then((drawing) => {
        if (!signal.aborted) setFound({ src, version, drawing });
      })
      .catch((error) => {
        if (signal.aborted) return;
        // Notes accepts ordinary photos that are larger than a drawing can be.
        if (error instanceof ByteLimitError) setFound({ src, version });
        else
          setFound({
            src,
            version,
            problem:
              error?.status === 403
                ? "You don't have access."
                : "Couldn't open this picture. Press it to try again.",
          });
      });
    return () => abort.abort();
  }, [src, retrying, version]);
  const result = found?.src === src && found?.version === version ? found : undefined;
  return {
    drawing: result?.drawing,
    problem: result?.problem,
    retry() {
      if (!result?.problem || !src) return;
      setFound(undefined);
      setRetrying({ src, version });
    },
  };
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
  version: ReturnType<typeof editorDrawing>;
}
const pickedIn = (editor: Editor): Picked | undefined => {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") return;
  return {
    src: String(selection.node.attrs.src),
    alt: String(selection.node.attrs.alt ?? ""),
    version: editorDrawing(editor.view.nodeDOM(selection.from)),
  };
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
  const [pressed, setPressed] = useState<Element>();
  const [open, setOpen] = useState<OpenDrawing<Picked>>();
  const anchor = useRef<ReturnType<typeof insertionAnchor>>(undefined);
  const src = enabled && picked && noteImageSource(picked.src, podRoot);
  const png = src ? mayBeDrawing(src) : undefined;
  const { drawing, problem, retry } = useDrawingAt(png, fetchImpl, picked?.version);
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
  const press = useEffectEvent((event: MouseEvent) => {
    const image = event.target;
    if (!enabled || !editor?.isEditable || !(image instanceof Element) || !image.matches("img"))
      return;
    // On touch screens a click can arrive before the browser moves the selection. Use
    // the actual node, including when two pictures have the very same address.
    const at = editor.view.posAtDOM(image, 0);
    const node = editor.state.doc.nodeAt(at);
    if (node?.type.name !== "image" || !mayBeDrawing(String(node.attrs.src))) return;
    if (!(editor.state.selection instanceof NodeSelection) || editor.state.selection.from !== at)
      editor.commands.setNodeSelection(at);
    if (src === node.attrs.src) retry();
    setPressed(image);
  });
  useEffect(() => {
    if (!editor) return;
    const follow = () => {
      const next = pickedIn(editor);
      setPicked((now) =>
        now?.src === next?.src && now?.alt === next?.alt && now?.version === next?.version
          ? now
          : next,
      );
      const selected = next && editor.view.nodeDOM(editor.state.selection.from);
      setPressed((image) => (image && selected?.contains(image) ? image : undefined));
    };
    // A note that starts with a drawing opens with it selected.
    follow();
    const { dom } = editor.view;
    const clicked = (event: MouseEvent) => press(event);
    editor.on("transaction", follow);
    dom.addEventListener("click", clicked);
    return () => {
      editor.off("transaction", follow);
      dom.removeEventListener("click", clicked);
      anchor.current?.release();
    };
  }, [editor]);
  useEffect(() => {
    if (!enabled || !pressed || !picked) return;
    if (drawing) start({ drawing, of: picked });
    else if (problem) {
      setPressed(undefined);
      toast.error(problem);
    }
  }, [enabled, drawing, picked, pressed, start, problem]);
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
