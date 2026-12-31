// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ZoomIn, ZoomOut } from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { LibraryPhoto } from "../lib/data/library";
import { turnFrom } from "../lib/library/turn";
import { LibraryFailure } from "./library-state";
import { usePhotoUrl } from "./photo-image";

const MAX = 6;
interface View {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}
const FIT: View = { zoom: 1, x: 0, y: 0 };

/** A photo at full size: the thumbnail at once, then the original in its place. */
export function PhotoSlide({
  photo,
  active,
  view = FIT,
  onReady,
}: {
  photo: LibraryPhoto;
  active: boolean;
  view?: View;
  onReady?: () => void;
}) {
  const small = usePhotoUrl(photo.thumbnailUrl);
  const full = usePhotoUrl(photo.kind === "video" ? undefined : photo.contentUrl, { orient: true });
  const [shown, setShown] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const failed = photo.kind !== "video" && Boolean(full.error || (full.url && broken === full.url));
  const turn = full.url ? turnFrom(full.orientation ?? 1, photo.exif.orientation ?? 1) : 0;
  const settled = failed || shown === full.url;
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    // A photo that can't be loaded is as ready as it gets: a slideshow goes on after it.
    if (active && settled && (full.url || failed)) ready.current?.();
  }, [active, settled, full.url, failed]);
  const style: CSSProperties = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
  };
  return (
    <div className="pho-slide-photo" style={style} data-zoomed={view.zoom > 1}>
      {small.url && (!full.url || !settled || failed) && (
        // biome-ignore lint/performance/noImgElement: a private picture is an object URL in this browser
        <img src={small.url} alt="" draggable={false} className="pho-slide-preview" />
      )}
      {full.url && !failed && (
        // biome-ignore lint/performance/noImgElement: a private picture is an object URL in this browser
        <img
          key={full.url}
          src={full.url}
          alt={photo.description ? `${photo.name}: ${photo.description}` : photo.name}
          draggable={false}
          decoding="async"
          data-turn={turn}
          style={{ "--turn": `${turn}deg` } as CSSProperties}
          onLoad={() => setShown(full.url)}
          onError={() => setBroken(full.url)}
        />
      )}
      {!small.url && !full.url && !failed && (
        <span className="pho-slide-wait">Loading {photo.name}…</span>
      )}
      {failed && active && (
        <div className="pho-slide-error">
          <LibraryFailure
            failure={full.error ?? "unsupported"}
            retry={() => {
              setBroken(undefined);
              full.retry();
            }}
          />
        </div>
      )}
    </div>
  );
}

export interface StageControls {
  zoomBy(factor: number): void;
  reset(): void;
}
/**
 * The dark stage. One finger swipes between photos or down to close, two pinch, a double tap or
 * the wheel zooms, and a drag moves a zoomed photo. A tap shows or hides the controls.
 */
export function ZoomStage({
  photos,
  index,
  controls,
  onMove,
  onClose,
  onTap,
  onZoomed,
  slide,
}: {
  photos: readonly LibraryPhoto[];
  index: number;
  controls: Ref<StageControls>;
  onMove: (step: 1 | -1) => void;
  onClose: () => void;
  onTap: () => void;
  onZoomed: (zoomed: boolean) => void;
  slide: (photo: LibraryPhoto, active: boolean, view: View) => ReactNode;
}) {
  const photo = photos[index] as LibraryPhoto;
  const still = photo.kind === "video";
  const stage = useRef<HTMLElement>(null);
  const [view, setView] = useState<View>(FIT);
  const [drag, setDrag] = useState<{ x: number; y: number }>();
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    x: number;
    y: number;
    at: number;
    axis?: "x" | "y";
    moved: boolean;
    distance?: number;
  }>(undefined);
  const lastTap = useRef({ at: 0, x: 0, y: 0 });
  const tap = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(tap.current), []);

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box) return;
    // Keep the point under the pointer where it is.
    const px = clientX === undefined ? 0 : clientX - box.left - box.width / 2;
    const py = clientY === undefined ? 0 : clientY - box.top - box.height / 2;
    setView((current) => {
      const zoom = Math.min(MAX, Math.max(1, current.zoom * factor));
      const grown = zoom / current.zoom;
      return within(
        { zoom, x: px - (px - current.x) * grown, y: py - (py - current.y) * grown },
        box,
      );
    });
  }, []);
  const pan = (x: number, y: number) => {
    const box = stage.current?.getBoundingClientRect();
    if (box) setView((current) => within({ ...current, x: current.x + x, y: current.y + y }, box));
  };
  useImperativeHandle(
    controls,
    () => ({ zoomBy: (factor) => zoomAt(factor), reset: () => setView(FIT) }),
    [zoomAt],
  );
  const zoomed = view.zoom > 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another photo starts at its full size
  useEffect(() => setView(FIT), [photo.ref]);
  useEffect(() => onZoomed(zoomed), [zoomed, onZoomed]);
  useEffect(() => {
    const node = stage.current;
    if (!node || still) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(
        Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0025)),
        event.clientX,
        event.clientY,
      );
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [still, zoomAt]);

  function down(event: PointerEvent<HTMLElement>) {
    if ((event.target as Element).closest("button, a, video, input, summary") || event.button > 0)
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    const distance = spread(points);
    gesture.current = {
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      moved: points.length > 1,
      ...(distance === undefined ? {} : { distance }),
    };
    if (points.length > 1) setDrag(undefined);
  }
  function move(event: PointerEvent<HTMLElement>) {
    const previous = pointers.current.get(event.pointerId);
    const current = gesture.current;
    if (!previous || !current) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointers.current.values()];
    const distance = spread(points);
    if (distance !== undefined && current.distance && !still) {
      const middle = points.reduce((sum, { x, y }) => ({ x: sum.x + x / 2, y: sum.y + y / 2 }), {
        x: 0,
        y: 0,
      });
      zoomAt(distance / current.distance, middle.x, middle.y);
      current.distance = distance;
      return;
    }
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (Math.hypot(x, y) > 8) current.moved = true;
    if (zoomed) {
      pan(event.clientX - previous.x, event.clientY - previous.y);
      return;
    }
    if (event.pointerType === "mouse" || !current.moved || points.length > 1) return;
    current.axis ??= Math.abs(x) > Math.abs(y) ? "x" : "y";
    if (current.axis === "x") {
      // The first and last photo resist, so it is clear that there is nothing further.
      const end = (x > 0 && index === 0) || (x < 0 && index === photos.length - 1);
      setDrag({ x: end ? x / 4 : x, y: 0 });
    } else setDrag({ x: 0, y: Math.max(0, y) });
  }
  function up(event: PointerEvent<HTMLElement>) {
    const current = gesture.current;
    if (!pointers.current.delete(event.pointerId) || !current) return;
    if (pointers.current.size) {
      // One finger of a pinch is still down: it must not start a swipe from where it is.
      const [left] = [...pointers.current.values()];
      gesture.current = { x: left?.x ?? 0, y: left?.y ?? 0, at: event.timeStamp, moved: true };
      return;
    }
    gesture.current = undefined;
    setDrag(undefined);
    if (event.type === "pointercancel") return;
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (!current.moved) {
      const last = lastTap.current;
      const double =
        event.timeStamp - last.at < 300 &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) < 30;
      lastTap.current = { at: double ? 0 : event.timeStamp, x: event.clientX, y: event.clientY };
      clearTimeout(tap.current);
      if (double && !still) {
        if (zoomed) setView(FIT);
        else zoomAt(2.5, event.clientX, event.clientY);
      } else if (event.pointerType !== "mouse") tap.current = setTimeout(onTap, 280);
      return;
    }
    if (zoomed || !current.axis) return;
    const fast = Math.hypot(x, y) / Math.max(1, event.timeStamp - current.at) > 0.5;
    const width = event.currentTarget.clientWidth;
    if (current.axis === "x" && (Math.abs(x) > width / 4 || (fast && Math.abs(x) > 30)))
      onMove(x < 0 ? 1 : -1);
    if (current.axis === "y" && (y > 140 || (fast && y > 60))) onClose();
  }
  const near = photos
    .map((item, position) => ({ item, offset: position - index }))
    .slice(Math.max(0, index - 1), index + 2);
  return (
    <>
      <figure
        className="pho-stage"
        ref={stage}
        aria-label={still ? "Video" : "Photo"}
        data-dragging={drag !== undefined}
        data-zoomed={zoomed}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {near.map(({ item, offset }) => (
          <div
            key={item.ref}
            className="pho-slide"
            aria-hidden={offset !== 0}
            inert={offset !== 0}
            style={{
              transform: `translate3d(calc(${offset * 100}% + ${offset * 24 + (drag?.x ?? 0)}px), ${drag?.y ?? 0}px, 0)`,
              ...(drag?.y ? { opacity: Math.max(0.3, 1 - drag.y / 500) } : {}),
            }}
          >
            {slide(item, offset === 0, offset === 0 ? view : FIT)}
          </div>
        ))}
      </figure>
      {!still && (
        <div className="pho-zoom pho-chrome">
          {zoomed &&
            (
              [
                ["Move left", 80, 0, ArrowLeft],
                ["Move up", 0, 80, ArrowUp],
                ["Move down", 0, -80, ArrowDown],
                ["Move right", -80, 0, ArrowRight],
              ] as const
            ).map(([label, x, y, Icon]) => (
              <IconButton key={label} label={label} variant="ghost" onClick={() => pan(x, y)}>
                <Icon size={18} />
              </IconButton>
            ))}
          <IconButton
            label="Zoom out"
            variant="ghost"
            disabled={!zoomed}
            onClick={() => zoomAt(1 / 1.5)}
          >
            <ZoomOut size={18} />
          </IconButton>
          {zoomed && (
            <button type="button" aria-label="Reset zoom" onClick={() => setView(FIT)}>
              {Math.round(view.zoom * 100)}%
            </button>
          )}
          <IconButton
            label="Zoom in"
            variant="ghost"
            disabled={view.zoom >= MAX}
            onClick={() => zoomAt(1.5)}
          >
            <ZoomIn size={18} />
          </IconButton>
        </div>
      )}
    </>
  );
}
function spread(points: readonly { x: number; y: number }[]): number | undefined {
  const [a, b] = points;
  return a && b && points.length === 2 ? Math.hypot(a.x - b.x, a.y - b.y) : undefined;
}
/** A zoomed photo always covers the middle of the stage. */
function within(view: View, box: { width: number; height: number }): View {
  if (view.zoom <= 1.001) return FIT;
  const limit = (value: number, size: number) => {
    const most = (size * (view.zoom - 1)) / 2;
    return Math.min(most, Math.max(-most, value));
  };
  return { zoom: view.zoom, x: limit(view.x, box.width), y: limit(view.y, box.height) };
}
