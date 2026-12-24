// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { WorkbookLinkError } from "../contract";
import { workbookLayout } from "../model";

export function directChild(root: string, url: string): boolean {
  const child = new URL(url);
  return (
    child.href !== root &&
    !child.search &&
    !child.hash &&
    new URL(child.pathname.endsWith("/") ? "../" : "./", child).href === root
  );
}

export function assertWorkbook(root: string, container: string): string {
  const url = workbookLayout(container).container;
  assertWithinPodScope(root, url);
  if (!directChild(root, url)) throw new TypeError("Workbook must be a direct child of Sheets");
  return url;
}

// One path segment: not dot-prefixed (.acl, .well-known, .meta) and without ;-parameters.
const SEGMENT = "[^/.;][^/;]*/";
const PIM_STORAGE = "http://www.w3.org/ns/pim/space#Storage";

const sameOrigin = (a: string, b: string) => new URL(a).origin === new URL(b).origin;

/**
 * A shared workbook link has the shape <owner pod>/sheets/<workbook>/, on the reader's storage
 * origin or at another public HTTPS address (never a private or local one), where no segment of the owner pod path is named `sheets`. Returns the canonical
 * workbook and the owner pod it implies, or throws WorkbookLinkError. Says nothing yet about
 * whether that owner pod really is a storage: see assertSharedWorkbook.
 */
export function sharedWorkbookParts(root: string, container: string) {
  try {
    const url = workbookLayout(container).container;
    const shape = new RegExp(`^/(?:(?!sheets/)${SEGMENT})*sheets/${SEGMENT}$`);
    if (url !== container || /[%?#]/.test(container) || !shape.test(new URL(url).pathname))
      throw new WorkbookLinkError();
    if (!sameOrigin(root, url) && !isPublicHttpsUrl(url)) throw new WorkbookLinkError();
    return {
      url: assertWithinPodScope(new URL("/", url).href, url),
      owner: new URL("../../", url).href,
    };
  } catch {
    throw new WorkbookLinkError();
  }
}

/**
 * Validate a shared workbook link. `storage` is what the owner pod said about itself
 * (storageVerdict): a pim:Storage accepts the link at any depth, any other typed container
 * refuses it. Without an answer (the owner pod is private or advertises no types) the owner
 * pod must sit at the reader's pod depth, so a folder inside a pod (`/bob/private/sheets/a/`)
 * or a workbook's own derived `sheets/` folder (`/bob/sheets/a/sheets/b/`) is never taken
 * for a workbook. On another origin the reader's depth says nothing, so there the owner pod
 * must be the whole site (`https://bob.pod.example/`) or one name on it (`/bob/`).
 */
export function assertSharedWorkbook(root: string, container: string, storage?: boolean): string {
  const { url, owner } = sharedWorkbookParts(root, container);
  if (storage === true) return url;
  if (storage === false) throw new WorkbookLinkError();
  const depth = (address: string) => new URL(address).pathname.split("/").length - 2;
  const likely = sameOrigin(root, url)
    ? depth(owner) === depth(new URL("../", root).href)
    : depth(owner) <= 1;
  if (!likely) throw new WorkbookLinkError();
  return url;
}

/** Whether Sheets opens a workbook at this address, as `openShared` decides it, asking no more. */
export async function opensInSheets(
  root: string,
  container: string,
  fetch: typeof globalThis.fetch,
): Promise<boolean> {
  try {
    const { owner } = sharedWorkbookParts(root, container);
    assertSharedWorkbook(root, container, await ownerStorageVerdict(owner, fetch));
    return true;
  } catch {
    return false;
  }
}

/** The rel="type" targets of a Link header, resolved against the response URL. */
export function linkTypes(header: string | null, base: string): string[] {
  const types: string[] = [];
  for (const [, target, params] of (header ?? "").matchAll(/<([^>]*)>([^,<]*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/i.exec(params as string);
    const rels = (rel?.[1] ?? rel?.[2] ?? "").toLowerCase().split(/\s+/);
    if (!rels.includes("type")) continue;
    try {
      types.push(new URL(target as string, base).href);
    } catch {
      // An unparseable target types nothing.
    }
  }
  return types;
}

/**
 * Ask an owner pod whether it is a storage root, without credentials or redirects. True when
 * it advertises pim:Storage (Solid Protocol storage discovery), false when it answers with
 * other types only, undefined when it gives no typed answer (refused, missing, untyped or
 * unreachable).
 */
export async function storageVerdict(
  owner: string,
  fetch: typeof globalThis.fetch,
): Promise<boolean | undefined> {
  try {
    const response = await fetch(owner, {
      method: "HEAD",
      credentials: "omit",
      redirect: "manual",
      cache: "no-store",
    });
    if (!response.ok) return undefined;
    const types = linkTypes(response.headers.get("link"), owner);
    return types.length ? types.includes(PIM_STORAGE) : undefined;
  } catch {
    return undefined;
  }
}

/** The deepest owner pod path (in segments) a shared-workbook link may name. */
export const OWNER_MAX_SEGMENTS = 8;

/**
 * storageVerdict for a shared workbook's owner pod, tightened for private pod roots
 * (sst-57a3). When the owner pod gives no typed answer, each container between the origin
 * root and the owner pod is asked too: storages never overlap (Solid Protocol §4.1), so an
 * ancestor that says it is a pim:Storage means the owner pod is only a folder inside it, and the
 * link is refused (false). The origin root itself is not asked, since some servers mark `/` as a
 * storage above their per-user pods. Otherwise the answer stays undefined (the depth rule).
 * An owner path of more than OWNER_MAX_SEGMENTS segments is refused (false) unasked.
 */
export async function ownerStorageVerdict(
  owner: string,
  fetch: typeof globalThis.fetch,
): Promise<boolean | undefined> {
  // A link-supplied owner path deeper than OWNER_MAX_SEGMENTS is refused before any
  // request, so a crafted link cannot make the browser send hundreds of probes (review L3).
  if (new URL(owner).pathname.split("/").filter(Boolean).length > OWNER_MAX_SEGMENTS) return false;
  const verdict = await storageVerdict(owner, fetch);
  if (verdict !== undefined) return verdict;
  const origin = new URL("/", owner).href;
  for (let parent = new URL("../", owner).href; parent !== origin; ) {
    if (await storageVerdict(parent, fetch)) return false;
    parent = new URL("../", parent).href;
  }
  return undefined;
}

export function slug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 60)
      .replace(/^-+|-+$/g, "") || "spreadsheet"
  );
}
