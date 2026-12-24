// AUTHORED-BY Claude Opus 5.6
/** Where a shared list lives: a folder of its own below `music/shared/`. */
import { normalizePodBase } from "@jeswr/guarded-fetch";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import { encodeRef } from "../../../../lib/refs";
import { musicRoot } from "../data/library";

/** The document that describes the list, inside its folder. */
export const LIST_FILE = "list.ttl";
const FOLDER = /^(\/(?:[^/]+\/)*)music\/shared\/[A-Za-z0-9-]{16,64}\/$/u;

export const sharedRoot = (storage: string): string => new URL("shared/", musicRoot(storage)).href;
export const sharedFolder = (storage: string, id: string): string =>
  new URL(`${id}/`, sharedRoot(storage)).href;
export const sharedHref = (folder: string): string => `/music/shared/${encodeRef(folder)}`;

/**
 * The pod that a shared list's address belongs to, or undefined when the address is not exactly
 * that of one shared list. Nothing is requested from an address that this refuses.
 */
export function sharedListPod(value: string): string | undefined {
  if (safeHttpIri(value) !== value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const local = url.protocol === "http:" && /^(?:localhost|127\.0\.0\.1)$/u.test(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.href !== value) return undefined;
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (/\/\/|\/\.|\.(?:acl|acr|meta)(?:\.|\/|$)/iu.test(url.pathname)) return undefined;
  const pod = FOLDER.exec(url.pathname)?.[1];
  return pod === undefined ? undefined : normalizePodBase(new URL(pod, url.origin).href);
}

const FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.[a-z0-9]{1,5}$/u;
/** The name of a file directly inside a shared folder, or undefined for any other address. */
export function sharedFile(folder: string, url: string | undefined): string | undefined {
  if (!url?.startsWith(folder)) return undefined;
  const name = url.slice(folder.length);
  return FILE.test(name) && name !== LIST_FILE ? name : undefined;
}
