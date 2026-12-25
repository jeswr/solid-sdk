// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
"use client";
import { Button, Input, Popover } from "@jeswr/suite-ui";
import type { Editor } from "@tiptap/react";
import { useEffect, useId, useRef, useState } from "react";
import { chooseFiles } from "@/shell/pickers/pick";
import type { RichImageTransfer } from "../editor/image-transfer";
import type { DocumentPersistence } from "../editor/persistence";
import { imageCaption } from "../lib/editor/image-figure";
import { uploadPodImage } from "../lib/editor/image-upload";
import { insertionAnchor } from "../lib/editor/insertion-anchor";
import { docContainerUrls } from "../lib/model";
import { SelectionAnchor } from "./editor-anchor";
import { EditorPopoverContent } from "./editor-popover-content";

/** Pressed or focused in a dialog that lies over this form. */
const inDialog = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('[data-slot="dialog-content"], [data-slot="dialog-overlay"]');

export function ImageUpload({
  editor,
  runtime,
  uploadFile,
  className,
  file: initialFile,
  transfer,
  close,
  figure = false,
}: {
  editor: Editor;
  /** Docs images also take a caption and can be replaced from this popover (DOC-04). */
  figure?: boolean;
  className?: string;
  file: File | null;
  transfer?: RichImageTransfer | undefined;
  close: () => void;
} & (
  | { runtime: DocumentPersistence; uploadFile?: undefined }
  | { runtime?: undefined; uploadFile: (file: File) => Promise<string> }
)) {
  const id = useId();
  const [index, setIndex] = useState(0);
  const [replacement, setReplacement] = useState<File | null>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const file = transfer?.images[index]?.file ?? initialFile ?? replacement;
  // Captions are for one image: not offered while a rich paste walks through its images.
  const captioned = figure && !transfer;
  const [caption, setCaption] = useState(
    initialFile ? "" : (imageCaption(editor.getAttributes("image").caption) ?? ""),
  );
  const [alt, setAlt] = useState(
    transfer?.images[0]?.alt ?? (file ? "" : String(editor.getAttributes("image").alt ?? "")),
  );
  // Docs asks for a description but doesn't hold the picture back for it.
  const optional = figure && !transfer;
  const describe = () => (decorative ? "" : alt.trim() || null);
  const [decorative, setDecorative] = useState(false);
  const [state, setState] = useState<"idle" | "uploading" | "error">("idle");
  const selectionAnchor = useRef<ReturnType<typeof insertionAnchor> | undefined>(undefined);
  const insertFragment = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    // Plain and rich pastes retain the same selection through alt entry,
    // asynchronous saves/uploads, and retries, until the dialog is dismissed.
    const anchor = insertionAnchor(editor);
    selectionAnchor.current = anchor;
    insertFragment.current = () => {
      if (!transfer || editor.isDestroyed) return;
      // Run the usual paste normalization and URL filters on the retained fragment.
      anchor.insert(() => editor.view.pasteHTML(transfer.fragment.innerHTML));
    };
    return () => {
      anchor.release();
      selectionAnchor.current = undefined;
      insertFragment.current = undefined;
    };
  }, [editor, transfer]);
  const cancel = () => {
    // Keep the rich text and completed uploads if the user declines the remaining images.
    for (const image of transfer?.images.slice(index) ?? [])
      for (const element of image.elements) element.remove();
    insertFragment.current?.();
    close();
  };
  const upload = async () => {
    if (!optional && describe() === null) return;
    if (!file) {
      // Mutations retain the selection; EditorPopoverContent alone restores
      // focus on close, respecting outside interactions during an upload.
      editor
        .chain()
        .updateAttributes("image", {
          alt: describe(),
          ...(captioned ? { caption: imageCaption(caption) } : {}),
        })
        .run();
      close();
      return;
    }
    const anchor = selectionAnchor.current;
    if (!anchor) return;
    setState("uploading");
    try {
      let src: string;
      if (uploadFile) src = await uploadFile(file);
      else {
        if (!runtime.stored) {
          runtime.change(editor.getHTML(), editor.getJSON());
          await runtime.flush();
        }
        if (!runtime.stored) throw new Error("Document not saved");
        src = await uploadPodImage(
          file,
          docContainerUrls(runtime.stored.url).assets,
          runtime.session.fetch,
        );
      }
      if (editor.isDestroyed) return;
      if (transfer) {
        for (const element of transfer.images[index]?.elements ?? []) {
          element.setAttribute("src", src);
          element.setAttribute("alt", decorative ? "" : alt.trim());
        }
        const next = transfer.images[index + 1];
        if (next) {
          setIndex(index + 1);
          setAlt(next.alt);
          setDecorative(false);
          setState("idle");
        } else {
          insertFragment.current?.();
          close();
        }
        return;
      }
      const attrs = {
        src,
        alt: describe(),
        ...(captioned ? { caption: imageCaption(caption) } : {}),
      };
      anchor.insert(() => {
        // Replacing keeps the image's size, link and alignment; only its bytes and text change.
        if (replacement) {
          if (editor.isActive("image")) editor.chain().updateAttributes("image", attrs).run();
        } else editor.chain().insertContent({ type: "image", attrs }).run();
      });
      close();
    } catch {
      setState("error");
    }
  };
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && state !== "uploading") cancel();
      }}
    >
      <SelectionAnchor editor={editor} />
      <EditorPopoverContent
        editor={editor}
        aria-label="Image alt text"
        className={className}
        // A click elsewhere would throw away the picture that is waiting here, and choosing one in
        // the file picker is part of this form.
        onInteractOutside={(event) => {
          if (file || inDialog(event.target)) event.preventDefault();
        }}
      >
        <form
          className="docs-form"
          onSubmit={(event) => {
            event.preventDefault();
            void upload();
          }}
        >
          <h2>{captioned ? "Image details" : "Alt text"}</h2>
          {transfer && transfer.images.length > 1 && (
            <p>
              Image {index + 1} of {transfer.images.length}
            </p>
          )}
          <label htmlFor={`${id}-alt`}>Describe this image for people who can't see it</label>
          <Input
            id={`${id}-alt`}
            autoFocus
            required={!decorative && !optional}
            aria-describedby={optional && initialFile ? `${id}-later` : undefined}
            disabled={decorative || state === "uploading"}
            value={alt}
            onChange={(event) => setAlt(event.target.value)}
          />
          {optional && initialFile && (
            <p id={`${id}-later`} className="docs-form-note">
              To add it later, select the image and choose Alt text.
            </p>
          )}
          <label className="docs-checkbox">
            <input
              type="checkbox"
              checked={decorative}
              disabled={state === "uploading"}
              onChange={(event) => setDecorative(event.target.checked)}
            />
            Decorative
          </label>
          {captioned && (
            <>
              <label htmlFor={`${id}-caption`}>Caption (optional)</label>
              <Input
                id={`${id}-caption`}
                maxLength={500}
                disabled={state === "uploading"}
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
              />
            </>
          )}
          {captioned && !initialFile && (
            <>
              <input
                ref={replaceRef}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-label="Replacement image"
                accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
                onChange={(event) => {
                  const chosen = event.target.files?.[0];
                  if (chosen) {
                    setReplacement(chosen);
                    setState("idle");
                  }
                  event.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={state === "uploading"}
                onClick={() => chooseFiles(replaceRef.current, { maxBytes: 20 * 1024 * 1024 })}
              >
                {replacement ? `Replacing with ${replacement.name}` : "Replace image…"}
              </Button>
            </>
          )}
          {state === "uploading" && (
            <div className="docs-upload-placeholder" role="status">
              Uploading image…
            </div>
          )}
          {state === "error" && <p role="alert">We couldn't upload this image. Try again.</p>}
          <Button
            type="submit"
            disabled={state === "uploading" || (!optional && describe() === null)}
          >
            {state === "error"
              ? "Retry"
              : replacement
                ? "Replace image"
                : file
                  ? "Insert image"
                  : captioned
                    ? "Save image details"
                    : "Save alt text"}
          </Button>
          <Button variant="ghost" disabled={state === "uploading"} onClick={cancel}>
            {state === "error" ? "Remove" : "Cancel"}
          </Button>
        </form>
      </EditorPopoverContent>
    </Popover>
  );
}
