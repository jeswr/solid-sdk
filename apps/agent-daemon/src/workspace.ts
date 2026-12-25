// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
// AUTHORED-BY Claude Opus 5.6

import {
  type Account,
  type ActionProposal,
  attachmentName,
  type ConversationTurn,
  canonicalJson,
  digestOf,
  fromRdf,
  MAX_ATTACHMENT_BYTES,
  REPEATS_NAME,
  type Repeat,
  recordToTurtle,
  repeatsIn,
} from "@jeswr/agent-model";
import type { ConversationProgress } from "@jeswr/agent-model-gateway";
import { buildOwnerOnlyAclTurtle, messageSlug } from "@jeswr/agentic-legacy-bridge";
import { parseRdf } from "@jeswr/fetch-rdf";
import type { PodAuth } from "@jeswr/pod-auth";
import { serialize } from "@jeswr/rdf-serialize";
import { type ReadResult, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createAt, isExactChildUrl } from "@jeswr/storage-client/helpers";
import {
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";

const AGENT = "https://jeswr.org/ns/agent#";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const CONTAINERS = [
  "control/",
  "approvals/",
  "inbox/",
  "proposals/",
  "conversations/",
  "outbox/",
  "audit/",
];
const MEMORY_CONTAINERS = ["memory/", "memory/pending/"];
const DESCRIPTORS = "descriptors/";
const AGENT_DESCRIPTOR = `${DESCRIPTORS}agent.ttl`;
const HEARTBEAT = "control/heartbeat.ttl";
const PROGRESS = "progress.ttl";
/** Listing bounds for the conversation watcher (bytes per page, members kept). */
const LISTING_BYTES = 1024 * 1024;
const MAX_LISTED = 4096;
/** The suite's numbered, immutable turn names (`appendOwnerTurn`). */
const TURN_NAME = /^(0|[1-9]\d{0,14})\.ttl$/;
class Node extends TermWrapper {
  iris(p: string) {
    return SetFrom.subjectPredicate(this, p, NamedNodeAs.string, NamedNodeFrom.string);
  }
  iri(p: string, v: string) {
    OptionalAs.object(this, p, v, NamedNodeFrom.string);
  }
  text(p: string, v: string) {
    OptionalAs.object(this, p, v, LiteralFrom.string);
  }
}
const node = (store: Store, id: string) => new Node(DataFactory.namedNode(id), store, DataFactory);
const turtle = (store: Store) => serialize([...store], { format: "text/turtle" });
const safe = (value: string) => {
  const u = new URL(value);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.search ||
    /[\s\\]/.test(value)
  )
    throw new Error("Unsafe workspace URL");
  return u;
};

/** All URLs are derived locally or scope checked before releasing the DPoP transport. */
export class PodWorkspace {
  readonly io: PodAuth["fetch"];
  readonly storage: StorageClient;
  readonly root: string;
  readonly ownerWebId: string;
  private readonly index: string;
  constructor(options: {
    io: PodAuth["fetch"];
    storage: StorageClient;
    root: string;
    ownerWebId: string;
    privateTypeIndex: string;
  }) {
    if (options.storage.protocol !== "solid") throw new Error("Workspace requires Solid storage");
    const root = safe(options.root);
    if (!root.pathname.endsWith("/") || root.hash) throw new Error("Invalid storage root");
    const owner = safe(options.ownerWebId);
    if (options.storage.root !== root.href) throw new Error("Invalid storage root");
    this.storage = options.storage;
    this.root = root.href;
    this.ownerWebId = owner.href;
    this.index = options.privateTypeIndex;
    this.io = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      this.assertScope(url);
      const response = await options.io(input, { ...init, redirect: "manual", cache: "no-store" });
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400))
        throw new Error("Pod redirect refused");
      return response;
    };
    this.assertScope(this.index);
  }
  private assertScope(value: string) {
    const url = safe(value);
    const root = new URL(this.root);
    if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) || url.hash)
      throw new Error("Pod URL outside storage");
  }
  url(path: string): string {
    const url = new URL(path, `${this.root}agent/`).href;
    if (!this.within(url)) throw new Error("URL outside workspace");
    return url;
  }
  within(value: string, path = ""): boolean {
    try {
      const url = safe(value);
      const base = new URL(path, `${this.root}agent/`);
      return url.origin === base.origin && url.pathname.startsWith(base.pathname) && !url.hash;
    } catch {
      return false;
    }
  }
  private async put(url: string, body: string, signal?: AbortSignal) {
    this.assertScope(url);
    try {
      // These snapshots (ACL, triage, descriptor, heartbeat) were unconditional PUTs.
      await this.storage.write(url, body, {
        contentType: "text/turtle",
        ifMatch: "*",
        ...(signal && { signal }),
      });
    } catch (error) {
      throw this.failure(
        error instanceof StorageError && error.status === 412
          ? "Pod write conflict"
          : "Pod write failed",
        error,
      );
    }
  }
  private failure(message: string, error: unknown): Error {
    if (
      error instanceof StorageError &&
      error.status !== null &&
      error.status >= 300 &&
      error.status < 400
    )
      return new Error("Pod redirect refused");
    return new Error(message);
  }
  private nameTaken(error: unknown): boolean {
    return error instanceof StorageError && error.code === "conflict" && error.status === 412;
  }
  private async create(
    url: string,
    body: string | null,
    kind: "resource" | "container" = "resource",
  ) {
    this.assertScope(url);
    return createAt(this.storage, url, body, {
      kind,
      contentType: "text/turtle",
    });
  }

  private async document(
    url: string,
  ): Promise<{ store: Store; etag: string | null; missing: boolean }> {
    this.assertScope(url);
    let response: ReadResult;
    try {
      response = await this.storage.read(url, { accept: "text/turtle" });
    } catch (error) {
      if (error instanceof StorageError && error.status === 404)
        return { store: new Store(), etag: null, missing: true };
      throw this.failure("Pod read failed", error);
    }
    const body = await this.body(response, 1024 * 1024);
    if (!body) throw new Error("Pod document exceeds bound");
    const type = response.contentType?.split(";")[0];
    if (!type || !["text/turtle", "application/trig", "application/n-triples"].includes(type))
      throw new Error("Unsupported pod document");
    const store = new Store(await parseRdf(body.toString("utf8"), type, { baseIRI: url }));
    return { store, etag: response.etag, missing: false };
  }
  /** A response's bytes, or undefined once there are more than `limit`. */
  private async body(response: ReadResult, limit: number): Promise<Buffer | undefined> {
    if (!response.body) throw new Error("Pod read failed");
    const reader = response.body.getReader();
    const buffers: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) return Buffer.concat(buffers);
        size += part.value.byteLength;
        if (size > limit) return undefined;
        buffers.push(part.value);
      }
    } finally {
      await reader.cancel();
    }
  }
  private async container(url: string): Promise<ReadResult | undefined> {
    this.assertScope(url);
    try {
      return await this.storage.head(url);
    } catch (error) {
      if (!(error instanceof StorageError) || error.status !== 404)
        throw this.failure("Container unavailable", error);
    }
    try {
      await this.create(url, null, "container");
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "conflict")
        throw this.failure("Container creation failed", error);
      try {
        return await this.storage.head(url);
      } catch (cause) {
        throw this.failure("Container creation failed", cause);
      }
    }
  }

  private async discoverAcl(url: string, reserved: ReadonlySet<string>, resource?: ReadResult) {
    const kind = url.endsWith("/") ? "Container" : "Type index";
    if (!resource) {
      try {
        resource = await this.storage.head(url);
      } catch (error) {
        throw this.failure(`${kind} ACL discovery failed`, error);
      }
    }
    const acls = resource.links.get("acl");
    if (acls?.length !== 1 || !acls[0])
      throw new Error(`${kind} must advertise a unique WAC ACL link (rel="acl")`);
    const target = new URL(acls[0].target);
    if (target.origin !== new URL(url).origin)
      throw new Error(`${kind} ACL link points to another origin`);
    this.assertScope(target.href);
    if (target.pathname.endsWith("/") || target.href === new URL(url).href.replace(/\/$/, ""))
      throw new Error(`${kind} ACL link must point to an ACL document`);
    if (
      reserved.has(target.href) ||
      new URL(this.index).href.startsWith(`${target.href}/`) ||
      this.within(target.href, "inbox/") ||
      (this.within(target.href, "proposals/") && target.pathname.endsWith(".ttl")) ||
      (this.within(target.href, "memory/") && /\.trig(?:\.approval\.json)?$/.test(target.pathname))
    )
      throw new Error(`${kind} ACL URL collision`);
    return target.href;
  }

  private async ownerOnlyContainer(url: string, reserved: Set<string>): Promise<void> {
    const aclUrl = await this.discoverAcl(url, reserved, await this.container(url));
    await this.put(aclUrl, await buildOwnerOnlyAclTurtle(url, this.ownerWebId));
    reserved.add(aclUrl);
  }

  async initialize(): Promise<void> {
    const reserved = new Set([
      new URL(this.index).href,
      ...[
        "",
        ...CONTAINERS,
        ...MEMORY_CONTAINERS,
        DESCRIPTORS,
        AGENT_DESCRIPTOR,
        HEARTBEAT,
        PROGRESS,
      ].map((path) => this.url(path).replace(/\/$/, "")),
    ]);
    // The first nonempty write locks the workspace, before any inbox or audit content.
    await this.ownerOnlyContainer(this.url(""), reserved);
    for (const path of CONTAINERS) await this.container(this.url(path));
    for (const path of MEMORY_CONTAINERS) await this.ownerOnlyContainer(this.url(path), reserved);
    await this.register(reserved);
  }
  async inbox(binding: string, account: string): Promise<string> {
    if (![binding, account].every((s) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(s)))
      throw new Error("Invalid inbox identifier");
    await this.container(this.url(`inbox/${binding}/`));
    const url = this.url(`inbox/${binding}/${account}/`);
    await this.container(url);
    return url;
  }
  messageUrl(inbox: string, id: string): string {
    if (!this.within(inbox, "inbox/")) throw new Error("Invalid inbox");
    return `${inbox}${messageSlug(id)}.ttl`;
  }
  proposalLocation(id: string): string {
    return isExactChildUrl(this.url("proposals/"), id) && id.endsWith(".ttl")
      ? id
      : this.url(`proposals/${digestOf(id).slice(8)}.ttl`);
  }
  /** An ID earlier releases accepted under proposals/ that is not an exact child URL. */
  legacyProposal(id: string): boolean {
    return this.proposalLocation(id) !== id && this.within(id, "proposals/") && id.endsWith(".ttl");
  }
  /** Whether an earlier release published a legacy proposal ID; it wrote via fetch's URL. */
  async legacyProposalPublished(id: string): Promise<boolean> {
    if (!this.legacyProposal(id)) throw new Error("Proposal outside proposals container");
    return !(await this.document(new URL(id).href)).missing;
  }
  /** Replay a proposal an earlier release published at a legacy ID; never create one. */
  async confirmLegacyProposal(proposal: ActionProposal): Promise<void> {
    if (!this.legacyProposal(proposal.id)) throw new Error("Proposal outside proposals container");
    const current = await this.document(new URL(proposal.id).href);
    if (current.missing)
      throw new Error("Legacy proposal already projected; manual migration needed");
    if (canonicalJson(fromRdf(current.store, proposal.id)) !== canonicalJson(proposal))
      throw new Error("Proposal conflict");
  }
  async proposal(proposal: ActionProposal): Promise<void> {
    if (this.proposalLocation(proposal.id) !== proposal.id)
      throw new Error("Proposal outside proposals container");
    try {
      await this.create(proposal.id, await recordToTurtle(proposal));
    } catch (error) {
      if (!this.nameTaken(error)) throw this.failure("Proposal write failed", error);
      const current = await this.document(proposal.id);
      if (
        !current.missing &&
        canonicalJson(fromRdf(current.store, proposal.id)) === canonicalJson(proposal)
      )
        return;
      throw new Error("Proposal conflict");
    }
  }

  /**
   * Exact child containers of conversations/, in listing order, at most `MAX_LISTED`, each with
   * its modified time from the listing when the server gives one.
   */
  async conversations(): Promise<{ url: string; modified: Date | null }[]> {
    const parent = this.url("conversations/");
    return (await this.members(parent))
      .filter((entry) => entry.kind === "container")
      .map(({ url, modified }) => ({ url, modified }));
  }
  /** The questions to be answered again at a set time, whoever they are attributed to. */
  async repeats(): Promise<Repeat[]> {
    const url = this.url(`conversations/${REPEATS_NAME}`);
    const { store } = await this.document(url);
    return repeatsIn(store, url);
  }
  /** Numbered turn resources (`<n>.ttl`) of one conversation, ascending; others are ignored. */
  async turns(conversation: string): Promise<{ n: number; url: string }[]> {
    if (!this.isConversation(conversation)) throw new Error("Invalid conversation");
    const turns: { n: number; url: string }[] = [];
    for (const entry of await this.members(conversation)) {
      const match =
        entry.kind === "resource" && TURN_NAME.exec(entry.url.slice(conversation.length));
      if (match) turns.push({ n: Number(match[1]), url: entry.url });
    }
    return turns.sort((a, b) => a.n - b.n);
  }
  /** A turn stored exactly at its own URL in its own conversation, or undefined. */
  async turn(url: string): Promise<ConversationTurn | undefined> {
    const conversation = url.slice(0, url.lastIndexOf("/") + 1);
    if (!this.isConversation(conversation) || !TURN_NAME.test(url.slice(conversation.length)))
      throw new Error("Invalid conversation turn");
    let record: ReturnType<typeof fromRdf>;
    try {
      const current = await this.document(url);
      if (current.missing) return undefined;
      record = fromRdf(current.store, url);
    } catch (error) {
      // A malformed, oversized or non-RDF turn is ignored; an unreachable pod is not.
      if (
        error instanceof Error &&
        ["Pod read failed", "Pod redirect refused"].includes(error.message)
      )
        throw error;
      return undefined;
    }
    return record.type === "conversation-turn" &&
      record.id === url &&
      record.conversation === conversation
      ? record
      : undefined;
  }
  /**
   * The bytes of a file that came with a message of this conversation. Only the conversation's own
   * folder is read, whatever address the message gives. Undefined when the file is gone or
   * anywhere else, and null when it is larger than `limit`; a pod that can't be reached is an error.
   */
  async attachment(
    conversation: string,
    url: string,
    limit = MAX_ATTACHMENT_BYTES,
  ): Promise<Uint8Array | null | undefined> {
    if (!this.isConversation(conversation)) throw new Error("Invalid conversation");
    if (attachmentName(conversation, url) === undefined) return undefined;
    this.assertScope(url);
    let response: ReadResult;
    try {
      response = await this.storage.read(url, { accept: "*/*" });
    } catch (error) {
      if (error instanceof StorageError && (error.status === 404 || error.status === 410))
        return undefined;
      throw this.failure("Pod read failed", error);
    }
    return (await this.body(response, Math.min(limit, MAX_ATTACHMENT_BYTES))) ?? null;
  }
  /** Reserve the turn's numbered name; false when another writer took it first (412). */
  async appendTurn(turn: ConversationTurn): Promise<boolean> {
    const conversation = turn.conversation;
    if (
      !this.isConversation(conversation) ||
      !turn.id.startsWith(conversation) ||
      !TURN_NAME.test(turn.id.slice(conversation.length))
    )
      throw new Error("Invalid conversation turn");
    try {
      await this.create(turn.id, await recordToTurtle(turn));
      return true;
    } catch (error) {
      if (this.nameTaken(error)) return false;
      throw this.failure("Pod write failed", error);
    }
  }
  private isConversation(url: string): boolean {
    return isExactChildUrl(this.url("conversations/"), url) && url.endsWith("/");
  }
  private async members(container: string) {
    this.assertScope(container);
    const members: Awaited<ReturnType<StorageClient["list"]>>["items"][number][] = [];
    try {
      for await (const entry of this.storage.listAll(container, { maxBytes: LISTING_BYTES })) {
        if (!isExactChildUrl(container, entry.url)) continue;
        members.push(entry);
        if (members.length >= MAX_LISTED) break;
      }
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) return [];
      throw this.failure("Pod read failed", error);
    }
    return members;
  }

  async triage(source: string, triage: { primary: string; urgency: string; confidence: number }) {
    const store = new Store();
    const url = `${source.slice(0, -4)}.triage.ttl`;
    if (!this.within(url, "inbox/")) throw new Error("Invalid triage source");
    const resource = node(store, url);
    resource.iri(`${RDF}type`, `${AGENT}TriageAssessment`);
    resource.iri("http://www.w3.org/ns/prov#wasDerivedFrom", source);
    resource.text(`${AGENT}primaryClass`, triage.primary);
    resource.text(`${AGENT}urgency`, triage.urgency);
    resource.text(`${AGENT}confidence`, String(triage.confidence));
    await this.put(url, await turtle(store));
    return triage;
  }
  /**
   * Publish the agent's introduction. The owner's app trusts only this resource for the
   * agent's WebID (the mandate subject); other descriptors/ resources are channel capabilities.
   * Rewritten on every start so it stays current.
   */
  async introduce(agentWebId: string): Promise<void> {
    const agent = safe(agentWebId).href;
    await this.container(this.url(DESCRIPTORS));
    const store = new Store();
    const resource = node(store, this.url(AGENT_DESCRIPTOR));
    resource.iri(`${RDF}type`, `${AGENT}ImplementationDescription`);
    resource.iri(`${AGENT}describes`, agent);
    await this.put(resource.value, await turtle(store));
  }
  /**
   * The owner's account record at its own URL under accounts/, for the executor's
   * `accountRecord` lookup. Undefined when there is none; an unreadable record is an error.
   */
  async account(url: string): Promise<Account | undefined> {
    if (!isExactChildUrl(this.url("accounts/"), url) || url.endsWith("/"))
      throw new Error("Invalid account URL");
    const current = await this.document(url);
    if (current.missing) return undefined;
    const record = fromRdf(current.store, url);
    if (record.type !== "account") throw new Error("Invalid account record");
    return record;
  }
  /** `applied`: the newest account control the agent has read for each account. */
  async heartbeat(
    at: Date,
    state: "running" | "paused" | "stopped" = "running",
    applied: readonly string[] = [],
  ): Promise<void> {
    const store = new Store();
    const resource = node(store, this.url(HEARTBEAT));
    resource.iri(`${RDF}type`, `${AGENT}Heartbeat`);
    resource.text("http://www.w3.org/ns/prov#generatedAtTime", at.toISOString());
    resource.text(`${AGENT}state`, state);
    for (const control of applied) resource.iris(`${AGENT}appliedControl`).add(control);
    await this.put(resource.value, await turtle(store));
  }
  /** What the agent is doing for the owner turn it answers now; nothing at all without one. */
  async progress(
    now?: ConversationProgress & { readonly turn: string },
    signal?: AbortSignal,
  ): Promise<void> {
    const store = new Store();
    const resource = node(store, this.url(PROGRESS));
    resource.iri(`${RDF}type`, `${AGENT}Progress`);
    if (now) {
      resource.iri(`${AGENT}answering`, now.turn);
      resource.text(`${AGENT}step`, now.step);
      if (now.text) resource.text(`${AGENT}partialReply`, now.text);
    }
    await this.put(resource.value, await turtle(store), signal);
  }
  private async register(reserved: ReadonlySet<string>) {
    // Explicit private index is provisioned/discovered by the host; no public registration.
    for (let attempt = 0; attempt < 3; attempt++) {
      let current = await this.document(this.index);
      // An empty index may be left by an interrupted bootstrap. Secure it before adding content.
      const needsAcl = current.store.size === 0;
      if (current.missing) {
        let creationEtag: string | null = null;
        try {
          const created = await this.create(this.index, "");
          if (created.etagSource === "response") creationEtag = created.etag;
        } catch (error) {
          if (this.nameTaken(error)) continue;
          throw this.failure("Type index registration failed", error);
        }
        current = creationEtag
          ? { ...current, etag: creationEtag, missing: false }
          : await this.document(this.index);
      }
      const { etag } = current;
      if (!etag) throw new Error("Type index lacks validator");
      if (needsAcl) {
        const aclUrl = await this.discoverAcl(this.index, reserved);
        await this.put(aclUrl, await this.resourceAcl(this.index, aclUrl));
        node(current.store, this.index).iris(`${RDF}type`).add(`${SOLID}TypeIndex`);
        node(current.store, this.index).iris(`${RDF}type`).add(`${SOLID}UnlistedDocument`);
      }
      const entry = node(current.store, `${this.index}#agent-workspace`);
      if (
        entry.iris(`${SOLID}forClass`).has(`${AGENT}AgentWorkspace`) &&
        entry.iris(`${SOLID}instance`).has(this.url(""))
      )
        return;
      entry.iri(`${RDF}type`, `${SOLID}TypeRegistration`);
      entry.iri(`${SOLID}forClass`, `${AGENT}AgentWorkspace`);
      entry.iri(`${SOLID}instance`, this.url(""));
      entry.iris(`${SOLID}instanceContainer`).clear();
      try {
        await this.storage.write(this.index, await turtle(current.store), {
          contentType: "text/turtle",
          ifMatch: etag,
        });
      } catch (error) {
        if (error instanceof StorageError && error.code === "precondition-failed") continue;
        throw this.failure("Type index registration failed", error);
      }
      return;
    }
    throw new Error("Type index conflict limit");
  }
  /**
   * Make sure a document exists that only the owner can open. A new or still empty document gets
   * its access rules before any content; one that already has content keeps its own rules.
   */
  async ensurePrivateDocument(url: string): Promise<void> {
    let current = await this.document(url);
    if (current.missing) {
      try {
        await this.create(url, "");
      } catch (error) {
        if (!this.nameTaken(error)) throw this.failure("Pod write failed", error);
      }
      current = await this.document(url);
    }
    if (current.store.size > 0) return;
    const aclUrl = await this.discoverAcl(url, new Set([new URL(this.index).href]));
    await this.put(aclUrl, await this.resourceAcl(url, aclUrl));
  }
  private async resourceAcl(url: string, aclUrl: string) {
    const store = new Store();
    const acl = "http://www.w3.org/ns/auth/acl#";
    const authorization = node(store, `${aclUrl}#owner`);
    authorization.iri(`${RDF}type`, `${acl}Authorization`);
    authorization.iri(`${acl}agent`, this.ownerWebId);
    authorization.iri(`${acl}accessTo`, url);
    for (const mode of ["Read", "Write", "Control"])
      authorization.iris(`${acl}mode`).add(`${acl}${mode}`);
    return turtle(store);
  }
}
