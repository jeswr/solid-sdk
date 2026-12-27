// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Opening a list in someone else's pod. */
import { parseRdf } from "@jeswr/fetch-rdf";
import { readBoundedText, refuseRedirects } from "@jeswr/guarded-fetch";
import { parseSharedMediaList, type SharedMediaList } from "@jeswr/solid-media-log";
import type { PodSession } from "@/lib/session/pod-session";
import { descriptionOf, MAX_SHARED_BYTES } from "./address";

const PATIENCE_MS = 30_000;
/** The pod refused; `status` says how, for the page that explains it. */
export class SharedListRefused extends Error {
  override name = "SharedListRefused";
  constructor(readonly status: number) {
    super(`The shared list answered ${status}`);
  }
}
/** Undefined when what is there is not a list. Rejects when it can't be read. */
export async function readSharedList(
  fetch: typeof globalThis.fetch,
  folder: string,
): Promise<SharedMediaList | undefined> {
  const url = descriptionOf(folder);
  const response = await refuseRedirects(fetch)(url, {
    cache: "no-cache",
    headers: { Accept: "text/turtle" },
    signal: AbortSignal.timeout(PATIENCE_MS),
  });
  if (!response.ok) throw new SharedListRefused(response.status);
  const body = await readBoundedText(response, MAX_SHARED_BYTES);
  try {
    const dataset = await parseRdf(body, response.headers.get("content-type"), { baseIRI: url });
    return parseSharedMediaList(url, dataset);
  } catch {
    return undefined;
  }
}
/** Where this device keeps the lists opened from other people (`lib/other-pods/opened-items.ts`). */
export const openedKey = (webId: string, storage?: Pick<PodSession, "mode" | "storageUrl">) =>
  `media:opened:${webId}${storage ? `\u0000${storage.mode}\u0000${storage.storageUrl}` : ""}`;
