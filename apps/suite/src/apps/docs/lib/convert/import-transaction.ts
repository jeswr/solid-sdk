// AUTHORED-BY Codex GPT-6.1
import { DOCS_SLUG } from "@jeswr/solid-docs/layout";
import { validatorOf } from "../model/rdf-io";

/** Track only this import's create-only writes, never the original or shared setup. */
export function importTransaction(session: { storageUrl: string; fetch: typeof fetch }) {
  const root = new URL(DOCS_SLUG, session.storageUrl).href;
  const created = new Map<string, { etag: string | null; body: RequestInit["body"] }>();
  const http: typeof fetch = async (input, init) => {
    const response = await session.fetch(input, init);
    const url = String(input);
    const headers = new Headers(init?.headers);
    const relative = url.slice(root.length);
    if (
      init?.method === "PUT" &&
      response.ok &&
      url.startsWith(root) &&
      (relative.includes("/") || relative.endsWith(".ttl")) &&
      (headers.get("if-none-match") === "*" || created.has(url))
    )
      created.set(url, { etag: response.headers.get("etag"), body: init.body });
    return response;
  };
  return {
    fetch: http,
    async rollback() {
      // Leaves before containers, and deepest containers first. A server refuses
      // nonempty containers, preserving anything another writer added meanwhile.
      const urls = [...created.keys()].sort(
        (a, b) =>
          Number(a.endsWith("/")) - Number(b.endsWith("/")) ||
          (a.endsWith("/") ? b.length - a.length : a.length - b.length),
      );
      for (const url of urls) {
        const { body, ...made } = created.get(url) as { etag: string | null; body: unknown };
        let { etag } = made;
        if (url.endsWith("/")) {
          // Membership changes the container validator as children are removed.
          const current = await session.fetch(url, { method: "HEAD", redirect: "error" });
          if (current.status === 404 || current.status === 410) continue;
          if (!current.ok) throw new Error("Couldn't inspect an incomplete import");
          etag = current.headers.get("etag");
        } else if (!etag && body)
          etag = await validatorOf(
            url,
            new Uint8Array(await new Response(body as BodyInit).arrayBuffer()),
            session.fetch,
          );
        // A changed snapshot/asset belongs to another writer. Never delete it.
        if (!etag || etag.startsWith("W/")) throw new Error("Missing import cleanup validator");
        const response = await session.fetch(url, {
          method: "DELETE",
          redirect: "error",
          headers: { "if-match": etag },
        });
        if (!response.ok && response.status !== 404 && response.status !== 410)
          throw new Error("Couldn't remove an incomplete import");
      }
    },
  };
}
