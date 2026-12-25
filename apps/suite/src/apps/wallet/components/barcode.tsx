// AUTHORED-BY Claude Opus 5.6
"use client";
import { useLayoutEffect, useRef, useState } from "react";
import type { Barcode as Encoded } from "../lib/code128";

/** Below this many CSS pixels a bar, readers struggle, so a narrow screen turns the code. */
const COMFORTABLE = 1.6;
const BAR_HEIGHT = 150;

/**
 * Bars drawn a whole number of device pixels wide, always black on white whatever the theme,
 * with the quiet zone inside the white. On a narrow screen a long code runs down the page
 * instead, where it can be wide enough to scan.
 */
export function Barcode({
  code,
  label = `Barcode for ${code.text}`,
}: {
  code: Extract<Encoded, { ok: true }>;
  /** What a screen reader calls it. */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ module: number; turned: boolean }>({
    module: COMFORTABLE,
    turned: false,
  });
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const ratio = window.devicePixelRatio || 1;
      const snap = (space: number) =>
        Math.max(1, Math.min(4 * ratio, Math.floor((space / code.width) * ratio))) / ratio;
      const across = snap(element.clientWidth);
      const down = snap(window.innerHeight * 0.52);
      const turned = across < COMFORTABLE && down > across;
      setFit({ module: turned ? down : across, turned });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [code.width]);
  const length = code.width * fit.module;
  const size = fit.turned
    ? { width: BAR_HEIGHT, height: length, viewBox: `0 0 100 ${code.width}` }
    : { width: length, height: BAR_HEIGHT, viewBox: `0 0 ${code.width} 100` };
  return (
    <div ref={box} className="wallet-barcode">
      <svg
        role="img"
        aria-label={label}
        data-turned={fit.turned}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        {...size}
      >
        <rect width="100%" height="100%" fill="white" />
        {code.bars.map(({ x, width }) =>
          fit.turned ? (
            <rect key={x} x={0} y={x} width={100} height={width} fill="black" />
          ) : (
            <rect key={x} x={x} y={0} width={width} height={100} fill="black" />
          ),
        )}
      </svg>
    </div>
  );
}
