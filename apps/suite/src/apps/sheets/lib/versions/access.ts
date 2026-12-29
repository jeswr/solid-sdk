// AUTHORED-BY Claude Opus 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  ACL,
  ACP,
  assertNotWider,
  type EffectivePolicy,
  RDF,
  readAcp,
  readWac,
  scopePolicy,
} from "@jeswr/pod-access";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import type { DatasetCore } from "@rdfjs/types";
import { readCappedText } from "./capped";

/**
 * Raised before a version is written when the `versions/` folder could reach people who
 * cannot read the workbook itself (pr564 F4), or when that cannot be established.
 */
export class VersionAccessError extends Error {
  constructor(readonly reason: "wider" | "unverified") {
    super(
      reason === "wider"
        ? "Version history is shared more widely than this spreadsheet, so no version was saved. Make its versions folder as private as the spreadsheet and try again."
        : "Couldn't confirm that version history is as private as this spreadsheet, so no version was saved.",
    );
    this.name = "VersionAccessError";
  }
}

/** The access-document cap pod-access uses for its own reads. */
const MAX_ACCESS_BYTES = 1024 * 1024;
const MODES = ["Read", "Append", "Write", "Control"].map((mode) => `${ACL}${mode}`);
const ACP_LINK = `${ACP}accessControl`;

interface AccessDocument {
  readonly model: "wac" | "acp";
  readonly policy: EffectivePolicy;
}

function unverified(): never {
  throw new VersionAccessError("unverified");
}

/**
 * The neutral readers omit constructs they cannot represent. Here an omitted rule could hide
 * access from the comparison, so anything outside the closed grammar refuses instead.
 */
function policy(dataset: DatasetCore, resource: string, endpoint: string): AccessDocument {
  let acl = false;
  let acp = false;
  for (const quad of dataset) {
    if (quad.graph.termType !== "DefaultGraph") unverified();
    const { predicate, object } = quad;
    const typed = predicate.value === `${RDF}type`;
    if (predicate.value.startsWith(ACL) || (typed && object.value.startsWith(ACL))) acl = true;
    if (predicate.value.startsWith(ACP) || (typed && object.value.startsWith(ACP))) acp = true;
    // CSS spells ACP modes in the WAC vocabulary; ESS's acp:Read and the like are refused.
    if (
      [`${ACL}mode`, `${ACP}allow`, `${ACP}deny`].includes(predicate.value) &&
      (object.termType !== "NamedNode" || !MODES.includes(object.value))
    )
      unverified();
  }
  if (acp) {
    // A policy with no allOf/anyOf matcher has no represented audience (as pod-access's
    // owner-only check also refuses).
    for (const quad of dataset) {
      if (quad.predicate.value !== `${ACP}allow`) continue;
      const matched = [...dataset.match(quad.subject)].some(
        (q) => q.predicate.value === `${ACP}allOf` || q.predicate.value === `${ACP}anyOf`,
      );
      if (!matched) unverified();
    }
    // The strict (target) reading throws on every construct whose enforcement CSS leaves open.
    return { model: "acp", policy: readAcp(dataset, resource, endpoint, "css", true) };
  }
  if (!acl) return { model: "wac", policy: { grants: [], denials: [] } };
  // An untyped rule is skipped by the reader; refuse it rather than compare without it.
  for (const quad of dataset) {
    if (!quad.predicate.value.startsWith(ACL)) continue;
    const typed = [...dataset.match(quad.subject)].some(
      (type) =>
        type.predicate.value === `${RDF}type` && type.object.value === `${ACL}Authorization`,
    );
    if (!typed) unverified();
  }
  // Validate the closed grammar first, then keep origin conditions for the comparison.
  readWac(dataset, resource, endpoint, "css", true);
  return { model: "wac", policy: readWac(dataset, resource, endpoint, "css") };
}

/**
 * The access document `url` itself carries: `null` when it has none (or, for a resource
 * that does not exist yet, when it will be created without one).
 */
async function ownDocument(
  fetch: typeof globalThis.fetch,
  url: string,
  missing: boolean,
): Promise<AccessDocument | null> {
  const head = await fetch(url, { method: "HEAD", cache: "no-store" });
  if (missing && (head.status === 404 || head.status === 410)) return null;
  if (!head.ok) unverified();
  const links = parseLinkHeaders(head.headers.get("link"), url, { onOverflow: "throw" });
  const targets = new Set(
    links
      .filter(
        (link) => link.context === url && link.rel.some((rel) => rel === "acl" || rel === ACP_LINK),
      )
      .map((link) => link.target),
  );
  if (targets.size !== 1) unverified();
  const endpoint = [...targets][0] as string;
  const response = await fetch(endpoint, { cache: "no-store" });
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) unverified();
  const text = await readCappedText(response, MAX_ACCESS_BYTES);
  const dataset = await parseRdf(text, response.headers.get("content-type"), {
    baseIRI: endpoint,
  });
  return policy(dataset, url, endpoint);
}

function notWider(source: EffectivePolicy, targets: EffectivePolicy[], owner?: string) {
  // The signed-in owner reaching their own versions is never a leak.
  const context = owner === undefined ? {} : { sourceOwner: owner, targetOwner: owner };
  for (const target of targets) {
    try {
      assertNotWider(source, target, context);
    } catch {
      throw new VersionAccessError("wider");
    }
  }
}

/**
 * Prove that the versions folder, and every version created in it, is no more widely readable
 * (or writable) than `workbook.json` (pr564 F4). Versions copy the whole workbook, so a folder
 * that someone shared more widely would expose every past state of a private spreadsheet.
 *
 * `owner` (the signed-in WebID, whose own pod this is) may always reach the versions.
 * `fetch` must already be scoped to the workbook container. Only the workbook container's own
 * documents are read: when the comparison would need a document above it, it refuses.
 *  - WAC: a resource's own ACL replaces inheritance. When neither `workbook.json` nor
 *    `versions/` has one, both inherit the same nearest ancestor's defaults and are equal.
 *    Otherwise the side without one inherits the workbook container's defaults.
 *  - ACP (CSS dialect): ancestor member policies apply to both alike, so the versions folder's
 *    own resource and member policies must each be no wider than the workbook's own policy,
 *    which may hold no denials (a denial there could narrow the workbook only).
 */
export async function assertVersionsNotWider(
  fetch: typeof globalThis.fetch,
  container: string,
  owner?: string,
): Promise<void> {
  try {
    await compare(fetch, container, owner);
  } catch (error) {
    // Transport, scope and parser failures are all "not established", never "allowed".
    if (error instanceof VersionAccessError) throw error;
    unverified();
  }
}

async function compare(
  fetch: typeof globalThis.fetch,
  container: string,
  owner: string | undefined,
): Promise<void> {
  const workbook = await ownDocument(fetch, new URL("workbook.json", container).href, false);
  const versions = await ownDocument(fetch, new URL("versions/", container).href, true);
  if (workbook?.model === "acp" || versions?.model === "acp") {
    if (workbook?.model !== "acp" || (versions && versions.model !== "acp")) unverified();
    const own = scopePolicy(workbook.policy, "resource");
    if (own.denials.length) unverified();
    if (versions)
      notWider(
        own,
        [scopePolicy(versions.policy, "resource"), scopePolicy(versions.policy, "members")],
        owner,
      );
    return;
  }
  if (!workbook && !versions) return;
  let inherited: EffectivePolicy | undefined;
  if (!workbook || !versions) {
    const folder = await ownDocument(fetch, container, false);
    if (folder?.model !== "wac") unverified();
    inherited = scopePolicy(folder.policy, "members");
  }
  const source = workbook
    ? scopePolicy(workbook.policy, "resource")
    : (inherited as EffectivePolicy);
  notWider(
    source,
    versions
      ? [scopePolicy(versions.policy, "resource"), scopePolicy(versions.policy, "members")]
      : [inherited as EffectivePolicy],
    owner,
  );
}
