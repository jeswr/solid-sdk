// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * A picture that fills the preview: wheel, pinch, double-click or the buttons zoom it, dragging
 * moves it, and a sideways swipe at its normal size goes to the next file.
 */
import { IconButton } from "@jeswr/suite-ui";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { FIT, MAX_SCALE, swipe, type View, within, zoomAt } from "../lib/preview/zoom";

interface Finger {
  x: number;
  y: number;
}

export function ImageStage({
  src,
  name,
  loading = false,
  onStep,
  onUndrawable,
}: {
  src: string | undefined;
  name: string;
  /** `src` is a small stand-in while the full picture loads. */
  loading?: boolean;
  onStep?: ((delta: 1 | -1) => void) | undefined;
  /** Called with `src` when the browser can't draw it. */
  onUndrawable?: ((src: string) => void) | undefined;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [view, setView] = useState<View>(FIT);
  const [dragging, setDragging] = useState(false);
  const fingers = useRef(new Map<number, Finger>());
  const start = useRef<{ x: number; y: number; at: number; pinched: boolean }>(undefined);

  const update = useCallback((change: (view: View) => View) => {
    const box = frame.current?.getBoundingClientRect();
    const picture = image.current;
    if (!box || !picture) return;
    setView((current) =>
      within(change(current), { width: picture.offsetWidth, height: picture.offsetHeight }, box),
    );
  }, []);
  const toCentre = (clientX: number, clientY: number) => {
    const box = frame.current?.getBoundingClientRect();
    return box
      ? { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 }
      : { x: 0, y: 0 };
  };
  const zoom = useCallback(
    (factor: number) =>
      update((current) => zoomAt(current, current.scale * factor, { x: 0, y: 0 })),
    [update],
  );

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    // React listens for the wheel passively, which cannot stop the page zooming too.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const point = {
        x: event.clientX - box.left - box.width / 2,
        y: event.clientY - box.top - box.height / 2,
      };
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002));
      update((current) => zoomAt(current, current.scale * factor, point));
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as Element | null)?.closest?.("input, textarea, [role='menu']")) return;
      if (event.key === "+" || event.key === "=") zoom(1.5);
      else if (event.key === "-") zoom(1 / 1.5);
      else if (event.key === "0") setView(FIT);
      else return;
      event.preventDefault();
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    addEventListener("keydown", onKey);
    return () => {
      element.removeEventListener("wheel", onWheel);
      removeEventListener("keydown", onKey);
    };
  }, [update, zoom]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size === 1)
      start.current = { x: event.clientX, y: event.clientY, at: event.timeStamp, pinched: false };
    else if (start.current) start.current.pinched = true;
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const before = fingers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    fingers.current.set(event.pointerId, now);
    if (other) {
      const distance = (finger: Finger) => Math.hypot(finger.x - other.x, finger.y - other.y);
      const factor = distance(now) / Math.max(1, distance(before));
      const middle = toCentre((now.x + other.x) / 2, (now.y + other.y) / 2);
      update((current) => zoomAt(current, current.scale * factor, middle));
    } else
      update((current) => ({
        ...current,
        x: current.x + now.x - before.x,
        y: current.y + now.y - before.y,
      }));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.delete(event.pointerId)) return;
    if (fingers.current.size > 0) return;
    setDragging(false);
    const from = start.current;
    if (event.type !== "pointerup" || event.pointerType === "mouse" || !from || from.pinched)
      return;
    const direction = view.scale === 1 ? swipe(event.clientX - from.x, event.clientY - from.y) : 0;
    if (direction) onStep?.(direction);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: every gesture also has a button or a key
    <div
      ref={frame}
      className="drv-stage"
      data-zoomed={view.scale > 1 || undefined}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={(event) => {
        if ((event.target as Element).closest("button")) return;
        const point = toCentre(event.clientX, event.clientY);
        update((current) => (current.scale > 1 ? FIT : zoomAt(current, 2.5, point)));
      }}
    >
      {src ? (
        // biome-ignore lint/performance/noImgElement: blob URLs bypass the Next image loader
        <img
          ref={image}
          className="drv-stage-image"
          data-loading={loading || undefined}
          src={src}
          alt={loading ? "" : name}
          draggable={false}
          onError={() => onUndrawable?.(src)}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        />
      ) : null}
      {loading ? (
        <span className="sr-only" role="status">
          Loading preview
        </span>
      ) : (
        <div className="drv-stage-tools" role="toolbar" aria-label="Zoom">
          <IconButton
            label="Zoom out"
            variant="ghost"
            disabled={view.scale <= 1}
            onClick={() => zoom(1 / 1.5)}
          >
            <ZoomOut aria-hidden="true" size={18} />
          </IconButton>
          <span className="drv-stage-level" aria-live="polite">
            {Math.round(view.scale * 100)}%
          </span>
          <IconButton
            label="Zoom in"
            variant="ghost"
            disabled={view.scale >= MAX_SCALE}
            onClick={() => zoom(1.5)}
          >
            <ZoomIn aria-hidden="true" size={18} />
          </IconButton>
          <IconButton
            label="Fit to screen"
            variant="ghost"
            disabled={view.scale === 1}
            onClick={() => setView(FIT)}
          >
            <Maximize aria-hidden="true" size={18} />
          </IconButton>
        </div>
      )}
    </div>
  );
}
