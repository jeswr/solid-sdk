// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { parseRdf } from "@jeswr/fetch-rdf";
import type { DatasetCore, Term } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import {
  derivedMessageId,
  digest,
  IDLE,
  MAX_RECOVERY_BYTES,
  planRepair,
  planReset,
  RedactionIssueError,
  type RepairField,
  readRecoveryRecord,
  recoveryTurtle,
  resultHash,
} from "./archive-recovery.js";
import { As2MessageDoc, buildAs2Message, parseAs2Message } from "./as2.js";
import { normalizeChatAccount, redactChatAccount } from "./chat-account.js";
import { buildConversation, parseConversation } from "./conversation.js";
import { ConversationProvenanceDoc } from "./conversation-provenance.js";
import { entities } from "./generated/model.js";
import { safeHttpIri } from "./iri.js";
import { storeToTurtle } from "./reconcile.js";
import { redactConversation, redactSecretFields, redactSecrets } from "./redact.js";
import { PROV_ACTIVITY, PROV_AGENT, RDF_TYPE } from "./vocab.js";

/** Structural subset of DESIGN §3 PodPort; implementations enforce pod scope. */
export interface ChatPodPort {
  root: string;
  webId: string;
  read(url: string): Promise<{ body: Uint8Array; contentType: string; etag?: string }>;
  list(container: string): Promise<{ url: string; isContainer: boolean }[]>;
  /** Return the unique pod-scoped WAC ACL, even on 404. Only a port that
   * declares verifiesAclFreeWrites and checks access may return undefined. Such a
   * port must recheck after creation and handle any loss of privacy.
   * Reject unsafe targets, redirects and unverified access. */
  discoverAcl(url: string): Promise<string | undefined>;
  /** Explicit opt-in. An omitted ACL from a WAC-only port is a discovery failure.
   * The port must verify the exact target before and after sending private bytes. */
  readonly verifiesAclFreeWrites?: boolean;
  /** Accept caller-supplied If-None-Match on new ACLs. By default the port
   * controls ACL preconditions (the MCP adapter rejects caller conditions). */
  readonly supportsConditionalAclCreate?: boolean;
  /** Reject failed requests with an error carrying numeric `status` (notably 404/412). */
  write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: { ifMatch?: string; ifNoneMatch?: "*" },
  ): Promise<{ etag?: string }>;
  /** Delete only while the resource still has this ETag; reject a mismatch with status 412.
   * Needed only by {@link ChatWriter.migrateRedaction}. */
  delete?(url: string, cond: { ifMatch: string }): Promise<void>;
  /** True only when the resource's effective access (its own ACL, or the ancestor's it
   * inherits) is proven to grant every mode to the owner alone. False or a rejection when it
   * is shared or cannot be proven. Optional: without it {@link ChatWriter.migrateRedaction}
   * does not audit access (sst-3aca). Required for recovery inspection and reset. */
  verifyOwnerOnly?(url: string): Promise<boolean>;
}

export const CHAT_PROVIDERS = ["claude", "chatgpt", "codex"] as const;
export type ChatProvider = (typeof CHAT_PROVIDERS)[number];
export const CHAT_ROLES = ["system", "user", "assistant", "tool"] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];
export const CHAT_CHANNELS = ["hook", "export", "mcp"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];
export interface ChatMessage {
  id?: string;
  role: ChatRole;
  text: string;
  createdAt: string;
}
export interface ChatConversation {
  provider: ChatProvider;
  conversationId: string;
  title: string;
  messages: ChatMessage[];
  /** Owner-chosen label; source-derived IDs must be scoped with chatConversationId before save. */
  account?: string;
  /** Required on save; absent when reading legacy metadata. */
  channel?: ChatChannel;
  /** First writer creation time, returned on read; ignored on save. */
  generatedAtTime?: string;
}
export interface ChatSummary {
  url: string;
  provider: ChatProvider;
  conversationId: string;
  title: string;
  updatedAt?: string;
  account?: string;
  channel?: ChatChannel;
  generatedAtTime?: string;
}
export interface ChatListOptions {
  provider?: ChatProvider;
  account?: string;
  since?: string;
  /** Exclusive conversation URL from the previous page. */
  cursor?: string;
  limit?: number;
}
/** Why {@link ChatWriter.migrateRedaction} counted a resource (sst-y39x F12, sst-3aca). */
export type ChatRedactionIssue =
  /** A listing or read failed (not a 404). */
  | "unreadable"
  /** Stored data failed validation (identifier, title, provenance, message shape). */
  | "invalid"
  /** The port returned no ETag, so no conditional write was possible. */
  | "missing-etag"
  /** A write or delete failed with something other than a 412. */
  | "request-failed"
  /** A redacted copy left by a replay or a concurrent run does not match. */
  | "copy-mismatch"
  /** A timestamp tie exceeds the ordering budget or has lost context during reset. */
  | "unverified"
  /** A recovery plan could not be verified, started, resumed or completed. */
  | "unconverged"
  /** Effective access is not proven owner-only (counted in `notOwnerOnly`, not `failed`). */
  | "not-owner-only"
  /** The repair's text for this field differs from stored-order redaction because it shares
   * a timestamp with neighbours; usually extra redaction, but not always (counted in
   * `tieRedacted`, not `failed`; sst-0ruv N3). */
  | "tie-redacted";
export interface ChatRedactionOptions {
  /** Count what would change without writing or deleting anything. */
  dryRun?: boolean;
  /**
   * Called once for each count added to `failed` (and for each resource not proven
   * owner-only, and each field counted in `tieRedacted`) with the resource's URL and the cause, so the owner can find it. The URL
   * holds only the provider and IDs; never forward it beyond the owner.
   */
  onIssue?: (issue: { url: string; issue: ChatRedactionIssue }) => void;
  /** Called before each conversation is checked, with its 1-based position and the number
   * found, so a long run shows progress (sst-0ruv N4). Content-free. */
  onProgress?: (progress: { conversation: number; of: number }) => void;
}
/** Counts from {@link ChatWriter.migrateRedaction}; with `dryRun`, what would change. */
export interface ChatRedactionReport {
  dryRun: boolean;
  /** Conversation containers found in the archive, including those that then failed. */
  conversations: number;
  /** Conversation metadata rewritten in place for its title or account label. */
  titles: number;
  /** Messages with a source ID, rewritten in place under the same ID. */
  messagesRewritten: number;
  /** Messages whose ID came from their unredacted text. Each was replaced by the redacted
   * message under its new ID (or by the copy a replay already wrote), then deleted. */
  messagesReplaced: number;
  /** Resources that changed after they were read and were left alone. Run again. */
  conflicts: number;
  /** Conversations or messages that could not be checked or fixed (unreadable, malformed,
   * no ETag, or a failed request). The run carries on past them; fix and run again. */
  failed: number;
  /** Conversations with timestamp ties requiring owner review. This includes
   * oversized runs and any tie in a fresh repair after an explicit reset.
   * Also counted in `failed` because cross-message secrets may remain. */
  unverified: number;
  /** Messages moved onto a redacted copy that another message of the same conversation
   * produced in this run: two legacy messages that differed only in a secret are now one.
   * Also counted in `messagesReplaced`. Present only when above 0 (sst-y39x F8). */
  messagesMerged?: number;
  /** Conversations in which the conversation container or a resource the repair rewrote or
   * kept is not proven owner-only (shared, or unprovable). Earlier readers may have seen the
   * unredacted text; the repair does not change access. Present only when the port can
   * verify access and the count is above 0 (sst-3aca). */
  notOwnerOnly?: number;
  /** Fields whose planned text differs from stored-order redaction (redacting the
   * conversation in its stored order). Mostly this is the deliberate over-redaction of
   * messages sharing a timestamp, which are redacted as if stored in any order (a tied
   * message with an unterminated PEM BEGIN covers every other tied message and every later
   * one; see the README). Review them, with `onIssue`,
   * before a real run: redaction cannot be undone. A difference is not always extra
   * redaction (an already-redacted tied sibling can be treated differently), so read the
   * count as "fields to review". Reporting only; it never affects writes. Also reported on a
   * dry run. Present only when above 0 (sst-0ruv N3). */
  tieRedacted?: number;
}

export function chatPortStatus(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
  )
    return error.status;
  return undefined;
}

function identifier(value: string): string {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(value)) {
    throw new TypeError("Chat IDs must contain 1–200 letters, digits, underscores or hyphens");
  }
  return value;
}
function providerId(value: ChatProvider): ChatProvider {
  if (!CHAT_PROVIDERS.includes(value)) throw new TypeError("Unsupported chat provider");
  return value;
}
function timestamp(value: string): string {
  // Require an explicit zone so persistence does not depend on the host timezone.
  if (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))
    throw new TypeError("Invalid chat timestamp");
  return new Date(value).toISOString();
}
async function messageId(message: ChatMessage): Promise<string> {
  if (message.id !== undefined) return identifier(message.id);
  return derivedMessageId(message.role, message.text, message.createdAt);
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Build the owner-only WAC dataset shared by ChatWriter and validating ports.
 * Containers inherit Read, Write and Control through acl:default; files use only acl:accessTo.
 * The caller must discover and validate the ACL association and enforce conditional persistence. */
export function ownerOnlyChatAcl(acl: string, target: string, owner: string): Store {
  const store = new Store();
  const auth = new Authorization(`${acl}#owner`, store, DataFactory);
  auth.type.add("http://www.w3.org/ns/auth/acl#Authorization");
  auth.accessTo = target;
  if (target.endsWith("/")) auth.default = target;
  auth.agent.add(owner);
  auth.canRead = true;
  auth.canWrite = true;
  auth.canReadWriteAcl = true;
  return store;
}

export type ChatRepairPendingReason = "repair-required" | "reset-required";

/** Durable owner-only audit entry. No raw WebID, validator, URL or chat text. */
export interface ChatRepairReset {
  readonly action: "reset";
  readonly at: string;
  readonly ownerHash: string;
  readonly previousHash: string;
  readonly sourceHash: string;
}

/** Only the owner's inspection API exposes the pending record's strong ETag. */
export type ChatRepairStatus =
  | { state: "idle"; audit: readonly ChatRepairReset[] }
  | { state: ChatRepairPendingReason; etag: string; audit: readonly ChatRepairReset[] };

/** The conversation has unfinished archive edits. Saving can be retried after repair. */
export class ChatRepairPendingError extends Error {
  readonly code = "CHAT_REPAIR_PENDING";
  constructor(readonly reason: ChatRepairPendingReason = "repair-required") {
    super(
      reason === "reset-required"
        ? "Chat repair is stale. The owner can review it with inspectRedactionRecovery() and use resetRedactionRecovery() before running migrateRedaction()."
        : "Chat repair pending. Run migrateRedaction() before retrying save().",
    );
    this.name = "ChatRepairPendingError";
  }
}

/** Owner-only, create-only AS2 chat persistence, reusable by capture/import callers. */
export class ChatWriter {
  private readonly base: string;
  private readonly owner: string;
  constructor(private readonly pod: ChatPodPort) {
    const root = new URL(pod.root);
    if (
      !safeHttpIri(pod.root) ||
      root.username ||
      root.password ||
      root.search ||
      root.hash ||
      !root.pathname.endsWith("/")
    )
      throw new TypeError("Invalid chat pod root");
    const owner = safeHttpIri(pod.webId);
    if (!owner) throw new TypeError("Chat storage requires an owner WebID");
    this.owner = owner;
    this.base = `${root.href}private/chats/`;
  }
  private conversationUrl(provider: ChatProvider, id: string): string {
    return `${this.base}${providerId(provider)}/${identifier(id)}/`;
  }
  private async create(url: string, turtle: string): Promise<boolean> {
    try {
      await this.pod.write(url, encoder.encode(turtle), "text/turtle", { ifNoneMatch: "*" });
      return true;
    } catch (error) {
      if (chatPortStatus(error) === 412) return false;
      throw error;
    }
  }
  private async creationAcl(url: string, discovered?: { acl: string | undefined }) {
    const acl = discovered ? discovered.acl : await this.pod.discoverAcl(url);
    if (acl === undefined && this.pod.verifiesAclFreeWrites === true) return;
    if (!acl) throw new Error("Chat protection unavailable");
    // Existing documents must be recognizable WAC, never ACP or another model.
    try {
      const existing = await this.dataset(acl);
      validateWacAcl(existing, url);
    } catch (error) {
      if (chatPortStatus(error) !== 404) throw error;
    }
    return acl;
  }
  private async createProtected(
    url: string,
    turtle: string,
    discovered?: { acl: string | undefined },
  ): Promise<boolean> {
    const acl = await this.creationAcl(url, discovered);
    if (acl !== undefined) {
      const store = ownerOnlyChatAcl(acl, url, this.owner);
      // A WAC failure must never fall back to inherited permissions.
      await this.pod.write(acl, encoder.encode(await storeToTurtle(store)), "text/turtle", {});
    }
    const created = await this.create(url, turtle);
    // The port rechecks an ACL-free creation at PUT time, while it still
    // holds the receipt. Replays need a fresh check of the existing resource.
    if ((acl !== undefined || !created) && (await this.pod.discoverAcl(url)) !== acl)
      throw new Error("Chat ACL association changed after resource creation");
    return created;
  }
  private async messageDocument(url: string, message: ChatMessage & { id: string }) {
    const resource = `${url}m-${message.id}.ttl`;
    const subject = `${resource}#it`;
    const store = buildAs2Message(subject, {
      id: subject,
      content: message.text,
      mediaType: "text/plain",
      published: message.createdAt,
      room: url,
      ...(message.role === "user" ? { author: this.owner } : {}),
    });
    const doc = new As2MessageDoc(subject, store, DataFactory);
    doc.identifier = message.id;
    doc.role = message.role;
    return { resource, turtle: await storeToTurtle(store) };
  }
  async save(
    conversation: ChatConversation,
  ): Promise<{ url: string; saved: number; skipped: number }> {
    const url = this.conversationUrl(conversation.provider, conversation.conversationId);
    const account = normalizeChatAccount(conversation.account);
    if (!CHAT_CHANNELS.includes(conversation.channel as ChatChannel))
      throw new TypeError("Unsupported chat capture channel");
    // Validate and serialize everything before the first write.
    conversation = redactConversation(conversation);
    const messages = await Promise.all(
      conversation.messages.map(async (message) => {
        if (!CHAT_ROLES.includes(message.role)) throw new TypeError("Unsupported chat role");
        // Redact before deriving the ID, so no stored value or name depends on a secret.
        const normalized = {
          ...message,
          createdAt: timestamp(message.createdAt),
        };
        const id = await messageId(normalized);
        return this.messageDocument(url, { ...normalized, id });
      }),
    );
    const metadata = buildConversation(`${url}_conversation.ttl#it`, {
      identifier: conversation.conversationId,
      title: conversation.title,
    });
    // Provenance (sst-5ax.31) stays a typed view over the same metadata document.
    const provenance = new ConversationProvenanceDoc(
      `${url}_conversation.ttl#it`,
      metadata,
      DataFactory,
    );
    provenance.generatedAt = new Date();
    const captureId = `${url}_conversation.ttl#capture`;
    provenance.generatedBy = captureId;
    const capture = new ConversationProvenanceDoc(captureId, metadata, DataFactory);
    capture.types.add(PROV_ACTIVITY);
    capture.channel = conversation.channel;
    if (account !== undefined) {
      const accountId = `${url}_conversation.ttl#account`;
      provenance.attributedTo = accountId;
      const agent = new ConversationProvenanceDoc(accountId, metadata, DataFactory);
      agent.types.add(PROV_AGENT);
      agent.accountName = redactChatAccount(account);
    }
    const roomTurtle = await storeToTurtle(metadata);
    // Preserve base ACL discovery errors before reading chat data. A concurrent
    // save may still pass this check before the repair starts, so retries also
    // have to handle appended messages.
    const baseAcl = await this.pod.discoverAcl(this.base);
    const recovery = await this.readRecovery(`${url}_redaction.ttl`, false).catch(() => {
      // Repair diagnostics include the resource URL for the owner's callback.
      // Keep that and any underlying port error out of capture diagnostics.
      throw new Error("Cannot save because the chat repair status could not be verified.");
    });
    if (recovery && recovery.value !== IDLE) {
      // Only inspect the transcript on a blocked save. A read failure is no
      // evidence that the owner should give up the original recovery context.
      const reason = await this.pendingRepair(url, conversation.conversationId, recovery).then(
        ({ state }) => state,
        () => "repair-required" as const,
      );
      throw new ChatRepairPendingError(reason);
    }
    for (const container of [this.base, `${this.base}${conversation.provider}/`, url]) {
      const containerStore = new Store();
      // Container infrastructure is not part of the canonical message model.
      SetFrom.subjectPredicate(
        new TermWrapper(container, containerStore, DataFactory),
        RDF_TYPE,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).add("http://www.w3.org/ns/ldp#BasicContainer");
      await this.createProtected(
        container,
        await storeToTurtle(containerStore),
        container === this.base ? { acl: baseAcl } : undefined,
      );
    }
    await this.createProtected(`${url}_conversation.ttl`, roomTurtle);
    let saved = 0;
    for (const message of messages)
      if (await this.createProtected(message.resource, message.turtle)) saved++;
    return { url, saved, skipped: messages.length - saved };
  }
  private async dataset(url: string) {
    return (await this.document(url)).dataset;
  }
  private async document(url: string) {
    return this.parseDocument(url, await this.pod.read(url));
  }
  /** Like `document`, but a response that is not valid chat RDF is an `invalid` issue. */
  private async repairDocument(url: string) {
    const result = await this.pod.read(url);
    try {
      return { ...(await this.parseDocument(url, result)), bodyHash: await digest(result.body) };
    } catch {
      throw new RedactionIssueError("invalid");
    }
  }
  private async parseDocument(url: string, result: Awaited<ReturnType<ChatPodPort["read"]>>) {
    // Our persisted format is Turtle. Reject JSON-LD before the shared parser
    // can follow an untrusted remote context outside the injected pod port.
    if (
      !["text/turtle", "application/n-triples", "application/n-quads", "application/trig"].includes(
        result.contentType.split(";")[0]?.trim().toLowerCase() ?? "",
      )
    ) {
      throw new Error("Unsupported chat RDF content type");
    }
    return {
      dataset: await parseRdf(decoder.decode(result.body), result.contentType, { baseIRI: url }),
      etag: result.etag,
    };
  }
  private async children(container: string) {
    try {
      return await this.pod.list(container);
    } catch (error) {
      if (chatPortStatus(error) === 404) return [];
      throw error;
    }
  }
  async get(
    provider: ChatProvider,
    conversationId: string,
  ): Promise<ChatConversation & { url: string }> {
    const url = this.conversationUrl(provider, conversationId);
    const metadataUrl = `${url}_conversation.ttl`;
    return this.readConversation(provider, conversationId, await this.dataset(metadataUrl));
  }
  private async readConversation(
    provider: ChatProvider,
    conversationId: string,
    dataset: DatasetCore,
  ) {
    const url = this.conversationUrl(provider, conversationId);
    const room = parseConversation(`${url}_conversation.ttl#it`, dataset);
    if (!room || room.identifier !== conversationId) {
      throw new Error("Invalid conversation metadata");
    }
    const title = room.title;
    const provenance = new ConversationProvenanceDoc(
      `${url}_conversation.ttl#it`,
      dataset,
      DataFactory,
    );
    const details: Pick<ChatConversation, "account" | "channel" | "generatedAtTime"> = {};
    if (provenance.generatedAt !== undefined)
      details.generatedAtTime = provenance.generatedAt.toISOString();
    if (provenance.attributedTo !== undefined) {
      if (provenance.attributedTo !== `${url}_conversation.ttl#account`)
        throw new Error("Invalid conversation account provenance");
      const account = new ConversationProvenanceDoc(provenance.attributedTo, dataset, DataFactory);
      const label = normalizeChatAccount(account.accountName);
      if (!account.types.has(PROV_AGENT) || label === undefined)
        throw new Error("Invalid conversation account provenance");
      details.account = redactChatAccount(label);
    }
    if (provenance.generatedBy !== undefined) {
      if (provenance.generatedBy !== `${url}_conversation.ttl#capture`)
        throw new Error("Invalid conversation capture provenance");
      const capture = new ConversationProvenanceDoc(provenance.generatedBy, dataset, DataFactory);
      if (
        !capture.types.has(PROV_ACTIVITY) ||
        !CHAT_CHANNELS.includes(capture.channel as ChatChannel)
      )
        throw new Error("Invalid conversation capture provenance");
      details.channel = capture.channel as ChatChannel;
    }
    const messages: (ChatMessage & { id: string })[] = [];
    const resources = await this.children(url);
    for (const child of resources) {
      if (!isMessageChild(url, child)) continue;
      messages.push(storedMessage(url, child.url, await this.dataset(child.url)));
    }
    messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    return { url, provider, conversationId, title, messages, ...details };
  }
  private async conversationCandidates(providers: readonly ChatProvider[], cursor?: string) {
    const candidates: { provider: ChatProvider; id: string; url: string }[] = [];
    for (const provider of providers) {
      const parent = `${this.base}${provider}/`;
      for (const child of await this.children(parent)) {
        if (!child.isContainer || !child.url.startsWith(parent)) continue;
        const segment = child.url.slice(parent.length);
        if (!/^[a-zA-Z0-9_-]{1,200}\/$/.test(segment)) continue;
        if (cursor !== undefined && child.url <= cursor) continue;
        candidates.push({ provider, id: segment.slice(0, -1), url: child.url });
      }
    }
    return candidates.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  }
  async list(
    options: ChatListOptions = {},
  ): Promise<{ conversations: ChatSummary[]; nextCursor?: string }> {
    const limit = options.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new TypeError("limit must be 1–100");
    const since = options.since === undefined ? undefined : timestamp(options.since);
    const label = normalizeChatAccount(options.account);
    const account = label === undefined ? undefined : redactChatAccount(label);
    const providers =
      options.provider === undefined ? CHAT_PROVIDERS : [providerId(options.provider)];
    const candidates = await this.conversationCandidates(providers, options.cursor);
    const conversations: ChatSummary[] = [];
    for (const candidate of candidates) {
      const metadataUrl = `${candidate.url}_conversation.ttl`;
      let metadata: Awaited<ReturnType<ChatWriter["dataset"]>>;
      try {
        metadata = await this.dataset(metadataUrl);
      } catch (error) {
        // A container may remain after an interrupted save. Only absent metadata
        // marks it incomplete; permissions, transport and missing messages still fail.
        if (chatPortStatus(error) === 404) continue;
        throw error;
      }
      const conversation = await this.readConversation(candidate.provider, candidate.id, metadata);
      const updatedAt = conversation.messages.at(-1)?.createdAt;
      if (account !== undefined && conversation.account !== account) continue;
      if (since !== undefined && (updatedAt === undefined || updatedAt <= since)) continue;
      if (conversations.length === limit)
        return {
          conversations,
          nextCursor: conversations.at(-1)?.url,
        };
      conversations.push({
        url: conversation.url,
        provider: conversation.provider,
        conversationId: conversation.conversationId,
        title: conversation.title,
        ...(conversation.account === undefined ? {} : { account: conversation.account }),
        ...(conversation.channel === undefined ? {} : { channel: conversation.channel }),
        ...(conversation.generatedAtTime === undefined
          ? {}
          : { generatedAtTime: conversation.generatedAtTime }),
        ...(updatedAt === undefined ? {} : { updatedAt }),
      });
    }
    return { conversations };
  }

  /** Inspect one conversation, including the validator needed for explicit
   * reset. Only expose this result to the authenticated owner. */
  async inspectRedactionRecovery(
    provider: ChatProvider,
    conversationId: string,
  ): Promise<ChatRepairStatus> {
    const url = this.conversationUrl(provider, conversationId);
    try {
      await this.requireOwnerOnly(url);
      const record = await this.readRecovery(`${url}_redaction.ttl`, false);
      if (!record || record.value === IDLE) return { state: "idle", audit: record?.audit ?? [] };
      const { state } = await this.pendingRepair(url, conversationId, record);
      return { state, etag: record.etag, audit: record.audit };
    } catch {
      throw new Error("Cannot verify owner-only chat recovery status.");
    }
  }

  /**
   * Explicitly abandon an unresolvable plan after owner review. The historical
   * context of edited fields may be lost. One conditional PUT preserves the
   * audit and starts a new repair. Run migrateRedaction() before saving again.
   */
  async resetRedactionRecovery(
    provider: ChatProvider,
    conversationId: string,
    options: { ifMatch: string },
  ): Promise<ChatRepairReset> {
    const url = this.conversationUrl(provider, conversationId);
    const ifMatch = options?.ifMatch;
    if (!strongEtag(ifMatch))
      throw new TypeError("Chat recovery reset requires a strong If-Match.");
    const resource = `${url}_redaction.ttl`;
    try {
      await this.requireOwnerOnly(url);
      const record = await this.readRecovery(resource, true);
      if (!record || record.value === IDLE || record.etag !== ifMatch)
        throw new RedactionIssueError("unconverged");
      const { state, loaded } = await this.pendingRepair(url, conversationId, record);
      if (state !== "reset-required") throw new RedactionIssueError("unconverged");
      const { fields, scope, stored, metadata } = loaded;
      if (metadata.document) await this.requireOwnerOnly(metadata.metadataUrl);
      for (const entry of stored) await this.requireOwnerOnly(entry.resource);

      // Validate a fresh projection and every conditional write before giving
      // up the previous plan. No message, metadata or ACL changes on reset.
      const entry: ChatRepairReset = {
        action: "reset",
        at: new Date().toISOString(),
        ownerHash: await digest(this.owner),
        previousHash: await digest(JSON.stringify([ifMatch, record.value, record.audit])),
        sourceHash: await resultHash(scope, fields),
      };
      const audit = [...record.audit, entry];
      const plan = await planReset(url, scope, fields, metadata.captureWritten, audit);
      const metadataBody = await this.prepareMetadata(metadata, plan.targets[0]?.text ?? "");
      if (metadataBody !== undefined && !strongEtag(metadata.document?.etag)) throw missingEtag();
      if (plan.changes.some((i) => !strongEtag(fields[i]?.etag))) throw missingEtag();
      if (stored.some((entry, i) => invalidLiterals(entry, plan.targets[i + 1]?.text)))
        throw new RedactionIssueError("invalid");
      await this.prepareMessages(url, stored, plan.changes, plan.targets);
      // Preparation may take time. Recheck access and the requested version
      // immediately before CAS. Never retry a conflict on a different version.
      await this.requireOwnerOnly(url);
      const current = await this.readRecovery(resource, true);
      if (
        current?.etag !== ifMatch ||
        current.value !== record.value ||
        JSON.stringify(current.audit) !== JSON.stringify(record.audit)
      )
        throw new RedactionIssueError("unconverged");
      await this.beginRecovery(resource, plan.value, current, false, audit);
      return entry;
    } catch {
      // A lost acknowledgement may mean the reset already landed.
      throw new Error("Chat recovery reset refused or unconfirmed. Inspect recovery again.");
    }
  }

  private async requireOwnerOnly(url: string) {
    if (this.pod.webId !== this.owner || (await this.pod.verifyOwnerOnly?.(url)) !== true)
      throw new RedactionIssueError("not-owner-only");
  }

  /** Only a deterministic failure of a recognized pending program, after a
   * complete read, can justify a reset. Never infer staleness from port errors. */
  private async pendingRepair(url: string, id: string, record: RecoveryDocument) {
    const loaded = await this.loadConversation(
      { url, id },
      () => {
        throw new RedactionIssueError("unreadable");
      },
      true,
    );
    if (!loaded) throw new RedactionIssueError("unreadable");
    const { scope, fields, metadata } = loaded;
    try {
      const plan = await planRepair(url, scope, fields, metadata.captureWritten, record.value);
      if ("expected" in plan && plan.value !== record.value)
        await recoveryTurtle(`${url}_redaction.ttl`, plan.value, record.audit);
      return { state: "repair-required" as const, loaded };
    } catch (error) {
      if (
        !(error instanceof RedactionIssueError) ||
        (error.issue !== "unconverged" && error.issue !== "copy-mismatch")
      )
        throw error;
      return { state: "reset-required" as const, loaded };
    }
  }

  /**
   * Owner-run repair for chats stored before every save path redacted (sst-5ax.39).
   * Redacts each conversation as a whole, like {@link ChatWriter.save}: the title and all
   * messages go through the same redaction together, so secrets spanning fields are caught.
   * It equals `save` only when stored order equals submit order. Messages sharing a
   * timestamp are stored in an arbitrary order, so each run of them is redacted as if in any
   * order (more than `save` would redact, never less); a replayed `save` can then derive
   * different IDs and duplicate a repaired message. Both dry and live runs preflight
   * the final state. A bounded check proves short write sequences directly. Other repairs
   * first persist a conditional owner-only recovery record (see README). The next run
   * resumes its outstanding changes or refuses a stale or unverifiable record.
   * A message named by a hash of its unredacted text
   * moves to the ID a redacted save derives: the redacted copy is created owner-only (or a
   * replay's matching copy is kept), then the legacy message is deleted. Other messages are
   * rewritten in place under their ID. Metadata that cannot be read or validated counts as
   * `failed` but never stops the conversation's messages being repaired. One failing
   * conversation or message is counted and the run carries on. Re-running is safe.
   */
  async migrateRedaction(options: ChatRedactionOptions = {}): Promise<ChatRedactionReport> {
    const dryRun = options.dryRun === true;
    if (!dryRun && typeof this.pod.delete !== "function")
      throw new TypeError("Chat redaction migration needs a pod port that can delete");
    const report: ChatRedactionReport = {
      dryRun,
      conversations: 0,
      titles: 0,
      messagesRewritten: 0,
      messagesReplaced: 0,
      conflicts: 0,
      failed: 0,
      unverified: 0,
    };
    const count = (fixed: boolean, key: "titles" | "messagesRewritten" | "messagesReplaced") => {
      if (fixed) report[key]++;
      else report.conflicts++;
    };
    // Content-free: the report never carries URLs, IDs or remote errors. Only the owner's
    // own callback learns where each failure is.
    const failed = (url: string, issue: ChatRedactionIssue) => {
      report.failed++;
      options.onIssue?.({ url, issue });
    };
    const candidates = await this.conversationCandidates(CHAT_PROVIDERS);
    for (const candidate of candidates) {
      report.conversations++;
      options.onProgress?.({ conversation: report.conversations, of: candidates.length });
      const loaded = await this.loadConversation(candidate, failed);
      if (loaded === undefined) continue;
      const { stored, metadata, listed, fields, scope } = loaded;
      const recoveryUrl = `${candidate.url}_redaction.ttl`;
      let plan: Awaited<ReturnType<typeof planRepair>>;
      let metadataBody: string | undefined;
      let recovery: RecoveryDocument | undefined;
      try {
        recovery = await this.readRecovery(recoveryUrl, loaded.hasRecovery);
        plan = await planRepair(
          candidate.url,
          scope,
          fields,
          metadata.captureWritten,
          recovery?.value,
        );
        metadataBody = await this.prepareMetadata(metadata, plan.targets[0]?.text ?? "");
      } catch (error) {
        if (error instanceof RedactionIssueError)
          failed(error.resource ?? candidate.url, error.issue);
        else failed(candidate.url, "unconverged");
        continue;
      }
      // Redaction only sees content. Never rewrite, drop or silently keep a secret
      // in a different literal (e.g. a task title or a later writer's summary).
      let refused = false;
      for (const [i, entry] of stored.entries()) {
        if (invalidLiterals(entry, plan.targets[i + 1]?.text)) {
          failed(entry.resource, "invalid");
          refused = true;
        }
      }
      if (refused) continue;
      // AUTHORED-BY Claude Opus 5.5
      // Surface fields where the any-ordering treatment of ties differs from stored-order
      // redaction (sst-0ruv N3), before any write and on a dry run.
      // A resumed plan's stored text is already partly redacted, so only a fresh plan counts.
      if (
        (recovery === undefined || recovery.value === IDLE) &&
        fields.some((f, i) => i > 1 && f.createdAt === fields[i - 1]?.createdAt)
      ) {
        const ordered = redactSecretFields(fields.map((f) => f.text));
        for (const i of plan.changes) {
          if (plan.targets[i]?.text === ordered[i]) continue;
          report.tieRedacted = (report.tieRedacted ?? 0) + 1;
          options.onIssue?.({
            url: stored[i - 1]?.resource ?? metadata.metadataUrl,
            issue: "tie-redacted",
          });
        }
      }
      if (plan.unverified) {
        report.unverified++;
        failed(candidate.url, "unverified");
      }
      const steps = plan.changes;
      if (metadataBody !== undefined && !steps.includes(0)) steps.push(0);
      const missing = steps.find((i) => !strongEtag(fields[i]?.etag));
      if (missing !== undefined) {
        failed(stored[missing - 1]?.resource ?? metadata.metadataUrl, "missing-etag");
        report.conflicts += steps.length - 1;
        continue;
      }
      // No archive mutation, including copy ACLs, until the entire plan is
      // recoverable. Validate the same plan, ACL and byte bounds on a dry run.
      try {
        await this.prepareMessages(candidate.url, stored, steps, plan.targets);
        if ("expected" in plan)
          recovery = await this.beginRecovery(recoveryUrl, plan.value, recovery, dryRun);
      } catch (error) {
        failed(
          error instanceof RedactionIssueError ? (error.resource ?? recoveryUrl) : recoveryUrl,
          issueOf(error),
        );
        continue;
      }
      // Owner-only audit (sst-3aca): the container and every resource rewritten or kept.
      let exposed = false;
      const audit = async (url: string) => {
        const verify = this.pod.verifyOwnerOnly;
        if (verify === undefined) return;
        let owned = false;
        try {
          owned = (await verify.call(this.pod, url)) === true;
        } catch {
          // Unprovable counts as not owner-only.
        }
        if (owned) return;
        exposed = true;
        options.onIssue?.({ url, issue: "not-owner-only" });
      };
      if (steps.length) await audit(candidate.url);
      const claimed = new Set<string>();
      let completed = true;
      for (const [position, index] of steps.entries()) {
        let fixed = true;
        const entry = stored[index - 1];
        try {
          if (entry === undefined) {
            await audit(metadata.metadataUrl);
            fixed =
              dryRun ||
              (await this.replace(
                metadata.metadataUrl,
                metadataBody as string,
                metadata.document?.etag,
              ));
            count(fixed, "titles");
          } else {
            await this.migrateMessage(
              candidate.url,
              entry,
              plan.targets[index] as RepairField,
              { listed, claimed, dryRun, audit },
              (ok, key) => {
                count(ok, key);
                fixed = ok;
              },
              () => {
                report.messagesMerged = (report.messagesMerged ?? 0) + 1;
              },
            );
          }
          if (!fixed && "expected" in plan) failed(candidate.url, "unconverged");
        } catch (error) {
          failed(entry?.resource ?? metadata.metadataUrl, issueOf(error));
          fixed = false;
        }
        if (fixed) continue;
        completed = false;
        report.conflicts += steps.length - position - 1;
        break;
      }
      if (exposed) report.notOwnerOnly = (report.notOwnerOnly ?? 0) + 1;
      if ("expected" in plan && !dryRun && completed) {
        // Exact state, including moves/merges. A second failure to read metadata
        // already unavailable on the initial load is not another issue (D4).
        const again = await this.loadConversation(candidate, () => {});
        try {
          if (
            !again ||
            !recovery ||
            (await resultHash(again.scope, again.fields)) !== plan.expected ||
            (await this.prepareMetadata(again.metadata, again.metadata.title ?? "")) !==
              undefined ||
            again.stored.some((entry) =>
              entry.extraLiterals.some((text) => redactSecrets(text) !== text),
            ) ||
            !(await this.replace(
              recoveryUrl,
              await recoveryTurtle(recoveryUrl, IDLE, recovery.audit),
              recovery.etag,
            ))
          )
            failed(candidate.url, "unconverged");
        } catch {
          failed(candidate.url, "unconverged");
        }
      }
    }
    return report;
  }
  /** The recovery record authorizes edits. Only accept our exact dedicated ACL.
   * Never repair an unexpected ACL or overwrite an unknown file at this path. */
  private async recoveryAcl(url: string, creating: boolean) {
    const acl = await this.pod.discoverAcl(url);
    if (acl === undefined) throw new RedactionIssueError("unconverged");
    const expected = ownerOnlyChatAcl(acl, url, this.owner);
    let current: DatasetCore;
    try {
      current = await this.dataset(acl);
    } catch (error) {
      if (creating && chatPortStatus(error) === 404) return { acl, expected };
      throw new RedactionIssueError("unconverged");
    }
    if (current.size !== expected.size || ![...expected].every((q) => current.has(q)))
      throw new RedactionIssueError("unconverged");
    return { acl, expected: undefined };
  }

  private async readRecovery(url: string, listed: boolean): Promise<RecoveryDocument | undefined> {
    let raw: Awaited<ReturnType<ChatPodPort["read"]>>;
    try {
      raw = await this.pod.read(url);
    } catch (error) {
      if (!listed && chatPortStatus(error) === 404) return;
      throw new RedactionIssueError("unreadable", url);
    }
    if (!strongEtag(raw.etag)) throw new RedactionIssueError("missing-etag", url);
    if (raw.body.length > MAX_RECOVERY_BYTES) throw new RedactionIssueError("unconverged", url);
    try {
      // Keep a live access check on every save, including for an unchanged
      // IDLE validator. The ACL and effective permissions can change separately.
      const [{ dataset }, , owned] = await Promise.all([
        this.parseDocument(url, raw),
        this.recoveryAcl(url, false),
        this.pod.verifyOwnerOnly ? this.pod.verifyOwnerOnly(url) : true,
      ]);
      if (owned !== true) throw new RedactionIssueError("unconverged");
      return { ...readRecoveryRecord(url, dataset), etag: raw.etag };
    } catch {
      throw new RedactionIssueError("unconverged", url);
    }
  }

  private async beginRecovery(
    url: string,
    value: string,
    current: RecoveryDocument | undefined,
    dryRun: boolean,
    audit: readonly ChatRepairReset[] = current?.audit ?? [],
  ): Promise<RecoveryDocument | undefined> {
    if (current?.value === value && current.audit === audit) return current;
    const body = await recoveryTurtle(url, value, audit);
    if (current) {
      if (dryRun) return;
      if (!(await this.replace(url, body, current.etag)))
        throw new RedactionIssueError("unconverged");
    } else {
      const { acl, expected } = await this.recoveryAcl(url, true);
      if (dryRun) return;
      // Never retry a failed conditional create as an unconditional write.
      // An interrupted ACL-only creation is reusable after verification.
      if (expected)
        await this.pod.write(
          acl,
          encoder.encode(await storeToTurtle(expected)),
          "text/turtle",
          this.pod.supportsConditionalAclCreate ? { ifNoneMatch: "*" } : {},
        );
      const bound = await this.recoveryAcl(url, true);
      if (
        bound.acl !== acl ||
        bound.expected ||
        !(await this.create(url, body)) ||
        (await this.pod.discoverAcl(url)) !== acl
      )
        throw new RedactionIssueError("unconverged");
    }
    const saved = await this.readRecovery(url, true);
    if (saved?.value !== value || JSON.stringify(saved.audit) !== JSON.stringify(audit))
      throw new RedactionIssueError("unconverged");
    return saved;
  }
  /** Read a conversation for repair. Undefined
   * (counted by `failed`) when its messages cannot be listed, or when one of them cannot be
   * read: the redaction would then lack that message's context (a PEM END, a token's other
   * half), so nothing in the conversation is written until it can be read (sst-0ruv N9). */
  private async loadConversation(
    candidate: { id: string; url: string },
    failed: (url: string, issue: ChatRedactionIssue) => void,
    strict = false,
  ) {
    let children: { url: string; isContainer: boolean }[];
    try {
      children = strict ? await this.pod.list(candidate.url) : await this.children(candidate.url);
    } catch {
      failed(candidate.url, "unreadable");
      return undefined;
    }
    const hasRecovery = children.some((child) => child.url === `${candidate.url}_redaction.ttl`);
    const listedMetadata =
      strict && children.some((child) => child.url === `${candidate.url}_conversation.ttl`);
    children = children.filter((child) => isMessageChild(candidate.url, child));
    const stored: StoredMessage[] = [];
    let incomplete = false;
    for (const child of children) {
      try {
        stored.push(await this.readStoredMessage(candidate.url, child.url));
      } catch (error) {
        // Deleted since listing, for example by a concurrent migration.
        if (!strict && chatPortStatus(error) === 404) continue;
        failed(child.url, readIssue(error));
        incomplete = true;
      }
    }
    // Compare instants, not stored strings: `...00Z` and `...00.000Z` are one tie (N8).
    stored.sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.message.id.localeCompare(b.message.id),
    );
    let metadataIssue: ChatRedactionIssue | undefined;
    const metadata = await this.readMigrationMetadata(candidate, (url, issue) => {
      metadataIssue = issue;
      failed(url, issue);
    });
    if (listedMetadata && !metadata.document) throw new RedactionIssueError("unreadable");
    if (incomplete) return undefined;
    const fields: RepairField[] = [
      {
        id: "",
        role: "",
        createdAt: "",
        text: metadata.title ?? "",
        etag: metadata.document?.etag,
        bodyHash: metadata.document?.bodyHash,
      },
      ...stored.map(({ message, createdAt, etag, bodyHash }) => ({
        ...message,
        createdAt,
        etag,
        bodyHash,
      })),
    ];
    const scope = JSON.stringify([
      candidate.url,
      this.owner,
      metadata.captureWritten,
      metadata.title !== undefined,
      metadataIssue,
    ]);
    const listed = new Set(stored.map((entry) => entry.resource));
    return { stored, metadata, listed, fields, scope, hasRecovery };
  }
  private async readStoredMessage(url: string, resource: string): Promise<StoredMessage> {
    const stored = await this.repairDocument(resource);
    try {
      const message = storedMessage(url, resource, stored.dataset);
      // save() hashes the canonical timestamp; an unparseable one cannot be given a replay ID.
      return {
        resource,
        etag: stored.etag,
        bodyHash: stored.bodyHash,
        dataset: stored.dataset,
        message,
        createdAt: timestamp(message.createdAt),
        extraLiterals: extraLiterals(`${resource}#it`, stored.dataset),
      };
    } catch {
      throw new RedactionIssueError("invalid");
    }
  }
  /** Read a conversation's metadata for repair. Missing, unreadable or invalid metadata
   * leaves `document` unset (the latter two count as failed) so its messages are still
   * repaired. `captureWritten` is true when capture wrote the conversation. */
  private async readMigrationMetadata(
    candidate: { id: string; url: string },
    failed: (url: string, issue: ChatRedactionIssue) => void,
  ): Promise<MigrationMetadata> {
    const metadataUrl = `${candidate.url}_conversation.ttl`;
    const fallback = { captureWritten: isHashName(candidate.id), metadataUrl };
    let document: Awaited<ReturnType<ChatWriter["repairDocument"]>>;
    try {
      document = await this.repairDocument(metadataUrl);
    } catch (error) {
      // An interrupted save leaves messages without metadata; still repair the messages.
      if (chatPortStatus(error) !== 404) failed(metadataUrl, readIssue(error));
      return fallback;
    }
    let title: string;
    let channel: string | undefined;
    try {
      title = roomTitle(`${metadataUrl}#it`, document.dataset, candidate.id);
      const provenance = new ConversationProvenanceDoc(
        `${metadataUrl}#it`,
        document.dataset,
        DataFactory,
      );
      channel =
        provenance.generatedBy === `${metadataUrl}#capture`
          ? new ConversationProvenanceDoc(provenance.generatedBy, document.dataset, DataFactory)
              .channel
          : undefined;
    } catch {
      // Invalid title, identifier or provenance: the metadata is left as it is.
      failed(metadataUrl, "invalid");
      return fallback;
    }
    // Capture always passes source IDs (hash-shaped digests) and redacted before saving;
    // legacy capture metadata has no channel but a hash-shaped conversation ID.
    return {
      document,
      metadataUrl,
      title,
      captureWritten:
        channel === "hook" ||
        channel === "export" ||
        (channel === undefined && isHashName(candidate.id)),
    };
  }
  /** Prepare the conditional title/account rewrite before any writes. */
  private async prepareMetadata(metadata: MigrationMetadata, redactedTitle: string) {
    const { document, metadataUrl, title } = metadata;
    if (document === undefined || title === undefined) return;
    const room = new entities.Conversation.Wrapper(
      `${metadataUrl}#it`,
      document.dataset,
      DataFactory,
    );
    const provenance = new ConversationProvenanceDoc(
      `${metadataUrl}#it`,
      document.dataset,
      DataFactory,
    );
    let changed = false;
    if (redactedTitle !== title) {
      room.title = redactedTitle;
      changed = true;
    }
    if (provenance.attributedTo === `${metadataUrl}#account`) {
      const agent = new ConversationProvenanceDoc(
        provenance.attributedTo,
        document.dataset,
        DataFactory,
      );
      const label = agent.accountName;
      let replacement: string | undefined;
      try {
        const normalized = label === undefined ? undefined : normalizeChatAccount(label);
        if (normalized !== undefined) replacement = redactChatAccount(normalized);
      } catch {
        replacement = "[REDACTED]";
      }
      if (replacement !== undefined && replacement !== label) {
        agent.accountName = replacement;
        changed = true;
      }
    }
    if (changed) return storeToTurtle(repairGraph(document.dataset, metadataUrl));
  }
  /** Move the original graph, including reply links and author, to the new subject.
   * A replay/merge may replace it only if all its triples will survive. Prepare the
   * datasets in memory and preflight new copy ACLs in both modes, before any PUT. */
  private async prepareMessages(
    url: string,
    stored: StoredMessage[],
    steps: number[],
    targets: RepairField[],
  ) {
    const copies = new Map(stored.map((entry) => [entry.message.id, entry.dataset]));
    for (const index of steps) {
      const entry = stored[index - 1];
      if (!entry) continue;
      const target = targets[index] as RepairField;
      const replay = `${url}m-${target.id}.ttl`;
      const { resource } = entry;
      entry.dataset = repairGraph(entry.dataset, resource, replay);
      const doc = new As2MessageDoc(`${replay}#it`, entry.dataset, DataFactory);
      doc.content = target.text;
      if (entry.message.id === target.id) continue;
      doc.identifier = target.id;
      const existing = copies.get(target.id);
      if (existing) {
        const copy = repairGraph(existing, replay);
        if (![...entry.dataset].every((q) => copy.has(q)))
          throw new RedactionIssueError("copy-mismatch", resource);
      } else {
        try {
          await this.creationAcl(replay);
        } catch {
          throw new RedactionIssueError("request-failed", resource);
        }
        copies.set(target.id, entry.dataset);
      }
    }
  }
  private async migrateMessage(
    url: string,
    entry: StoredMessage,
    target: RepairField,
    context: {
      listed: Set<string>;
      claimed: Set<string>;
      dryRun: boolean;
      audit: (url: string) => Promise<void>;
    },
    count: (fixed: boolean, key: "messagesRewritten" | "messagesReplaced") => void,
    merged: () => void,
  ): Promise<void> {
    const { listed, claimed, dryRun, audit } = context;
    const { message, resource, etag } = entry;
    const { text, id: replayId } = target;
    if (etag === undefined) throw missingEtag();
    const redacted = { role: message.role, text, createdAt: entry.createdAt };
    if (message.id === replayId) {
      await audit(resource);
      if (!dryRun) {
        count(
          await this.replace(resource, await storeToTurtle(entry.dataset), etag),
          "messagesRewritten",
        );
      } else count(true, "messagesRewritten");
      return;
    }
    const replay = `${url}m-${replayId}.ttl`;
    if (claimed.has(replay)) {
      // Another message of this conversation already moved onto this copy: the two differed
      // only in what redaction removed, and are now one message.
      if (!dryRun) await this.requireCopy(url, replay, redacted, entry.dataset);
      merged();
    } else if (listed.has(replay)) {
      // A replay already wrote the redacted copy; check it before deleting the original.
      await this.requireCopy(url, replay, redacted, entry.dataset);
    } else if (!dryRun) {
      // false means a concurrent writer created it first; check that copy too.
      if (!(await this.createProtected(replay, await storeToTurtle(entry.dataset))))
        await this.requireCopy(url, replay, redacted, entry.dataset);
    }
    claimed.add(replay);
    if (!dryRun || listed.has(replay)) await audit(replay);
    count(dryRun || (await this.remove(resource, etag)), "messagesReplaced");
  }
  private async requireCopy(
    url: string,
    resource: string,
    expected: Omit<ChatMessage, "id">,
    required: DatasetCore,
  ) {
    const stored = await this.repairDocument(resource);
    const dataset = repairGraph(stored.dataset, resource);
    let copy: ChatMessage;
    try {
      copy = storedMessage(url, resource, dataset);
    } catch {
      throw new RedactionIssueError("copy-mismatch");
    }
    if (
      copy.role !== expected.role ||
      copy.text !== expected.text ||
      copy.createdAt !== expected.createdAt ||
      ![...required].every((q) => dataset.has(q))
    )
      throw new RedactionIssueError("copy-mismatch");
  }
  /** Conditional in-place rewrite; existing ACLs are untouched. False on a 412. */
  private async replace(url: string, turtle: string, etag: string | undefined): Promise<boolean> {
    if (etag === undefined) throw missingEtag();
    try {
      await this.pod.write(url, encoder.encode(turtle), "text/turtle", { ifMatch: etag });
      return true;
    } catch (error) {
      if (chatPortStatus(error) === 412) return false;
      throw error;
    }
  }
  /** Conditional delete; true when the resource is gone, false on a 412. */
  private async remove(url: string, etag: string | undefined): Promise<boolean> {
    if (etag === undefined) throw missingEtag();
    const remove = this.pod.delete;
    if (remove === undefined)
      throw new TypeError("Chat redaction migration needs a pod port that can delete");
    try {
      await remove.call(this.pod, url, { ifMatch: etag });
      return true;
    } catch (error) {
      const status = chatPortStatus(error);
      if (status === 404) return true;
      if (status === 412) return false;
      throw error;
    }
  }
}

/** Parser-generated blank node labels vary between reads. Number them in
 * document order so an interrupted rewrite produces the same bytes and a
 * matching replay copy can be recognized. Preserve blank-node references.
 * A Turtle rewrite cannot retain a named graph. */
function repairGraph(dataset: Store, resource: string, destination = resource) {
  const moving = resource !== destination;
  let rebuild = moving;
  for (const quad of dataset) {
    if (quad.graph.termType !== "DefaultGraph") throw new RedactionIssueError("invalid", resource);
    if (moving && quad.subject.value === `${destination}#it`)
      throw new RedactionIssueError("copy-mismatch", resource);
    rebuild ||= quad.subject.termType === "BlankNode" || quad.object.termType === "BlankNode";
  }
  if (!rebuild) return dataset;
  const output = new Store();
  const blanks = new Map<string, Term>();
  const stable = (term: Term) => {
    if (term.termType !== "BlankNode") return term;
    const known = blanks.get(term.value);
    if (known) return known;
    const node = DataFactory.blankNode(`chat${blanks.size}`);
    blanks.set(term.value, node);
    return node;
  };
  for (const quad of dataset) {
    const subject =
      moving && quad.subject.value === `${resource}#it`
        ? DataFactory.namedNode(`${destination}#it`)
        : stable(quad.subject);
    const doc = new TermWrapper(subject, output, DataFactory);
    SetFrom.subjectPredicate(doc, quad.predicate.value, TermAs.term, TermFrom.itself).add(
      stable(quad.object),
    );
  }
  return output;
}

interface StoredMessage {
  resource: string;
  etag: string | undefined;
  bodyHash: string;
  dataset: Awaited<ReturnType<ChatWriter["document"]>>["dataset"];
  message: ChatMessage & { id: string };
  /** Canonical timestamp, as save() hashes it. */
  createdAt: string;
  /** Literals other than those {@link ChatWriter.save} writes; redaction never sees them. */
  extraLiterals: string[];
}

function invalidLiterals(entry: StoredMessage, target: string | undefined) {
  return (
    entry.extraLiterals.length > 0 &&
    (target !== entry.message.text ||
      entry.extraLiterals.some((text) => redactSecrets(text) !== text))
  );
}

let savedLiteralPredicates: ReadonlySet<string> | undefined;
/** The literal predicates a saved message carries, read off a message the writer builds, so
 * the set follows the writer rather than a hand-kept list. */
function messageLiteralPredicates(): ReadonlySet<string> {
  if (savedLiteralPredicates === undefined) {
    const subject = "https://probe.example/m-probe.ttl#it";
    const store = buildAs2Message(subject, {
      id: subject,
      content: "probe",
      mediaType: "text/plain",
      published: "2026-01-01T00:00:00.000Z",
      room: "https://probe.example/",
    });
    const doc = new As2MessageDoc(subject, store, DataFactory);
    doc.identifier = "probe";
    doc.role = "user";
    savedLiteralPredicates = new Set(
      [...store].flatMap((quad) =>
        quad.object.termType === "Literal" ? [quad.predicate.value] : [],
      ),
    );
  }
  return savedLiteralPredicates;
}

// AUTHORED-BY Claude Opus 5.5
const XSD = "http://www.w3.org/2001/XMLSchema#";
// Bounded lexical forms: a long digit run could still carry part of a secret.
const INTEGER = /^[+-]?\d{1,20}$/;
const NUMBER = /^(?=.{1,40}$)(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,4})?|[+-]?INF|NaN)$/;
const DECIMAL = /^(?=.{1,40}$)[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const ZONE = String.raw`(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))`;
const DAY = String.raw`-?\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])`;
const CLOCK = String.raw`(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?|24:00:00(?:\.0{1,9})?`;
/** Lexical spaces too narrow to carry text, so redaction has nothing to find in them
 * (sst-666d). Strings, language strings, unknown datatypes and ill-typed values still count. */
const STRUCTURAL_LITERALS: ReadonlyMap<string, RegExp> = new Map([
  [`${XSD}boolean`, /^(?:true|false|0|1)$/],
  ...["integer", "int", "long", "short", "byte", "nonNegativeInteger", "positiveInteger"].map(
    (name) => [`${XSD}${name}`, INTEGER] as const,
  ),
  [`${XSD}decimal`, DECIMAL],
  [`${XSD}double`, NUMBER],
  [`${XSD}float`, NUMBER],
  [`${XSD}dateTime`, new RegExp(`^${DAY}T(?:${CLOCK})${ZONE}?$`)],
  [`${XSD}dateTimeStamp`, new RegExp(`^${DAY}T(?:${CLOCK})${ZONE}$`)],
  [`${XSD}date`, new RegExp(`^${DAY}${ZONE}?$`)],
  [`${XSD}time`, new RegExp(`^(?:${CLOCK})${ZONE}?$`)],
]);
function structuralLiteral(term: Term): boolean {
  return (
    term.termType === "Literal" &&
    STRUCTURAL_LITERALS.get(term.datatype.value)?.test(term.value) === true
  );
}

/** Every literal in a stored message document except the saved message's own fields and
 * well-typed structural values such as another writer's `schema:dateDeleted` (sst-666d). */
function extraLiterals(subject: string, dataset: DatasetCore): string[] {
  const known = messageLiteralPredicates();
  return [...dataset].flatMap((quad) =>
    quad.object.termType === "Literal" &&
    !(quad.subject.value === subject && known.has(quad.predicate.value)) &&
    !structuralLiteral(quad.object)
      ? [quad.object.value]
      : [],
  );
}
interface MigrationMetadata {
  document?: Awaited<ReturnType<ChatWriter["repairDocument"]>>;
  metadataUrl: string;
  /** Validated stored title; unset when the metadata is missing or invalid. */
  title?: string;
  captureWritten: boolean;
}

interface RecoveryDocument {
  value: string;
  etag: string;
  audit: readonly ChatRepairReset[];
}

function strongEtag(etag?: string): etag is string {
  return typeof etag === "string" && /^"[\x21\x23-\x7e\x80-\xff]*"(?![\s\S])/u.test(etag);
}

function isHashName(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

/** A failed read: the port's own errors are `unreadable`, bad stored data is `invalid`. */
function readIssue(error: unknown): ChatRedactionIssue {
  return error instanceof RedactionIssueError ? error.issue : "unreadable";
}
/** A failed repair step: anything the port rejected is a failed request. */
function issueOf(error: unknown): ChatRedactionIssue {
  return error instanceof RedactionIssueError ? error.issue : "request-failed";
}

function missingEtag(): Error {
  return new RedactionIssueError("missing-etag");
}

function roomTitle(subject: string, dataset: DatasetCore, conversationId: string): string {
  const room = parseConversation(subject, dataset);
  if (!room || room.identifier !== conversationId) throw new Error("Invalid conversation metadata");
  return room.title;
}

/** Only immediate, generated message names; poisoned listings cannot steer reads. */
function isMessageChild(url: string, child: { url: string; isContainer: boolean }): boolean {
  return (
    !child.isContainer &&
    child.url.startsWith(url) &&
    /^m-[a-zA-Z0-9_-]{1,200}\.ttl$/.test(child.url.slice(url.length))
  );
}

function storedMessage(
  url: string,
  resource: string,
  dataset: DatasetCore,
): ChatMessage & { id: string } {
  const subject = `${resource}#it`;
  const canonical = parseAs2Message(subject, dataset);
  const doc = new As2MessageDoc(subject, dataset, DataFactory);
  const id = doc.identifier;
  const role = doc.role as ChatRole;
  if (
    !canonical ||
    !id ||
    resource !== `${url}m-${identifier(id)}.ttl` ||
    !CHAT_ROLES.includes(role) ||
    !canonical.published ||
    canonical.room !== url
  ) {
    throw new Error("Invalid stored chat message");
  }
  return { id, role, text: canonical.content, createdAt: canonical.published };
}

/** Validate that an ACL can be replaced for this resource without changing another's grants. */
export function validateWacAcl(existing: DatasetCore, url: string): void {
  // Reject ACP even when a document also happens to contain WAC authorizations.
  if (
    [...existing].some((quad) =>
      [quad.subject, quad.predicate, quad.object].some(
        (term) =>
          term.termType === "NamedNode" && term.value.startsWith("http://www.w3.org/ns/solid/acp#"),
      ),
    )
  )
    throw new Error("Unsupported access-control model: ACP");
  const authorizations = [...new AclResource(existing, DataFactory).authorizations];
  if (existing.size > 0 && authorizations.length === 0)
    throw new Error("Unsupported chat access-control model");
  // Replacing a shared ACL would remove grants for other resources. Inspect
  // every scope value: Authorization's optional getters are single-valued.
  for (const authorization of authorizations) {
    for (const predicate of ["accessTo", "default"]) {
      const targets = SetFrom.subjectPredicate(
        authorization,
        `http://www.w3.org/ns/auth/acl#${predicate}`,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      );
      if ([...targets].some((target) => target !== url))
        throw new Error("Shared chat ACL documents cannot be replaced");
    }
  }
}
