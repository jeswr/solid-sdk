// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type CardCode, CODE_RULES, printedContent } from "../lib/card-code";
import { type Drawing, drawCode, keepDrawingOffline } from "../lib/code-engine";
import { Barcode } from "./barcode";

/** Keeps what draws codes on the device, once a card has one. */
export function useCodesOffline(needed: boolean) {
  useEffect(() => {
    if (needed) void keepDrawingOffline();
  }, [needed]);
}

/** A square or wide code in black on white, each module a whole number of device pixels. */
function Matrix({
  drawing,
  label,
}: {
  drawing: Extract<Drawing, { shape: "matrix" }>;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [module, setModule] = useState(4);
  const { width, height, path } = drawing;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const ratio = window.devicePixelRatio || 1;
      const space = Math.min(element.clientWidth / width, (window.innerHeight * 0.6) / height);
      setModule(Math.max(1, Math.floor(space * ratio)) / ratio);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [width, height]);
  return (
    <div ref={box} className="wallet-barcode">
      <svg
        role="img"
        aria-label={label}
        width={width * module}
        height={height * module}
        viewBox={`0 0 ${width} ${height}`}
        shapeRendering="crispEdges"
      >
        <rect width={width} height={height} fill="white" />
        <path d={path} fill="black" />
      </svg>
    </div>
  );
}

/** Draws a card's own code, or says why it can't. */
export function CodeSymbol({ code, name }: { code: CardCode; name: string }) {
  const { kind, content } = code;
  const [attempt, setAttempt] = useState(0);
  const [drawn, setDrawn] = useState<{ of: string; result: Drawing | "failed" }>();
  const of = `${attempt} ${kind} ${content}`;
  useEffect(() => {
    let live = true;
    const show = (result: Drawing | "failed") => live && setDrawn({ of, result });
    drawCode({ kind, content }).then(show, () => show("failed"));
    return () => {
      live = false;
    };
  }, [of, kind, content]);
  // Never the previous code while the next one is being drawn.
  const result = drawn?.of === of ? drawn.result : undefined;
  const { label } = CODE_RULES[kind];
  if (!result) return <p className="wallet-code-wait">Drawing the code…</p>;
  if (result === "failed")
    return (
      <div role="alert" className="wallet-code-wait">
        <p>
          {navigator.onLine
            ? `Couldn't draw the ${label} on this device.`
            : `Couldn't draw the ${label}. Connect to the internet once, and it opens offline after.`}
        </p>
        {CODE_RULES[kind].linear && <p className="wallet-show-number">{printedContent(code)}</p>}
        <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
          Try again
        </Button>
      </div>
    );
  if (result.shape === "none")
    return (
      <p role="alert" className="wallet-code-wait">
        {result.problem}
      </p>
    );
  const title = name ? `${label} for ${name}` : label;
  return result.shape === "bars" ? (
    <Barcode code={result.bars} label={title} />
  ) : (
    <Matrix drawing={result} label={title} />
  );
}
