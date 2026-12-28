// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { NS } from "@jeswr/suite-vocab";

/** Confirm the selected storage at its exact address. Never search above it. */
export async function serverConfirmsStorage(storage: string, fetch: typeof globalThis.fetch) {
  const head = await createPodScopedFetch(storage, { fetch, maxRedirects: 0 })(storage, {
    method: "HEAD",
    cache: "no-store",
  });
  return (
    head.ok &&
    parseLinkHeaders(head.headers.get("link"), storage, { onOverflow: "throw" }).some(
      ({ context, rel, target }) =>
        context === storage && rel.includes("type") && target === `${NS.PIM}Storage`,
    )
  );
}
