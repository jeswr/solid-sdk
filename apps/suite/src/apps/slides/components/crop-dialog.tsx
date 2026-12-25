// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { cropKey, cropSize, dragCrop, HANDLES, type Handle, isWhole, WHOLE } from "../lib/crop-box";
import { loadPicture } from "../lib/data/pictures";
import { type Crop, croppedPicture } from "../lib/import/crop";

const percent = (share: number) => `${share * 100}%`;
/** Chooses the part of a slide's picture to keep. `onCrop` saves it, as a picture of its own. */
export function CropDialog({
  session,
  url,
  onCrop,
  onClose,
}: {
  session: PodSession;
  url: string;
  onCrop: (picture: File, crop: Crop) => Promise<void>;
  onClose: () => void;
}) {
  const [picture, setPicture] = useState<{ blob: Blob; source: string }>();
  const [problem, setProblem] = useState<string>();
  const [crop, setCrop] = useState(WHOLE);
  const [saving, setSaving] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; crop: typeof crop; handle: Handle | undefined }>(
    undefined,
  );
  useEffect(() => {
    let source: string | undefined;
    let open = true;
    loadPicture(session, "own", "image", url)
      .then(async ({ picture: blob }) => {
        source = await imageBlobUrl(blob);
        if (!open) URL.revokeObjectURL(source);
        else if (blob.type === "image/gif") setProblem("A moving picture can't be cropped.");
        else setPicture({ blob, source });
      })
      .catch(() => {
        if (open)
          setProblem("The picture couldn't be opened. Check your connection and try again.");
      });
    return () => {
      open = false;
      if (source) URL.revokeObjectURL(source);
    };
  }, [session, url]);
  /** The frame moves with the pointer or the arrow keys; a handle moves only its own sides. */
  const moves = (handle?: Handle) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, y: event.clientY, crop, handle };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const box = frame.current?.getBoundingClientRect();
      const from = drag.current;
      if (!from || !box) return;
      const [x, y] = [(event.clientX - from.x) / box.width, (event.clientY - from.y) / box.height];
      setCrop(dragCrop(from.crop, from.handle, x, y));
    },
    onPointerUp: () => {
      drag.current = undefined;
    },
    onPointerCancel: () => {
      drag.current = undefined;
    },
    onKeyDown: (event: KeyboardEvent) => {
      const by = cropKey(event.key, event.shiftKey);
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      setCrop((now) => dragCrop(now, handle, by.x, by.y));
    },
  });
  const save = async () => {
    if (!picture) return;
    setSaving(true);
    setProblem(undefined);
    const cut = await croppedPicture(picture.blob, crop).catch(() => undefined);
    if (!cut) {
      setProblem("This picture can't be cropped here. Crop it on your computer, then replace it.");
      setSaving(false);
      return;
    }
    try {
      const type = cut.type.replace("image/", "").replace("jpeg", "jpg");
      await onCrop(new File([cut], `cropped.${type}`, { type: cut.type }), crop);
      onClose();
    } catch {
      setProblem("The cropped picture couldn't be saved. Check your connection and try again.");
      setSaving(false);
    }
  };
  const { left, top, right, bottom } = crop;
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sld-crop">
        <DialogHeader>
          <DialogTitle>Crop picture</DialogTitle>
          <DialogDescription>
            Drag the corners or edges to what you want to keep. From the keyboard, press Tab to
            choose one and the arrow keys to move it.
          </DialogDescription>
        </DialogHeader>
        {picture ? (
          <div className="sld-crop-area">
            <div ref={frame} className="sld-crop-picture">
              {/* biome-ignore lint/performance/noImgElement: private pictures use temporary blob URLs. */}
              <img src={picture.source} alt="" draggable={false} />
              <div
                className="sld-crop-frame"
                style={{
                  left: percent(left),
                  top: percent(top),
                  right: percent(right),
                  bottom: percent(bottom),
                }}
              >
                <button
                  type="button"
                  className="sld-crop-move"
                  aria-label="Move the frame"
                  {...moves()}
                />
                {HANDLES.map((handle) => (
                  <button
                    key={handle.name}
                    type="button"
                    className="sld-crop-handle"
                    data-sides={handle.sides.join(" ")}
                    aria-label={handle.name}
                    {...moves(handle)}
                  />
                ))}
              </div>
            </div>
          </div>
        ) : (
          !problem && <p role="status">Loading picture…</p>
        )}
        {picture && (
          <p className="sld-crop-note">
            Cropping doesn’t delete the rest. Whoever could open the whole picture still can.
          </p>
        )}
        {picture && (
          <p role="status" className="sr-only">
            {cropSize(crop)}
          </p>
        )}
        {problem && <p role="alert">{problem}</p>}
        <DialogFooter>
          <Button variant="ghost" disabled={isWhole(crop) || saving} onClick={() => setCrop(WHOLE)}>
            Whole picture
          </Button>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!picture || isWhole(crop) || saving} onClick={() => void save()}>
            {saving ? "Cropping…" : "Crop"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
