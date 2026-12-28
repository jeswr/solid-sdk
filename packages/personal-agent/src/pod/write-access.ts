// AUTHORED-BY Claude Opus 5.6
/**
 * Whether only the pod owner can write a resource. A record that authorises an action is worth
 * no more than the access control on it: if anyone else can write it, anyone else can approve.
 */
import { discoverWacAcl, isWithinBase } from "@jeswr/agentic-legacy-bridge";
import { parseRdf } from "@jeswr/fetch-rdf";
import type { DatasetCore } from "@rdfjs/types";
import { Authorization } from "@solid/object";
import { DataFactory } from "n3";
import { accessControlLinks } from "../actor/gate.js";
import type { PodFetch } from "../config.js";
import { subjectsOf } from "./rdf-query.js";
import { refuseRedirect } from "./write.js";

const ACL = "http://www.w3.org/ns/auth/acl#";

/** True when every grant beyond reading names the owner and nobody else. */
function grantsWritingToOwnerOnly(acl: DatasetCore, ownerWebId: string): boolean {
  let ownerGrants = 0;
  // Every node with a mode counts, typed as an Authorization or not and whatever its scope:
  // a server that applies it more widely than expected must not open a gap here.
  for (const subject of subjectsOf(acl, `${ACL}mode`, null)) {
    const grant = new Authorization(subject, acl, DataFactory);
    if ([...grant.mode].every((mode) => mode === `${ACL}Read`)) continue;
    if (grant.agentClass.size > 0 || grant.agentGroup !== undefined || grant.origin.size > 0)
      return false;
    if (grant.agent.size !== 1 || !grant.agent.has(ownerWebId)) return false;
    ownerGrants += 1;
  }
  return ownerGrants > 0;
}

async function readAcl(fetchFn: PodFetch, url: string): Promise<DatasetCore | undefined> {
  const res = await fetchFn(url, {
    method: "GET",
    redirect: "manual",
    headers: { accept: "text/turtle" },
  });
  refuseRedirect(res, "GET", url);
  if (res.status === 404) return undefined;
  const type = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!res.ok || type !== "text/turtle")
    throw new Error(`cannot read the access control at ${url}`);
  return parseRdf(await res.text(), "text/turtle", { baseIRI: url });
}

/** Who can write a container, by its own access-control document. */
export type ContainerWriters =
  /** The owner and nobody else. */
  | "owner"
  /** The document does not limit writing to the owner. */
  | "others"
  /** The container has no document of its own, so its parent's rules decide. */
  | "unset";

/** Read who can write a container. Throws when its access control cannot be found or read. */
export async function containerWriters(
  fetchFn: PodFetch,
  container: string,
  ownerWebId: string,
): Promise<ContainerWriters> {
  const acl = await readAcl(fetchFn, await discoverWacAcl(fetchFn, container));
  if (!acl) return "unset";
  return grantsWritingToOwnerOnly(acl, ownerWebId) ? "owner" : "others";
}

/**
 * Check the container's own WAC document and, when the resource has one, the resource's.
 * Returns false, or throws, when the answer cannot be established: no access-control link, no
 * document on the container, another access-control model, a redirect or a read failure.
 */
export async function onlyOwnerCanWrite(
  fetchFn: PodFetch,
  container: string,
  url: string,
  ownerWebId: string,
): Promise<boolean> {
  const containerAcl = await discoverWacAcl(fetchFn, container);
  const inherited = await readAcl(fetchFn, containerAcl);
  if (!inherited || !grantsWritingToOwnerOnly(inherited, ownerWebId)) return false;

  const head = await fetchFn(url, { method: "HEAD", redirect: "manual" });
  refuseRedirect(head, "HEAD", url);
  if (!head.ok) return false;
  const links = accessControlLinks(head.headers.get("link") ?? "", url);
  if (links.length === 0) return false;
  for (const link of links) {
    if (link === containerAcl) continue;
    if (!isWithinBase(link, container)) return false;
    const own = await readAcl(fetchFn, link);
    if (own && !grantsWritingToOwnerOnly(own, ownerWebId)) return false;
  }
  return true;
}
