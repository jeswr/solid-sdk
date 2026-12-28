// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Slider,
} from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { Camera, ImagePlus, UserRound, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  ContactPhotoError,
  PHOTO_SIDE,
  PHOTO_SOURCE_BYTES,
  preparePhoto,
} from "../lib/model/photo";
import {
  type Crop,
  cropSide,
  drawCrop,
  MAX_ZOOM,
  moveCrop,
  startCrop,
  zoomCrop,
} from "../state/photo-crop";
import { useStoredPhoto } from "../state/use-photo";

/** How many pixels across the square is drawn while it is being chosen. */
const PREVIEW = 640;
/** How far an arrow key moves the picture, as a share of what shows. */
const STEP = 0.05;

function CropDialog({
  image,
  onCrop,
  onClose,
  onClosed,
}: {
  image: ImageBitmap;
  onCrop(photo: Blob): void;
  onClose(): void;
  /** Moves focus back to the photo's own control: no button in the page opened this. */
  onClosed(): void;
}) {
  // State, not a ref: the dialog puts it in the page a moment after this first renders.
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const zoomId = useId();
  const [crop, setCrop] = useState<Crop>(() => startCrop(image));
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ x: number; y: number }>(undefined);
  useEffect(() => {
    if (canvas) drawCrop(canvas, image, crop);
  }, [canvas, image, crop]);
  const move = (across: number, down: number) =>
    setCrop((crop) => moveCrop(image, crop, across, down));
  const use = () => {
    const made = document.createElement("canvas");
    made.width = made.height = Math.max(1, Math.min(PHOTO_SIDE, Math.round(cropSide(image, crop))));
    if (!drawCrop(made, image, crop)) {
      setFailed(true);
      return;
    }
    made.toBlob((photo) => (photo ? onCrop(photo) : setFailed(true)), "image/jpeg", 0.85);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="con-crop"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DialogTitle>Position the photo</DialogTitle>
        <DialogDescription>
          Drag the photo, or use the arrow keys, until the part you want is in the circle.
        </DialogDescription>
        <canvas
          ref={setCanvas}
          width={PREVIEW}
          height={PREVIEW}
          className="con-crop-square"
          role="img"
          aria-label="The part of the photo that shows. Move it with the arrow keys."
          tabIndex={0}
          onKeyDown={(event) => {
            const [across, down] =
              {
                ArrowLeft: [-STEP, 0],
                ArrowRight: [STEP, 0],
                ArrowUp: [0, -STEP],
                ArrowDown: [0, STEP],
              }[event.key] ?? [];
            if (across === undefined || down === undefined) return;
            event.preventDefault();
            move(across, down);
          }}
          onPointerDown={(event) => {
            drag.current = { x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            const from = drag.current;
            const { width } = event.currentTarget.getBoundingClientRect();
            if (!from || !width) return;
            // The photo follows the finger, so the square goes the other way over it.
            move((from.x - event.clientX) / width, (from.y - event.clientY) / width);
            drag.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={() => {
            drag.current = undefined;
          }}
          onPointerCancel={() => {
            drag.current = undefined;
          }}
        />
        <div className="con-crop-zoom">
          <span id={zoomId}>Zoom</span>
          <Slider
            aria-labelledby={zoomId}
            min={1}
            max={MAX_ZOOM}
            step={0.05}
            value={[crop.zoom]}
            onValueChange={([zoom = 1]) => setCrop((crop) => zoomCrop(image, crop, zoom))}
          />
        </div>
        {failed && <p role="alert">This browser couldn't cut the photo. Try a smaller one.</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={use}>
            Use photo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A blob: address for `picture` while it shows. */
function usePicture(picture: Blob | undefined) {
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    if (!picture) return;
    const url = rasterBlobUrl(picture);
    setShown(url);
    return () => {
      setShown(undefined);
      URL.revokeObjectURL(url);
    };
  }, [picture]);
  return shown;
}

/** Choose or take a contact's photo, or take it away. Nothing is stored until the form is saved. */
export function ContactPhotoField({
  picture,
  photo,
  preview = true,
  onPicture,
  onRemove,
  children,
}: {
  /** A picture chosen since the form was last saved. */
  picture: Blob | undefined;
  /** The contact's photo address, as the form has it. */
  photo: string;
  /** A link suggested by a profile may point into our own storage. Ask before reading it. */
  preview?: boolean;
  onPicture(picture: Blob): void;
  onRemove(): void;
  /** The box for a photo on another site. */
  children?: ReactNode;
}) {
  const chosen = usePicture(picture);
  const stored = useStoredPhoto((preview && photo) || undefined);
  const shown = picture ? chosen : stored;
  const [image, setImage] = useState<ImageBitmap>();
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const has = picture !== undefined || photo !== "";
  // The picture being placed is large: let go of it as soon as the dialog closes.
  useEffect(() => () => image?.close(), [image]);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    try {
      if (file.size > PHOTO_SOURCE_BYTES) throw new ContactPhotoError("That picture is too large.");
      const opened =
        typeof createImageBitmap === "function"
          ? await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => undefined)
          : undefined;
      // Not one this browser can place: use it whole, or say why not.
      if (opened) setImage(opened);
      else onPicture(await preparePhoto(file));
    } catch (error) {
      setError(
        error instanceof ContactPhotoError ? error.message : "That file can't be used as a photo.",
      );
    }
  };
  const picker = (text: string, icon: ReactNode, camera: boolean) => (
    <label className={camera ? "con-photo-pick con-photo-camera" : "con-photo-pick"}>
      <input
        {...(camera ? { capture: "environment" as const } : { ref: input })}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          void choose(file);
          // Choosing the same file again still counts as a choice.
          event.target.value = "";
        }}
      />
      {icon}
      {text}
    </label>
  );
  return (
    <fieldset className="con-photo">
      <legend>Photo</legend>
      <div className="con-photo-row">
        <Avatar className="con-avatar con-avatar-large" aria-hidden="true">
          {shown && <AvatarImage src={shown} alt="" />}
          <AvatarFallback>
            <UserRound size={32} />
          </AvatarFallback>
        </Avatar>
        <div className="con-photo-actions">
          {picker(
            has ? "Change photo" : "Choose a photo",
            <ImagePlus size={16} aria-hidden="true" />,
            false,
          )}
          {picker("Take a photo", <Camera size={16} aria-hidden="true" />, true)}
          {has && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setError("");
                onRemove();
                input.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
              Remove photo
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="con-field-error">
          {error}
        </p>
      )}
      {children}
      {image && (
        <CropDialog
          image={image}
          onClose={() => setImage(undefined)}
          onClosed={() => input.current?.focus()}
          onCrop={(photo) => {
            setImage(undefined);
            onPicture(photo);
          }}
        />
      )}
    </fieldset>
  );
}
