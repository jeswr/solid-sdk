// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
export const isUrlAttribute = (key: string) =>
  ["src", "href", "poster", "cite", "action", "formaction", "xlink:href"].includes(key) ||
  key.startsWith("data-");

/** Rewrite URL leaves in editor JSON, preserving ordinary text. */
export function relocateAttributes<T>(value: T, relocate: (iri: string) => string, key = ""): T {
  if (typeof value === "string") return (isUrlAttribute(key) ? relocate(value) : value) as T;
  if (Array.isArray(value))
    return value.map((item) => relocateAttributes(item, relocate, key)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, value]) => [key, relocateAttributes(value, relocate, key)]),
    ) as T;
  return value;
}

/**
 * Raster image types a template may copy. SVG (`image/svg+xml`) is a document that can carry
 * script and external references, so it is never copied; its reference is kept as it is.
 */
export const TEMPLATE_IMAGE_TYPES: readonly string[] = Object.freeze([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);
/** The most bytes read from one image while copying it into a template (10 MiB). */
export const MAX_TEMPLATE_IMAGE_BYTES = 10 * 1024 * 1024;

/** A template image is stored outside the place it may be copied from; nothing was copied. */
export class TemplateImageError extends Error {
  constructor() {
    super(
      "This template has an image stored outside your templates folder, so it can't be used. Remove the image from the original and save the template again.",
    );
    this.name = "TemplateImageError";
  }
}

/**
 * Copy each permitted in-pod image once, then relocate all references to it (including links).
 * Only `copyable` images are fetched: a collaborator's reference to another private resource
 * is never read with the owner's credentials. Other in-pod images are kept as references
 * (`outside: "keep"`) or refused before anything is copied (`outside: "refuse"`). Missing
 * images and images that are too large (`read` returns undefined), and media outside the raster
 * allow-list (`TEMPLATE_IMAGE_TYPES`, so never SVG), are skipped and keep their reference.
 */
export async function copyTemplateImages<T>(
  value: T,
  options: {
    root: string;
    copyable: (url: string) => boolean | Promise<boolean>;
    outside: "keep" | "refuse";
    read: (url: string) => Promise<{ data: ArrayBuffer; contentType: string } | undefined>;
    upload: (data: ArrayBuffer, contentType: string) => Promise<string>;
  },
): Promise<T> {
  const sources = new Set<string>();
  // External images remain external; never send them pod credentials.
  const inPod = (iri: string) => {
    try {
      return assertWithinPodScope(options.root, iri);
    } catch {
      return undefined;
    }
  };
  function visit(node: unknown) {
    if (!node || typeof node !== "object") return;
    const object = node as { type?: string; attrs?: { src?: unknown }; content?: unknown[] };
    const source = typeof object.attrs?.src === "string" ? inPod(object.attrs.src) : undefined;
    if (object.type === "image" && source) sources.add(source);
    object.content?.forEach(visit);
  }
  visit(value);
  const permitted: string[] = [];
  for (const source of sources) {
    if (await options.copyable(source)) permitted.push(source);
    else if (options.outside === "refuse") throw new TemplateImageError();
  }
  const mapping = new Map<string, string>();
  for (const source of permitted) {
    const image = await options.read(source);
    const type = image?.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!image || !TEMPLATE_IMAGE_TYPES.includes(type)) continue;
    if (image.data.byteLength > MAX_TEMPLATE_IMAGE_BYTES) continue;
    mapping.set(source, await options.upload(image.data, type));
  }
  // Match references by their normalized form too, so an equivalent spelling is not left behind.
  return relocateAttributes(
    value,
    (iri) => mapping.get(iri) ?? mapping.get(inPod(iri) ?? "") ?? iri,
  );
}
export function templatePreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 160);
}
