// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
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
  // A folder with n children can get several new versions per child.
  // All connected receipts point at the same end of the chain, so the
  // next confirmed write needn't visit every earlier version again.
  type End = { etag: string };
  const transitions = new Map<string, { original: Map<string, End>; ends: Map<string, End> }>();
  const track = (url: string) => {
    if (!url.endsWith("/")) return;
    if (!transitions.has(url)) transitions.set(url, { original: new Map(), ends: new Map() });
  };
  const current = (url: string, etag: string | undefined): string | undefined =>
    etag ? (transitions.get(url)?.original.get(etag)?.etag ?? etag) : undefined;
  const identity = <T extends ResourceIdentity>(original: T): T => ({
    ...original,
    get etag() {
      return current(original.url, original.etag) as string;
    },
  });
  const prepare = async (
    target: string,
    approved: readonly ResourceAssertion[] = [],
  ): Promise<ResourceAssertion[]> => {
    const above = [...transitions.keys()].filter((url) => url !== target && target.startsWith(url));
    const parents = await settleTogether(above, async (url): Promise<ResourceAssertion[]> => {
      const pinned = approved.find((item) => item.url === url);
      // The final conditional HEAD verifies this version. Freeze it now
      // so the mutation's receipt can only advance this exact parent.
      if (pinned) return [{ ...identity(pinned) }];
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
    const { original, ends } = versions;
    const before = ends.get(from);
    const end = ends.get(etag) ?? before ?? { etag };
    if (before && before !== end) {
      // A repeated validator joined two previously disconnected histories.
      for (const [tag, chain] of original) if (chain === before) original.set(tag, end);
    }
    end.etag = etag;
    ends.delete(from);
    ends.set(etag, end);
    original.set(from, end);
  };
  return { track, current, identity, prepare, committed, advance };
}
