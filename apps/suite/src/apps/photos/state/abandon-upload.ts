// AUTHORED-BY Codex GPT-6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { matchesBinary } from "@/lib/matches-binary";
import type { PodSession } from "@/lib/session/pod-session";
import { isStrongEtag } from "@/lib/strong-etag";
import { listLibrary } from "../lib/data/library";
import type { PhotoDataStorage } from "../lib/data/storage";
import { limitedFetch } from "../lib/data/time-limit";
import { listTrash } from "../lib/data/trash";

/** Stop and Dismiss give up the prepared bytes. While we have them, take back
 * only confirmed creates that have no live or recoverable photo. */
export async function abandonUpload(
  session: PodSession,
  io: PhotoDataStorage,
  id: string,
  name: string,
) {
  const prepared = io.uploads.get(id)?.prepared;
  const warn = (files: string[]) => {
    if (session.active?.() !== false)
      toast.error(`Check Photos in your pod for files left from “${name}”. ${files.join(", ")}`);
  };
  if (!prepared) {
    warn([id]);
    return;
  }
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
    const library = await listLibrary(io);
    const trash = await listTrash(io);
    if (library.failures.length || trash.failures.length) return;
    const used = new Set(
      [...library.items, ...trash.items.map((copy) => copy.photo)].flatMap((photo) => [
        photo.contentUrl,
        photo.thumbnailUrl,
      ]),
    );
    for (const [url, body] of files) {
      if (used.has(url)) continue;
      try {
        const current = await fetch(url, { cache: "no-store" });
        if (current.status !== 404 && current.status !== 410) {
          const tag = current.headers.get("etag");
          const prior = io.createdBinaries.get(url);
          if (
            current.status !== 200 ||
            !io.confirmedCreates.has(url) ||
            !isStrongEtag(tag) ||
            (prior && prior !== tag)
          ) {
            await current.body?.cancel();
            continue;
          }
          if (!(await matchesBinary(current.body, body))) continue;
          const item = await fetch(prepared.itemUrl, { method: "HEAD", cache: "no-store" });
          if (![404, 410].includes(item.status) || session.active?.() === false) continue;
          const removed = await fetch(url, { method: "DELETE", headers: { "If-Match": tag } });
          if (![404, 410].includes(removed.status)) {
            if (![200, 204, 205].includes(removed.status)) continue;
            const after = await fetch(url, { method: "HEAD", cache: "no-store" });
            if (![404, 410].includes(after.status)) continue;
          }
        }
        remaining.delete(url);
      } catch {
        // Still check the other file.
      }
    }
  } catch {
    // An unreadable list may include a reference to either file.
  } finally {
    for (const url of files.keys()) io.forgetBinary(url);
    io.uploads.delete(id);
    if (remaining.size) warn([...remaining].map((url) => url.slice(io.root.length)));
  }
}
