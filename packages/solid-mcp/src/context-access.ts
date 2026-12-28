// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import {
  discoverWacAcl,
  ownerOnlyWacAcl,
  validateDedicatedWacAcl,
  validateOwnerOnlyWacAcl,
} from "@jeswr/pkg-memory";
import { parseWacAllow } from "@jeswr/storage-capabilities";
import { DataFactory as df, type Store } from "n3";
import { podScopedUrlOrUndefined, requirePodScopedUrl } from "./auth.js";
import { parseBoundedRdf, serializeBoundedTurtle } from "./bounded-rdf.js";
import { MAX_CONTENT_BYTES } from "./content.js";
import { MemoryNode, status } from "./memory-context.js";
import type { PodHeadResult, PodPort, PodReadResult } from "./pod-port.js";

/** Retain the raw header because the caller's permissions cannot prove public permissions. */
function publicMutation(header?: string): boolean {
  if (header === undefined) return false;
  const permissions = parseWacAllow(header);
  if (!permissions) throw new Error("acl_unverifiable");
  return permissions.public.some((mode) => ["write", "append", "control"].includes(mode));
}
async function aclDataset(pod: Pick<PodPort, "read">, url: string) {
  const raw = await pod.read(url, { accept: "text/turtle", redirect: "error" });
  if ((raw.url && raw.url !== url) || raw.isContainer || raw.body.byteLength > MAX_CONTENT_BYTES)
    throw new Error("acl_unverifiable");
  return {
    raw,
    dataset: await parseBoundedRdf(
      new TextDecoder("utf-8", { fatal: true }).decode(raw.body),
      raw.contentType,
      url,
    ),
  };
}

/**
 * The same port, with the metadata and ACLs of `url` and its ancestors asked for together, so
 * that finding the ACL in force takes two round trips instead of two for each level. It decides
 * nothing: the callers still walk up level by level and judge each answer, or failure, as before.
 */
function lookAhead(pod: PodPort, url: string): Pick<PodPort, "head" | "read"> {
  const { head } = pod;
  if (!head) return pod;
  const heads = new Map<string, ReturnType<typeof head>>();
  const acls = new Map<string, Promise<PodReadResult>>();
  const early = <T>(promise: Promise<T>) => {
    // A level that turns out not to matter may fail unheard.
    promise.catch(() => {});
    return promise;
  };
  for (let target: string | undefined = url; target && heads.size < 32; ) {
    const asked: string = target;
    const metadata = early((async () => head.call(pod, asked))());
    heads.set(asked, metadata);
    early(
      (async () => {
        const answer = await metadata;
        if (answer.aclError || answer.acr?.length || !answer.acl) return;
        const acl = await discoverWacAcl({ root: pod.root, head: async () => answer }, asked);
        if (!acls.has(acl))
          acls.set(acl, early(pod.read(acl, { accept: "text/turtle", redirect: "error" })));
      })(),
    );
    target =
      asked === pod.root
        ? undefined
        : podScopedUrlOrUndefined(
            { podRoot: pod.root },
            new URL(asked.endsWith("/") ? "../" : ".", asked).href,
          );
  }
  return {
    head: (target) => heads.get(target) ?? head.call(pod, target),
    read: (target, options) => acls.get(target) ?? pod.read(target, options),
  };
}

/** Missing ACL capability is explicitly unknown. Advertised but unprovable ACLs deny.
 * An absent resource ACL inherits the nearest ancestor's default authorizations.
 * ACP counts only when the port's `audience` proves that nobody but the owner has access: it does
 * not say what others may do, so readers are refused there too.
 */
export async function verifyContextAcl(
  pod: PodPort,
  url: string,
  raw: PodReadResult,
): Promise<boolean> {
  if (publicMutation(raw.wacAllow)) throw new Error("public_write");
  if (!pod.head) return false;
  const near = lookAhead(pod, url);
  let target = url;
  let advertised = false;
  for (;;) {
    let metadata: Awaited<ReturnType<NonNullable<PodPort["head"]>>>;
    try {
      metadata = (await near.head?.(target)) as PodHeadResult;
    } catch {
      // Malformed, ambiguous or unsupported access-control links never verify.
      throw new Error("acl_unverifiable");
    }
    // A missing target would check the audience of a future child, not the bytes just read.
    if (metadata.aclError || (target === url && metadata.exists === false))
      throw new Error("acl_unverifiable");
    if (publicMutation(metadata.wacAllow)) throw new Error("public_write");
    if (advertisesAcp(metadata)) {
      // An ancestor's ACP rules say nothing about a resource that advertised WAC itself.
      if (target !== url) throw new Error("acl_unverifiable");
      await requireAcpPrivate(pod, url, raw.wacAllow, metadata.wacAllow);
      return true;
    }
    if (!metadata.acl) {
      if (!advertised) return false;
      throw new Error("acl_unverifiable");
    }
    advertised = true;
    const acl = await discoverWacAcl({ root: pod.root, head: async () => metadata }, target);
    try {
      const { dataset } = await aclDataset(near, acl);
      validateOwnerOnlyWacAcl(dataset, target, pod.webId, target !== url);
      return true;
    } catch (error) {
      if (status(error) !== 404 || target === pod.root) throw new Error("acl_unverifiable");
      target = requirePodScopedUrl(
        { podRoot: pod.root },
        new URL(target.endsWith("/") ? "../" : ".", target).href,
      );
    }
  }
}

// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6 (shared ACL lookup, audience of a new item, shared context on ACP)
/**
 * Servers also advertise ACP rules by the link that WAC uses: Community Solid Server as `.acr`,
 * Inrupt's as `?ext=acr`. This only picks the check. That one reads the document itself, and
 * answers for nothing but ACP.
 */
function namesAcp(link: string): boolean {
  const { pathname, searchParams } = new URL(link);
  return pathname.endsWith(".acr") || searchParams.get("ext") === "acr";
}

/** Whether a resource says that ACP manages its access, in any of the ways servers do. */
export function advertisesAcp(metadata: PodHeadResult): boolean {
  return !!metadata.acr?.length || (!!metadata.acl && namesAcp(metadata.acl));
}

/**
 * Refuse unless the port proves from the ACP rules that only the owner can reach `url`, or an item
 * made there. A `WAC-Allow` that shows the public any access contradicts such a proof.
 */
export async function requireAcpPrivate(
  pod: PodPort,
  url: string,
  ...wacAllow: (string | undefined)[]
): Promise<void> {
  let proven = false;
  try {
    proven =
      !!pod.webId &&
      wacAllow.every(
        (header) => header === undefined || parseWacAllow(header)?.public.length === 0,
      ) &&
      (await pod.audience?.(url, pod.webId)) === "private";
  } catch {
    // What cannot be checked is not proven.
  }
  if (!proven) throw new Error("acl_unverifiable");
}

/** Recheck an ACP creation without ever provisioning access rules on the new resource. */
export async function confirmAcpPrivate(
  pod: PodPort,
  url: string,
  wacAllow?: string,
): Promise<void> {
  const metadata = await pod.head?.(url);
  if (!metadata || metadata.aclError || metadata.exists === false || !advertisesAcp(metadata))
    throw new Error("acl_unverifiable");
  await requireAcpPrivate(pod, url, wacAllow, metadata.wacAllow);
}

/** `url`'s own ACL, or the nearest ancestor's it inherits; a word when that cannot be known. */
async function effectiveAcl(
  pod: PodPort,
  url: string,
): Promise<{ dataset: Store; target: string } | "public" | "acp" | "unverifiable"> {
  if (!pod.head) return "unverifiable";
  const near = lookAhead(pod, url);
  let target = url;
  const above = () =>
    requirePodScopedUrl(
      { podRoot: pod.root },
      new URL(target.endsWith("/") ? "../" : ".", target).href,
    );
  let silent = false;
  for (;;) {
    const metadata = (await near.head?.(target)) as PodHeadResult;
    if (metadata.aclError) return "unverifiable";
    const acp = advertisesAcp(metadata);
    if (!acp && !metadata.acl && metadata.exists === false && target !== pod.root) {
      // Some servers say nothing about access to what isn't there. That may still turn out to be
      // ACP, which has a check for it; for WAC it stays unknown.
      silent = true;
      target = above();
      continue;
    }
    if (!acp && (silent || !metadata.acl)) return "unverifiable";
    // WAC-Allow describes the resource itself. On an ancestor it reports that folder's own
    // access, not what `url` inherits from its default rules, so only `url`'s counts (r4 L7).
    if (target === url && metadata.wacAllow !== undefined) {
      const permissions = parseWacAllow(metadata.wacAllow);
      if (!permissions) return "unverifiable";
      if (permissions.public.length) return "public";
    }
    if (acp) return "acp";
    let acl: string;
    try {
      acl = await discoverWacAcl({ root: pod.root, head: async () => metadata }, target);
    } catch {
      return "unverifiable";
    }
    try {
      return { dataset: (await aclDataset(near, acl)).dataset, target };
    } catch (error) {
      if (status(error) !== 404 || target === pod.root) return "unverifiable";
      target = above();
    }
  }
}

/**
 * True only when `url`'s effective WAC ACL (its own, or the nearest ancestor's it inherits)
 * names the owner alone in every rule, for every mode (sst-3aca). Any public permission in
 * `url`'s own `WAC-Allow`, ACP, a missing or unreadable ACL, or a rule for anyone else is false.
 */
export async function verifyPrivateAcl(pod: PodPort, url: string, owner: string): Promise<boolean> {
  if (!owner) return false;
  const found = await effectiveAcl(pod, url);
  if (typeof found === "string") return false;
  try {
    validatePrivateAcl(found.dataset, found.target, owner, found.target !== url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Who can reach a new item at `url`, judged as the Suite's own check judges it: an inherited
 * ACL counts only through its `acl:default` rules, so a public rule on the pod's front page
 * alone does not make everything below it shared.
 * - `private`: every rule that applies names the owner alone.
 * - `shared`: a rule that applies names someone else, a group, an origin or the public.
 * - `unverifiable`: a missing, unreadable or malformed ACL, or no owner or HEAD support.
 * ACP is judged by the port's own `audience`, and is `unverifiable` when it has none.
 */
export async function ownerAudience(
  pod: PodPort,
  url: string,
  owner: string,
): Promise<"private" | "shared" | "unverifiable"> {
  if (!owner) return "unverifiable";
  const found = await effectiveAcl(pod, url);
  if (found === "public") return "shared";
  if (found === "acp") return (await pod.audience?.(url, owner)) ?? "unverifiable";
  if (found === "unverifiable") return found;
  const inherited = found.target !== url;
  const applies = inherited ? ["default", "defaultForNew"] : ["accessTo"];
  for (const subject of found.dataset.getSubjects(null, null, null)) {
    const rule = new MemoryNode(subject, found.dataset, df);
    if (applies.some((name) => rule.terms(ACL + name).size) && namesOthers(rule, owner))
      return "shared";
  }
  try {
    // Also requires at least one rule that applies, and a document about this item alone.
    validateOwnerOnlyWacAcl(found.dataset, found.target, owner, inherited);
    return "private";
  } catch {
    return "unverifiable";
  }
}

/**
 * True when both items take their access from the same folder's rules, so that whoever can read
 * one can already read the other. An item with rules of its own is never alike.
 */
export async function sameInheritedAccess(pod: PodPort, a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([effectiveAcl(pod, a), effectiveAcl(pod, b)]);
  return (
    typeof first !== "string" &&
    typeof second !== "string" &&
    first.target !== a &&
    second.target !== b &&
    first.target === second.target
  );
}

/**
 * Whether an item has access rules of its own; undefined when that cannot be known. Under ACP
 * every item may have some, which is `"acp"`.
 */
export async function hasOwnAccess(
  pod: PodPort,
  url: string,
): Promise<boolean | "acp" | undefined> {
  const found = await effectiveAcl(pod, url);
  if (found === "acp") return found;
  return typeof found === "string" ? undefined : found.target === url;
}

const ACL = "http://www.w3.org/ns/auth/acl#";

function namesOthers(rule: MemoryNode, owner: string): boolean {
  return (
    ["agentClass", "agentGroup", "origin"].some((name) => rule.terms(ACL + name).size > 0) ||
    [...rule.terms(`${ACL}agent`)].some((term) => term.value !== owner)
  );
}

/** Setup needs exclusive reads as well as exclusive mutation authority. */
function validatePrivateAcl(dataset: Store, target: string, owner: string, inherit: boolean): void {
  validateOwnerOnlyWacAcl(dataset, target, owner, inherit);
  for (const subject of dataset.getSubjects(null, null, null))
    if (namesOthers(new MemoryNode(subject, dataset, df), owner))
      throw new Error("Shared ACL audience");
}

/** A newly provisioned document needs private reads as well as owner-only writes.
 * Check the target's actual association and both sources of effective permissions. */
export async function confirmContextWac(
  pod: PodPort,
  target: string,
  inherit: boolean,
  expected?: string,
  saved?: PodReadResult,
): Promise<void> {
  const metadata = await pod.head?.(target);
  if (
    !metadata ||
    (saved && metadata.exists === false) ||
    [metadata.wacAllow, saved?.wacAllow].some(
      (header) => header !== undefined && parseWacAllow(header)?.public.length !== 0,
    )
  )
    throw new Error("acl_unverifiable");
  const acl = await discoverWacAcl({ root: pod.root, head: async () => metadata }, target);
  if (expected && expected !== acl) throw new Error("acl_unverifiable");
  validatePrivateAcl((await aclDataset(pod, acl)).dataset, target, pod.webId, inherit);
}

/**
 * Same typed owner-only ACL writer as NanopubStore, with conditional replacement only.
 * On ACP nothing is written: rules add up from the folders above, so rules of `target`'s own could
 * not narrow them. The access there must already be the owner's alone. Returns whether that was the
 * case, so that the caller can check again once `target` exists.
 */
export async function protectContextResource(
  pod: PodPort,
  target: string,
  inherit: boolean,
): Promise<boolean> {
  const metadata = await pod.head?.(target);
  if (metadata?.aclError) throw new Error("acl_unverifiable");
  if (
    metadata &&
    (advertisesAcp(metadata) ||
      // Some servers say nothing about access to what isn't there. `audience` finds the
      // folder above that does, and answers for ACP alone: WAC without its link stays refused.
      (metadata.exists === false && !metadata.acl))
  ) {
    await requireAcpPrivate(pod, target, metadata.wacAllow);
    return true;
  }
  const acl = await discoverWacAcl({ root: pod.root, head: async () => metadata ?? {} }, target);
  let existing: Awaited<ReturnType<typeof aclDataset>> | undefined;
  try {
    existing = await aclDataset(pod, acl);
  } catch (error) {
    if (status(error) !== 404) throw error;
  }
  if (existing) {
    validateDedicatedWacAcl(existing.dataset, target);
    let alreadyPrivate = false;
    try {
      validatePrivateAcl(existing.dataset, target, pod.webId, inherit);
      alreadyPrivate = true;
    } catch {
      /* A dedicated orphan ACL may be tightened before private content is created. */
    }
    if (alreadyPrivate) {
      await confirmContextWac(pod, target, inherit, acl);
      return false;
    }
    if (!existing.raw.etag || !/^"[\x21\x23-\x7E\x80-\xFF]*"$/.test(existing.raw.etag))
      throw new Error("Strong ETag required for context ACL");
  }
  const dataset = ownerOnlyWacAcl(target, pod.webId, acl, inherit);
  await pod.write(
    acl,
    new TextEncoder().encode(serializeBoundedTurtle(dataset)),
    "text/turtle",
    existing ? { ifMatch: existing.raw.etag } : { ifNoneMatch: "*" },
  );
  // Confirm the actual association and effective rules, rather than trusting a successful PUT.
  await confirmContextWac(pod, target, inherit, acl);
  return false;
}
