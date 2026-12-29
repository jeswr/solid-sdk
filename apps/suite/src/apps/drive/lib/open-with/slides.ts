// AUTHORED-BY Claude Opus 5.6
/** Drive's "Open with Slides": a PowerPoint file becomes a new presentation and stays as it is. */
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/pod-session";
import {
  ImportFileError,
  isPresentationName,
  MAX_PPTX_BYTES,
  skippedLines,
} from "../../../slides/lib/import/files";
import type { DriveItem } from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { canWriteFromWacAllow } from "./docs";

export const SLIDES_READ_ONLY_REASON = "You can't create presentations in your Slides folder";
export const SLIDES_TOO_LARGE_REASON = "Slides can open files of 100 MB or less";
export const SLIDES_FOREIGN_REASON = "Only files in your pod can be opened with Slides";

export interface OpenWithSlidesState {
  readonly kind: "convert";
  readonly disabledReason?: string;
}

export function openWithSlidesState(
  item: DriveItem,
  context: {
    storageUrl: string;
    offlineReason?: string | undefined;
    writable?: boolean | undefined;
  },
): OpenWithSlidesState | undefined {
  // A document of another app is listed by its title, which can end like a file name.
  if (item.kind !== "file" || item.app || !isPresentationName(item.name)) return undefined;
  const disabledReason = !isOwnStorage(item.url, context.storageUrl)
    ? SLIDES_FOREIGN_REASON
    : (item.size ?? 0) > MAX_PPTX_BYTES
      ? SLIDES_TOO_LARGE_REASON
      : (context.offlineReason ??
        (context.writable === false ? SLIDES_READ_ONLY_REASON : undefined));
  return { kind: "convert", ...(disabledReason ? { disabledReason } : {}) };
}

/** Unknown permissions allow an attempt; only a confirmed refusal disables importing. */
export async function probeSlidesWritable(
  session: Pick<PodSession, "storageUrl" | "fetch">,
): Promise<boolean | undefined> {
  const http = createPodScopedFetch(session.storageUrl, { fetch: refuseRedirects(session.fetch) });
  const head = (url: string) =>
    http(url, { method: "HEAD", headers: { "cache-control": "no-cache" } });
  try {
    let response = await head(new URL("slides/", session.storageUrl).href);
    if (response.status === 404) response = await head(session.storageUrl);
    if (response.status === 401 || response.status === 403) return false;
    return response.ok ? canWriteFromWacAllow(response.headers.get("wac-allow")) : undefined;
  } catch {
    return undefined;
  }
}

/** Bound the download even when the listing gave no size or a wrong one. */
async function readFile(response: Response, name: string): Promise<File> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body?.getReader();
  if (!reader) return new File(parts, name);
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new File(parts, name);
    size += value.byteLength;
    if (size > MAX_PPTX_BYTES) {
      void reader.cancel().catch(() => {});
      throw new Error(SLIDES_TOO_LARGE_REASON);
    }
    parts.push(value);
  }
}

/** The importer Slides itself uses. Answers the new presentation and what stayed behind. */
export async function openWithSlides(
  item: DriveItem,
  session: PodSession,
): Promise<{ url: string; warning?: string }> {
  const state = openWithSlidesState(item, { storageUrl: session.storageUrl });
  if (!state) throw new Error("Choose a PowerPoint file");
  if (state.disabledReason) throw new Error(state.disabledReason);
  // Access may have changed since the menu opened.
  if ((await probeSlidesWritable(session)) === false) throw new Error(SLIDES_READ_ONLY_REASON);
  const http = createPodScopedFetch(session.storageUrl, { fetch: refuseRedirects(session.fetch) });
  const response = await http(item.url);
  if (!response.ok) throw new Error("We couldn't open this file");
  const file = await readFile(response, item.name);
  // The PowerPoint reader loads only when someone opens a file with it.
  const { importPresentation } = await import("../../../slides/lib/import/import-pptx");
  try {
    const { url, skipped } = await importPresentation(file, session);
    const lines = skippedLines(skipped);
    return { url, ...(lines.length ? { warning: `${lines.join(". ")}.` } : {}) };
  } catch (error) {
    // Its words are for the person, and hold no address.
    throw error instanceof ImportFileError ? new Error(error.message) : error;
  }
}
