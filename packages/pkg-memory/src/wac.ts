// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import { parseRdf } from "@jeswr/fetch-rdf";
import { safeHttpIri, serialize } from "@jeswr/rdf-serialize";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { type PodConditions, type PodPort, podStatus } from "./pod-port.js";
import { NS, RdfNode } from "./rdf.js";

const ACL = "http://www.w3.org/ns/auth/acl#";
const unavailable = () => new Error("WAC protection unavailable");

/** Caller-owned boundaries for private storage. */
export interface WacDiscoveryOptions {
  /** Must return true before the ACL may be read or written; exceptions deny. */
  allowAclUrl?: (aclUrl: string) => boolean;
  /** If a server reports effective permissions, check for contradictory public access. */
  privateWacAllow?: (header: string) => boolean;
  /** Opt in to read-only ACP verification for this exact target and owner.
   * Must check inherited access for a new member and effective access once it exists.
   * Return "unverifiable" for any other access model or incomplete evidence. */
  acpAudience?: (target: string, owner: string) => Promise<"private" | "shared" | "unverifiable">;
  /** Keep an outer deadline aware of outstanding writes until privacy is confirmed. */
  beginPrivateWrite?: () => (() => void) | undefined;
  /** Skip identical ACL writes. The rules and governing association are still rechecked. */
  reuseOwnerOnlyAcl?: boolean;
}

/** Resolve only the port's advertised WAC capability, including for absent resources. */
export async function discoverWacAcl(
  pod: Pick<PodPort, "root" | "head">,
  target: string,
  options: WacDiscoveryOptions = {},
) {
  try {
    const metadata = await pod.head?.(target);
    if (
      !metadata?.acl ||
      metadata.aclError ||
      metadata.acr?.length ||
      safeHttpIri(metadata.acl) !== metadata.acl
    )
      throw unavailable();
    const root = new URL(pod.root);
    const acl = new URL(metadata.acl);
    if (
      acl.origin !== root.origin ||
      !root.pathname.endsWith("/") ||
      !acl.pathname.startsWith(root.pathname) ||
      acl.pathname === root.pathname ||
      acl.username ||
      acl.password ||
      acl.hash ||
      acl.search ||
      /%2f|%5c/i.test(acl.pathname) ||
      /\.acr\/*$/iu.test(acl.pathname) ||
      acl.href === target
    )
      throw unavailable();
    if (options.allowAclUrl && !options.allowAclUrl(acl.href)) throw unavailable();
    return acl.href;
  } catch {
    // Discovery failures must never reveal a server URL or private backend diagnostic.
    throw unavailable();
  }
}

/** Prove every statement belongs to WAC authorizations dedicated to this exact target.
 * Unknown models, unscoped rules, legacy inheritance elsewhere and shared ACLs refuse replacement.
 */
export function validateDedicatedWacAcl(existing: DatasetCore, target: string): void {
  const dataset = new Store([...existing]);
  if (!dataset.size) throw unavailable();
  const predicates = new Set(
    ["accessTo", "default", "defaultForNew", "agent", "agentClass", "agentGroup", "origin", "mode"]
      .map((name) => ACL + name)
      .concat(`${NS.rdf}type`),
  );
  for (const subject of dataset.getSubjects(null, null, null)) {
    const rule = new RdfNode(subject, dataset);
    const types = [...rule.terms(`${NS.rdf}type`)];
    if (
      types.length !== 1 ||
      types[0]?.termType !== "NamedNode" ||
      types[0].value !== `${ACL}Authorization`
    )
      throw unavailable();
    for (const predicate of dataset.getPredicates(subject, null, null)) {
      if (!predicates.has(predicate.value)) throw unavailable();
      if ([...rule.terms(predicate.value)].some((term) => term.termType !== "NamedNode"))
        throw unavailable();
    }
    let scopes = 0;
    for (const name of ["accessTo", "default", "defaultForNew"]) {
      const targets = [...rule.terms(ACL + name)];
      scopes += targets.length;
      if (
        targets.some((term) => term.value !== target) ||
        (name !== "accessTo" && targets.length > 0 && !target.endsWith("/"))
      )
        throw unavailable();
    }
    if (!scopes) throw unavailable();
    const modes = [...rule.terms(`${ACL}mode`)];
    if (
      !modes.length ||
      modes.some(
        (term) =>
          !["Read", "Write", "Append", "Control"].includes(term.value.slice(ACL.length)) ||
          !term.value.startsWith(ACL),
      ) ||
      !["agent", "agentClass", "agentGroup"].some((name) => rule.terms(ACL + name).size)
    )
      throw unavailable();
  }
}

/** Build the owner-only authorization used by memory and shared-context setup. */
export function ownerOnlyWacAcl(
  target: string,
  owner: string,
  aclUrl: string,
  inherit = false,
): Store {
  const dataset = new Store();
  const rule = new RdfNode(`${aclUrl}#owner`, dataset)
    .link(`${NS.rdf}type`, `${ACL}Authorization`)
    .link(`${ACL}agent`, owner)
    .link(`${ACL}accessTo`, target);
  if (inherit) rule.link(`${ACL}default`, target);
  for (const mode of ["Read", "Write", "Control"]) rule.link(`${ACL}mode`, ACL + mode);
  return dataset;
}

/** Prove a dedicated effective ACL gives mutation authority only to the owner.
 * Read-only grants to others are allowed. Unknown/conditional audiences fail closed.
 * For inherited ACLs only default/defaultForNew rules apply to descendants.
 */
export function validateOwnerOnlyWacAcl(
  existing: DatasetCore,
  target: string,
  owner: string,
  inherited = false,
): void {
  if (!owner) throw unavailable();
  for (const quad of existing) if (quad.graph.termType !== "DefaultGraph") throw unavailable();
  validateDedicatedWacAcl(existing, target);
  const dataset = new Store([...existing]);
  let effective = false;
  for (const subject of dataset.getSubjects(null, null, null)) {
    const rule = new RdfNode(subject, dataset);
    const applies = inherited
      ? rule.terms(`${ACL}default`).size + rule.terms(`${ACL}defaultForNew`).size > 0
      : rule.terms(`${ACL}accessTo`).size > 0;
    if (!applies) continue;
    effective = true;
    if (
      ![...rule.terms(`${ACL}mode`)].some((term) =>
        ["Write", "Append", "Control"].includes(term.value.slice(ACL.length)),
      )
    )
      continue;
    const agents = [...rule.terms(`${ACL}agent`)];
    if (
      !agents.length ||
      agents.some((term) => !term.equals(DataFactory.namedNode(owner))) ||
      ["agentClass", "agentGroup", "origin"].some((name) => rule.terms(ACL + name).size)
    )
      throw unavailable();
  }
  if (!effective) throw unavailable();
}

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(value);
const strong = (etag: string) => /^"[\x21\x23-\x7E\x80-\xFF]*"(?![\s\S])/u.test(etag);
// Recognize a single user field with an optional, explicitly empty public field.
// Reject duplicate or unknown fields even when the first one looked safe.
function userOnly(header: string) {
  const fields = header.split(",", 3);
  return (
    fields.some((field) => /^[ \t]*user[ \t]*=[ \t]*"[a-z \t]*"[ \t]*(?![\s\S])/u.test(field)) &&
    (fields.length === 1 ||
      (fields.length === 2 &&
        fields.some((field) => /^[ \t]*public[ \t]*=[ \t]*"[ \t]*"[ \t]*(?![\s\S])/u.test(field))))
  );
}

type AccessPort = Pick<PodPort, "root" | "webId" | "head">;
type Metadata = Awaited<ReturnType<NonNullable<PodPort["head"]>>>;

/** A missing member can be silent. A known WAC association, even an unsafe
 * one, cannot be bypassed with a proof about its parent. Never write an ACR. */
function acpCandidate(pod: AccessPort, target: string, metadata: Metadata, allowMissing: boolean) {
  if (metadata.aclError || (!allowMissing && metadata.exists === false)) return false;
  if (!privateTarget(pod.root, target)) return false;
  const explicit = metadata.acr?.length;
  if (explicit && (explicit !== 1 || metadata.acl !== undefined)) return false;
  const link = explicit ? metadata.acr?.[0] : metadata.acl;
  if (!link) return metadata.exists === false && !explicit && metadata.acl === undefined;
  const root = new URL(pod.root);
  const url = new URL(link);
  return (
    safeHttpIri(link) === link &&
    url.href === link &&
    url.origin === root.origin &&
    url.pathname.startsWith(root.pathname) &&
    url.pathname !== root.pathname &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !/%2f|%5c/i.test(url.pathname) &&
    url.href !== target &&
    (explicit === 1 || url.pathname.endsWith(".acr") || url.searchParams.get("ext") === "acr")
  );
}

function privateTarget(root: string, target: string) {
  const resource = new URL(target);
  return (
    root.endsWith("/") &&
    target.startsWith(root) &&
    target !== root &&
    resource.href === target &&
    !resource.username &&
    !resource.password &&
    safeHttpIri(target) === target &&
    !/%2f|%5c|[?#]/iu.test(target)
  );
}

/** Prefer WAC. Only a failed discovery can select ACP, never a failed ACL
 * read, validation, write or confirmation. Pin the model across the PUT. */
export async function discoverPrivateAccess(
  pod: AccessPort,
  target: string,
  options: WacDiscoveryOptions = {},
  /** Evidence from the caller's exact GET or HEAD of the same target. */
  observed: { existing?: boolean; metadata?: Metadata; wacAllow?: string } = {},
) {
  const { root, webId: owner } = pod;
  const current = () => pod.webId === owner && pod.root === root;
  const head = async () => {
    try {
      const metadata = await pod.head?.(target);
      if (metadata) return metadata;
    } catch {
      // A failed HEAD is not evidence of ACP.
    }
    throw unavailable();
  };
  const metadata = observed.metadata ?? (await head());
  if (!current() || (observed.existing && metadata.exists === false)) throw unavailable();
  const privateHeader = options.privateWacAllow ?? userOnly;
  try {
    const acl = await discoverWacAcl(
      { root: pod.root, head: async () => metadata },
      target,
      options,
    );
    if (observed.wacAllow !== undefined && !privateHeader(observed.wacAllow)) throw unavailable();
    return { model: "wac", acl } as const;
  } catch {
    const verify = async (fresh: Metadata, allowMissing: boolean, readHeader?: string) => {
      try {
        if (
          owner &&
          safeHttpIri(owner) === owner &&
          current() &&
          acpCandidate(pod, target, fresh, allowMissing) &&
          (fresh.wacAllow === undefined || privateHeader(fresh.wacAllow)) &&
          (readHeader === undefined || privateHeader(readHeader)) &&
          (await options.acpAudience?.(target, owner)) === "private" &&
          current()
        )
          return;
      } catch {
        // Do not include backend diagnostics in a privacy denial.
      }
      throw unavailable();
    };
    await verify(metadata, !observed.existing, observed.wacAllow);
    // Also check a GET's own effective permissions when a caller reads back
    // its creation. Only a rejected representation may still be absent.
    const confirm = async (read: { allowMissing?: boolean; wacAllow?: string } = {}) =>
      verify(await head(), !!read.allowMissing, read.wacAllow);
    return { model: "acp", confirm } as const;
  }
}

const sameRules = (actual: DatasetCore, expected: DatasetCore) =>
  actual.size === expected.size && [...expected].every((quad) => actual.has(quad));

/** Require both the exact rules we installed and the same governing association. */
export async function confirmWacProtection(
  pod: Pick<PodPort, "root" | "head" | "read">,
  target: string,
  acl: string,
  expected: DatasetCore,
  options: WacDiscoveryOptions = {},
  /** Evidence on the exact data GET, distinct from the ACL's own headers. */
  read?: { wacAllow?: string; allowMissing?: boolean },
) {
  try {
    await checkWacAssociation(pod.root, target, acl, options, await pod.head?.(target), read);
    const raw = await pod.read(acl, { redirect: "error" });
    await checkWacRules(raw, acl, expected);
  } catch {
    throw unavailable();
  }
}

async function checkWacAssociation(
  root: string,
  target: string,
  acl: string,
  options: WacDiscoveryOptions,
  metadata?: Metadata,
  read?: { wacAllow?: string; allowMissing?: boolean },
) {
  const privateHeader = options.privateWacAllow ?? userOnly;
  if (
    (read && !read.allowMissing && metadata?.exists === false) ||
    (metadata?.wacAllow !== undefined && !privateHeader(metadata.wacAllow)) ||
    (read?.wacAllow !== undefined && !privateHeader(read.wacAllow))
  )
    throw unavailable();
  if ((await discoverWacAcl({ root, head: async () => metadata ?? {} }, target, options)) !== acl)
    throw unavailable();
}

async function checkWacRules(
  raw: Awaited<ReturnType<PodPort["read"]>>,
  acl: string,
  expected: DatasetCore,
) {
  if (
    (raw.url !== undefined && raw.url !== acl) ||
    raw.contentType.split(";")[0]?.trim().toLowerCase() !== "text/turtle"
  )
    throw unavailable();
  const actual = await parseRdf(decode(raw.body), "text/turtle", { baseIRI: acl });
  if (!sameRules(actual, expected)) throw unavailable();
}

/** Verify a file without changing its rules. A missing WAC ACL inherits only
 * from the exact owner-only default of the immediate, protected folder. */
export async function verifyOwnerOnlyFile(
  pod: PodPort,
  target: string,
  options: WacDiscoveryOptions = {},
  prior?: { wacAllow?: string },
) {
  try {
    const { root, webId: owner } = pod;
    if (!privateTarget(root, target) || target.endsWith("/") || safeHttpIri(owner) !== owner)
      throw unavailable();
    const metadata = await pod.head?.(target);
    if (!metadata) throw unavailable();
    const access = await discoverPrivateAccess(pod, target, options, {
      metadata,
      existing: !!prior,
      wacAllow: prior?.wacAllow,
    });
    if (access.model === "acp") return access;
    const { acl } = access;
    const confirm = async (read?: { wacAllow?: string }, seen?: Metadata) => {
      try {
        if (pod.root !== root || pod.webId !== owner) throw unavailable();
        await checkWacAssociation(
          root,
          target,
          acl,
          options,
          seen ?? (await pod.head?.(target)),
          read,
        );
        let raw: Awaited<ReturnType<PodPort["read"]>>;
        try {
          raw = await pod.read(acl, { redirect: "error" });
        } catch (error) {
          if (!missing(error, acl)) throw error;
          const folder = new URL(".", target).href;
          const inherited = await discoverWacAcl(pod, folder, options);
          await confirmWacProtection(
            pod,
            folder,
            inherited,
            ownerOnlyWacAcl(folder, owner, inherited, true),
            options,
            {},
          );
          return;
        }
        await checkWacRules(raw, acl, ownerOnlyWacAcl(target, owner, acl));
      } catch {
        throw unavailable();
      }
    };
    await confirm(prior, metadata);
    return { model: "wac", confirm: (read?: { wacAllow?: string }) => confirm(read) } as const;
  } catch {
    throw unavailable();
  }
}

/** An access change can race even a conditional PUT. Never imply that cleanup
 * undid an earlier disclosure, or delete a version written by someone else. */
export class PrivateWriteError extends Error {
  constructor(readonly removed: boolean) {
    super(
      "We couldn’t confirm private access after writing. Others may have read the data. " +
        (removed ? "The new copy was removed. " : "") +
        "Check your pod and its access rules before trying again.",
    );
  }
}

/** Require a status from the transport. Retain the legacy exact HTTP error
 * without interpreting a status mentioned in an unrelated diagnostic. */
function missing(error: unknown, url: string): boolean {
  if (error && typeof error === "object" && "status" in error) return error.status === 404;
  if (!(error instanceof Error)) return false;
  return ["HTTP 404", "HTTP 404 Not Found"].some(
    (status) => error.message === status || error.message === `failed to read ${url}: ${status}`,
  );
}

/** A queued DELETE can succeed while the copy is still visible. Only an
 * explicit absence at the same URL confirms the cleanup. */
export async function removePrivateCopy(
  pod: Pick<PodPort, "read" | "delete">,
  url: string,
  ifMatch: string,
): Promise<void> {
  if (!strong(ifMatch)) throw unavailable();
  await pod.delete(url, { ifMatch });
  try {
    await pod.read(url, { redirect: "error" });
  } catch (error) {
    if (missing(error, url)) return;
  }
  throw new Error("Removal could not be confirmed");
}

/** After provisioning, verify again after sending data. Only a new resource
 * with a strong creation receipt is eligible for conditional cleanup. */
export async function writeWithWac(
  write: () => Promise<{ etag?: string }>,
  confirm: () => Promise<void>,
  remove: ((ifMatch: string) => Promise<void>) | undefined,
  begin?: WacDiscoveryOptions["beginPrivateWrite"],
) {
  const finish = begin?.();
  try {
    let receipt: { etag?: string };
    try {
      receipt = await write();
    } catch (error) {
      // A lost response may already have committed the data.
      const status = podStatus(error);
      if (!status || status < 300 || status === 408 || status >= 500) {
        try {
          await confirm();
        } catch {
          throw new PrivateWriteError(false);
        }
      }
      throw error;
    }
    try {
      await confirm();
    } catch {
      let removed = false;
      if (remove && receipt.etag && strong(receipt.etag)) {
        try {
          await remove(receipt.etag);
          removed = true;
        } catch {
          // Keep the warning even if the conditional delete itself failed.
        }
      }
      throw new PrivateWriteError(removed);
    }
    return receipt;
  } finally {
    finish?.();
  }
}

async function optional(pod: PodPort, url: string) {
  try {
    const result = await pod.read(url, { redirect: "error" });
    if (result.url !== undefined && result.url !== url) throw unavailable();
    return result;
  } catch (error) {
    if (podStatus(error) === 404) return undefined;
    throw error;
  }
}
/** Only replace a dedicated WAC document at the exact version that was validated. */
async function aclCondition(
  existing: Awaited<ReturnType<typeof optional>>,
  target: string,
  aclUrl: string,
  reusable?: DatasetCore,
): Promise<PodConditions | undefined> {
  if (!existing) return { ifNoneMatch: "*" };
  if (existing.contentType.split(";")[0]?.trim().toLowerCase() !== "text/turtle")
    throw unavailable();
  try {
    const dataset = await parseRdf(decode(existing.body), "text/turtle", { baseIRI: aclUrl });
    if (reusable && sameRules(dataset, reusable)) return undefined;
    validateDedicatedWacAcl(dataset, target);
  } catch {
    throw unavailable();
  }
  if (!existing.etag || !strong(existing.etag))
    throw new Error("A strong ETag is required to replace a resource");
  return { ifMatch: existing.etag };
}

async function protectionFor(
  pod: PodPort,
  target: string,
  options: WacDiscoveryOptions,
  prior?: Awaited<ReturnType<typeof optional>>,
) {
  const access = await discoverPrivateAccess(pod, target, options, {
    existing: !!prior,
    wacAllow: prior?.wacAllow,
  });
  if (access.model === "acp") return access;
  return { ...access, existing: await optional(pod, access.acl) };
}

/** Internal shared primitive. Never replaces a shared or unsupported ACL. */
export async function protectOwnerOnlyResource(
  pod: PodPort,
  target: string,
  inherit: boolean,
  options: WacDiscoveryOptions,
  protection?: Awaited<ReturnType<typeof protectionFor>>,
) {
  const access = protection ?? (await protectionFor(pod, target, options));
  if (access.model === "acp") return access;
  const { acl: aclUrl, existing } = access;
  const dataset = ownerOnlyWacAcl(target, pod.webId, aclUrl, inherit);
  const condition = await aclCondition(
    existing,
    target,
    aclUrl,
    options.reuseOwnerOnlyAcl ? dataset : undefined,
  );
  if (condition)
    await pod.write(aclUrl, encode(await serialize([...dataset])), "text/turtle", condition);
  // A successful write to an old ACL says nothing about the target if its
  // governing association changed during provisioning.
  const confirm = (read?: { allowMissing?: boolean; wacAllow?: string }) =>
    confirmWacProtection(pod, target, aclUrl, dataset, options, read);
  await confirm();
  return { model: "wac", confirm } as const;
}
/** Create an owner-only container, protecting it before any private bytes.
 * Existing shared ancestors and their ACLs are preserved; absent ancestors are protected.
 * ACP needs a positive audience check both before and after creation.
 */
export async function ensureOwnerOnlyContainer(
  pod: PodPort,
  containerUrl: string,
  options: WacDiscoveryOptions = {},
): Promise<void> {
  let root: URL;
  let target: URL;
  try {
    root = new URL(pod.root);
    target = new URL(containerUrl);
    if (
      safeHttpIri(pod.root) !== pod.root ||
      !pod.root.endsWith("/") ||
      root.search ||
      root.hash ||
      root.username ||
      root.password ||
      safeHttpIri(pod.webId) !== pod.webId ||
      safeHttpIri(containerUrl) !== containerUrl ||
      target.origin !== root.origin ||
      !target.pathname.startsWith(root.pathname) ||
      target.pathname === root.pathname ||
      !containerUrl.endsWith("/") ||
      target.search ||
      target.hash ||
      target.username ||
      target.password ||
      /%2f|%5c/i.test(target.pathname)
    )
      throw unavailable();
  } catch {
    throw unavailable();
  }
  let current = pod.root;
  for (const part of target.pathname.slice(root.pathname.length).split("/").filter(Boolean)) {
    current = new URL(`${part}/`, current).href;
    const existing = await optional(pod, current);
    if (current !== containerUrl && existing) continue;
    const protection = await protectionFor(pod, current, options, existing);
    if (protection.model === "wac" && (current === containerUrl || !protection.existing))
      await protectOwnerOnlyResource(pod, current, true, options, protection);
    // Only the WAC path might already have created it by writing an ACL.
    if (!existing && (protection.model === "acp" || !(await optional(pod, current)))) {
      const dataset = new Store();
      new RdfNode(current, dataset).link(
        `${NS.rdf}type`,
        "http://www.w3.org/ns/ldp#BasicContainer",
      );
      await pod.write(current, encode(await serialize([...dataset])), "text/turtle", {
        ifNoneMatch: "*",
      });
    }
    if (!existing && protection.model === "acp") await protection.confirm();
  }
}
