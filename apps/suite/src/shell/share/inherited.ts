// AUTHORED-BY Claude Opus 5.6
import { encodeRef } from "@/lib/refs";
import type { SharePerson } from "./types";

/** An access rule document sits beside what it governs: the folder is its address without this. */
const RULES = /\.(?:acl|acr)$/;

/**
 * Where inherited access comes from, in words. An adapter may already give a name ("My storage");
 * when it only knows the address of the rules, name the folder those rules belong to.
 */
export function inheritedFrom(
  { from, fromName }: NonNullable<SharePerson["inherited"]>,
  storageUrl?: string,
): { label: string; href?: string } {
  if (!/^https?:|\.ac[lr]$/.test(fromName)) return { label: fromName, href: from };
  let url: URL;
  try {
    url = new URL(from.replace(RULES, ""));
  } catch {
    return { label: "a folder above" };
  }
  url.search = url.hash = "";
  const own = !!storageUrl && url.href.startsWith(storageUrl);
  if (url.pathname === "/" || url.href === storageUrl)
    return { label: own ? "your storage" : url.host };
  const segment = url.pathname.replace(/\/$/, "").split("/").at(-1) as string;
  let name = segment;
  try {
    name = decodeURIComponent(segment);
  } catch {
    /* Not an encoded name: show it as it is stored. */
  }
  const folder = url.pathname.endsWith("/");
  return {
    label: folder ? `the folder ${name}` : name,
    ...(own ? { href: `/drive/${folder ? "f" : "p"}/${encodeRef(url.href)}` } : {}),
  };
}
