// AUTHORED-BY Codex
import { type ResourceAssertion, type ResourceIdentity, settleTogether } from "./commit";
import { folderReceipt } from "./server-gaps";

/** Only a mutation response can advance an approved parent validator. Standard
 * LDP supplies no atomic parent receipt: keep the approved tag in that case and
 * let the next conditional check refuse, retaining recovery for a new decision.
 */
export function containerVersions(
  http: typeof fetch,
  captureEndpoint: (url: string, headers: Headers) => ResourceAssertion["verifyHeaders"],
) {
  const transitions = new Map<string, Map<string, string>>();
  const track = (url: string) => {
    if (!url.endsWith("/")) return;
    if (!transitions.has(url)) transitions.set(url, new Map());
  };
  const current = (url: string, etag: string | undefined): string | undefined =>
    etag ? (transitions.get(url)?.get(etag) ?? etag) : undefined;
  const identity = <T extends ResourceIdentity>(original: T): T => ({
    ...original,
    get etag() {
      return current(original.url, original.etag) as string;
    },
  });
  const prepare = async (target: string): Promise<ResourceAssertion[]> => {
    const above = [...transitions.keys()].filter((url) => url !== target && target.startsWith(url));
    const parents = await settleTogether(above, async (url): Promise<ResourceAssertion[]> => {
      const response = await http(url, { method: "HEAD", cache: "no-store" });
      const etag = response.headers.get("etag");
      return response.ok && etag && !etag.startsWith("W/")
        ? [{ url, etag, verifyHeaders: captureEndpoint(url, response.headers) }]
        : [];
    });
    return parents.flat();
  };
  const committed = (parents: readonly ResourceIdentity[], response: Response): void => {
    // An optional server extension: receipts must be captured atomically by
    // the mutating request. A HEAD/GET is never substituted for this evidence.
    for (const parent of parents) {
      const etag = folderReceipt(response.headers, parent.url);
      if (etag) advance(parent.url, parent.etag, etag);
    }
  };
  /** Our own write to a tracked folder, or to its access document, replaced this version of it. */
  const advance = (url: string, from: string, etag: string): void => {
    const versions = transitions.get(url);
    if (!versions) return;
    for (const [original, latest] of versions) {
      if (latest === from) versions.set(original, etag);
    }
    versions.set(from, etag);
  };
  return { track, current, identity, prepare, committed, advance };
}
