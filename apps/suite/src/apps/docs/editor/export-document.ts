// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import { generateHTML, type JSONContent } from "@tiptap/react";
import type { PodSession } from "@/lib/session/pod-session";
import type { ExportImage } from "../lib/convert/docx-export";
import { exportMarkdown } from "../lib/convert/markdown";
import { htmlDocument } from "../lib/convert/schema";
import { normaliseImageDestination } from "../lib/editor/destination";
import { embedFootnotes, footnotesOf } from "../lib/editor/footnotes";
import { contentsAsList } from "../lib/editor/page-parts";
import { embedPageSetup, type PageSetup } from "../lib/editor/page-setup";
import { documentScopedFetch, type ImageConsent, imageConsent } from "./document-fetch";
import { baseExtensions } from "./extensions";
import { imagePng } from "./image-blob";
import { loadDocument } from "./persistence";

export type DownloadFormat = "docx" | "md" | "html";
/** `resource` is the exported document: images in its own container are read with credentials. */
export async function readExportImage(
  session: PodSession,
  src: string,
  resource?: string,
): Promise<ExportImage> {
  const url = normaliseImageDestination(src);
  if (!url) throw new Error("Invalid image URL");
  const response = await documentScopedFetch(session, () => resource)(url, {
    redirect: "error",
  });
  if (!response.ok) throw new Error("Image unavailable");
  const png = await imagePng(await response.blob());
  return {
    data: new Uint8Array(await png.blob.arrayBuffer()),
    type: "png",
    width: png.width,
    height: png.height,
  };
}
/**
 * The Word file, and how many images it lacks. It holds its images, so images on other sites are
 * requested only if `images`, the choice made in the open document, allows them.
 */
export async function makeDocx(
  json: JSONContent,
  session: PodSession,
  resource?: string,
  images: ImageConsent = imageConsent(session, () => resource),
  page: PageSetup = {},
): Promise<{ blob: Blob; leftOut: number }> {
  const leftOut = new Set<string>();
  const readImage = (src: string) => {
    const url = normaliseImageDestination(src);
    if (url && !images.allowed(url)) {
      leftOut.add(url);
      throw new Error("Image not loaded");
    }
    return readExportImage(session, src, resource);
  };
  const [{ Packer }, { toDocx }] = await Promise.all([
    import("docx"),
    import("../lib/convert/docx-export"),
  ]);
  const blob = await Packer.toBlob(await toDocx(json, readImage, page));
  return { blob, leftOut: leftOut.size };
}
/** Resolves to what to tell the person. */
export async function downloadDocument(
  json: JSONContent,
  title: string,
  format: DownloadFormat,
  session: PodSession,
  resource?: string,
  images?: ImageConsent,
  page: PageSetup = {},
) {
  const name = `${title || "Untitled document"}.${format}`;
  const textFile = () =>
    format === "md"
      ? new Blob([exportMarkdown(contentsAsList(json))], { type: "text/markdown;charset=utf-8" })
      : new Blob(
          [
            htmlDocument(
              embedPageSetup(
                embedFootnotes(
                  generateHTML(contentsAsList(json), baseExtensions(globalThis.fetch)),
                  footnotesOf(json),
                ),
                page,
              ),
              title,
            ),
          ],
          { type: "text/html;charset=utf-8" },
        );
  const { blob, leftOut: count } =
    format === "docx"
      ? await makeDocx(json, session, resource, images, page)
      : { blob: textFile(), leftOut: 0 };
  const url = downloadBlobUrl(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (!count) return `Downloaded ${name}`;
  return count === 1
    ? `Downloaded ${name} without 1 image from another site. To include it, open the document, load the image, then download from there.`
    : `Downloaded ${name} without ${count} images from other sites. To include them, open the document, load the images, then download from there.`;
}

/** Use the editor's incarnation validation before reading cached or pending content. */
export async function rowExportJson(resource: string, session: PodSession): Promise<JSONContent> {
  return (await rowExport(resource, session)).json;
}
export const rowExport = (resource: string, session: PodSession) => loadDocument(resource, session);
