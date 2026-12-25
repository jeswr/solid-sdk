// AUTHORED-BY Claude Opus 5.6
/**
 * Where a shared list lives: in a folder of its own below `media/shared/`, which holds only its
 * description. The folder's name begins with a digest of the owner's own list, so that the owner's
 * devices find it again without a record of it, and ends with a random part, so that sharing a
 * list again gives it a new address.
 */
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { decodeRef, encodeRef } from "@/lib/refs";

export const SHARED_PATH = "/media/shared";
const FOLDER = /\/media\/shared\/[A-Za-z0-9-]{16,64}\/$/u;
export const descriptionOf = (folder: string) => `${folder}list.ttl`;
/** The longest list that Media saves stays below this, also with what is added of each title. */
export const MAX_SHARED_BYTES = 8 * 1024 * 1024;
export const sharedHref = (folder: string) =>
  `${SHARED_PATH}?${new URLSearchParams({ list: encodeRef(folder) })}`;

/** Whether an address is exactly that of a shared list. Nothing is asked of any other. */
export function isSharedList(value: string): boolean {
  if (safeHttpIri(value) !== value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.href === value &&
    !/[@?#%]|:\/\/.*(?:\/\/|\/\.)/u.test(value) &&
    FOLDER.test(url.pathname) &&
    /^https?:$/u.test(url.protocol)
  );
}
/** The shared list that a page's address names. */
export function sharedListIn(reference: string | null): string | undefined {
  try {
    const folder = reference ? decodeRef(reference) : "";
    return isSharedList(folder) ? folder : undefined;
  } catch {
    return undefined;
  }
}

/** What the folder names of one list begin with. The list's address can't be told from it. */
export async function listDigest(list: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(list));
  return [...new Uint8Array(bytes).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
export const newFolderName = (digest: string) =>
  `${digest}-${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
/** The digest in the name of a folder that this app made. */
export const digestIn = (folder: string): string | undefined =>
  /\/([0-9a-f]{32})-[0-9a-f]{20}\/$/u.exec(folder)?.[1];
