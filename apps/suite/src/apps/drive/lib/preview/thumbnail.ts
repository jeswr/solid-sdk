// AUTHORED-BY Claude Opus 5.6
/**
 * Small pictures of files for Drive's listings: what can have one, how much of a file may be read
 * for it, and how it is drawn. Nothing here fetches; the caller supplies the bytes.
 */
import { imageBlobUrl, mediaBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { DriveItem } from "../client/client";
import { decodePreviewText } from "../files/text";
import { wordsOf } from "../find/contents";
import { parseCsvPreview, previewKind } from "../view/view";

/** Files with words but no picture of their own: their card shows how they begin. */
type PageKind = "pdf" | "docx" | "xlsx" | "pptx";
export type ThumbnailKind = "image" | "svg" | "video" | "audio" | "text" | "csv" | PageKind;
export type Thumbnail =
  | { readonly kind: "image"; readonly blob: Blob }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] };

const MB = 1024 * 1024;
/** The largest file that is read for a picture of it. A storage has no smaller copy to ask for. */
const LIMITS: Record<ThumbnailKind, number> = {
  image: 8 * MB,
  svg: 512 * 1024,
  video: 12 * MB,
  audio: 6 * MB,
  text: 256 * 1024,
  csv: 256 * 1024,
  pdf: 4 * MB,
  docx: 2 * MB,
  // Read whole for a few cells, on the page's own thread.
  xlsx: 256 * 1024,
  pptx: 4 * MB,
};
const isPage = (kind: string): kind is PageKind =>
  kind === "pdf" || kind === "docx" || kind === "xlsx" || kind === "pptx";
/** Fewer letters than this say less than the file's icon does: a scan, or a poster. */
const FEWEST_LETTERS = 12;
/** A list row shows a tiny picture, so it is worth less of the reader's data. */
const ROW_LIMIT = 1.5 * MB;
const WIDTH = 480;

export function thumbnailKind(
  item: Pick<DriveItem, "name" | "contentType" | "kind" | "app">,
): ThumbnailKind | undefined {
  // Another app's document is stored data: its own words come with its title.
  if (item.kind !== "file" || item.app) return undefined;
  const type = item.contentType?.split(";")[0]?.trim().toLowerCase();
  if (type === "image/svg+xml" || (!type && /\.svg$/i.test(item.name))) return "svg";
  const kind = previewKind(item.contentType, item.name);
  if (kind === "image" || kind === "video" || kind === "audio" || kind === "csv") return kind;
  if (isPage(kind)) return kind;
  return kind === "text" || kind === "markdown" ? "text" : undefined;
}

/**
 * How many bytes may be read for this item's picture, or undefined for none. A file whose size is
 * unknown is not read: the listing cannot say what opening the folder would cost.
 */
export function thumbnailLimit(
  item: Pick<DriveItem, "name" | "contentType" | "kind" | "size" | "app">,
  place: "row" | "card",
): number | undefined {
  const kind = thumbnailKind(item);
  if (!kind || !item.size) return undefined;
  // A row has room for a picture, not for text, a film or a song's cover.
  if (place === "row" && kind !== "image" && kind !== "svg") return undefined;
  const limit = place === "row" ? Math.min(LIMITS[kind], ROW_LIMIT) : LIMITS[kind];
  return item.size <= limit ? limit : undefined;
}

/** The first lines of a text, as many as a card has room for. */
const beginning = (text: string) => text.trim().split("\n").slice(0, 12).join("\n").slice(0, 600);

/** Markdown without its marks, for a few lines of small text. */
function plain(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+\[[ x]\]\s+/gim, "• ")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^>\s?/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\n{2,}/g, "\n");
}

/** The first columns of some rows, all equally long; undefined when nothing is in them. */
function table(rows: readonly (readonly string[])[]): Thumbnail | undefined {
  const cut = rows.map((row) => row.slice(0, 4));
  const columns = Math.max(0, ...cut.map((row) => row.length));
  return cut.some((row) => row.some(Boolean))
    ? {
        kind: "table",
        rows: cut
          .filter((row) => row.length > 0)
          .map((row) => Array.from({ length: columns }, (_, n) => row[n] ?? "")),
      }
    : undefined;
}

async function draw(
  source: CanvasImageSource,
  width: number,
  height: number,
  { enlarge = false } = {},
): Promise<Blob | undefined> {
  if (!width || !height) return undefined;
  const fit = WIDTH / Math.min(width, height);
  const scale = enlarge ? fit : Math.min(1, fit);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ?? undefined), "image/webp", 0.8),
  );
}

async function shrink(blob: Blob): Promise<Blob | undefined> {
  const bitmap = await createImageBitmap(blob);
  try {
    return await draw(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/**
 * An SVG as plain pixels, so that what a listing shows is never a document that could be opened
 * on this site. An image element runs no scripts and loads nothing that the drawing links to.
 */
async function drawSvg(blob: Blob): Promise<Blob | undefined> {
  const url = await imageBlobUrl(new Blob([blob], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await draw(image, image.naturalWidth, image.naturalHeight, { enlarge: true });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A frame from near the start of a film, which is rarely black. */
async function frame(blob: Blob, signal: AbortSignal): Promise<Blob | undefined> {
  const url = mediaBlobUrl(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    const event = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
        stop.addEventListener("abort", () => reject(stop.reason), { once: true });
        video.addEventListener(name, () => resolve(), { once: true });
        video.addEventListener("error", () => reject(new Error("Unplayable film")), { once: true });
      });
    const ready = event("loadeddata");
    video.src = url;
    await ready;
    if (Number.isFinite(video.duration) && video.duration > 0.5) {
      const seeked = event("seeked");
      video.currentTime = Math.min(1, video.duration / 4);
      await seeked;
    }
    return await draw(video, video.videoWidth, video.videoHeight);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function cover(blob: Blob): Promise<Blob | undefined> {
  const { parseBlob, selectCover } = await import("music-metadata");
  const { common } = await parseBlob(blob, { duration: false });
  const picture = selectCover(common.picture);
  return picture
    ? shrink(new Blob([new Uint8Array(picture.data)], { type: picture.format }))
    : undefined;
}

/** Draw a file's picture, or undefined when it has none. */
export async function makeThumbnail(
  kind: ThumbnailKind,
  blob: Blob,
  signal: AbortSignal,
): Promise<Thumbnail | undefined> {
  if (kind === "text" || kind === "csv") {
    const { text } = decodePreviewText(
      new Uint8Array(await blob.slice(0, 4096).arrayBuffer()),
      blob.type,
    );
    if (kind === "csv") {
      return table(parseCsvPreview(text, 9, 100).rows);
    }
    const lines = beginning(plain(text));
    return lines ? { kind: "text", text: lines } : undefined;
  }
  if (isPage(kind)) {
    const { text: words } = await wordsOf(kind, blob, 1200, {
      sheets: 1,
      rows: 12,
      slides: 2,
      columns: 26,
      cell: 512,
    });
    // A workbook's words are its sheet's name, then rows that start with their number.
    if (kind === "xlsx")
      return table(
        words
          .split("\n")
          .slice(1, 10)
          .map((row) => row.split("\t").slice(1)),
      );
    const lines = beginning(words.replace(/[^\S\n]+/gu, " ").replace(/ ?\n\s*/gu, "\n"));
    const letters = lines.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    return letters >= FEWEST_LETTERS ? { kind: "text", text: lines } : undefined;
  }
  let picture: Blob | undefined;
  if (kind === "svg") picture = await drawSvg(blob);
  else if (kind === "image") picture = await shrink(blob);
  else if (kind === "video") picture = await frame(blob, signal);
  else picture = await cover(blob);
  return picture ? { kind: "image", blob: picture } : undefined;
}
