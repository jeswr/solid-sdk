// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, Input, Popover, PopoverAnchor, PopoverContent } from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { Editor, EditorEvents } from "@tiptap/react";
import { useEffect, useId, useRef, useState } from "react";
import { focusDocument } from "../editor/focus";
import { displayImageBlob } from "../editor/image-blob";
import { newUndoStep, picturePosition, type UndescribedPicture } from "../editor/insert-pictures";

/** The card, and the bars that a phone has along the bottom. */
const CARD_HEIGHT = 310;

/**
 * Asks, beside a picture that is already in the document, what it shows. The cursor stays in the
 * text: going on writing, clicking elsewhere or pressing Escape leaves the picture as it is.
 */
export function PictureDescription({
  editor,
  pictures,
  close,
}: {
  editor: Editor;
  pictures: readonly UndescribedPicture[];
  close: () => void;
}) {
  const id = useId();
  const [index, setIndex] = useState(0);
  const [alt, setAlt] = useState("");
  const [decorative, setDecorative] = useState(false);
  const [preview, setPreview] = useState<string>();
  const { src, file } = pictures[index] as UndescribedPicture;
  const anchor = useRef({
    getBoundingClientRect: () => new DOMRect(),
    // Follows the picture as the page is scrolled.
    contextElement: editor.view.dom,
  });
  anchor.current.getBoundingClientRect = () => {
    const position = picturePosition(editor, src);
    const node = position === undefined ? undefined : editor.view.nodeDOM(position);
    const picture = node instanceof HTMLElement ? (node.querySelector("img") ?? node) : undefined;
    if (!picture) return new DOMRect(window.innerWidth / 2, 100, 1, 1);
    // Under the picture, or over the end of a tall one: never over the toolbar or the text before.
    const { left, top, width, bottom } = picture.getBoundingClientRect();
    const room = (window.visualViewport?.height ?? window.innerHeight) - CARD_HEIGHT;
    return new DOMRect(left, Math.max(top, Math.min(bottom, room)), width, 0);
  };
  useEffect(() => {
    let url: string | undefined;
    let shown = true;
    setPreview(undefined);
    displayImageBlob(file).then(
      (blob) => {
        if (!shown) return;
        url = rasterBlobUrl(blob);
        setPreview(url);
      },
      () => {},
    );
    return () => {
      shown = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  const next = () => {
    setAlt("");
    setDecorative(false);
    if (index + 1 < pictures.length) setIndex(index + 1);
    else close();
  };
  const latest = useRef(next);
  latest.current = next;
  useEffect(() => {
    const changed = ({ transaction }: EditorEvents["update"]) => {
      if (picturePosition(editor, src) === undefined) latest.current();
      // Somebody who goes on writing has skipped the question; a co-author's words don't.
      else if (editor.isFocused && transaction.docChanged && transaction.getMeta("y-sync$") == null)
        close();
    };
    editor.on("update", changed);
    return () => {
      editor.off("update", changed);
    };
  }, [editor, src, close]);
  const text = decorative ? "" : alt.trim();
  const save = () => {
    const position = picturePosition(editor, src);
    const node = position === undefined ? null : editor.state.doc.nodeAt(position);
    if (node && position !== undefined) {
      newUndoStep(editor);
      editor.view.dispatch(
        editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, alt: text }),
      );
    }
    next();
  };
  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        aria-label="Describe the picture"
        className="docs-picture-question"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onFocusOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          // The key is used up here; in the text it would also move to the title.
          event.preventDefault();
          close();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body) focusDocument(editor);
        }}
      >
        <form
          className="docs-form"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="docs-picture-question-head">
            {preview && <img src={preview} alt="" />}
            <label htmlFor={`${id}-alt`}>
              {pictures.length > 1 && (
                <span className="docs-form-note">
                  Picture {index + 1} of {pictures.length}
                </span>
              )}
              Describe this picture for people who can't see it
            </label>
          </div>
          <Input
            dir="auto"
            id={`${id}-alt`}
            disabled={decorative}
            aria-describedby={`${id}-later`}
            value={alt}
            onChange={(event) => setAlt(event.target.value)}
          />
          <label className="docs-checkbox">
            <input
              type="checkbox"
              checked={decorative}
              onChange={(event) => setDecorative(event.target.checked)}
            />
            Decorative
          </label>
          <p id={`${id}-later`} className="docs-form-note">
            You can skip this. To add it later, select the picture and choose Alt text.
          </p>
          <div className="docs-picture-question-actions">
            <Button variant="ghost" onClick={next}>
              Skip
            </Button>
            <Button type="submit" disabled={!decorative && !text}>
              Save description
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
