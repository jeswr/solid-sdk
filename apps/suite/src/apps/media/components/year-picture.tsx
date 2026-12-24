// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { useBackLayer } from "@/shell/lib/back-layer";
import { countLabel } from "../lib/view";
import type { YearReview } from "../lib/year";
import { CoverArt } from "./cover-art";

const WIDTH = 1080;
const HEIGHT = 1350;
const GAP = 16;
/** The grid beneath the heading in which the covers are largest. */
function coverGrid(count: number, width: number, height: number) {
  let best = { columns: 1, cover: 0 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cover = Math.min(
      (width - GAP * (columns - 1)) / columns,
      (height - GAP * (rows - 1)) / rows / 1.5,
    );
    if (cover > best.cover) best = { columns, cover };
  }
  return best;
}
/** One square-ish poster of the year. Every cover is drawn, so no private picture is in it. */
function YearPicture({ review }: { review: YearReview }) {
  const records = review.months.flat().slice(-48);
  const area = { x: 70, y: 330, width: WIDTH - 140, height: HEIGHT - 330 - 70 };
  const { columns, cover } = coverGrid(records.length, area.width, area.height);
  // Any width that is left over goes between the covers, up to a point, and then to both sides.
  const across = Math.min(60, (area.width - columns * cover) / Math.max(1, columns - 1));
  const left = area.x + (area.width - columns * cover - (columns - 1) * across) / 2;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`${review.year}: ${review.total} finished`}
    >
      <rect width={WIDTH} height={HEIGHT} fill="#14202b" />
      <text x={70} y={170} fontSize={128} fontWeight={800} fill="#fff" fontFamily="var(--font-ui)">
        {review.year}
      </text>
      <text x={70} y={232} fontSize={40} fontWeight={600} fill="#fff" fontFamily="var(--font-ui)">
        {review.total} finished
      </text>
      <text x={70} y={284} fontSize={32} fill="#c3d0dc" fontFamily="var(--font-ui)">
        {review.kinds.map(({ kind, count }) => countLabel(kind, count)).join("  ·  ")}
      </text>
      {records.map(({ id, data }, index) => (
        <CoverArt
          key={id}
          title={data.title}
          kind={data.kind}
          creator={data.creator}
          x={left + (index % columns) * (cover + across)}
          y={area.y + Math.floor(index / columns) * (cover * 1.5 + GAP)}
          width={cover}
          height={cover * 1.5}
        />
      ))}
    </svg>
  );
}
/** Draws the poster to a PNG. The picture has no access to the page's fonts, so it uses the system's. */
async function posterPng(svg: SVGSVGElement): Promise<Blob> {
  const markup = new XMLSerializer()
    .serializeToString(svg)
    .replaceAll("var(--font-ui, system-ui, sans-serif)", "system-ui, sans-serif")
    .replaceAll("var(--font-ui)", "system-ui, sans-serif")
    .replaceAll("var(--font-serif, Georgia, serif)", "Georgia, serif");
  const image = new Image(WIDTH, HEIGHT);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.getContext("2d")?.drawImage(image, 0, 0, WIDTH, HEIGHT);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/png"),
  );
}
export function YearPictureDialog({
  review,
  onClose,
}: {
  review: YearReview;
  onClose: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  useBackLayer(true, onClose);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="media-dialog">
        <DialogHeader>
          <DialogTitle>Your {review.year} as a picture</DialogTitle>
          <DialogDescription>
            It shows titles and counts, not your ratings, reviews or own covers. Nothing is shared
            until you share it.
          </DialogDescription>
        </DialogHeader>
        <div ref={frame} className="media-year-picture">
          <YearPicture review={review} />
        </div>
        {state === "failed" && (
          <p role="alert" className="media-form-error">
            Couldn't make the picture. Try again.
          </p>
        )}
        <div className="media-dialog-actions">
          <Button
            disabled={state === "saving"}
            onClick={async () => {
              const svg = frame.current?.querySelector("svg");
              if (!svg) return;
              setState("saving");
              try {
                await saveBlob(await posterPng(svg), `my-${review.year}.png`, "image/png");
                setState("idle");
              } catch {
                setState("failed");
              }
            }}
          >
            Save picture
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
