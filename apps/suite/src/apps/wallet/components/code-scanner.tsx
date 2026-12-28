// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { CODE_RULES, parseCode } from "../lib/card-code";
import { type Found, readCode } from "../lib/code-engine";
import { freeCanvas, pixelsOf } from "../lib/code-picture";

/** A pause between looks keeps the picture smooth and the phone cool. */
const PAUSE = 150;
/** Enough to read by, and quick to look through several times a second. */
const FRAME_SIDE = 1280;

function cameraProblem(error: unknown, app: string): string {
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
  if (name === "NotAllowedError")
    return `${app} isn't allowed to use the camera. Allow it in your browser's settings, or choose a photo.`;
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera was found. Choose a photo of the code instead.";
  return "The camera couldn't be started. Choose a photo of the code instead.";
}

/** What must be read twice in a row to count: a slanted look can turn it into something else. */
function doubtful(result: Found): string | undefined {
  if (result.state !== "found") return result.state === "inexact" ? result.state : undefined;
  const kind = parseCode(result.code)?.kind;
  return kind && CODE_RULES[kind].unchecked ? result.code : undefined;
}

/** The camera's picture, looked at until it holds a code. No frame is kept. */
export function CodeScanner({
  app = "Wallet",
  found,
  failed,
  cancel,
}: {
  app?: string;
  found: (result: Exclude<Found, { state: "none" }>) => void;
  failed: (message: string) => void;
  cancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  const report = useRef({ found, failed });
  report.current = { found, failed };
  useEffect(() => {
    let live = true;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let doubted: string | undefined;
    const canvas = document.createElement("canvas");
    stop.current?.focus();
    const release = () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hidden);
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = undefined;
      freeCanvas(canvas);
    };
    const fail = (message: string) => {
      if (!live) return;
      release();
      report.current.failed(message);
    };
    const interrupted = () =>
      fail("The camera stopped, because something else needed it. Scan the code again.");
    // Browsers freeze or cut off the camera of a page out of sight.
    const hidden = () => {
      if (stream && document.visibilityState === "hidden") interrupted();
    };
    async function look() {
      const element = video.current;
      if (!live || !element) return;
      if (element.videoWidth > 0) {
        let pixels: ImageData;
        try {
          pixels = pixelsOf(element, element.videoWidth, element.videoHeight, FRAME_SIDE, canvas);
        } catch {
          return fail("The camera's picture couldn't be read. Choose a photo of the code instead.");
        }
        let result: Found;
        try {
          result = await readCode(pixels, false);
        } catch {
          return fail("The code reader didn't load. Check your connection and try again.");
        }
        if (!live) return;
        const doubt = doubtful(result);
        const again = doubt !== undefined && doubt !== doubted;
        doubted = doubt;
        if (result.state !== "none" && !again) {
          release();
          return report.current.found(result);
        }
      }
      timer = setTimeout(look, PAUSE);
    }
    (async () => {
      const opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      stream = opened;
      // Closed while the browser was asking for permission.
      if (!live) return release();
      for (const track of opened.getTracks()) track.onended = interrupted;
      document.addEventListener("visibilitychange", hidden);
      hidden();
      if (!live) return;
      const element = video.current as HTMLVideoElement;
      element.srcObject = opened;
      await element.play();
      if (!live) return;
      setReady(true);
      await look();
    })().catch((error) => fail(cameraProblem(error, app)));
    return release;
  }, [app]);
  return (
    <div className="wallet-scanner">
      <video ref={video} muted playsInline aria-label="Camera" />
      <p role="status">{ready ? "Point the camera at the whole code." : "Starting the camera…"}</p>
      <Button ref={stop} variant="outline" onClick={cancel}>
        Stop scanning
      </Button>
    </div>
  );
}
