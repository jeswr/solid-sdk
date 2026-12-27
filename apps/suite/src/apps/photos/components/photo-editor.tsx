// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { classifyError, type ErrorCategory } from "@jeswr/suite-sdk/errors";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { FlipHorizontal2, RotateCcw, RotateCw } from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { mediaCache } from "../lib/browser/media-cache";
import type { LibraryPhoto } from "../lib/data/library";
import {
  type Corner,
  type Crop,
  drawMatrix,
  type Edit,
  frameSize,
  isEdited,
  type Light,
  lightFilter,
  mirror,
  moveCrop,
  resizeCrop,
  shapeCrop,
  turnRight,
  UNEDITED,
  WHOLE,
} from "../lib/library/edit";
import { turnFrom } from "../lib/library/turn";
import { type NewCopy, usePhotos } from "../state/photos-context";
import { ConfirmDialog } from "./album-dialogs";
import { useDialogFocus } from "./dialog-focus";
import { LibraryFailure } from "./library-state";

const CORNERS: readonly Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
/** Long side by short side; a photo that stands upright gets them the other way round. */
const SHAPES = [
  ["Square", 1],
  ["4:3", 4 / 3],
  ["3:2", 3 / 2],
  ["16:9", 16 / 9],
] as const;
type Shape = "Free" | "Original" | (typeof SHAPES)[number][0];
const LIGHTS: readonly [keyof Light, string][] = [
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["colour", "Colour"],
];
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const signed = (value: number) => (value > 0 ? `+${value}` : String(value).replace("-", "−"));

/** The original as the library shows it: decoded, with the turns that were made since. */
function useOriginal(photo: LibraryPhoto, attempt: number, inUse: RefObject<boolean>) {
  const { session } = usePhotos();
  const [original, setOriginal] = useState<{ image: ImageBitmap; type: string; turns: number }>();
  const [failed, setFailed] = useState<ErrorCategory | "format">();
  const stored = photo.exif.orientation ?? 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt reads it again
  useEffect(() => {
    let live = true;
    let image: ImageBitmap | undefined;
    const held = mediaCache(session).use(photo.contentUrl);
    setFailed(undefined);
    void (async () => {
      let blob: Blob;
      let orientation: number;
      try {
        const file = await held.ready;
        [blob, orientation] = await Promise.all([
          fetch(file.src).then((response) => response.blob()),
          file.readOrientation(),
        ]);
      } catch (error) {
        if (live) setFailed(classifyError(error));
        return;
      }
      try {
        const turns = turnFrom(orientation, stored) / 90;
        image = await createImageBitmap(blob, { imageOrientation: "from-image" });
        if (live) setOriginal({ image, type: blob.type, turns });
        else image.close();
      } catch {
        if (live) setFailed("format");
      }
    })();
    return () => {
      live = false;
      held.release();
      setOriginal(undefined);
      // A copy that is still being made from it needs it; then it goes when nothing uses it.
      if (!inUse.current) image?.close();
    };
  }, [session, photo.contentUrl, stored, attempt]);
  return { original, failed };
}

function Slide({
  label,
  value,
  limit,
  step = 1,
  unit = "",
  onChange,
}: {
  label: string;
  value: number;
  limit: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="pho-edit-slide">
      <span>{label}</span>
      <output>
        {signed(value)}
        {unit}
      </output>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={`${signed(value)}${unit}`}
        min={-limit}
        max={limit}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={() => onChange(0)}
      />
    </label>
  );
}

/** Crop, turn, straighten and light one photo. The original stays; the result is a new photo. */
export function PhotoEditor({
  photo: opened,
  onClose,
  onSaved,
}: {
  photo: LibraryPhoto;
  onClose: () => void;
  /** Without the photo when it was saved, and couldn't be read back yet. */
  onSaved: (copy: LibraryPhoto | undefined) => void;
}) {
  const { makeCopy, saveCopy, forgetCopy } = usePhotos();
  // As it was when the editor opened: a change made elsewhere doesn't disturb the work here.
  const [photo] = useState(opened);
  const focus = useDialogFocus();
  const [attempt, setAttempt] = useState(0);
  const inUse = useRef(false);
  /** The copy that couldn't be saved, for as long as nothing else is changed. */
  const made = useRef<{ edit: Edit; copy: NewCopy }>(undefined);
  const forget = useCallback(() => {
    if (made.current) forgetCopy(made.current.copy);
    made.current = undefined;
  }, [forgetCopy]);
  /** Whether the person is still here: a save that ends later must not call them back. */
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      // A save under way still needs it, and looks after it itself.
      if (!inUse.current) forget();
    };
  }, [forget]);
  const { original, failed } = useOriginal(photo, attempt, inUse);
  const [edit, setEdit] = useState<Edit>(UNEDITED);
  const [shape, setShape] = useState<Shape>("Free");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const canvas = useRef<HTMLCanvasElement>(null);

  /** With the turns that were there before the editor opened. */
  const whole: Edit = {
    ...edit,
    turns: (edit.turns + (original?.turns ?? 0)) % 4,
  };
  const frame = original ? frameSize(original.image, whole) : { width: 1, height: 1 };
  const fit = Math.min(room.width / frame.width, room.height / frame.height);
  const width = Math.round(frame.width * fit);
  const height = Math.round(frame.height * fit);
  const ratioOf = (name: Shape) => {
    if (name === "Free") return undefined;
    if (name === "Original") return frame.width / frame.height;
    const ratio = SHAPES.find(([known]) => known === name)?.[1] ?? 1;
    return frame.width >= frame.height ? ratio : 1 / ratio;
  };
  const stage = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setRoom({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const { turns } = whole;
  const { mirrored, angle } = edit;
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !original || !width || !height) return;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    const output = { width: Math.round(width * sharp), height: Math.round(height * sharp) };
    context.canvas.width = output.width;
    context.canvas.height = output.height;
    context.imageSmoothingQuality = "high";
    const seen: Edit = { ...UNEDITED, turns, mirrored, angle, crop: WHOLE };
    context.setTransform(...drawMatrix(original.image, seen, output));
    context.drawImage(original.image, 0, 0);
  }, [original, width, height, turns, mirrored, angle]);

  const setCrop = (change: (crop: Crop) => Crop) =>
    setEdit((now) => ({ ...now, crop: change(now.crop) }));
  /** Follows a finger or the mouse from where it went down. */
  const drag = (event: ReactPointerEvent<HTMLElement>, corner?: Corner) => {
    if (event.button || busy) return;
    event.stopPropagation();
    const target = event.currentTarget;
    const { crop } = edit;
    const ratio = ratioOf(shape);
    const { pointerId, clientX, clientY } = event;
    target.setPointerCapture(pointerId);
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const x = (next.clientX - clientX) / width;
      const y = (next.clientY - clientY) / height;
      setCrop(() => (corner ? resizeCrop(crop, corner, x, y, frame, ratio) : moveCrop(crop, x, y)));
    };
    const end = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };
  const nudge = (event: KeyboardEvent, corner?: Corner) => {
    const arrow = ARROWS[event.key];
    if (!arrow || busy) return;
    event.preventDefault();
    const by = event.shiftKey ? 0.1 : 0.01;
    const [x, y] = [arrow[0] * by, arrow[1] * by];
    setCrop((crop) =>
      corner ? resizeCrop(crop, corner, x, y, frame, ratioOf(shape)) : moveCrop(crop, x, y),
    );
  };
  const choose = (name: Shape) => {
    setShape(name);
    const ratio = ratioOf(name);
    if (ratio) setCrop((crop) => shapeCrop(frame, ratio, crop));
  };
  const changed = isEdited(edit);
  const leave = () => {
    if (busy) return;
    if (changed) setAsking(true);
    else onClose();
  };
  async function save() {
    if (!original || !changed || busy) return;
    setBusy(true);
    inUse.current = true;
    try {
      if (made.current?.edit !== edit) {
        forget();
        made.current = {
          edit,
          copy: await makeCopy(photo, original.image, whole, original.type),
        };
      }
      const saved = await saveCopy(made.current.copy);
      if (!saved) {
        if (!here.current) forget();
        return;
      }
      made.current = undefined;
      toast("Saved as a copy. The original is unchanged.");
      if (here.current) onSaved(saved.photo);
    } catch {
      toast.error("This photo couldn't be made here. It may be too large for this device.");
    } finally {
      inUse.current = false;
      setBusy(false);
    }
  }
  const { left, top, right, bottom } = edit.crop;
  const percent = (part: number) => `${part * 100}%`;
  const place = {
    left: percent(left),
    top: percent(top),
    width: percent(right - left),
    height: percent(bottom - top),
  };
  const from = `${Math.round(left * 100)}% from the left and ${Math.round(top * 100)}% from the top`;
  const kept = `${Math.round((right - left) * 100)}% of the width and ${Math.round((bottom - top) * 100)}% of the height`;
  return (
    <Dialog open backLayer onOpenChange={(open) => !open && leave()}>
      <DialogContent
        className="pho-editor dark"
        showCloseButton={false}
        {...focus}
        onInteractOutside={(event) => {
          // A message about the save is read and closed without leaving.
          if ((event.target as Element | null)?.closest?.("[data-sonner-toaster]"))
            event.preventDefault();
        }}
      >
        <header>
          <Button variant="ghost" disabled={busy} onClick={leave}>
            Cancel
          </Button>
          <div>
            <DialogTitle>Edit photo</DialogTitle>
            <DialogDescription className="sr-only">
              {photo.name}. The original stays as it is; the result is saved as a new photo.
            </DialogDescription>
          </div>
          <Button
            disabled={!changed || !original}
            // Not switched off while it saves, so that the keyboard stays on it.
            aria-disabled={busy}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save copy"}
          </Button>
        </header>
        <div className="pho-edit-stage">
          <div ref={stage} className="pho-edit-room">
            {original && width > 0 && (
              <div className="pho-edit-frame" style={{ width, height }}>
                <canvas
                  ref={canvas}
                  role="img"
                  aria-label={`${photo.name}, as edited`}
                  style={{ filter: lightFilter(edit.light) }}
                />
                <div className="pho-edit-dim" aria-hidden="true">
                  <div style={place} />
                </div>
                {/* biome-ignore lint/a11y/useSemanticElements: a part of the picture that is moved about, not a form's group */}
                <div
                  role="group"
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move it
                  tabIndex={0}
                  aria-label={`Crop: ${kept}. Arrow keys move it.`}
                  className="pho-edit-crop"
                  style={place}
                  onPointerDown={(event) => drag(event)}
                  onKeyDown={(event) => event.target === event.currentTarget && nudge(event)}
                >
                  {CORNERS.map((corner) => (
                    <button
                      key={corner}
                      type="button"
                      data-corner={corner}
                      aria-label={`${corner[0]?.toUpperCase()}${corner.slice(1).replace("-", " ")} corner. Arrow keys move it.`}
                      onPointerDown={(event) => drag(event, corner)}
                      onKeyDown={(event) => nudge(event, corner)}
                    />
                  ))}
                </div>
              </div>
            )}
            {!original && !failed && <p role="status">Loading {photo.name}…</p>}
            {failed && failed !== "format" && (
              <LibraryFailure failure={failed} retry={() => setAttempt((value) => value + 1)} />
            )}
            {failed === "format" && (
              <p role="alert">This browser can't open this kind of picture to edit it.</p>
            )}
          </div>
        </div>
        <p role="status" className="sr-only">
          {edit.crop !== WHOLE && `${kept}, ${from}`}
        </p>
        <fieldset className="pho-edit-tools" disabled={!original || busy}>
          <legend className="sr-only">Changes</legend>
          <div className="pho-edit-row">
            <IconButton label="Turn left" variant="ghost" onClick={() => setEdit(turnLeft)}>
              <RotateCcw size={20} />
            </IconButton>
            <IconButton label="Turn right" variant="ghost" onClick={() => setEdit(turnRight)}>
              <RotateCw size={20} />
            </IconButton>
            <IconButton label="Mirror" variant="ghost" onClick={() => setEdit(mirror)}>
              <FlipHorizontal2 size={20} />
            </IconButton>
            <Button
              variant="ghost"
              disabled={!changed}
              onClick={() => {
                setEdit(UNEDITED);
                setShape("Free");
              }}
            >
              Start again
            </Button>
          </div>
          <div className="pho-edit-shapes" role="radiogroup" aria-label="Shape">
            {(["Free", "Original", ...SHAPES.map(([name]) => name)] as Shape[]).map((name) => (
              <label key={name}>
                <input
                  type="radio"
                  name="pho-edit-shape"
                  checked={shape === name}
                  onChange={() => choose(name)}
                />
                <span>{name}</span>
              </label>
            ))}
          </div>
          <Slide
            label="Straighten"
            value={edit.angle}
            limit={45}
            step={0.5}
            unit="°"
            onChange={(next) => setEdit((now) => ({ ...now, angle: next }))}
          />
          {LIGHTS.map(([part, label]) => (
            <Slide
              key={part}
              label={label}
              value={edit.light[part]}
              limit={100}
              onChange={(next) =>
                setEdit((now) => ({ ...now, light: { ...now.light, [part]: next } }))
              }
            />
          ))}
        </fieldset>
        <ConfirmDialog
          open={asking}
          backLayer
          title="Leave without saving?"
          description="Your changes to this photo will be lost. The original stays as it is."
          action="Leave"
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            onClose();
            return true;
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
const turnLeft = (edit: Edit) => turnRight(turnRight(turnRight(edit)));
