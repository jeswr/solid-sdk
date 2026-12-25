// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { Download } from "lucide-react";
import { useMemo } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { qrPath } from "../lib/qr";

const PIXELS = 1024;

/** The code as a picture to print or put on a slide. */
async function picture({ size, path }: ReturnType<typeof qrPath>): Promise<Blob> {
  const canvas = document.createElement("canvas");
  // Whole pixels for each module, so that its edges stay sharp.
  const scale = Math.ceil(PIXELS / size);
  canvas.width = size * scale;
  canvas.height = size * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw the picture");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.fillStyle = "black";
  context.fill(new Path2D(path));
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture")))),
  );
}

/** The link to a form as a QR code, to point a phone at or to print. */
export function LinkQr({ link, name }: { link: string; name: string }) {
  const code = useMemo(() => qrPath(link), [link]);
  return (
    <div className="fm-qr">
      {/* Always dark on white: many readers can't read a code the other way round. */}
      <svg
        role="img"
        aria-label={`QR code of the link to ${name}`}
        viewBox={`0 0 ${code.size} ${code.size}`}
        shapeRendering="crispEdges"
      >
        <rect width={code.size} height={code.size} fill="white" />
        <path d={code.path} fill="black" />
      </svg>
      <Button
        size="sm"
        variant="outline"
        onClick={async () => {
          try {
            await saveBlob(await picture(code), "form-qr-code.png", "image/png");
          } catch {
            toast.error("Couldn't save the picture. Try again.");
          }
        }}
      >
        <Download aria-hidden="true" /> Save as a picture
      </Button>
    </div>
  );
}
