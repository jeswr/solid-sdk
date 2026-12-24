// AUTHORED-BY Claude Opus 5.6
/**
 * When this app last changed who can read a folder, or deleted it, so that an answer about its
 * access given before then is not used after. `privateSettingsFetch`, which every request of an
 * account passes through, notes the changes. Holds no answers itself.
 */

/** How long a folder found to be the owner's alone is trusted before a write checks it again. */
export const OWNER_ONLY_TRUST_MS = 5 * 60_000;

const changes = new Map<string, number>();
let count = 0;

/** The folder whose own access document `url` is: `notes/.acl`, `notes/.acr`, `notes/?ext=acr`. */
export function folderOfAccessDocument(url: string): string | undefined {
  const { origin, pathname, searchParams } = new URL(url);
  if (pathname.endsWith("/"))
    return searchParams.get("ext") === "acr" ? origin + pathname : undefined;
  const folder = pathname.slice(0, pathname.lastIndexOf("/") + 1);
  return pathname[folder.length] === "." ? origin + folder : undefined;
}

/** Note a request that may have changed the access to a folder or document, or deleted a folder. */
export function noteAccessChange(method: string, url: string): void {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const { origin, pathname } = new URL(url);
  const target =
    folderOfAccessDocument(url) ??
    (method === "DELETE" && pathname.endsWith("/")
      ? origin + pathname
      : /\.(?:acl|acr)$/.test(pathname)
        ? origin + pathname.slice(0, -4)
        : undefined);
  if (target) changes.set(target, ++count);
}

/** Differs from an earlier answer once the access to `url`, or to a folder above it, changed. */
export function lastAccessChange(url: string): number {
  let last = 0;
  for (const [changed, at] of changes) if (at > last && url.startsWith(changed)) last = at;
  return last;
}
