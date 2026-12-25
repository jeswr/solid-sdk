// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { DRAWING_LIMITS, fitPaper, isFull, rub, type Stroke } from "../../lib/drawing/strokes";
import { PAPER, paintPaper, paintStroke } from "./paint";

type Point = Stroke["points"][number];
type Strokes = readonly Stroke[];
export interface Brush {
  tool: Stroke["tool"] | "eraser";
  colour: string;
  width: number;
}
/** The size of the eraser and the shortest move that counts, in pixels on the screen. */
const RUBBER = 8;
const SHORTEST = 1;

/** What one finger, pen or mouse is doing between going down and coming up. */
interface Gesture {
  id: number;
  touch: boolean;
  pen: boolean;
  at: Point;
  /** What an eraser left so far. */
  left?: Strokes;
  stroke?: { brush: Brush; points: Point[]; pressures?: number[] };
}

/** The paper. It draws with a finger, a pen or a mouse, and the page under it stays still. */
export function DrawingSurface({
  strokes,
  paper,
  brush,
  label,
  disabled,
  fingers,
  onPaper,
  onPen,
  onFull,
  onDrawn,
}: {
  strokes: Strokes;
  /** Undefined until the surface has said how large it is. */
  paper: { width: number; height: number } | undefined;
  brush: Brush;
  label: string;
  disabled: boolean;
  /** Whether a finger draws. */
  fingers: boolean;
  onPaper: (size: { width: number; height: number }) => void;
  /** A pen was used. */
  onPen: () => void;
  onFull: () => void;
  onDrawn: (next: Strokes, erased: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The finished strokes, so that a growing one doesn't draw all of them again. */
  const done = useRef<{ strokes: Strokes; scale: number; canvas: HTMLCanvasElement }>(undefined);
  const gesture = useRef<Gesture>(undefined);
  const frame = useRef(0);
  const now = useRef({ strokes, paper, onPaper });
  now.current = { strokes, paper, onPaper };
  const box = () => (canvas.current as HTMLCanvasElement).getBoundingClientRect();
  const scaleNow = () => (now.current.paper ? fitPaper(now.current.paper, box()) : 1);

  const growing = (): Stroke | undefined => {
    const stroke = gesture.current?.stroke;
    if (!stroke || stroke.brush.tool === "eraser") return undefined;
    const { tool, colour, width } = stroke.brush;
    return {
      tool,
      colour,
      width,
      points: [...stroke.points],
      ...(stroke.pressures ? { pressures: [...stroke.pressures] } : {}),
    };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: these read refs alone
  const paint = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const target = canvas.current;
      const context = target?.getContext("2d");
      if (!target || !context) return;
      const shown = gesture.current?.left ?? now.current.strokes;
      const scale = scaleNow() * (target.width / Math.max(1, box().width));
      let kept = done.current;
      if (
        kept?.strokes !== shown ||
        kept.scale !== scale ||
        kept.canvas.width !== target.width ||
        kept.canvas.height !== target.height
      ) {
        kept = { strokes: shown, scale, canvas: kept?.canvas ?? document.createElement("canvas") };
        kept.canvas.width = target.width;
        kept.canvas.height = target.height;
        const under = kept.canvas.getContext("2d");
        if (under) paintPaper(under, shown, scale);
        done.current = kept;
      }
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(kept.canvas, 0, 0);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const stroke = growing();
      if (stroke) paintStroke(context, stroke);
    });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is shown follows these
  useLayoutEffect(paint, [strokes, paper, paint]);
  useEffect(() => {
    const target = canvas.current as HTMLCanvasElement;
    const measure = () => {
      const { width, height } = target.getBoundingClientRect();
      if (!width || !height) return;
      target.width = Math.round(width * devicePixelRatio);
      target.height = Math.round(height * devicePixelRatio);
      now.current.onPaper({ width, height });
      paint();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    measure();
    // Safari scrolls for a pen, and shows its magnifier, whatever `touch-action` says.
    const still = (event: Event) => event.preventDefault();
    target.addEventListener("touchstart", still, { passive: false });
    target.addEventListener("touchmove", still, { passive: false });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      target.removeEventListener("touchstart", still);
      target.removeEventListener("touchmove", still);
    };
  }, [paint]);

  const placeOf = (event: { clientX: number; clientY: number }): Point => {
    const { left, top } = box();
    const scale = scaleNow();
    const on = (value: number) => Math.min(DRAWING_LIMITS.side, Math.max(0, value / scale));
    return [on(event.clientX - left), on(event.clientY - top)];
  };
  const finish = () => {
    const { current } = gesture;
    const stroke = growing();
    gesture.current = undefined;
    // Showing the finger switch can resize the paper. Wait until the pen lifts.
    if (current?.pen) onPen();
    if (current?.left && current.left !== strokes) onDrawn(current.left, true);
    else if (stroke) onDrawn([...strokes, stroke], false);
    paint();
  };
  const drop = () => {
    gesture.current = undefined;
    paint();
  };
  const erase = (from: Point, to: Point) => {
    const { current } = gesture;
    if (current) current.left = rub(current.left ?? strokes, from, to, RUBBER / scaleNow());
  };
  const begin = (event: PointerEvent<HTMLCanvasElement>) => {
    const { pointerType, pointerId, button } = event;
    // A pen's own eraser end is button 5.
    if (disabled || (button !== 0 && button !== 5)) return;
    const pen = pointerType === "pen";
    // The keyboard of a phone goes away, and with it what covers the paper.
    if (document.activeElement instanceof HTMLInputElement)
      event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
    const touch = pointerType === "touch";
    if (touch && !fingers) return;
    if (gesture.current) {
      // The hand was on the paper before its pen: what it drew was no drawing.
      if (!pen || !gesture.current.touch) return;
      gesture.current = undefined;
    }
    event.currentTarget.setPointerCapture?.(pointerId);
    const at = placeOf(event);
    if (brush.tool === "eraser" || button === 5) {
      gesture.current = { id: pointerId, pen, touch, at, left: strokes };
      erase(at, at);
    } else if (isFull(strokes)) {
      onFull();
      return;
    } else
      gesture.current = {
        id: pointerId,
        pen,
        touch,
        at,
        stroke: {
          brush,
          points: [at],
          ...(pen && brush.tool === "pen" && event.pressure > 0
            ? { pressures: [event.pressure] }
            : {}),
        },
      };
    paint();
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const { current } = gesture;
    if (current?.id !== event.pointerId) return;
    // Browsers join the moves within a frame; a quick curve needs every one of them.
    const joined = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const shortest = SHORTEST / scaleNow();
    for (const each of joined.length ? joined : [event]) {
      const at = placeOf(each);
      if (Math.hypot(at[0] - current.at[0], at[1] - current.at[1]) < shortest) continue;
      if (current.left) erase(current.at, at);
      else if (current.stroke) {
        // A stroke that never ends stops growing.
        if (current.stroke.points.length >= DRAWING_LIMITS.strokePoints) break;
        current.stroke.points.push(at);
        const pressures = current.stroke.pressures;
        // Pointerup reports zero pressure even when the pen was pressed firmly.
        if (pressures) pressures.push(each.pressure || (pressures.at(-1) as number));
      }
      current.at = at;
    }
    paint();
  };
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label}
      className="notes-drawing-surface"
      style={{ background: PAPER }}
      data-tool={brush.tool}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={(event) => {
        if (gesture.current?.id !== event.pointerId) return;
        // A short flick may have no intervening pointermove.
        move(event);
        finish();
      }}
      onLostPointerCapture={(event) => {
        if (gesture.current?.id === event.pointerId) finish();
      }}
      // The system took the touch away, as it does with a palm it recognised.
      onPointerCancel={(event) => {
        if (gesture.current?.id === event.pointerId) (gesture.current.touch ? drop : finish)();
      }}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}
