// AUTHORED-BY Claude Opus 5.6
import { documentUrl, httpIri } from "@jeswr/solid-photos";

type Kind = "albums" | "items";
/** The document that describes a photo, from the photo's own address (`…/one.ttl#it`). */
export function documentOf(ref: string): string {
  return ref.split("#", 1)[0] as string;
}
/**
 * The Photos folder that an album or photo address belongs to, or undefined when the address is
 * not exactly that of one album or photo. Nothing is requested from an address that this refuses.
 */
export function photosFolder(value: string, kind: Kind): string | undefined {
  try {
    const url = new URL(httpIri(documentUrl(documentOf(value))));
    const local = url.protocol === "http:" && /^(?:localhost|127\.0\.0\.1)$/.test(url.hostname);
    if (
      (url.protocol !== "https:" && !local) ||
      url.username ||
      url.password ||
      url.search ||
      url.pathname.includes("//") ||
      /[\\\s%]/.test(url.href) ||
      /\.(?:acl|acr|meta)(?:\.|\/|$)/i.test(url.pathname)
    )
      return undefined;
    const path = new RegExp(`^(.*/photos/)${kind}/[A-Za-z0-9][A-Za-z0-9_-]*\\.ttl$`).exec(
      url.pathname,
    );
    return path ? new URL(path[1] as string, url.origin).href : undefined;
  } catch {
    return undefined;
  }
}
/** An album or photo in someone else's Photos folder. */
export function isSharedLink(value: string, kind: Kind, ownStorage: string): boolean {
  const folder = photosFolder(value, kind);
  return folder !== undefined && folder !== new URL("photos/", ownStorage).href;
}
