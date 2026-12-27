// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope, isWithinPodScope } from "@jeswr/guarded-fetch";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { checkCapacity, MAX_ITEMS } from "./inventory-limit.js";
import { ACL, ACP, aclLink, links, parent, parse, requireOk } from "./rdf.js";
import { ResourceReadError } from "./resource-body.js";
import { pageBreaks } from "./slices.js";
import type { AccessDocument, PodSide, Progress } from "./types.js";

/** Index both directions. A conflicting advertisement remains unsafe for this whole sweep. */
export class AccessInventory {
  readonly checked = new Set<string>();
  readonly resources = new Set<string>();
  private readonly links = new Map<string, string>();
  private readonly advertisers = new Map<string, Set<string>>();

  set(url: string, acl: string): void {
    this.resources.add(url);
    this.links.set(url, acl);
    const owners = this.advertisers.get(acl);
    if (owners) owners.add(url);
    else this.advertisers.set(acl, new Set([url]));
  }

  get(url: string) {
    return this.links.get(url);
  }
  values() {
    return this.links.values();
  }

  shared(resource: string, acl: string): boolean {
    const owners = this.advertisers.get(acl);
    return (
      this.resources.has(acl) ||
      (owners !== undefined && (owners.size > 1 || !owners.has(resource)))
    );
  }
}

/** Include existing siblings and the profile, even when review skips their content. */
export async function targetAccessLinks(
  side: PodSide,
  signal?: AbortSignal,
  limit = MAX_ITEMS,
  onProgress?: (progress: Progress) => void,
): Promise<AccessInventory> {
  const found = new AccessInventory();
  const pauseIfDue = pageBreaks(signal);
  const seen = found.checked;
  const profile = side.ownerWebId.split("#")[0] as string;
  const queue = new Set([side.root]);
  if (isWithinPodScope(side.root, profile)) queue.add(profile);
  for (const url of queue) {
    await pauseIfDue();
    signal?.throwIfAborted();
    seen.add(url);
    checkCapacity(seen.size, limit);
    const head = await side.http.head(url, { signal });
    if (head.status !== 404) requireOk(head, url);
    const acl = aclLink(head, url, side.root);
    if (head.ok) found.resources.add(url);
    if (acl) found.set(url, acl);
    if (head.ok && url.endsWith("/"))
      for (const child of await targetMembers(side, url, signal)) queue.add(child);
    onProgress?.({ phase: "inventory", done: seen.size, total: queue.size, current: url });
  }
  return found;
}

/** Reuse the same complete, direct-child-only listing before sharing a folder. */
export async function targetMembers(side: PodSide, url: string, signal?: AbortSignal) {
  const listing = requireOk(await side.http.get(url, { accept: "text/turtle", signal }), url);
  if (links(listing, url, "next").length)
    throw new ResourceReadError(url, "This folder lists its contents in several pages.");
  const dataset = await parse(listing, url, side.http, signal, true);
  return [...new Container(url, dataset, DataFactory).contains].map((member) => {
    const child = assertWithinPodScope(side.root, member.id);
    if (parent(child, side.root) !== url) throw new TypeError("Target lists a non-child resource");
    return child;
  });
}

/** A Link advertisement alone is insufficient evidence of an exclusive access document. */
export async function assertSpecificAccess(
  resource: string,
  acl: string,
  inventory?: AccessInventory,
  document?: AccessDocument,
): Promise<void> {
  if (inventory?.shared(resource, acl))
    throw new TypeError("Target access document is shared with another resource");
  if (!document) return;
  // readAccess already proved the network graph; this is its complete local serialization.
  const dataset = await parseRdf(document.turtle, "text/turtle", { baseIRI: acl });
  for (const predicate of [
    `${ACL}accessTo`,
    `${ACL}default`,
    `${ACL}defaultForNew`,
    `${ACP}resource`,
  ])
    for (const quad of dataset.match(null, DataFactory.namedNode(predicate)))
      if (quad.object.value !== resource && quad.object.value !== acl)
        throw new TypeError("Target access document is not specific to this resource");
}
