// AUTHORED-BY Codex GPT-6.1
import { DOCS_SLUG } from "@jeswr/solid-docs/layout";

/** Track only this import's create-only writes, never the original or shared setup. */
export function importTransaction(session: { storageUrl: string; fetch: typeof fetch }) {
  const root = new URL(DOCS_SLUG, session.storageUrl).href;
  const created = new Map<string, { etag: string | null; body: BodyInit | null | undefined }>();
  const gone = ({ status }: Response) => status === 404 || status === 410;
  /** Community Solid Server answers a PUT without an ETag: take it from what is stored, and only
   * while that is byte for byte what this import sent. Undefined when nothing is stored. */
  const readBack = async (url: string, body: BodyInit | null | undefined) => {
    const response = await session.fetch(url, { cache: "no-store", redirect: "error" });
    if (gone(response)) return undefined;
    const etag = response.headers.get("etag");
    if (!response.ok || !etag || etag.startsWith("W/")) return null;
    const [stored, sent] = await Promise.all([
      response.arrayBuffer(),
      new Response(body).arrayBuffer(),
    ]);
    const expected = new Uint8Array(sent);
    return stored.byteLength === sent.byteLength &&
      new Uint8Array(stored).every((byte, index) => byte === expected[index])
      ? etag
      : null;
  };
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
    ) {
      const etag = response.headers.get("etag");
      created.set(url, { etag, body: init.body });
      // The next save of a document needs its ETag at once; pictures and updates only to clean up.
      if (!etag && url.endsWith(".ttl")) {
        const stored = await readBack(url, init.body).catch(() => null);
        if (stored) {
          created.set(url, { etag: stored, body: init.body });
          const received = new Headers(response.headers);
          received.set("etag", stored);
          const { status, statusText } = response;
          return new Response(null, { status, statusText, headers: received });
        }
      }
    }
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
        const made = created.get(url);
        let etag = made?.etag;
        if (url.endsWith("/")) {
          // Membership changes the container validator as children are removed.
          const current = await session.fetch(url, { method: "HEAD", redirect: "error" });
          if (gone(current)) continue;
          if (!current.ok) throw new Error("Couldn't inspect an incomplete import");
          etag = current.headers.get("etag");
        } else if (!etag) {
          etag = await readBack(url, made?.body);
          if (etag === undefined) continue;
        }
        // A changed snapshot/asset belongs to another writer. Never delete it.
        if (!etag || etag.startsWith("W/")) throw new Error("Missing import cleanup validator");
        const response = await session.fetch(url, {
          method: "DELETE",
          redirect: "error",
          headers: { "if-match": etag },
        });
        if (!response.ok && !gone(response))
          throw new Error("Couldn't remove an incomplete import");
      }
    },
  };
}
