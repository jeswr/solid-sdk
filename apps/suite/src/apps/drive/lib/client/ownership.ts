// AUTHORED-BY Codex
import { type DatasetCore, fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { DatasetWrapper, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { parentOf } from "./client";

const OWNER = "http://www.w3.org/ns/solid/terms#owner";
const STORAGE = "http://www.w3.org/ns/pim/space#storage";
const DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";

export function isOwnStorage(url: string, storageUrl: string): boolean {
  try {
    assertWithinPodScope(storageUrl, new URL(url).href);
    return true;
  } catch {
    return false;
  }
}

export interface ItemOwner {
  /** Set only for an owner whose own profile lists the storage. */
  readonly webId?: string;
  /** The confirmed owner's name or WebID, otherwise the item's host. */
  readonly label: string;
  /** The WebID the item's host names as its owner, when that could not be confirmed. */
  readonly claimed?: string;
}
class StorageProfile extends Agent {
  get storages(): string[] {
    return [...SetFrom.subjectPredicate(this, STORAGE, TermAs.term, TermFrom.itself)]
      .filter((term) => term.termType === "NamedNode")
      .map((term) => term.value);
  }
  private literalName(predicate: string): string | undefined {
    for (const term of SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself))
      if (term.termType === "Literal") return term.value;
    return undefined;
  }
  override get vcardFn() {
    return this.literalName("http://www.w3.org/2006/vcard/ns#fn");
  }
  override get foafName() {
    return this.literalName("http://xmlns.com/foaf/0.1/name");
  }
}
class StorageRoot extends TermWrapper {
  get owners() {
    return [...SetFrom.subjectPredicate(this, OWNER, TermAs.term, TermFrom.itself)].filter(
      (term) => term.termType === "NamedNode",
    );
  }
}
function profileName(agent: StorageProfile): string | undefined {
  return agent.vcardFn ?? agent.foafName;
}
class StorageDescription extends DatasetWrapper {
  get roots() {
    return this.subjectsOf(OWNER, StorageRoot);
  }
  get profiles() {
    return this.subjectsOf(STORAGE, StorageProfile);
  }
}
/** The WebID a storage's own server says owns it: a claim until the owner's profile agrees. */
function describedOwner(data: DatasetCore, url: string): string | undefined {
  const doc = new StorageDescription(data, DataFactory);
  for (const root of doc.roots) {
    if (!root.value.endsWith("/") || !isOwnStorage(url, root.value)) continue;
    for (const owner of root.owners) if (/^https?:\/\//.test(owner.value)) return owner.value;
  }
  // Read each named storage independently: a malformed sibling cannot hide a valid root.
  for (const agent of doc.profiles)
    if (agent.storages.some((root) => isOwnStorage(url, root))) return agent.value;
  return undefined;
}
function descriptionLink(headers: Headers, url: string): string | undefined {
  for (const match of (headers.get("link") ?? "").matchAll(/<([^>]*)>\s*((?:;\s*[^,]*)*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(match[2] as string);
    if (!(rel?.[1] ?? rel?.[2] ?? "").split(/\s+/).includes(DESCRIPTION)) continue;
    try {
      const target = new URL(match[1] as string, url);
      if (target.protocol === "https:" || target.protocol === "http:") return target.href;
    } catch {
      /* malformed discovery is unavailable */
    }
  }
  return undefined;
}

/**
 * Discover ownership from Solid storage descriptions or a storage root, never from login alone.
 * The item's host writes those, so an owner counts only when the profile at that WebID lists the
 * storage, and the name always comes from that profile.
 */
export async function resolveItemOwner(
  url: string,
  session: { storageUrl: string; webId: string; fetch: typeof fetch },
): Promise<ItemOwner | undefined> {
  if (isOwnStorage(url, session.storageUrl)) return { webId: session.webId, label: "You" };
  const visited = new Set<string>();
  const read = async (target: string): Promise<string | undefined> => {
    if (visited.has(target)) return undefined;
    visited.add(target);
    try {
      const { dataset, response } = await fetchRdf(target, { fetch: session.fetch });
      const owner = describedOwner(dataset, url);
      if (owner) return owner;
      const linked = descriptionLink(response.headers, target);
      return linked ? await read(linked) : undefined;
    } catch {
      return undefined;
    }
  };
  let owner: string | undefined;
  try {
    const response = await session.fetch(url, { method: "HEAD" });
    const linked = response.ok ? descriptionLink(response.headers, url) : undefined;
    if (linked) owner = await read(linked);
  } catch {
    /* ancestor discovery may still work */
  }
  // Servers without storageDescription may put solid:owner on the storage root.
  for (let root = url.endsWith("/") ? url : parentOf(url); root && !owner; root = parentOf(root))
    owner = await read(root);
  if (!owner) return undefined;
  try {
    const { dataset } = await fetchRdf(owner, { fetch: session.fetch });
    const profile = new StorageProfile(owner, dataset, DataFactory);
    if (profile.storages.some((root) => isOwnStorage(url, root)))
      return { webId: owner, label: profileName(profile) ?? owner };
  } catch {
    /* an unreadable profile confirms nothing */
  }
  return { label: new URL(url).host, claimed: owner };
}
