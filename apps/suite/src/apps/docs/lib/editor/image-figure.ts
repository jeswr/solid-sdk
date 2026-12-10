// AUTHORED-BY Claude Opus 5.5
/**
 * Image captions and alignment (DOC-04, sst-9qg). Both are image node attributes: `caption` is
 * plain text and `textAlign` comes from the TextAlign extension, so the toolbar's align actions
 * and shortcuts align a selected image. An image renders as `<figure>` only when it has either.
 */

/** Captions longer than this are cut; a caption is a line, not a paragraph. */
export const MAX_IMAGE_CAPTION = 500;

export type ImageAlignment = "left" | "center" | "right";

/** A caption is trimmed, whitespace-collapsed text; empty means none. */
export function imageCaption(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, MAX_IMAGE_CAPTION).trim();
  return text || null;
}

/** Images align left, centre or right; "justify" (from a text selection) leaves them as is. */
export function imageAlignment(value: unknown): ImageAlignment | null {
  return value === "left" || value === "center" || value === "right" ? value : null;
}

/** The `<figure>` wrapper's attributes, or null when the image needs no figure. */
export function figureAttributes(attrs: {
  caption?: unknown;
  textAlign?: unknown;
}): Record<string, string> | null {
  const align = imageAlignment(attrs.textAlign);
  if (!align && !imageCaption(attrs.caption)) return null;
  return align
    ? { class: "docs-figure", "data-align": align, style: `text-align: ${align}` }
    : { class: "docs-figure" };
}

/** The caption of a parsed `<figure>`: its first direct `<figcaption>`. */
export function captionFromHtml(element: HTMLElement): string | null {
  if (element.tagName !== "FIGURE") return null;
  return imageCaption(element.querySelector(":scope > figcaption")?.textContent);
}

/** HTML attributes arrive as strings; numeric width/height are stored as numbers. */
function dimension(value: string | null): number | string | null {
  if (value === null || value === "") return null;
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
}

/**
 * Attributes for a `<figure>` holding one image (optionally inside a link). The figure's own
 * caption and alignment are read by the attribute parsers; the image's are read here.
 */
export function figureImageAttributes(
  figure: HTMLElement,
  acceptSource: (url: string) => string | null,
): Record<string, unknown> | false {
  const image = figure.querySelector("img[src]");
  const src = image && acceptSource(image.getAttribute("src") as string);
  if (!image || !src) return false;
  return {
    src,
    alt: image.getAttribute("alt"),
    title: image.getAttribute("title"),
    width: dimension(image.getAttribute("width")),
    height: dimension(image.getAttribute("height")),
  };
}
