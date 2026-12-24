// AUTHORED-BY Claude Opus 5.6
/**
 * Ask the pod before a stored answer is used. Pods send `Last-Modified` and usually no
 * `Cache-Control`, and a browser may then reuse an answer for a tenth of the document's age
 * without asking: a folder left alone for ten days could hide what was just saved in it for a
 * day. A file that has not changed still comes from the store, after a 304. A folder is always read
 * again: its version need not change when a file in it does, and its listing gives file dates.
 *
 * A caller that names its own `cache` keeps it.
 */
export function revalidated(input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  const request = input instanceof Request ? input : undefined;
  const url = new URL(request?.url ?? String(input), "https://relative.invalid");
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const cache = init?.cache ?? request?.cache ?? "default";
  if (cache !== "default" || (method !== "GET" && method !== "HEAD")) return init;
  return { ...init, cache: url.pathname.endsWith("/") ? "no-store" : "no-cache" };
}
