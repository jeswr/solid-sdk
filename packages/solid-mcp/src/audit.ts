// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import {
  confirmWacProtection,
  discoverPrivateAccess,
  MEMORY_PURPOSES,
  type MemoryPurpose,
  ownerOnlyWacAcl,
  removePrivateCopy,
  validateDedicatedWacAcl,
  writeWithWac,
} from "@jeswr/pkg-memory";
import { DataFactory as df, Store } from "n3";
import { requirePodScopedWriteUrl } from "./auth.js";
import { parseBoundedRdf, serializeBoundedTurtle } from "./bounded-rdf.js";
import { strongWriteEtag } from "./generic-mutation.js";
import { MemoryNode, status } from "./memory-context.js";
import { PodOutput } from "./output.js";
import { auditContainer, bindPersonalPod, personalAclOptions } from "./personal-data.js";
import { specialCategories } from "./personal-policy.js";
import { beginPrivateWrite } from "./pod-operation.js";
import type { PodConditions, PodPort, PodReadResult } from "./pod-port.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const PROV = "http://www.w3.org/ns/prov#";
const DPV = "https://w3id.org/dpv#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** @internal Commit the audit before disclosing special data, through the current port. */
export async function auditSpecialRead(
  source: PodPort,
  readOnly: boolean,
  clientId: string,
  purpose: MemoryPurpose,
  categories: string[],
): Promise<void> {
  const sensitive = specialCategories(categories);
  if (!sensitive.length) return;
  if (readOnly) throw new Error("write disabled: audit requires a writable server");
  const pod = bindPersonalPod(source, "Audit protection unavailable");
  const output = new PodOutput(pod, true);
  const options = personalAclOptions(pod);
  const now = new Date().toISOString();
  const auditRoot = auditContainer(pod);
  const url = new URL(`${now.slice(0, 7)}.ttl`, auditRoot).href;
  const id = `${url}#${crypto.randomUUID()}`;
  const entry = new Store();
  const activity = new MemoryNode(id, entry, df);
  activity.terms(`${RDF}type`).add(df.namedNode(`${PROV}Activity`));
  activity.terms(`${PROV}wasAssociatedWith`).add(df.namedNode(clientId));
  activity.terms(`${PROV}startedAtTime`).add(df.literal(now, df.namedNode(`${XSD}dateTime`)));
  activity.terms(`${DPV}hasPurpose`).add(df.namedNode(MEMORY_PURPOSES[purpose]));
  for (const category of sensitive)
    activity.terms(`${DPV}hasPersonalData`).add(df.namedNode(category));

  async function optional(target: string) {
    try {
      return await output.read(target, { accept: "text/turtle", redirect: "error" });
    } catch (error) {
      if (status(error) === 404) return undefined;
      throw error;
    }
  }
  function condition(existing?: PodReadResult): PodConditions {
    if (!existing) return { ifNoneMatch: "*" };
    if (!existing.etag || !strongWriteEtag(existing.etag))
      throw new Error("Strong ETag required for audit");
    return { ifMatch: existing.etag };
  }
  async function write(target: string, body: string, cond: PodConditions) {
    const scoped = requirePodScopedWriteUrl({ podRoot: pod.root }, target);
    // Every body comes from serializeBoundedTurtle, which caps UTF-8 output.
    return pod.write(scoped, encoder.encode(body), "text/turtle", cond);
  }
  async function association(target: string, prior?: PodReadResult) {
    try {
      return await discoverPrivateAccess(
        { root: pod.root, webId: pod.webId, head: (url) => output.head(url) },
        target,
        options,
        { existing: !!prior, wacAllow: prior?.wacAllow },
      );
    } catch {
      // Never expose server URLs or backend errors through an audit denial.
      throw new Error("Audit protection unavailable");
    }
  }
  async function protect(target: string, inherit: boolean, prior?: PodReadResult) {
    const access = await association(target, prior);
    if (access.model === "acp") return access;
    const { acl } = access;
    const existing = await optional(acl);
    let current: Store | undefined;
    if (existing) {
      try {
        if (existing.contentType.split(";")[0]?.trim().toLowerCase() !== "text/turtle")
          throw new Error();
        current = await parseBoundedRdf(decoder.decode(existing.body), "text/turtle", acl);
        validateDedicatedWacAcl(current, target);
      } catch {
        throw new Error("Audit protection unavailable");
      }
    }
    const dataset = ownerOnlyWacAcl(target, pod.webId, acl, inherit);
    // A replay can verify the existing owner-only rules without replacing them.
    if (current?.size !== dataset.size || ![...dataset].every((quad) => current.has(quad)))
      await write(acl, serializeBoundedTurtle(dataset), condition(existing));
    const confirm = (read?: { wacAllow?: string }) =>
      confirmWacProtection(
        {
          root: pod.root,
          head: (url) => output.head(url),
          read: (url) => output.read(url, { accept: "text/turtle", redirect: "error" }),
        },
        target,
        acl,
        dataset,
        options,
        read,
      );
    try {
      await confirm();
    } catch {
      throw new Error("Audit protection unavailable");
    }
    return { model: "wac", confirm } as const;
  }
  // Retry compare-and-swap conflicts with a fresh read; never overwrite another call's activity.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      for (const container of [
        new URL("../../", auditRoot).href,
        new URL("../", auditRoot).href,
        auditRoot,
      ]) {
        const existing = await optional(container);
        if (existing && container !== auditRoot) continue;
        const access = await protect(container, true, existing);
        if (!existing && (access.model === "acp" || !(await optional(container)))) {
          const dataset = new Store();
          new MemoryNode(container, dataset, df)
            .terms(`${RDF}type`)
            .add(df.namedNode("http://www.w3.org/ns/ldp#BasicContainer"));
          await write(container, serializeBoundedTurtle(dataset), { ifNoneMatch: "*" });
        }
        if (!existing && access.model === "acp") {
          try {
            await access.confirm();
          } catch {
            throw new Error("Audit protection unavailable");
          }
        }
      }
      const previous = await optional(url);
      if (previous && previous.contentType.split(";")[0]?.trim().toLowerCase() !== "text/turtle")
        throw new Error("Unsupported audit media type");
      const dataset = previous
        ? await parseBoundedRdf(decoder.decode(previous.body), "text/turtle", url)
        : new Store();
      for (const quad of entry) dataset.addQuad(quad);
      const body = serializeBoundedTurtle(dataset);
      const access = await protect(url, false, previous);
      const cond = condition(previous);
      let persisted!: PodReadResult;
      await writeWithWac(
        () => write(url, body, cond),
        async () => {
          // A contradictory GET also invalidates the proof. Check it while
          // the create-only receipt can still authorize conditional cleanup.
          persisted = await output.read(url, { accept: "text/turtle", redirect: "error" });
          await access.confirm({ wacAllow: persisted.wacAllow });
        },
        previous ? undefined : (ifMatch) => removePrivateCopy(pod, url, ifMatch),
        beginPrivateWrite,
      );
      const verified = await parseBoundedRdf(
        decoder.decode(persisted.body),
        persisted.contentType,
        url,
      );
      for (const quad of entry)
        if (!verified.has(quad)) throw new Error("Audit entry not persisted");
      return;
    } catch (error) {
      if (status(error) !== 412 || attempt === 2) throw error;
    }
  }
}
