// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Deck, Slide } from "@jeswr/solid-slides";
import type { Editor } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import {
  type DragEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  BODY_SIZE,
  type Box,
  isOpening,
  SLIDE_WIDTH,
  shownMedia,
  slideHeight,
  slideRegions,
} from "../lib/design";
import type { Point } from "../lib/objects";
import { offersPictures, pictureFiles } from "../lib/picture-files";
import { ObjectFrames, ObjectLayer, useObjectDrag } from "./object-layer";
import {
  MediaBox,
  openSlideLink,
  SlideCanvas,
  SlidePaper,
  SlideRule,
  titleSize,
} from "./slide-canvas";
import { SlideTextField, SlideTitleField } from "./slide-fields";
import { DRAWING_ALT, SlidePicture } from "./slide-picture";
import { SlideCursors, type useSlideRoom } from "./slide-presence";
import { FitText } from "./slide-text";
import { useCoarsePointer } from "./use-coarse-pointer";
import type { ObjectEditing } from "./use-objects";

/** `object` is the text box or shape someone is writing in. */
export type SlideField = "body" | "secondBody" | "object";
export type UpdateSlide = (patch: Partial<Slide>, typing?: keyof Slide) => void;
/** Below this the text is hard to read from the back of a room. */
const SMALL_TEXT = 0.62;
const isCoarse = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;

/** The slide being edited: what is typed appears where, and at the size, it will be shown. */
export function SlideStage({
  slide,
  presence,
  deck,
  textBeside,
  update,
  editing,
  onEditor,
  onLink,
  onAddPicture,
  onPictures,
  onDescribe,
  onSmallText,
  busy,
}: {
  slide: Slide;
  presence?: ReturnType<typeof useSlideRoom>;
  deck: Deck;
  /** On a picture slide, whether the text box was asked for before anything is in it. */
  textBeside: boolean;
  update: UpdateSlide;
  editing: ObjectEditing;
  onEditor: (field: SlideField, editor: Editor | null, focused: boolean) => void;
  onLink: () => void;
  onAddPicture: () => void;
  /** `at` is where on the slide they were dropped. */
  onPictures: (files: File[], at?: Point) => void;
  onDescribe: () => void;
  onSmallText: (small: boolean) => void;
  busy: boolean;
}) {
  const { layout, title = "", body = "", secondBody = "" } = slide;
  const stage = useRef<HTMLDivElement>(null);
  const help = useId();
  const [coarse] = useState(isCoarse);
  const [dragging, setDragging] = useState(false);
  const height = slideHeight(deck.aspectRatio);
  const drag = useObjectDrag(editing, stage, height);
  const media = shownMedia(slide);
  const wantsPicture = layout === "image" && !slide.image;
  const boxes = slideRegions(slide, deck.aspectRatio, {
    text: !!body.trim() || textBeside,
    placeholder: wantsPicture,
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
  const onObjectEditor = useCallback(
    (editor: Editor | null, focused: boolean) => onEditor("object", editor, focused),
    [onEditor],
  );
  const { choose, chosen } = editing;
  const some = chosen.length > 0;
  // A press on the page around the slide lets go of what was chosen.
  useEffect(() => {
    if (!some) return;
    const away = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.matches(".sld-stage, .sld-work"))
        choose([]);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [some, choose]);
  const offer = (event: DragEvent) => {
    if (!offersPictures(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };
  const touch = useCoarsePointer() ? "Tap" : "Click";
  const onPointerDownCapture = (event: PointerEvent) => {
    const target = event.target as Element;
    // Menus open outside the slide, though React passes their events through here.
    if (!stage.current?.contains(target)) return;
    if (target.closest(".sld-object-hit, .sld-object, .sld-frames")) return;
    const region = target.closest(".sld-region");
    const words = target.closest(".sld-markdown > *, textarea");
    // The text's box covers more of the slide than its words do: what lies behind it is there to
    // be pressed as well.
    if (region && event.button === 0 && !(words && words.textContent !== "")) {
      const under = document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => element.matches(".sld-object-hit"));
      const id = under?.getAttribute("data-object");
      const object = editing.objects.find((entry) => entry.id === id);
      if (object) {
        event.preventDefault();
        event.stopPropagation();
        drag.press(event, object, true);
        if (!event.shiftKey && !editing.picking) editing.focus(object.id);
        return;
      }
    }
    if (some) choose([]);
  };
  const text = (field: "body" | "secondBody", box: Box, value: string, label: string) => (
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
        onChange={(markdown, separate) =>
          update({ [field]: markdown }, separate ? undefined : field)
        }
        onEditor={(editor, focused) => onEditor(field, editor, focused)}
        onLink={onLink}
      />
    </FitText>
  );
  const layer = (behind: boolean) => (
    <ObjectLayer
      behind={behind}
      editing={editing}
      drag={drag}
      help={help}
      coarse={coarse}
      onDescribe={onDescribe}
      onEditor={onObjectEditor}
      onLink={onLink}
    />
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping and pasting add to the slide; the toolbar does the same from the keyboard.
    <div
      ref={stage}
      className="sld-editing"
      tabIndex={-1}
      onPointerDownCapture={onPointerDownCapture}
      onFocusCapture={(event) => {
        // Moving on to the title or the slide's text by keyboard.
        if (some && event.target.closest(".sld-region") && !event.target.closest(".sld-object"))
          choose([]);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !editing.writing) return;
        event.preventDefault();
        event.stopPropagation();
        editing.stopWriting();
      }}
      onDragOver={offer}
      onDragEnter={offer}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        const files = pictureFiles(event.dataTransfer);
        if (!files.length) return;
        event.preventDefault();
        const { x, y, width } = event.currentTarget.getBoundingClientRect();
        const scale = SLIDE_WIDTH / width;
        onPictures(files, { x: (event.clientX - x) * scale, y: (event.clientY - y) * scale });
      }}
      onPasteCapture={(event) => {
        // Text copied from an office app also carries a picture of itself: the text wins.
        if (
          event.clipboardData.getData("text/plain") ||
          /<table[\s>]/i.test(event.clipboardData.getData("text/html"))
        )
          return;
        const files = pictureFiles(event.clipboardData);
        if (!files.length) return;
        event.preventDefault();
        event.stopPropagation();
        onPictures(files);
      }}
    >
      <p id={help} hidden>
        Arrow keys move the selection. Alt and arrow keys change its size. Enter opens a group or
        edits text. Escape leaves it. Use Choose several objects, then Tab and Space to add to the
        selection. Delete removes the selection.
      </p>
      <SlidePaper deck={deck} layout={layout}>
        {layer(true)}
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
                  ?.querySelector<HTMLElement>(".sld-body .sld-text-edit [contenteditable='true']")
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
        {/* The slide's own picture is among the objects, as it can be moved. */}
        {media.map(({ url, kind }, index) =>
          kind === "image" ? null : (
            <MediaBox key={kind} box={boxes.media[index + (wantsPicture ? 1 : 0)] as Box}>
              <SlidePicture url={url} kind={kind} mode="stage" alt={DRAWING_ALT} />
            </MediaBox>
          ),
        )}
        {layout === "blank" && !media.length && !editing.drawn.length && (
          <p className="sld-blank-note">
            A blank slide. Drop a picture here, add a text box, or choose a layout.
          </p>
        )}
        {layer(false)}
      </SlidePaper>
      <ObjectFrames editing={editing} drag={drag} height={height} />
      {presence && (
        <SlideCursors
          connection={presence}
          stage={stage}
          slide={slide.id}
          objects={editing.objects}
          selected={editing.chosenIds}
          height={height}
        />
      )}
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
