// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
"use client";
/**
 * Live camera barcode scanning with `zxing-wasm` (client-side, DESIGN §5.1/§5.2).
 * Opens the rear camera, samples frames onto an offscreen canvas, and decodes
 * product barcodes (EAN/UPC). On the first valid decode it fires `onDetect(code)`
 * and stops — the 5-second scan path. Progressive enhancement: if the camera is
 * unavailable / denied, `error` is set and the caller falls back to manual entry.
 *
 * A scan may be stopped while acquisition, playback or a decode is pending.
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** Product barcode symbologies (kept narrow — food packaging). */
const FORMATS = ["EAN-13", "EAN-8", "UPC-A", "UPC-E"] as const;

export interface BarcodeScannerState {
  /** Attach to a `<video>` element. */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Whether the camera is currently live. */
  scanning: boolean;
  /** A human message if the camera is unavailable / denied. */
  error: string | null;
  /** Stop the camera + decode loop. */
  stop: () => void;
}

export function useBarcodeScanner(
  onDetect: (code: string) => void,
  options: { active: boolean } = { active: true },
): BarcodeScannerState {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const generation = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;

  const stop = useCallback(() => {
    generation.current++;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    const video = videoRef.current;
    if (video && video.srcObject === streamRef.current) video.srcObject = null;
    streamRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => {
    if (!options.active) return;
    const scan = ++generation.current;
    const active = () => scan === generation.current;
    const unavailable = () => {
      if (!active()) return;
      stop();
      setError("Couldn't open the camera — check permissions, or enter the barcode by hand.");
    };
    let readBarcodes: typeof import("zxing-wasm/reader").readBarcodes;

    /** Schedule the next frame only while the loop is still active. */
    function scheduleNext() {
      if (active()) rafRef.current = requestAnimationFrame(tick);
    }

    async function tick() {
      // Stop rescheduling once cancelled (unmount / stop) or a code was detected.
      if (!active()) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        scheduleNext();
        return;
      }
      const canvas = (canvasRef.current ??= document.createElement("canvas"));
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w === 0 || h === 0) {
        scheduleNext();
        return;
      }
      canvas.width = w;
      canvas.height = h;
      let image: ImageData;
      try {
        const ctx = canvas.getContext("2d");
        if (!ctx) return unavailable();
        ctx.drawImage(video, 0, 0, w, h);
        image = ctx.getImageData(0, 0, w, h);
      } catch {
        return unavailable();
      }
      try {
        const results = await readBarcodes(image, {
          formats: [...FORMATS],
          tryHarder: true,
        });
        const hit = results.find((r) => r.isValid && r.text);
        if (hit && active()) {
          stop();
          onDetectRef.current(hit.text);
          return;
        }
      } catch {
        // transient decode error — keep sampling
      }
      scheduleNext();
    }

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError("Camera not available on this device — enter the barcode by hand.");
          return;
        }
        ({ readBarcodes } = await import("zxing-wasm/reader"));
        if (!active()) return;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (!active()) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return unavailable();
        video.srcObject = stream;
        await video.play();
        if (!active()) return;
        setScanning(true);
        setError(null);
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        unavailable();
      }
    })();

    return stop;
  }, [options.active, stop]);

  return { videoRef, scanning, error, stop };
}
