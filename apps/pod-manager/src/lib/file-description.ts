// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { checkPresetAccess } from "@jeswr/pod-access";
import { requireStrongEtag } from "@jeswr/pod-access/requests-solid";
import { movePreservingAccess } from "@jeswr/pod-access/roles";
import { createPodClient, isAuxiliaryResource, type StorageClient } from "@jeswr/storage-client";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { ResourceWriteError } from "./errors.js";

const descriptionType = "urn:npm:solid:community-server:meta:DescriptionResource";
const fresh = { revalidate: true };
const cannotKeep = () => new Error("This file has a description. Use Drive to keep it.");

export async function fileStorage(root: string | undefined, fetch: typeof globalThis.fetch) {
  if (!root) throw new Error("Choose a pod first.");
  return (await createPodClient({ storage: root, fetch })).storage;
}

/** CSS regenerates five facts on PUT and discards everything else. Do not
 * assume a separate description has the same permissions as the file. */
async function hasDescription(storage: StorageClient, url: string, etag?: string | null) {
  const file = await storage.head(url, fresh);
  if (etag !== undefined && file.etag !== etag) throw new ResourceWriteError(url, 412);
  if (isAuxiliaryResource(url, file)) throw cannotKeep();
  const meta = file.metadataUrl;
  if (!meta) return false;
  if (meta !== `${url}.meta` || /[?#]/.test(url)) throw cannotKeep();
  const { links } = await storage.head(meta, fresh);
  if (links.has("acl") || !links.get("type")?.some(t => t.target === descriptionType)) throw cannotKeep();

  const { dataset } = await storage.readRdf(meta, fresh);
  const fileNode = new TermWrapper(url, dataset, DataFactory);
  const values = (predicate: string) => SetFrom.subjectPredicate(
    fileNode, predicate, TermAs.term, TermFrom.itself,
  );
  const types = values("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
  const [type] = types;
  if (types.size !== 1 || type?.termType !== "NamedNode" || type.value !== "http://www.w3.org/ns/ldp#Resource")
    return true;
  let facts = 1;
  for (const predicate of ["http://purl.org/dc/terms/modified", "http://www.w3.org/ns/ma-ont#format",
    "http://www.w3.org/ns/posix/stat#size", "http://www.w3.org/ns/posix/stat#mtime"]) {
    const terms = values(predicate);
    const [one] = terms;
    if (terms.size > 1 || (one && one.termType !== "Literal")) return true;
    facts += terms.size;
  }
  return dataset.size !== facts;
}

/** A graph patch keeps CSS metadata. Refuse a raw replacement when it would lose it. */
export async function saveDescribedFile(
  storage: StorageClient, url: string, body: unknown, contentType: string, etag?: string | null,
) {
  if (!etag) throw new ResourceWriteError(url, 428);
  requireStrongEtag(etag);
  if (!await hasDescription(storage, url, etag)) return;
  if (typeof body !== "string" || contentType.split(";")[0].trim().toLowerCase() !== "text/turtle")
    throw cannotKeep();
  const before = await storage.readRdf(url, fresh);
  if (before.etag !== etag) throw new ResourceWriteError(url, 412);
  const after = await parseRdf(body, "text/turtle", { baseIRI: url });
  const inserts = [...after].filter(q => !before.dataset.has(q));
  const deletes = [...before.dataset].filter(q => !after.has(q));
  if (!(inserts.length || deletes.length) || [...inserts, ...deletes].some(
    q => q.subject.termType !== "NamedNode" || q.object.termType === "BlankNode",
  )) throw cannotKeep();
  await storage.patch(url, { kind: "rdf", inserts, deletes }, { ifMatch: etag });
  // A follow-up HEAD can belong to someone else. Only adopt the graph we saved.
  const saved = await storage.readRdf(url, fresh);
  if (saved.dataset.size !== after.size || [...after].some(q => !saved.dataset.has(q)))
    throw new ResourceWriteError(url, 412);
  return { etag: saved.etag };
}

export async function renameKeepingAccess(
  from: string, to: string, fetch: typeof globalThis.fetch,
  { storage, webId }: { storage: StorageClient; webId: string },
) {
  const parent = new URL(".", from).href;
  if (parent !== new URL(".", to).href || isAuxiliaryResource(to) || !webId)
    throw new Error("Choose a file name in the same folder.");
  if (await hasDescription(storage, from)) throw cannotKeep();
  if (!await checkPresetAccess({ storage, url: to, ownerWebId: webId, acpDialect: "detect" }))
    throw new Error("Could not check access for this name.");
  const name = decodeURIComponent(to.slice(parent.length));
  const moved = await movePreservingAccess(storage, from, parent, { fetch, webId, name });
  return { url: moved.url };
}
