// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck, Slide } from "@jeswr/solid-slides";
import type { Editor } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import { type DragEvent, useCallback, useRef, useState } from "react";
import { BODY_SIZE, type Box, isOpening, regions, shownMedia } from "../lib/design";
import { offersPictures, pictureFiles } from "../lib/picture-files";
import {
  FitText,
  MediaBox,
  openSlideLink,
  SlideCanvas,
  SlidePaper,
  SlideRule,
  titleSize,
} from "./slide-canvas";
import { SlideTextField, SlideTitleField } from "./slide-fields";
import { DRAWING_ALT, SlidePicture } from "./slide-picture";
import { useCoarsePointer } from "./use-coarse-pointer";

export type SlideField = "body" | "secondBody";
export type UpdateSlide = (patch: Partial<Slide>, typing?: keyof Slide) => void;
/** Below this the text is hard to read from the back of a room. */
const SMALL_TEXT = 0.62;

/** The slide being edited: what is typed appears where, and at the size, it will be shown. */
export function SlideStage({
  slide,
  deck,
  textBeside,
  update,
  onEditor,
  onLink,
  onAddPicture,
  onPictures,
  onSmallText,
  busy,
}: {
  slide: Slide;
  deck: Deck;
  /** On a picture slide, whether the text box was asked for before anything is in it. */
  textBeside: boolean;
  update: UpdateSlide;
  onEditor: (field: SlideField, editor: Editor | null, focused: boolean) => void;
  onLink: () => void;
  onAddPicture: () => void;
  onPictures: (files: File[]) => void;
  onSmallText: (small: boolean) => void;
  busy: boolean;
}) {
  const { layout, title = "", body = "", secondBody = "" } = slide;
  const stage = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const media = shownMedia(slide);
  const wantsPicture = layout === "image" && !slide.image;
  const boxes = regions(layout, deck.aspectRatio, {
    text: !!body.trim() || textBeside,
    media: media.length + (wantsPicture ? 1 : 0),
  });
  const small = useRef<Record<string, boolean>>({});
  const shown = useRef<string[]>([]);
  shown.current = [
    boxes.title ? "title" : "",
    boxes.body ? "body" : "",
    boxes.second ? "secondBody" : "",
  ];
  const fitted = useCallback(
    (name: string) => (scale: number, fits: boolean) => {
      small.current[name] = !fits || scale < SMALL_TEXT;
      onSmallText(shown.current.some((field) => small.current[field]));
    },
    [onSmallText],
  );
  const drag = (event: DragEvent) => {
    if (!offersPictures(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const touch = useCoarsePointer() ? "Tap" : "Click";
  const text = (field: SlideField, box: Box, value: string, label: string) => (
    <FitText
      box={box}
      size={isOpening(layout) ? BODY_SIZE.opening : BODY_SIZE.content}
      className="sld-body"
      watch={value}
      onFit={fitted(field)}
    >
      <SlideTextField
        value={value}
        label={label}
        placeholder={`${touch} to add ${
          layout === "title" ? "a subtitle" : field === "secondBody" ? "a second column" : "text"
        }`}
        onChange={(markdown) => update({ [field]: markdown }, field)}
        onEditor={(editor, focused) => onEditor(field, editor, focused)}
        onLink={onLink}
      />
    </FitText>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping and pasting add to the slide; the toolbar's Picture menu does the same from the keyboard.
    <div
      ref={stage}
      className="sld-editing"
      onDragOver={drag}
      onDragEnter={drag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        const files = pictureFiles(event.dataTransfer);
        if (!files.length) return;
        event.preventDefault();
        onPictures(files);
      }}
      onPasteCapture={(event) => {
        // Text copied from an office app also carries a picture of itself: the text wins.
        if (event.clipboardData.getData("text/plain")) return;
        const files = pictureFiles(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        onPictures(files);
      }}
    >
      <SlidePaper deck={deck} layout={layout}>
        {boxes.title && (
          <FitText
            box={boxes.title}
            size={titleSize(layout)}
            className="sld-title"
            watch={title}
            onFit={fitted("title")}
          >
            <SlideTitleField
              value={title}
              onChange={(value) => update({ title: value }, "title")}
              onEnter={() =>
                stage.current
                  ?.querySelector<HTMLElement>(".sld-text-edit [contenteditable='true']")
                  ?.focus()
              }
            />
          </FitText>
        )}
        <SlideRule box={boxes.rule} />
        {boxes.body &&
          text("body", boxes.body, body, layout === "title" ? "Subtitle" : "Slide text")}
        {boxes.second && text("secondBody", boxes.second, secondBody, "Second column")}
        {wantsPicture && (
          <MediaBox box={boxes.media[0] as Box}>
            <button type="button" className="sld-add-picture" onClick={onAddPicture}>
              <ImagePlus aria-hidden="true" size={56} strokeWidth={1.4} />
              <strong>Add a picture</strong>
              <span>or drop or paste one here</span>
            </button>
          </MediaBox>
        )}
        {media.map(({ url, kind }, index) => (
          <MediaBox key={kind} box={boxes.media[index + (wantsPicture ? 1 : 0)] as Box}>
            <SlidePicture
              url={url}
              kind={kind}
              mode="stage"
              alt={kind === "drawing" ? DRAWING_ALT : (slide.imageAlt ?? "")}
            />
          </MediaBox>
        ))}
        {layout === "blank" && !media.length && (
          <p className="sld-blank-note">A blank slide. Drop a picture here, or choose a layout.</p>
        )}
      </SlidePaper>
      {dragging && (
        <p className="sld-drop" aria-hidden="true">
          Drop to add the picture
        </p>
      )}
      {busy && (
        <p className="sld-stage-busy" role="status">
          Adding picture…
        </p>
      )}
    </div>
  );
}
/** The same slide for someone who can only look. */
export function ViewedSlide({ slide, deck }: { slide: Slide; deck: Deck }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: links inside keep their own semantics; this only decides where they open.
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link raises the same click.
    <div className="sld-editing" onClick={openSlideLink}>
      <SlideCanvas slide={slide} deck={deck} />
    </div>
  );
}
