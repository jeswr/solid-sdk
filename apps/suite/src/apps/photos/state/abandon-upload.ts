// AUTHORED-BY Codex GPT-6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { withBrowserLock } from "@/lib/browser-lock";
import { matchesBinary } from "@/lib/matches-binary";
import { completeRepresentation } from "@/lib/media-references";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import type { PhotoDataStorage } from "../lib/data/storage";
import { limitedFetch } from "../lib/data/time-limit";
import { uploadLock } from "../lib/data/upload";

/** Stop and Dismiss give up the prepared bytes. While we have them, take back
 * only confirmed creates that have no live or recoverable photo. */
export async function abandonUpload(
  session: PodSession,
  io: PhotoDataStorage,
  id: string,
  name: string,
) {
  const active = () => session.active?.() !== false;
  const warn = (files: string[]) => {
    if (active())
      toast.error(`Check Photos in your pod for files left from “${name}”. ${files.join(", ")}`);
  };
  await withBrowserLock(uploadLock(io.root, id), async () => {
    const prepared = io.uploads.get(id)?.prepared;
    if (!prepared) return warn([id]);
    const files = new Map([
      [prepared.photo.contentUrl, prepared.original],
      [prepared.photo.thumbnailUrl as string, prepared.thumbnail],
    ]);
    const remaining = new Set(files.keys());
    const fetch = createPodScopedFetch(io.root, {
      fetch: limitedFetch(session.fetch),
      maxRedirects: 0,
    });
    try {
      if (!active()) return;
      const versions = new Map<string, string>();
      for (const [url, body] of files) {
        try {
          const current = await fetch(url, { cache: "no-store" });
          if ([404, 410].includes(current.status)) {
            remaining.delete(url);
            continue;
          }
          const tag = current.headers.get("etag");
          const prior = io.createdBinaries.get(url);
          if (
            !completeRepresentation(current) ||
            !io.confirmedCreates.has(url) ||
            !isStrongEtag(tag) ||
            (prior && prior !== tag)
          ) {
            void current.body?.cancel();
            continue;
          }
          if (await matchesBinary(current.body, body)) versions.set(url, tag);
        } catch {
          // Still check the other file.
        }
      }
      for (const url of await io.removeUnused(prepared.itemUrl, versions, active))
        remaining.delete(url);
    } catch {
      // An unreadable list may include a reference to either file.
    } finally {
      for (const url of files.keys()) io.forgetBinary(url);
      io.uploads.delete(id);
      if (remaining.size) warn([...remaining].map((url) => url.slice(io.root.length)));
    }
  }).catch(() => warn([id]));
}
