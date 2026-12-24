// AUTHORED-BY Claude Opus 5.6
// Which storage a file is in, on the server's word alone. Several people's storages can share one
// host, so neither the address of a file nor anything its owner wrote says where a storage starts.

import { parseRdf } from "@jeswr/fetch-rdf";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { DataFactory } from "n3";
import { publicHttpsUrl } from "./http.js";
import { RDF } from "./vocab.js";

const STORAGE = "http://www.w3.org/ns/pim/space#Storage";
/** Every folder above a file is looked at, each with a request of its own. */
const MAX_FOLDERS = 12;

/**
 * storage: the server says so. plain: the folder can be read and the server doesn't say so.
 * hidden: nobody may look, but the server describes no storage there. unknown: anything else.
 */
type Place = "storage" | "plain" | "hidden" | "unknown";

/** Whether the server describes a storage at `folder`; undefined when it doesn't answer clearly. */
async function describesStorage(
  folder: string,
  publicFetch: typeof fetch,
): Promise<boolean | undefined> {
  const url = `${folder}.well-known/solid`;
  const response = await publicFetch(url, { headers: { accept: "text/turtle" } });
  if ([400, 404, 405, 410, 501].includes(response.status)) return false;
  if (!response.ok) return undefined;
  const dataset = await parseRdf(await response.text(), response.headers.get("content-type"), {
    baseIRI: url,
  });
  const iri = DataFactory.namedNode;
  return dataset.match(iri(folder), iri(RDF.type), iri(STORAGE)).size > 0 || undefined;
}

async function placeOf(folder: string, publicFetch: typeof fetch): Promise<Place> {
  const head = await publicFetch(publicHttpsUrl(folder), { method: "HEAD" });
  if (head.ok)
    return parseLinkHeaders(head.headers.get("link"), folder).some(
      (link) => link.context === folder && link.rel.includes("type") && link.target === STORAGE,
    )
      ? "storage"
      : "plain";
  if (![401, 403, 404, 410].includes(head.status)) return "unknown";
  return (await describesStorage(folder, publicFetch)) === false ? "hidden" : "unknown";
}

/**
 * The root of the one storage that holds every target and its owner's `profile/`, read without
 * credentials. It is the nearest folder above the first target that the server itself calls a
 * storage (`Link: <pim:Storage>; rel="type"`). Every folder passed on the way, and the profile's,
 * must be shown not to be somebody else's storage: by being readable, or, on a server that describes
 * its storages at `.well-known/solid`, by having no description. Undefined whenever that can't be
 * shown, and never a guess.
 */
export async function establishedRoot(
  targets: readonly string[],
  publicFetch: typeof fetch,
): Promise<string | undefined> {
  const anchor = new URL(targets[0] as string);
  const folders = anchor.pathname.split("/").slice(0, -1);
  // Leaving out the nearest could pass over somebody's storage and name the host's instead.
  if (folders.length > MAX_FOLDERS) return undefined;
  const candidates = folders
    .map((_, depth) => `${anchor.origin}${folders.slice(0, depth + 1).join("/")}/`)
    .reverse();
  let hidden = false;
  for (const candidate of candidates) {
    const place = await placeOf(candidate, publicFetch);
    if (place === "unknown") return undefined;
    hidden ||= place === "hidden";
    if (place !== "storage") continue;
    if (!targets.every((target) => isWithinPodScope(candidate, target))) return undefined;
    // On a host shared by path, somebody can be called "profile".
    const profile = await placeOf(`${candidate}profile/`, publicFetch);
    if (profile === "storage" || profile === "unknown") return undefined;
    hidden ||= profile === "hidden";
    // No description proves something only where the server would have given one.
    if (hidden && (await describesStorage(candidate, publicFetch)) !== true) return undefined;
    return candidate;
  }
  return undefined;
}
