// AUTHORED-BY Claude Opus 5.6
import { resolveStorageDescription } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { NS } from "@jeswr/suite-vocab";
import type { PodSession } from "@/lib/session/pod-session";

/** The shared demo fixture has no storageDescription Link; seed that known fixture metadata. */
export async function askSearchCapabilities(session: PodSession, signal: AbortSignal) {
  const cache = createMemoryCache();
  if (session.mode === "demo") {
    const response = await session.fetch(session.storageUrl, { method: "HEAD", signal });
    if (!response.ok) throw new Error("Couldn't open the sample pod");
    const headers = new Headers(response.headers);
    headers.append("Link", `<${session.storageUrl}>; rel="${NS.SOLID}storageDescription"`);
    await resolveStorageDescription(session.storageUrl, {
      fetch: session.fetch,
      seedHeaders: headers,
      cache,
      signal,
    });
  }
  return cache;
}
