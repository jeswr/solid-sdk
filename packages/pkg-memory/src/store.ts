// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { safeHttpIri } from "@jeswr/rdf-serialize";
import { type OdrlPolicy, policyToTurtle } from "@jeswr/solid-odrl";
import type { DatasetCore, Term } from "@rdfjs/types";
import { DataFactory as df } from "n3";
import { compareDateTimes } from "./chronology.js";
import { correspondenceBatches } from "./correspondence.js";
import { graphIdentity, pkgId } from "./ids.js";
import {
  buildNanopublications,
  type Nanopublication,
  type Nanopublications,
  parseNanopublications,
  serializeNanopublications,
} from "./model.js";
import { type PodConditions, type PodPort, podStatus } from "./pod-port.js";
import { readMemoryPolicy } from "./policy.js";
import { createDefaultPolicy } from "./purpose.js";
import { dateTime, graph, NS, putGraph, RdfNode, ReferenceStore as Store } from "./rdf.js";
import {
  ensureOwnerOnlyContainer,
  PrivateWriteError,
  protectOwnerOnlyResource,
  removePrivateCopy,
  type WacDiscoveryOptions,
  writeWithWac,
} from "./wac.js";

const encode = (body: string) => new TextEncoder().encode(body);
const decode = (body: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(body);
const uuid = /^urn:uuid:([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?![\s\S])/;

/** Identity and clock for an append-only withdrawal. */
export interface RetractionOptions {
  batchId: string;
  clientId: string;
  generatedAt?: string;
}

/** One TriG resource per nanopub, with owner-only access (MCP DESIGN §4). */
export class NanopubStore {
  readonly container: string;
  readonly policyUrl: string;
  private readonly root: string;
  private readonly owner: string;
  private initialized?: Promise<void>;

  constructor(
    private readonly pod: PodPort,
    private readonly options: WacDiscoveryOptions = {},
  ) {
    const root = new URL(pod.root);
    const owner = safeHttpIri(pod.webId);
    if (
      !owner ||
      owner !== pod.webId ||
      safeHttpIri(pod.root) !== pod.root ||
      root.username ||
      root.password ||
      root.search ||
      root.hash ||
      !root.pathname.endsWith("/")
    )
      throw new Error("Expected an unambiguous pod root and owner WebID");
    this.root = root.href;
    this.owner = owner;
    this.container = new URL("private/pkg/mcp/", root).href;
    this.policyUrl = new URL("private/pkg/mcp-policy.ttl", root).href;
  }

  /** The explicit owner identity supplied at construction; no discovery or I/O. */
  get ownerWebId(): string {
    return this.owner;
  }

  /** Resolve only UUID nanopub identities to the fixed storage container. */
  url(id: string): string {
    const match = uuid.exec(id);
    if (!match) throw new Error("Expected a nanopublication UUID IRI");
    return `${this.container}${match[1]}.trig`;
  }

  /** Persist each nanopub separately, create-only; graph metadata is parsed before any write. */
  async put(value: Nanopublications): Promise<string[]> {
    const parsed = await parseNanopublications(await serializeNanopublications(value));
    const parts = nanopubParts(parsed);
    validateBlankNodeSharing(parsed);
    // The check runs again under the lock, on a fresh read; what has the same bytes is not
    // parsed and compared from the start a second time.
    const checked = new Map<string, Checked>();
    await this.validatePut(parts, checked);
    const resources = await Promise.all(
      parts.map(async ({ np, dataset }) => ({
        url: this.url(np.id),
        bytes: encode(await serializeNanopublications({ dataset, nanopubs: [np] })),
      })),
    );
    await this.initialize();
    // An orphan resource ACL overrides container inheritance. Protect the mutex
    // before acquisition, including across instances and processes.
    const lockUrl = `${this.container}.write-lock`;
    const protection = await this.protectResource(lockUrl, false);
    const lock = await this.pod.write(lockUrl, new Uint8Array(), "application/octet-stream", {
      ifNoneMatch: "*",
    });
    const condition = this.condition(lock);
    try {
      if (protection.model === "acp") await protection.confirm();
      // A writer may have completed since the mutation-free preflight above.
      await this.validatePut(parts, checked);
      for (const resource of resources) await this.writeNanopub(resource.url, resource.bytes);
    } catch (error) {
      try {
        await this.pod.delete(lockUrl, condition);
      } catch {
        // A lock-release failure must never hide a possible disclosure.
      }
      throw error;
    }
    await this.pod.delete(lockUrl, condition);
    return resources.map((resource) => resource.url);
  }

  private async validatePut(
    parts: ReturnType<typeof nanopubParts>,
    checked: Map<string, Checked>,
  ): Promise<void> {
    const merged = new MergedNanopublications();
    let entries: Awaited<ReturnType<PodPort["list"]>>;
    try {
      entries = await this.pod.list(this.container);
    } catch (error) {
      if (podStatus(error) !== 404) throw error;
      entries = [];
    }
    for (const id of this.resourceIds(entries)) {
      const { value: stored, graphs } = await this.load(id, checked);
      const names = sharedGraphNames(stored.nanopubs[0] as Nanopublication, stored.dataset);
      for (const part of parts) {
        const common = new Set(part.sharedGraphs.filter((name) => names.includes(name)));
        // Later batches may share fewer graphs than this call's resources do.
        // Check each stored copy using only graphs list() can use in either order.
        if (part.graphs.joint(common).id !== graphs.joint(common).id)
          throw new Error("Conflicting copies of a shared nanopublication graph");
      }
      merged.add(stored, graphs);
    }
    for (const { np, dataset, graphs } of parts) merged.add({ dataset, nanopubs: [np] }, graphs);
    // Check all aligned resources, including when a bridging copy was loaded
    // first: nodes need a common graph in every resource that refers to them.
    validateBlankNodeSharing(merged.collection);
  }

  /** Read TriG or the sole permitted byte-preserving fallback and validate identity. */
  async get(id: string): Promise<Nanopublications> {
    return (await this.load(id)).value;
  }

  /** Always reads the resource; `checked` only saves parsing the very same bytes again. */
  private async load(id: string, checked?: Map<string, Checked>): Promise<Checked> {
    const result = await this.readExact(this.url(id));
    const type = result.contentType.split(";")[0]?.trim().toLowerCase();
    if (type !== "application/trig" && type !== "application/octet-stream")
      throw new Error("Unsupported nanopublication media type");
    const before = checked?.get(id);
    if (before && equalBytes(before.body, result.body)) return before;
    // A copy, before anything waits: the port may reuse its buffer.
    const body = new Uint8Array(result.body);
    const value = await parseNanopublications(decode(body));
    if (value.nanopubs.length !== 1 || value.nanopubs[0]?.id !== id)
      throw new Error("Nanopublication resource identity mismatch");
    const loaded = { body, value, graphs: new SharedGraphs(value.dataset) };
    checked?.set(id, loaded);
    return loaded;
  }

  /** Load immediate UUID resources only; never traverse listing-provided URLs. */
  async list(): Promise<Nanopublications> {
    const merged = new MergedNanopublications();
    for (const id of this.resourceIds(await this.pod.list(this.container))) {
      const { value, graphs } = await this.load(id);
      merged.add(value, graphs);
    }
    validateBlankNodeSharing(merged.collection);
    return merged.collection;
  }

  private resourceIds(entries: Awaited<ReturnType<PodPort["list"]>>): Set<string> {
    const ids = new Set<string>();
    for (const entry of entries) {
      if (entry.isContainer || !entry.url.startsWith(this.container)) continue;
      const id = `urn:uuid:${entry.url.slice(this.container.length).replace(/\.trig$/, "")}`;
      if (!uuid.test(id) || this.url(id) !== entry.url || ids.has(id)) continue;
      ids.add(id);
    }
    return ids;
  }

  /** Append a Retracted revision; the original resource remains immutable. */
  async retract(id: string, options: RetractionOptions): Promise<Nanopublications> {
    const original = await this.get(id);
    const previous = original.nanopubs[0] as Nanopublications["nanopubs"][number];
    const now = dateTime(options.generatedAt ?? new Date().toISOString());
    if (compareDateTimes(now, previous.generatedAt) < 0)
      throw new Error("Retraction predates its original");
    const value = await buildNanopublications(
      {
        batch_id: options.batchId,
        worker: { agent_id: options.clientId, agent_label: "MCP memory retraction" },
        sources: [{ id: "original", kind: "document", url: this.url(id) }],
        claims: [
          {
            id: `retract-${id}`,
            assertion: graph(original.dataset, previous.assertionId),
            epistemic: previous.epistemic,
            validity: "Retracted",
            categories: previous.categories,
            attributed_to: this.owner,
            evidence: [{ source: "original", timestamp: now }],
          },
        ],
      },
      { owner: this.owner, generatedAt: now },
    );
    const np = value.nanopubs[0] as Nanopublications["nanopubs"][number];
    // The builder hashes its input. Already-skolemized assertions must instead
    // retain their original graph and identity in the new withdrawal envelope.
    const head = graph(value.dataset, np.id);
    const assertionLink = new RdfNode(np.id, head);
    assertionLink.terms(`${NS.np}hasAssertion`).clear();
    assertionLink.link(`${NS.np}hasAssertion`, previous.assertionId);
    const provenance = new Store();
    for (const q of graph(value.dataset, np.provenanceId)) {
      const subject =
        q.subject.termType === "NamedNode" && q.subject.value === np.assertionId
          ? previous.assertionId
          : q.subject;
      const node = new RdfNode(subject, provenance);
      if (q.object.termType === "NamedNode" && q.object.value === np.assertionId)
        node.link(q.predicate.value, previous.assertionId);
      else node.add(q.predicate.value, q.object);
    }
    new RdfNode(previous.assertionId, provenance)
      .link(`${NS.prov}wasRevisionOf`, previous.assertionId)
      .text(`${NS.prov}invalidatedAtTime`, now, `${NS.xsd}dateTime`);
    // Scope this withdrawal to its target envelope, not every copy of the assertion.
    new RdfNode(np.id, provenance).link(`${NS.prov}wasRevisionOf`, previous.id);
    const dataset = new Store(
      [...value.dataset].filter(
        (q) => ![np.id, np.assertionId, np.provenanceId].includes(q.graph.value),
      ),
    );
    putGraph(dataset, np.id, head);
    putGraph(dataset, previous.assertionId, graph(original.dataset, previous.assertionId));
    // Symmetric assertion nodes may be distinguished only by the original batch
    // graphs. Retain those exact graphs and declare their correspondence context
    // on the new envelope, without changing its batch or the assertion's nodes.
    if (
      [...graph(original.dataset, previous.assertionId)].some((q) =>
        [q.subject, q.object].some((term) => term.termType === "BlankNode"),
      )
    )
      for (const batch of correspondenceBatches(previous, original.dataset)) {
        new RdfNode(np.id, provenance).text(`${NS.pkg}correspondenceBatch`, batch);
        for (const kind of ["sources", "entities"]) {
          const name = pkgId("batch", batch, kind);
          putGraph(dataset, name, graph(original.dataset, name));
        }
      }
    putGraph(dataset, np.provenanceId, provenance);
    np.assertionId = previous.assertionId;
    const revision = await parseNanopublications(
      await serializeNanopublications({ dataset, nanopubs: [np] }),
    );
    await this.put(revision);
    return revision;
  }

  /** Create the default once; preserve owner edits and fail closed on unreadable policies. */
  async writeDefaultPolicy(): Promise<OdrlPolicy> {
    const existing = await this.readOptional(this.policyUrl);
    if (existing) return this.readPolicy(existing.body);
    const policy = createDefaultPolicy(this.policyUrl, this.owner);
    const bytes = encode(await policyToTurtle(policy));
    await this.initialize();
    const { confirm } = await this.protectResource(this.policyUrl, false);
    try {
      const { stored } = await this.writePrivate(this.policyUrl, bytes, "text/turtle", confirm);
      return this.readPolicy(stored.body);
    } catch (error) {
      if (podStatus(error) !== 412) throw error;
      const winner = await this.readExact(this.policyUrl);
      await confirm({ wacAllow: winner.wacAllow });
      return this.readPolicy(winner.body);
    }
  }

  private async readPolicy(bytes: Uint8Array): Promise<OdrlPolicy> {
    return readMemoryPolicy(decode(bytes), this.policyUrl);
  }
  private async readExact(url: string) {
    const result = await this.pod.read(url, { redirect: "error" });
    if (result.url !== undefined && result.url !== url)
      throw new Error("Memory protection unavailable");
    return result;
  }
  private async readOptional(url: string) {
    try {
      return await this.readExact(url);
    } catch (error) {
      if (podStatus(error) === 404) return undefined;
      throw error;
    }
  }
  private condition(existing: { etag?: string }): PodConditions {
    if (!existing.etag || !/^"[\x21\x23-\x7e\x80-\xff]*"(?![\s\S])/u.test(existing.etag))
      throw new Error("A strong ETag is required to replace a resource");
    return { ifMatch: existing.etag };
  }
  private async initialize(): Promise<void> {
    this.initialized ??= this.protectContainers().catch((error) => {
      this.initialized = undefined;
      throw error;
    });
    await this.initialized;
  }
  private async protectContainers(): Promise<void> {
    try {
      await ensureOwnerOnlyContainer(this.pod, this.container, this.options);
    } catch (error) {
      if (error instanceof Error && error.message === "WAC protection unavailable")
        throw new Error("Memory protection unavailable");
      throw error;
    }
  }
  private async protectResource(url: string, inherit: boolean) {
    try {
      const { model, confirm } = await protectOwnerOnlyResource(
        this.pod,
        url,
        inherit,
        this.options,
      );
      return {
        model,
        confirm: (read?: { allowMissing?: boolean; wacAllow?: string }) =>
          confirm(read).catch(() => {
            throw new Error("Memory protection unavailable");
          }),
      };
    } catch (error) {
      if (error instanceof Error && error.message === "WAC protection unavailable")
        throw new Error("Memory protection unavailable");
      throw error;
    }
  }
  private async writePrivate(
    url: string,
    bytes: Uint8Array,
    type: string,
    confirm: (read?: { allowMissing?: boolean; wacAllow?: string }) => Promise<void>,
    condition: PodConditions = { ifNoneMatch: "*" },
  ) {
    // Check the GET while the creation receipt is still available. A lost
    // response may mean no resource was stored, and never authorizes removal.
    let acknowledged = false;
    let stored!: Awaited<ReturnType<PodPort["read"]>>;
    const receipt = await writeWithWac(
      async () => {
        const result = await this.pod.write(url, bytes, type, condition);
        acknowledged = true;
        return result;
      },
      async () => {
        if (acknowledged) {
          stored = await this.readExact(url);
          await confirm({ wacAllow: stored.wacAllow });
        } else {
          const possible = await this.readOptional(url);
          await confirm({ wacAllow: possible?.wacAllow, allowMissing: !possible });
        }
      },
      condition.ifNoneMatch === "*"
        ? (ifMatch) => removePrivateCopy(this.pod, url, ifMatch)
        : undefined,
      this.options.beginPrivateWrite,
    );
    return { receipt, stored };
  }
  private async writeNanopub(url: string, bytes: Uint8Array): Promise<void> {
    // A resource ACL overrides the container default, including orphan ACLs.
    const { confirm } = await this.protectResource(url, false);
    const fallback = async (condition?: PodConditions) => {
      const { stored } = await this.writePrivate(
        url,
        bytes,
        "application/octet-stream",
        confirm,
        condition,
      );
      if (
        !equalBytes(stored.body, bytes) ||
        stored.contentType.split(";")[0]?.trim().toLowerCase() !== "application/octet-stream"
      )
        throw new Error("Pod did not preserve nanopublication bytes in octet-stream fallback");
    };
    let created: Awaited<ReturnType<NanopubStore["writePrivate"]>>;
    try {
      created = await this.writePrivate(url, bytes, "application/trig", confirm);
    } catch (error) {
      if (podStatus(error) !== 415) throw error;
      // The pod rejected the first representation. The target may still be absent.
      await confirm({ allowMissing: true });
      return fallback();
    }
    const { receipt, stored } = created;
    if (
      !equalBytes(stored.body, bytes) ||
      stored.contentType.split(";")[0]?.trim().toLowerCase() !== "application/trig"
    ) {
      // The read may be a concurrent edit rather than a server conversion.
      // Only our own creation receipt authorizes a byte-preserving retry.
      const condition = this.condition(receipt);
      if (this.condition(stored).ifMatch !== condition.ifMatch)
        throw new Error("Nanopublication changed after creation");
      try {
        await confirm();
      } catch {
        // Unlike a rejected media type, the first representation was stored.
        throw new PrivateWriteError(false);
      }
      await fallback(condition);
    }
  }
}

function sharedGraphNames(np: Nanopublication, dataset: DatasetCore): string[] {
  return [
    np.assertionId,
    ...[...correspondenceBatches(np, dataset)].flatMap((batch) => [
      pkgId("batch", batch, "sources"),
      pkgId("batch", batch, "entities"),
    ]),
  ];
}

/** An incoming create may repeat a stored identity; it is still one resource. */
const distinct = (nanopubs: Nanopublication[]) => [
  ...new Map(nanopubs.map((np) => [np.id, np])).values(),
];

function nanopubParts(value: Nanopublications) {
  return distinct(value.nanopubs).map((np) => {
    const sharedGraphs = sharedGraphNames(np, value.dataset);
    const dataset = new Store();
    for (const name of [np.id, np.provenanceId, np.pubinfoId, ...sharedGraphs])
      putGraph(dataset, name, graph(value.dataset, name));
    return { np, dataset, sharedGraphs, graphs: new SharedGraphs(dataset) };
  });
}

/** A stored resource as last read in one put. */
interface Checked {
  body: Uint8Array;
  value: Nanopublications;
  graphs: SharedGraphs;
}

/**
 * Identities of a dataset's shared graphs, each worked out once; `forget` a graph that gains
 * statements. Every resource of a batch repeats the batch's graphs, so working these out
 * for each comparison made one save take seconds with some 80 facts stored.
 */
class SharedGraphs {
  private readonly single = new Map<string, { id: string; blank: boolean }>();
  private readonly joined = new Map<string, { id: string; labels: Map<string, string> }>();

  constructor(private readonly dataset: DatasetCore) {}

  /** A batch's missing graph can still gain statements: another resource may use its name. */
  forget(name: string): void {
    if (this.single.delete(name)) this.joined.clear();
  }

  /** The identity of one graph; "" when it is empty. */
  one(name: string): { id: string; blank: boolean } {
    let known = this.single.get(name);
    if (!known) {
      const contents = graph(this.dataset, name);
      const { id, labels } =
        contents.size === 0 ? { id: "", labels: new Map() } : graphIdentity(contents);
      known = { id, blank: labels.size > 0 };
      this.single.set(name, known);
    }
    return known;
  }

  /**
   * The identity of several graphs that share their blank nodes, and those nodes' labels.
   * A graph without blank nodes has nothing to line up: its own identity settles it.
   */
  joint(names: ReadonlySet<string>): { id: string; labels: Map<string, string> } {
    const sorted = [...names].sort();
    const key = JSON.stringify(sorted);
    let known = this.joined.get(key);
    if (!known) {
      const settled = sorted.filter((name) => !this.one(name).blank);
      const { id, labels } = sharedGraphLabels(
        this.dataset,
        new Set(sorted.filter((name) => this.one(name).blank)),
      );
      known = {
        id: JSON.stringify([id, ...settled.map((name) => [name, this.one(name).id])]),
        labels,
      };
      this.joined.set(key, known);
    }
    return known;
  }
}

/** Nanopublications joined into one dataset, each matched against all the graphs before it. */
class MergedNanopublications {
  readonly collection: Nanopublications = { dataset: new Store(), nanopubs: [] };
  /** Identity of each shared graph in the collection. */
  private readonly shared = new Map<string, string>();
  private readonly retained = new SharedGraphs(this.collection.dataset);
  /** Graph names with statements in the collection. */
  private readonly present = new Set<string>();
  /** Which nanopublications call a graph their own. */
  private readonly owners = new Map<string, Set<string>>();

  add(result: Nanopublications, resultGraphs: SharedGraphs): void {
    const { collection } = this;
    const np = result.nanopubs[0] as Nanopublication;
    const privateNames = [np.id, np.provenanceId, np.pubinfoId];
    const sharedNames = sharedGraphNames(np, result.dataset);
    const declared = new Set([...privateNames, ...sharedNames]);
    const used = new Set<string>();
    // Only declared graphs participate in fingerprinting and node correspondence.
    for (const quad of result.dataset) {
      if (quad.graph.termType !== "NamedNode" || !declared.has(quad.graph.value))
        throw new Error("Undeclared nanopublication graph");
      used.add(quad.graph.value);
    }
    // Repeated creates still reach the Pod's create-only identity check.
    if (!this.owners.get(np.id)?.has(np.id) && privateNames.some((name) => this.present.has(name)))
      throw new Error("Reused private nanopublication graph");
    for (const name of used)
      for (const owner of this.owners.get(name) ?? [])
        if (owner !== np.id) throw new Error("Reused private nanopublication graph");
    // Blank-node labels are document-local. Keep one validated graph instead
    // of unioning copies, and align references throughout the incoming dataset.
    const duplicates = new Set<string>();
    for (const name of sharedNames) {
      const { id } = resultGraphs.one(name);
      const previous = this.shared.get(name);
      if (previous === undefined) continue;
      if (previous !== id) throw new Error("Conflicting copies of a shared nanopublication graph");
      duplicates.add(name);
    }
    // Match duplicate graphs jointly; unresolved structural ties must reject
    // rather than choose a correspondence based on document-local ordering.
    const incoming = resultGraphs.joint(duplicates);
    const retained = this.retained.joint(duplicates);
    if (incoming.id !== retained.id)
      throw new Error("Conflicting blank-node references in shared graphs");
    const retainedNodes = new Map([...retained.labels].map(([node, label]) => [label, node]));
    const replacements = new Map(
      [...incoming.labels].map(([node, label]) => [node, retainedNodes.get(label) as string]),
    );
    const remap = <T extends Term>(term: T) =>
      term.termType === "BlankNode" && replacements.has(term.value)
        ? df.blankNode(replacements.get(term.value) as string)
        : term;
    for (const quad of result.dataset)
      if (!duplicates.has(quad.graph.value)) {
        collection.dataset.add(
          df.quad(remap(quad.subject), quad.predicate, remap(quad.object), remap(quad.graph)),
        );
        this.present.add(quad.graph.value);
        this.retained.forget(quad.graph.value);
      }
    for (const name of sharedNames) this.shared.set(name, resultGraphs.one(name).id);
    for (const name of privateNames) {
      const owners = this.owners.get(name) ?? new Set<string>();
      this.owners.set(name, owners.add(np.id));
    }
    collection.nanopubs.push(...result.nanopubs);
  }
}

/** Encode (graph, predicate) pairs only for joint matching, never for stored RDF. */
function sharedGraphLabels(
  dataset: DatasetCore,
  names: Set<string>,
  requiredUniqueNodes?: ReadonlySet<string>,
) {
  const combined = new Store();
  const nodes = new Set<string>();
  for (const name of names)
    for (const quad of graph(dataset, name)) {
      new RdfNode(quad.subject, combined).add(
        pkgId("store", "shared-predicate", name, quad.predicate.value),
        quad.object,
      );
      for (const term of [quad.subject, quad.object])
        if (term.termType === "BlankNode") nodes.add(term.value);
    }
  return combined.size === 0
    ? { id: "", labels: new Map<string, string>() }
    : graphIdentity(combined, { requiredUniqueNodes: requiredUniqueNodes ?? nodes });
}

/** Every cross-resource node needs a common graph through which list() can align it. */
function validateBlankNodeSharing({ dataset, nanopubs }: Nanopublications): void {
  const blankNodes = new Map<string, Set<string>>();
  for (const quad of dataset)
    for (const term of [quad.subject, quad.object])
      if (term.termType === "BlankNode" && quad.graph.termType === "NamedNode") {
        const nodes = blankNodes.get(quad.graph.value) ?? new Set<string>();
        blankNodes.set(quad.graph.value, nodes.add(term.value));
      }
  const anchors = new Map<string, Set<string>>();
  for (const np of distinct(nanopubs)) {
    const sharedGraphs = new Set(sharedGraphNames(np, dataset));
    const nodes = new Map<string, Set<string>>();
    for (const name of new Set([np.id, np.provenanceId, np.pubinfoId, ...sharedGraphs]))
      for (const node of blankNodes.get(name) ?? []) {
        const names = nodes.get(node) ?? new Set<string>();
        if (sharedGraphs.has(name)) names.add(name);
        nodes.set(node, names);
      }
    for (const [node, names] of nodes) {
      const previous = anchors.get(node);
      if (previous === undefined) anchors.set(node, names);
      else {
        const common = new Set([...previous].filter((name) => names.has(name)));
        if (common.size === 0) throw new Error("Unsupported cross-resource blank-node sharing");
        anchors.set(node, common);
      }
    }
  }
  // Only graphs common to every resource using a node can establish its identity.
  // Refinement must give unique structural labels without tie-breaking search.
  const groups = new Map<string, { names: Set<string>; nodes: Set<string> }>();
  for (const [node, names] of anchors) {
    // Validate even one-resource puts: later calls can repeat these graphs.
    if (names.size === 0) continue;
    const key = JSON.stringify([...names].sort());
    const group = groups.get(key) ?? { names, nodes: new Set<string>() };
    group.nodes.add(node);
    groups.set(key, group);
  }
  for (const { names, nodes } of groups.values()) sharedGraphLabels(dataset, names, nodes);
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}
