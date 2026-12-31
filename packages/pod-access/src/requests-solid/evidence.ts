// AUTHORED-BY GPT-6.3 Astra
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { LWS, SOLID, PIM as SPACE } from "@jeswr/storage-capabilities/vocab";
import type { DatasetCore, Term } from "@rdfjs/types";
import { AclResource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { ACL, ACP, RDF } from "../rdf.js";
import { accessModesOf } from "../roles/client.js";
import { type Document, load, scoped } from "../roles/http.js";
import { properties } from "../roles/rdf.js";
import { SEALED_BY, SECURING_BY } from "../roles/seal.js";
import { isCanonicalTarget } from "../roles/targets.js";
import type { AccessModesSnapshot } from "../roles/types.js";
import { verifyAcpDocument } from "./acp-records.js";
import { agentUrl, publicHttpsUrl, publicTransport, read } from "./http.js";
import { ownerFromProfile } from "./request.js";
import { establishedRoot } from "./storage-root.js";
import { PIM } from "./vocab.js";

const iri = DataFactory.namedNode;
const lws = new Set<string>([LWS.Storage, LWS.StorageRoot]);
const type = `${RDF}type`;

function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw new Error("Cannot verify storage or access rules");
}

function checkResponse(url: string, response: Response) {
  requireEvidence(
    !response.redirected &&
      (!response.url || response.url === url) &&
      !response.headers.has("location") &&
      !response.headers.has("content-range") &&
      (!response.ok || response.status === 200),
  );
}

// A complete Turtle prefix can hide another owner or another rule. Preserve the
// existing streaming limits while checking the exact unencoded length. Fetch
// decodes compressed bodies before exposing them, so those lengths differ.
function turtleResponse(response: Response) {
  const { headers, body } = response;
  requireEvidence(/^text\/turtle\s*(;|$)/i.test(headers.get("content-type") ?? ""));
  const declared = headers.get("content-length");
  if (declared === null || (headers.get("content-encoding") ?? "identity") !== "identity")
    return response;
  requireEvidence(body);
  let length = 0;
  const checked = body.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        length += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() {
        requireEvidence(String(length) === declared);
      },
    }),
  );
  return new Response(checked, { headers });
}

function links(response: Response, url: string) {
  const entries = parseLinkHeaders(response.headers.get("link"), url, {
    onMalformed: "throw",
    onOverflow: "throw",
    maxResolvedBytes: 32_768,
  });
  requireEvidence(
    entries.every(
      (entry) => entry.context === url && !(entry.rel.includes("type") && lws.has(entry.target)),
    ),
  );
  return entries;
}

function checkOwner(owner: string) {
  requireEvidence(new URL(agentUrl(owner)).href === owner && owner.startsWith("https://"));
}

// One bounded observation, including the CSS fallback's repeated checks. A second lookup
// of the same folder cannot splice a new storage boundary into this proof.
function discovery(publicFetch: typeof fetch, signal?: AbortSignal) {
  const descriptions = new Map<string, string>();
  const once = new Map<string, Response>();
  const bounded = publicTransport(async (input, init) => {
    const url = String(input);
    const response = await publicFetch(input, {
      ...init,
      cache: "no-store",
      headers: { accept: "text/turtle" },
    });
    checkResponse(url, response);
    if (init?.method === "HEAD") {
      const matches = links(response, url).filter((link) =>
        link.rel.includes(SOLID.storageDescription.toLowerCase()),
      );
      requireEvidence(matches.length <= 1);
      if (matches[0]) descriptions.set(url, matches[0].target);
    } else if (response.ok) return turtleResponse(response);
    return response;
  }, signal);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const previous = once.get(key);
    if (previous) return previous.clone();
    const response = await bounded(input, init);
    once.set(key, response.clone());
    return response;
  };
  return { fetch, descriptions };
}

function checkGraph(dataset: DatasetCore) {
  requireEvidence(dataset.size <= 10_000);
  for (const q of dataset) requireEvidence(q.graph.termType === "DefaultGraph");
}

async function declaredOwner(
  root: string,
  url: string | undefined,
  fetch: typeof globalThis.fetch,
) {
  const address = url ?? `${root}.well-known/solid`;
  requireEvidence(isCanonicalTarget(address));
  const document = await read(scoped(address, root), fetch);
  if (!document) {
    requireEvidence(!url);
    return undefined;
  }
  const { dataset } = document;
  checkGraph(dataset);
  const storage = properties(iri(root), dataset);
  const types = [...storage.values(type)];
  requireEvidence(types.includes(SPACE.Storage) && !types.some((value) => lws.has(value)));
  const owners = [...storage.values(SOLID.owner)];
  requireEvidence(
    owners.length <= 1 && dataset.match(null, iri(SOLID.owner)).size === owners.length,
  );
  return owners[0];
}

/** The server's storage boundary and the exact WebID whose profile confirms it. */
export interface StorageOwner {
  storageRoot: string;
  owner: string;
}

/**
 * Read public evidence only. Check the nearest server-established storage, its declared
 * owner (CSS fallback to that storage's profile/card#me) and that WebID's pim:storage.
 * Returns undefined on uncertainty. Supply a pristine, guarded, unauthenticated transport.
 * This does not establish who wrote a particular document or authorise a session fetch.
 */
export async function verifyStorageOwner(
  target: string,
  options: { publicFetch: typeof fetch; signal?: AbortSignal },
): Promise<StorageOwner | undefined> {
  const { signal } = options;
  try {
    requireEvidence(isCanonicalTarget(publicHttpsUrl(target)) && !target.endsWith("/"));
    const { fetch, descriptions } = discovery(options.publicFetch, signal);
    const storageRoot = await establishedRoot([target], fetch);
    if (!storageRoot) return undefined;
    const declared = await declaredOwner(storageRoot, descriptions.get(storageRoot), fetch);
    let profile: { owner: string; dataset: DatasetCore } | undefined;
    if (declared) {
      checkOwner(declared);
      const document = await read(publicHttpsUrl(declared.split("#")[0] as string), fetch);
      if (document) profile = { owner: declared, dataset: document.dataset };
    } else {
      profile = await ownerFromProfile([target], storageRoot, fetch, signal);
    }
    if (!profile) return undefined;
    const { owner, dataset } = profile;
    checkGraph(dataset);
    requireEvidence([...properties(iri(owner), dataset).values(PIM.storage)].includes(storageRoot));
    signal?.throwIfAborted();
    return { storageRoot, owner };
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

/** A trusted session and deployment. ACP requires an explicit CSS assertion. */
export interface PolicyEvidenceOptions {
  fetch: typeof fetch;
  storageRoot: string;
  owner: string;
  model: "wac" | "acp";
  acpDialect?: "css";
  signal?: AbortSignal;
}

/** Strong validators for the resource and its own advertised policy, plus effective modes.
 * A null policyEtag means verified absence. The opaque version is for kind "resource".
 * Sources include governing policies, with their separate validators. */
export interface PolicyEvidence extends AccessModesSnapshot {
  model: "wac" | "acp";
  etag: string;
  control: string;
  policyEtag: string | null;
  sources: readonly { resource: string; control: string; etag: string }[];
  sealed: boolean;
  securing: boolean;
}

function strong(value: string | null) {
  requireEvidence(value !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(value));
  return value;
}

function controlFor(response: Response, url: string, model: "wac" | "acp") {
  const relation = `${ACP}accessControl`.toLowerCase();
  const endpoints = links(response, url).flatMap((entry) =>
    entry.rel
      .filter((rel) => rel === "acl" || rel === relation)
      .map((rel) => ({ rel, url: entry.target })),
  );
  const own = endpoints[0];
  requireEvidence(
    endpoints.length === 1 &&
      own &&
      (model === "acp" || own.rel === "acl") &&
      own.url === url + (model === "wac" ? ".acl" : ".acr"),
  );
  return own.url;
}

// Roles supports broader discovery for other products. Here every ancestor must
// advertise exactly one local control, even when that control is absent (404).
function checkedWalk({ fetch, model, signal }: PolicyEvidenceOptions): typeof globalThis.fetch {
  let control: string;
  return async (input, init) => {
    signal?.throwIfAborted();
    const url = String(input);
    const head = init?.method === "HEAD";
    if (!head) requireEvidence(url === control);
    const response = await fetch(input, {
      ...init,
      ...(signal && { signal }),
      headers: { accept: "text/turtle" },
    });
    checkResponse(url, response);
    if (head) control = controlFor(response, url, model);
    else if (response.ok) return turtleResponse(response);
    return response;
  };
}

// Strip only the SDK's exact, owner-bound seal metadata from the proof copy. Keep
// the original snapshot intact for projection and versioning.
function evidenceGraph({ dataset, url }: Document, owner: string) {
  const copy = new Store([...dataset]);
  const policy = properties(iri(url), copy);
  const take = (predicate: string) => {
    const terms = policy.values(predicate);
    const found = terms.has(owner);
    if (found) terms.delete(owner);
    return found;
  };
  const sealed = take(SEALED_BY);
  const securing = take(SECURING_BY);
  requireEvidence(!(sealed && securing) && copy.size > 0);
  return { copy, sealed, securing };
}

const wacFields = new Set([
  type,
  ...["agent", "agentClass", "accessTo", "default", "mode"].map((field) => ACL + field),
]);
function checkWac(dataset: DatasetCore, resource: string, owner: string) {
  let count = 0;
  for (const auth of new AclResource(dataset, DataFactory).authorizations) {
    const node = properties(auth as Term, dataset);
    const targets = [...node.values(`${ACL}accessTo`), ...node.values(`${ACL}default`)];
    const agents = [...node.values(`${ACL}agent`)];
    const classes = [...node.values(`${ACL}agentClass`)];
    const modes = [...node.values(`${ACL}mode`)];
    requireEvidence(
      node.values(type).size === 1 &&
        modes.length &&
        targets.length &&
        targets.every((target) => target === resource) &&
        agents.length + classes.length === 1,
    );
    if (node.values(`${ACL}default`).size || modes.includes(`${ACL}Control`))
      requireEvidence(agents[0] === owner);
    for (const q of dataset.match(auth as Term)) {
      requireEvidence(wacFields.has(q.predicate.value));
      count++;
    }
  }
  // No untyped rules, unrecognised subjects or dormant authority over another file.
  requireEvidence(count === dataset.size);
}

function checkAcp(document: Document, dataset: Store, owner: string) {
  // Check the records reader's closed CSS subset, including Control on ancestors.
  // Direct roles are inspected by the caller. Never permit self or foreign bindings.
  verifyAcpDocument({ ...document, dataset }, owner, "");
  for (const q of dataset) {
    const field = q.predicate.value;
    requireEvidence(field === type || field.startsWith(ACP));
    if (field === `${ACP}resource`) requireEvidence(q.object.value === document.resource);
    if (field === `${ACP}allow`) {
      const policy = properties(q.subject, dataset);
      const selectors = [...policy.nodes(`${ACP}allOf`), ...policy.nodes(`${ACP}anyOf`)];
      requireEvidence(selectors.length === 1 && selectors[0]?.iris(`${ACP}agent`).length === 1);
    }
  }
}

/**
 * GET/HEAD only. Refuse ambiguous discovery, weak validators, unsupported policies, other
 * controllers, unsafe policy self-management or non-owner inherited access. For CSS ACP
 * check every ancestor to the origin. The caller still checks direct and member modes.
 */
export async function readPolicyEvidence(
  url: string,
  options: PolicyEvidenceOptions,
): Promise<PolicyEvidence> {
  const { storageRoot, owner, model, signal } = options;
  checkOwner(owner);
  requireEvidence(model === "wac" || (model === "acp" && options.acpDialect === "css"));
  requireEvidence(
    isCanonicalTarget(url) && isCanonicalTarget(storageRoot) && storageRoot.startsWith("https://"),
  );
  scoped(storageRoot, storageRoot);
  scoped(url, storageRoot);
  const walk = {
    fetch: checkedWalk(options),
    model,
    root: model === "acp" ? `${new URL(storageRoot).origin}/` : storageRoot,
  };
  const snapshot = await load(url, walk);
  signal?.throwIfAborted();
  // Both parsers must account for every HEAD. A parser disagreement cannot
  // silently skip an ancestor's policy on an otherwise successful walk.
  requireEvidence(
    snapshot.asked.filter(({ method }) => method === "GET").length * 2 === snapshot.asked.length,
  );
  const etag = strong(snapshot.resourceEtag);
  let sealed = false;
  let securing = false;
  const sources = snapshot.documents.map((document) => {
    const graph = evidenceGraph(document, owner);
    if (document === snapshot.own) ({ sealed, securing } = graph);
    if (model === "wac") checkWac(graph.copy, document.resource, owner);
    else checkAcp(document, graph.copy, owner);
    return { resource: document.resource, control: document.url, etag: strong(document.etag) };
  });
  const modes = accessModesOf(snapshot, walk);
  // When it exists, the resource's own policy must stand alone for its owner.
  const authority = snapshot.own
    ? accessModesOf({ ...snapshot, documents: [snapshot.own] }, walk)
    : modes;
  requireEvidence(
    authority.resource.some(
      ({ agent, modes }) =>
        agent.type === "webid" &&
        agent.id === owner &&
        modes.includes("read") &&
        modes.includes("write") &&
        modes.includes("control"),
    ),
  );
  return {
    ...modes,
    model,
    etag,
    control: snapshot.ownUrl,
    policyEtag: snapshot.own?.etag ?? null,
    sources,
    sealed,
    securing,
  };
}
