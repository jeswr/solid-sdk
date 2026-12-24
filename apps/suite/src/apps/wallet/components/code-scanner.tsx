// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { type Found, readCode } from "../lib/code-engine";
import { pixelsOf } from "../lib/code-picture";

/** A pause between looks keeps the picture smooth and the phone cool. */
const PAUSE = 150;
/** Enough to read by, and quick to look through several times a second. */
const FRAME_SIDE = 1280;

function cameraProblem(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError")
    return "Wallet isn't allowed to use the camera. Allow it in your browser's settings, or choose a photo.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No camera was found. Choose a photo of the code instead.";
  return "The camera couldn't be started. Choose a photo of the code instead.";
}

/** The camera's picture, looked at until it holds a code. No frame is kept. */
export function CodeScanner({
  found,
  failed,
  cancel,
}: {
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
    stop.current?.focus();
    const release = () => {
      live = false;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = undefined;
    };
    const fail = (message: string) => {
      if (!live) return;
      release();
      report.current.failed(message);
    };
    async function look() {
      const element = video.current;
      if (!live || !element) return;
      if (element.videoWidth > 0) {
        let result: Found;
        try {
          result = await readCode(
            pixelsOf(element, element.videoWidth, element.videoHeight, FRAME_SIDE),
            false,
          );
        } catch {
          return fail("The code reader didn't load. Check your connection and try again.");
        }
        if (!live) return;
        if (result.state !== "none") {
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
      const element = video.current as HTMLVideoElement;
      element.srcObject = opened;
      await element.play();
      if (!live) return;
      setReady(true);
      await look();
    })().catch((error) => fail(cameraProblem(error)));
    return release;
  }, []);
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
