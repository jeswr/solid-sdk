// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)

import {
  extractMediaType,
  fetchRdf,
  RdfFetchError,
  SUPPORTED_RDF_MEDIA_TYPES,
} from "@jeswr/fetch-rdf";
import { assertWithinPodScope, createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { buildLongChatMessage, type MessageTask } from "@jeswr/solid-chat-interop";
import type { DatasetCore } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { containerExists } from "@/lib/existing-container";
import {
  type ConcurrentMapper,
  createConcurrentMapper,
  mapConcurrent,
} from "../../../../lib/parallel";
import {
  buildRoomV2,
  listMembers,
  memberContainer,
  memberDocument,
  ownContainer,
  readableContainers,
  readRoomLayout,
  unlistMembers,
} from "./layout";
import { aclLink } from "./links";
import { solidOsReaction, solidOsResource, solidOsRevision, solidOsThread } from "./long-chat";
import {
  appendMessage,
  editMessage,
  messageResource,
  readMessages,
  type SendInput,
  tombstoneMessage,
  turnIntoTask,
} from "./messages";
import { dayPage, dayUrl, joinedRoomsUrl, roomContainer, roomIndex, solidOsDay } from "./paths";
import { ChatNode, NS, serializeChat } from "./rdf";
import {
  appendReaction,
  appendUndo,
  type ReactionContext,
  type ReactionInput,
  type UndoInput,
} from "./reactions";
import {
  type AccessModel,
  accessModel,
  acpOpenings,
  type FolderRules,
  letsOthersWrite,
  managedStatement,
  namedPeople,
  type Opening,
  rulesFor,
  wacMembers,
  wacOpenings,
  writers,
} from "./room-access";
import {
  buildRoomAcl,
  buildSolidOsRoom,
  type ChatRoom,
  joinRoom,
  leaveRoom,
  type RoomInput,
  readJoinedRooms,
} from "./rooms";
import { changeSolidOsDetails, type SolidOsChanges } from "./solid-os-settings";
import { ChatModelError, httpIri, segment, strongEtag } from "./validation";
import { closePoll, prepareVote, readVotes, type VoteInput } from "./votes";

export interface ChatDocument {
  url: string;
  dataset: Store;
  etag: string | null;
  /** The access document the pod named with it. */
  acl?: string;
}
export type WriteCondition = { ifMatch: string } | { ifNoneMatch: "*" };
/** For what only its owner writes and nobody misses: whatever is there gives way. */
export const WHATEVER_IS_THERE = "whatever";
export class ChatIoError extends Error {
  override name = "ChatIoError";
  constructor(
    readonly status: number,
    readonly etag: string | null,
  ) {
    super(`Chat request failed (${status})`);
  }
}
function checked(response: Response): Response {
  if (!response.ok) throw new ChatIoError(response.status, response.headers.get("etag"));
  return response;
}
function scoped(fetch: typeof globalThis.fetch, base: string) {
  // Never from the HTTP cache: the access recheck decides who keeps access from these reads.
  const fresh: typeof globalThis.fetch = (input, init) =>
    fetch(input, { ...init, cache: "no-store" });
  return createPodScopedFetch(base, { fetch: refuseRedirects(fresh), maxRedirects: 0 });
}
function conditions(condition: WriteCondition | typeof WHATEVER_IS_THERE): Record<string, string> {
  if (condition === WHATEVER_IS_THERE) return {};
  if ("ifMatch" in condition) return { "if-match": strongEtag(condition.ifMatch) };
  if (condition.ifNoneMatch !== "*") throw new ChatModelError("invalid-input");
  return { "if-none-match": "*" };
}
export async function loadChat(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
): Promise<ChatDocument> {
  const target = assertWithinPodScope(roomContainer(base), url);
  const { dataset, etag, headers } = await fetchRdf(target, { fetch: scoped(fetch, base) });
  let acl: string | undefined;
  try {
    const named = aclLink(headers.get("link"));
    if (named !== undefined) acl = new URL(named, target).href;
  } catch {
    // Whoever writes rules asks for this again, and refuses what cannot be read.
  }
  return {
    url: target,
    dataset,
    etag,
    ...(acl !== undefined && { acl }),
  };
}
export async function saveChat(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
  dataset: DatasetCore,
  condition: WriteCondition | typeof WHATEVER_IS_THERE,
): Promise<string | null> {
  const target = assertWithinPodScope(roomContainer(base), url);
  const headers = { "content-type": "text/turtle", ...conditions(condition) };
  const response = checked(
    await scoped(fetch, base)(target, {
      method: "PUT",
      headers,
      body: await serializeChat(dataset),
    }),
  );
  return response.headers.get("etag");
}
async function optionalChat(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
): Promise<ChatDocument> {
  try {
    return await loadChat(fetch, base, url);
  } catch (error) {
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    return { url, dataset: new Store(), etag: null };
  }
}
export interface MemberReadOptions {
  /** The reading WebID: required, so a missing reader can never make its own container lenient. */
  reader: string;
  map?: ConcurrentMapper;
}
/** HTTP answers to another member's resource that its writer controls (stored type, ACL). */
const FOREIGN_REFUSALS = new Set([403, 406, 415, 501]);
/**
 * fetch-rdf reports body transport failures and parser failures alike (no status, a content
 * type, the failure as `cause`). Budgets and unusable media types (decided before any body read)
 * are content failures. For a parse-stage cause, a TypeError or an Error carrying a system code
 * (ECONNRESET, UND_ERR_*) is transport and stays strict; any other Error (N3 syntax, JSON-LD
 * processing or malformed JSON, coded or not) is the writer's content and is isolated.
 */
function contentFailure(error: RdfFetchError): boolean {
  if (error.status !== undefined) return FOREIGN_REFUSALS.has(error.status);
  if (error.code === "PARSE_LIMIT") return true;
  if (error.contentType === undefined) return false;
  const media = extractMediaType(error.contentType);
  if (media === null || !(SUPPORTED_RDF_MEDIA_TYPES as readonly string[]).includes(media))
    return true;
  const cause: unknown = error.cause;
  if (cause instanceof RdfFetchError)
    return cause.status === undefined && cause.cause === undefined;
  if (!(cause instanceof Error) || cause instanceof TypeError) return false;
  // Transport failures surface as TypeError (fetch) or carry a system code (ECONNRESET,
  // UND_ERR_*). JSON-LD parsers raise content failures as plain Errors, some with no code.
  const { code } = cause as Error & { code?: unknown };
  return !(typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code));
}
/** Only foreign member resources are isolated; index, own and transport failures stay strict. */
export async function loadMemberChat(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
  owner: string | undefined,
  reader: string,
  optional = true,
): Promise<{ document: ChatDocument; dropped: number }> {
  try {
    return { document: await loadChat(fetch, base, url), dropped: 0 };
  } catch (error) {
    // An absent reader (a JS caller) is strict: it never makes every container foreign.
    const foreign = owner !== undefined && reader !== undefined && owner !== reader;
    if (error instanceof RdfFetchError) {
      const empty = { url, dataset: new Store(), etag: null };
      // A member who did not post that day has no document: that is not a failure.
      if (foreign && (error.status === 404 || error.status === 410))
        return { document: empty, dropped: 0 };
      if (foreign && contentFailure(error)) return { document: empty, dropped: 1 };
      if (optional && error.status === 404) return { document: empty, dropped: 0 };
    }
    throw error;
  }
}
/** Remove a document as it was read; one already gone is no failure. */
export async function deleteChat(
  fetch: typeof globalThis.fetch,
  base: string,
  { url, etag }: Pick<ChatDocument, "url" | "etag">,
): Promise<void> {
  const target = assertWithinPodScope(roomContainer(base), url);
  const response = await scoped(fetch, base)(target, {
    method: "DELETE",
    headers: conditions({ ifMatch: strongEtag(etag) }),
  });
  if (response.status !== 404 && response.status !== 410) checked(response);
}
/** Resolves to whether this call created it. */
export async function ensureContainer(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
): Promise<boolean> {
  let existing: ChatDocument;
  try {
    existing = await loadChat(fetch, base, url);
  } catch (error) {
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    // PUT on an existing container requires Write even with If-None-Match.
    const response = await scoped(fetch, base)(url, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: `<${NS.LDP}BasicContainer>; rel="type"`,
      },
      body: "",
    });
    if (!containerExists(response)) {
      checked(response);
      return true;
    }
    // A concurrent creator won; validate its resource before using it.
    existing = await loadChat(fetch, base, url);
  }
  if (
    !new Container(url, existing.dataset, DataFactory).type.has(`${NS.LDP}Container`) &&
    !new Container(url, existing.dataset, DataFactory).type.has(`${NS.LDP}BasicContainer`)
  )
    throw new ChatModelError("invalid-input");
  return false;
}
export async function loadRoom(fetch: typeof globalThis.fetch, room: string) {
  const document = await loadChat(fetch, roomContainer(room), roomIndex(room));
  return { ...document, room: await readRoomLayout(room, document.dataset) };
}
async function roomLayout(
  fetch: typeof globalThis.fetch,
  room: string,
): Promise<ChatRoom | undefined> {
  const document = await optionalChat(fetch, room, roomIndex(room));
  return readRoomLayout(room, document.dataset);
}
/** Largest attachment Chat uploads; bigger files belong in Drive. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** Names a pod may treat as RDF, an ACL or ACR, or its metadata. */
const DATA_EXTENSION = /\.(?:ttl|acl|acr|meta|jsonld|nt|nq|n3|rdf|owl|trig)$/i;
/** Media types a pod could parse as data or a browser could run as a page or script. */
const ACTIVE_TYPE =
  /^(?:text\/(?:html|xml|(?:x-)?javascript|javascript1\.[0-5]|jscript|livescript|(?:x-)?ecmascript|(?:x-)?turtle|n3|rdf\+n3)|application\/(?:xhtml\+xml|xml|(?:x-)?javascript|(?:x-)?ecmascript|ld\+json|n-triples|n-quads|(?:x-)?trig|rdf\+xml|x-turtle|n3)|image\/svg\+xml)$|\+xml$/i;
/** Path separators, and what breaks a line, hides, or reorders the letters after it. */
const UNSAFE_IN_NAME =
  /[/\\\p{Cc}\p{Cs}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu;
const UNSAFE = new RegExp(UNSAFE_IN_NAME.source, "u");
const MAX_NAME_LENGTH = 100;
/** File systems count a name in bytes, 255 at most; this leaves room for the random prefix. */
const MAX_NAME_BYTES = 200;
/**
 * A file's own name as one path segment that is never mistaken for chat data or an ACL. Letters
 * of any language stay, percent-encoded, so `attachmentLabel` shows the name the file had. A very
 * long name loses the end of its stem and keeps its ending.
 */
export function attachmentName(name: string): string {
  const clean =
    name
      .normalize("NFC")
      .replace(UNSAFE_IN_NAME, "-")
      .replace(/^[-.\s]+|[-.\s]+$/g, "") || "file";
  const ending = /\.[\p{L}\p{N}]{1,10}$/u.exec(clean)?.[0] ?? "";
  const stem = [...clean.slice(0, clean.length - ending.length)];
  const long = () =>
    stem.length + ending.length > MAX_NAME_LENGTH ||
    new TextEncoder().encode(stem.join("") + ending).length > MAX_NAME_BYTES;
  while (long()) stem.pop();
  const short = stem.join("") + ending;
  // Also in the wide letters some keyboards write, which a pod may fold to plain ones.
  const safe = DATA_EXTENSION.test(short.normalize("NFKC")) ? `${short}.txt` : short;
  return encodeURIComponent(safe).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
/**
 * Whether a path segment can be a file somebody attached, never chat data, an ACL or a folder. What
 * it says counts, not how it is spelled: a pod may list "a (1).pdf" with its brackets bare.
 */
function isAttachmentName(segment: string): boolean {
  try {
    const name = decodeURIComponent(segment).normalize("NFKC");
    return !!name && !name.startsWith(".") && !UNSAFE.test(name) && !DATA_EXTENSION.test(name);
  } catch {
    return false;
  }
}
/**
 * Upload a file into the room: the sender's own member container in a v2 room (where they have
 * write access and the room's Files list finds it), or the room container in a v1 room. The
 * random prefix keeps names unique, so an existing file is never overwritten (If-None-Match).
 */
export async function uploadAttachment(
  fetch: typeof globalThis.fetch,
  room: string,
  actor: string,
  file: Blob & { name: string },
  confirmJoined?: () => Promise<void>,
): Promise<string> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new ChatModelError("too-large");
  const base = roomContainer(room);
  const layout = await roomLayout(fetch, room);
  let container: string;
  if (layout?.solidOs && confirmJoined) {
    await confirmJoined();
    // solid-ui 5.1.0 chat/message.js:407–417. The message is just the file address.
    const day = dayUrl(base, new Date());
    const folder = new URL("./", solidOsDay(day)).href;
    container = folder + (file.type.startsWith("image/") ? "Pictures/" : "Files/");
    await ensureDayParents(fetch, base, day);
    await ensureContainer(fetch, base, folder);
    await ensureContainer(fetch, base, container);
  } else container = ownContainer(room, layout, actor);
  const url = assertWithinPodScope(
    container,
    `${crypto.randomUUID().slice(0, 8)}-${attachmentName(file.name)}`,
  );
  // Plain bytes, never data or a page: the pod must not parse it as room data, and opening its
  // raw address must not run HTML, SVG or script on the pod's origin.
  const type =
    /^[\w.+-]+\/[\w.+-]+$/.test(file.type) && !ACTIVE_TYPE.test(file.type)
      ? file.type
      : "application/octet-stream";
  checked(
    await scoped(fetch, base)(url, {
      method: "PUT",
      headers: { "content-type": type, ...conditions({ ifNoneMatch: "*" }) },
      body: file,
    }),
  );
  return url;
}
/**
 * Delete a file the actor attached in a member-container (v2) room: only a file directly in their
 * own member container, never chat data, an ACL or a folder. Messages that link to it keep the
 * link. A file that is already gone counts as deleted.
 *
 * With `moderate`, the room's creator deletes a file a former member attached (review L2): only
 * a file directly in the folder of someone no longer listed, under the same name rules. Files of
 * current members stay theirs to delete.
 */
export async function deleteAttachment(
  fetch: typeof globalThis.fetch,
  room: string,
  actor: string,
  url: string,
  { moderate = false }: { moderate?: boolean } = {},
): Promise<void> {
  const base = roomContainer(room);
  const layout = await roomLayout(fetch, room);
  // A v1 room's files share one container, with no record of who attached which.
  if (layout?.memberContainers === undefined) throw new ChatModelError("invalid-input");
  const container = moderate
    ? formerContainer(layout, actor, url)
    : ownContainer(room, layout, actor);
  const target = new URL(url);
  const name = url.slice(container.length);
  if (
    target.href !== url ||
    target.search ||
    target.hash ||
    !url.startsWith(container) ||
    // Names Chat gives uploads only: one segment, never chat data or an ACL.
    !isAttachmentName(name)
  )
    throw new ChatModelError("invalid-input");
  const response = await scoped(fetch, base)(assertWithinPodScope(container, url), {
    method: "DELETE",
  });
  if (response.status !== 404) checked(response);
}
/** The former member's folder a moderated file deletion may act in (see `deleteAttachment`). */
function formerContainer(layout: ChatRoom, actor: string, url: string): string {
  if (layout.creator !== actor) throw new ChatModelError("not-author");
  const former = layout.formerContainers?.find((folder) => url.startsWith(folder.url));
  if (!former) throw new ChatModelError("invalid-input");
  return former.url;
}
async function ensureDayParents(fetch: typeof globalThis.fetch, base: string, url: string) {
  const month = new URL("./", url).href;
  await ensureContainer(fetch, base, new URL("../", month).href);
  await ensureContainer(fetch, base, month);
}
export async function loadRooms(fetch: typeof globalThis.fetch, storage: string) {
  const base = `${roomContainer(storage)}chat/`;
  const document = await optionalChat(fetch, base, joinedRoomsUrl(storage));
  return { ...document, rooms: readJoinedRooms(document.url, document.dataset) };
}
export async function saveJoinedRoom(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
): Promise<ChatDocument> {
  roomContainer(room);
  const url = joinedRoomsUrl(storage);
  const current = await optionalCondition(fetch, `${roomContainer(storage)}chat/`, url);
  const joined = joinRoom(url, current.document.dataset, room);
  if (joined.size === current.document.dataset.size) return current.document;
  await ensureContainer(fetch, roomContainer(storage), `${roomContainer(storage)}chat/`);
  const etag = await saveChat(
    fetch,
    `${roomContainer(storage)}chat/`,
    url,
    joined,
    current.condition,
  );
  return { url, dataset: joined, etag };
}
async function optionalCondition(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
): Promise<{ document: ChatDocument; condition: WriteCondition }> {
  try {
    const document = await loadChat(fetch, base, url);
    return { document, condition: { ifMatch: strongEtag(document.etag) } };
  } catch (error) {
    if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    return { document: { url, dataset: new Store(), etag: null }, condition: { ifNoneMatch: "*" } };
  }
}
export async function removeJoinedRoom(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
): Promise<void> {
  const base = `${roomContainer(storage)}chat/`;
  const url = joinedRoomsUrl(storage);
  const current = await optionalCondition(fetch, base, url);
  const dataset = leaveRoom(url, current.document.dataset, room);
  if (dataset.size === current.document.dataset.size) return;
  await saveChat(fetch, base, url, dataset, current.condition);
}
/** Inserts only the new subject into existing days; never replaces other participants' statements. */
export async function sendMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  input: SendInput,
  confirmJoined?: () => Promise<void>,
): Promise<ChatDocument> {
  const base = roomContainer(room);
  // Validate the entire message before any network side effects.
  appendMessage(new Store(), room, input);
  const layout = await roomLayout(fetch, room);
  if (layout?.solidOs && confirmJoined) {
    if (input.poll || input.forwarded) throw new ChatModelError("read-only");
    await confirmJoined();
    return sendSolidOs(fetch, base, layout.id, input);
  }
  if (input.inReplyTo?.includes("/chat.ttl#")) throw new ChatModelError("invalid-input");
  const container = ownContainer(room, layout, input.author);
  if (input.poll && !layout?.memberContainers) throw new ChatModelError("read-only");
  const delta = appendMessage(new Store(), room, input, container);
  const url = dayUrl(container, input.at);
  const { document, condition } = await optionalCondition(fetch, base, url);
  const current =
    layout?.memberContainers === undefined
      ? document.dataset
      : memberDocument(document.dataset, url, input.author).dataset;
  // A lost response is a success only when the same poll is already there. An unrelated
  // collision must leave the new question in the editor.
  if (input.poll && [...delta].every((quad) => current.has(quad))) return document;
  const dataset = appendMessage(current, room, input, container);
  if ("ifNoneMatch" in condition) {
    await ensureDayParents(fetch, base, url);
    return { url, dataset, etag: await saveChat(fetch, base, url, dataset, condition) };
  }
  const etag = await patchDay(fetch, base, url, delta, condition);
  return { url, dataset, etag };
}
async function sendSolidOs(
  fetch: typeof globalThis.fetch,
  base: string,
  channel: string,
  input: SendInput,
): Promise<ChatDocument> {
  const url = solidOsDay(dayUrl(base, input.at));
  const id = `${url}#${input.id}`;
  const { document, condition } = await optionalCondition(fetch, base, url);
  const delta = buildLongChatMessage(id, {
    room: channel,
    content: input.content,
    author: input.author,
    published: input.at.toISOString(),
    mediaType: "text/plain",
    ...(input.inReplyTo !== undefined && { inReplyTo: input.inReplyTo }),
  });
  let earlier: { url: string; delta: Store; ifMatch: string } | undefined;
  if (input.inReplyTo !== undefined) {
    const target = solidOsResource(base, input.inReplyTo);
    const parent = target === url ? document : await loadChat(fetch, base, target);
    const links = solidOsThread(parent.dataset, base, input.inReplyTo, id, delta);
    if (target === url) delta.addQuads([...links]);
    else earlier = { url: target, delta: links, ifMatch: strongEtag(parent.etag) };
  }
  // If the second day could not be patched, retry the links only when the
  // whole original reply is present. Never attach somebody else's message.
  if (document.dataset.match(DataFactory.namedNode(id)).size) {
    if (!earlier || ![...delta].every((quad) => document.dataset.has(quad)))
      throw new ChatModelError("duplicate", id);
  } else if ("ifNoneMatch" in condition) {
    await ensureDayParents(fetch, base, dayUrl(base, input.at));
    await ensureContainer(fetch, base, new URL("./", url).href);
    document.etag = await saveChat(fetch, base, url, delta, condition);
  } else {
    document.etag = await patchDay(fetch, base, url, delta, condition);
  }
  if (earlier?.delta.size) await patchDay(fetch, base, earlier.url, earlier.delta, earlier);
  return { ...document, dataset: new Store([...document.dataset, ...delta]) };
}
async function solidOsDocument(fetch: typeof globalThis.fetch, room: string, subject: string) {
  const url = solidOsResource(room, subject);
  if (!(await roomLayout(fetch, room))?.solidOs) throw new ChatModelError("read-only");
  return loadChat(fetch, room, url);
}
/** The original, its proof and every other statement on the day stay in place. */
export async function reviseSolidOsMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  content: string | null,
): Promise<ChatDocument> {
  const document = await solidOsDocument(fetch, room, subject);
  const delta = solidOsRevision(document.dataset, room, subject, actor, content);
  const etag = await patchDay(fetch, room, document.url, delta, {
    ifMatch: strongEtag(document.etag),
  });
  return { url: document.url, dataset: new Store([...document.dataset, ...delta]), etag };
}
/** Change one reaction without overwriting the day or altering its access. */
export async function reactToSolidOsMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  emoji: string,
  demo: boolean,
): Promise<ChatDocument> {
  const { url, dataset, etag } = await solidOsDocument(fetch, room, subject);
  const condition = { ifMatch: strongEtag(etag) };
  const { delta, remove } = solidOsReaction(dataset, room, subject, actor, emoji);
  for (const edge of remove) dataset.delete(edge);
  dataset.addQuads([...delta]);
  // The local demo pod understands INSERT DATA only. Its owner can replace the
  // exact version just read. Real servers always decide access to the patch.
  const next =
    demo && remove.size
      ? await saveChat(fetch, room, url, dataset, condition)
      : await patchDay(fetch, room, url, delta, condition, remove);
  return { url, dataset, etag: next };
}
/** Change only the shared fields the room's creator chose in their own pod. */
export async function saveSolidOsDetails(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
  changes: SolidOsChanges,
  demo: boolean,
): Promise<void> {
  const { url, dataset, etag } = await loadChat(fetch, storage, roomIndex(room));
  const channel = await readRoomLayout(room, dataset);
  if (!channel?.solidOs || channel.creator !== actor) throw new ChatModelError("not-author");
  const { delta, remove } = changeSolidOsDetails(dataset, channel.id, actor, changes);
  if (!delta.size && !remove.size) return;
  const condition = { ifMatch: strongEtag(etag) };
  if (demo && remove.size) {
    for (const quad of remove) dataset.delete(quad);
    dataset.addQuads([...delta]);
    await saveChat(fetch, room, url, dataset, condition);
  } else await patchDay(fetch, room, url, delta, condition, remove);
}
/**
 * Patch a chat document under a strong If-Match.
 * Moving this onto StorageClient.patch is bead sst-c4xg.
 */
async function patchDay(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
  delta: Store,
  condition: { ifMatch: string },
  remove?: Store,
): Promise<string | null> {
  const updates = [];
  if (remove?.size)
    updates.push(`DELETE DATA {\n${await serializeChat(remove, "application/n-triples")}\n}`);
  if (delta.size)
    updates.push(`INSERT DATA {\n${await serializeChat(delta, "application/n-triples")}\n}`);
  const response = checked(
    await scoped(fetch, base)(url, {
      method: "PATCH",
      headers: { "content-type": "application/sparql-update", ...conditions(condition) },
      body: updates.join(";\n"),
    }),
  );
  return response.headers.get("etag");
}
export async function loadMessages(
  fetch: typeof globalThis.fetch,
  room: string,
  before: Date,
  since: Date,
  days: number,
  { reader, map = createConcurrentMapper() }: MemberReadOptions,
) {
  if (!reader) throw new ChatIoError(403, null);
  const page = dayPage(room, before, since, days);
  const [layout] = await map([room], (url) => roomLayout(fetch, url));
  const containers = layout && readableContainers(layout, reader);
  const urls: (string | { url: string; owner: string })[] =
    containers === undefined
      ? layout?.solidOs
        ? page.urls.map(solidOsDay)
        : page.urls
      : page.urls.flatMap((url) =>
          containers.map((member) => ({
            url: `${member.url}${url.slice(roomContainer(room).length)}`,
            owner: member.owner,
          })),
        );
  let dropped = 0;
  const documents = await map(urls, async (target) => {
    const loaded = await loadMemberChat(
      fetch,
      roomContainer(room),
      typeof target === "string" ? target : target.url,
      typeof target === "string" ? undefined : target.owner,
      reader,
    );
    const document = loaded.document;
    dropped += loaded.dropped;
    if (typeof target !== "string") {
      const checked = memberDocument(document.dataset, document.url, target.owner);
      document.dataset = checked.dataset;
      dropped += checked.dropped;
    }
    return document;
  });
  const solidOs = layout?.solidOs === true;
  const messages = documents.flatMap((doc) => readMessages(doc.dataset, { solidOs }));
  // A shared appendable day cannot establish who voted. Keep the question in the message text.
  if (!containers) for (const message of messages) delete message.poll;
  messages.sort(
    (a, b) => (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id),
  );
  return {
    documents,
    messages,
    next: containers?.length === 0 ? null : page.next,
    dropped,
    memberContainers: containers,
  };
}

/** Resolve both days again on a conflict. The target may have closed, been removed, or
 * changed its access rules while this member's day was being written. */
async function retryConflict<T>(work: (retry: boolean) => Promise<T>): Promise<T> {
  try {
    return await work(false);
  } catch (error) {
    if (!(error instanceof ChatIoError && error.status === 412)) throw error;
    return work(true);
  }
}
async function appendEvent(
  fetch: typeof globalThis.fetch,
  room: string,
  input: { message: string; actor: string },
  change: (dataset: Store, context: ReactionContext | undefined) => Store | null,
  resolved?: ReactionRead,
): Promise<ChatDocument> {
  const base = roomContainer(room);
  return retryConflict(async (retry) => {
    const { document, condition, context } =
      !retry && resolved
        ? resolved
        : await reactionDocument(fetch, room, input.message, input.actor);
    const delta = change(document.dataset, context);
    if (delta === null) return document;
    const { url } = document;
    if (context && "ifNoneMatch" in condition) {
      await ensureDayParents(fetch, base, url);
      return { url, dataset: delta, etag: await saveChat(fetch, base, url, delta, condition) };
    }
    const etag = await patchDay(fetch, base, url, delta, { ifMatch: strongEtag(document.etag) });
    return { url, dataset: new Store([...document.dataset, ...delta]), etag };
  });
}
export interface ReactionRead {
  condition: WriteCondition;
  context: ReactionContext | undefined;
  document: ChatDocument;
  target: ChatDocument;
}
export async function reactionDocument(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
): Promise<ReactionRead> {
  const targetUrl = messageResource(room, subject);
  const layout = await roomLayout(fetch, room);
  const containers = layout && readableContainers(layout);
  const member = containers?.find((member) => targetUrl.startsWith(member.url));
  if (containers !== undefined && !member) throw new ChatModelError("missing-message");
  const own = ownContainer(room, layout, actor);
  const targetState = await optionalCondition(fetch, room, targetUrl);
  const target = targetState.document;
  if (member) target.dataset = memberDocument(target.dataset, target.url, member.owner).dataset;
  if (containers === undefined) return { target, ...targetState, context: undefined };
  const url = `${own}${targetUrl.slice((member as { url: string }).url.length)}`;
  const { document, condition } =
    url === targetUrl ? targetState : await optionalCondition(fetch, room, url);
  document.dataset = memberDocument(document.dataset, url, actor).dataset;
  return {
    target,
    document,
    condition,
    context: {
      document: url,
      messages: readMessages(target.dataset),
      containers,
    },
  };
}
export async function react(
  fetch: typeof globalThis.fetch,
  room: string,
  input: ReactionInput,
  resolved?: ReactionRead,
) {
  return appendEvent(
    fetch,
    room,
    input,
    (dataset, context) => appendReaction(dataset, room, input, context),
    resolved,
  );
}
export async function unreact(
  fetch: typeof globalThis.fetch,
  room: string,
  input: UndoInput,
  resolved?: ReactionRead,
) {
  return appendEvent(
    fetch,
    room,
    input,
    (dataset, context) => appendUndo(dataset, room, input, context),
    resolved,
  );
}
/** Resolves without a write when this is their vote already. */
export async function castVote(
  fetch: typeof globalThis.fetch,
  room: string,
  input: VoteInput,
): Promise<void> {
  let withdrawing: string | undefined;
  await appendEvent(fetch, room, input, (dataset, context) => {
    if (!context) throw new ChatModelError("read-only");
    const vote = prepareVote(dataset, room, input, context);
    // A 412 can mean another device has already replaced the vote we meant to undo.
    if (!vote || (withdrawing && vote.withdraws !== withdrawing)) return null;
    withdrawing = vote.withdraws;
    return vote.delta;
  });
}
async function mutate(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  change: (dataset: Store) => Store,
  actor: string,
  moderate = false,
): Promise<ChatDocument> {
  const url = messageResource(room, subject);
  const layout = await roomLayout(fetch, room);
  // The creator moderates any message of the room's history, a former member's included.
  const containers = layout && readableContainers(layout);
  if (layout && containers !== undefined) {
    if (moderate) {
      if (layout.creator !== actor || !containers.some((member) => url.startsWith(member.url)))
        throw new ChatModelError("not-author");
    } else if (!url.startsWith(ownContainer(room, layout, actor)))
      throw new ChatModelError("not-author");
  } else if (moderate) throw new ChatModelError("not-author");
  const document = await loadChat(fetch, roomContainer(room), url);
  const condition = { ifMatch: strongEtag(document.etag) };
  const member = containers?.find((member) => url.startsWith(member.url));
  const dataset = change(
    member ? memberDocument(document.dataset, url, member.owner).dataset : document.dataset,
  );
  return { url, dataset, etag: await saveChat(fetch, room, url, dataset, condition) };
}
export function saveMessageEdit(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  content: string,
  at: Date,
) {
  return mutate(
    fetch,
    room,
    subject,
    (dataset) => editMessage(dataset, subject, actor, content, at),
    actor,
  );
}
/** Freeze only verified votes for this question. Read the author's day first, and write only
 * there, under its strong ETag. A repeat close does not fan out or write. */
export function closeOwnPoll(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  at: Date,
  map: ConcurrentMapper = createConcurrentMapper(),
) {
  return retryConflict(async () => {
    const url = messageResource(room, subject);
    const layout = await roomLayout(fetch, room);
    const containers = layout && readableContainers(layout);
    if (!containers) throw new ChatModelError("read-only");
    const own = ownContainer(room, layout, actor);
    if (!url.startsWith(own)) throw new ChatModelError("not-author");
    const doc = await loadChat(fetch, room, url);
    const current = memberDocument(doc.dataset, url, actor).dataset;
    const poll = readMessages(current).find(({ id }) => id === subject)?.poll;
    if (!poll) throw new ChatModelError("missing-message");
    if (poll.closed) return { ...doc, dataset: current };
    const condition = { ifMatch: strongEtag(doc.etag) };
    const polls = new Map([[subject, poll]]);
    const records = await map(containers, async (member) => {
      if (member.url === own) return readVotes(current, url, polls, containers);
      const day = `${member.url}${url.slice(own.length)}`;
      // A missing day is normal. An unreadable one must not silently become a permanent zero.
      let document: ChatDocument;
      try {
        document = await loadChat(fetch, room, day);
      } catch (error) {
        if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
          return [];
        throw error;
      }
      return readVotes(
        memberDocument(document.dataset, day, member.owner).dataset,
        day,
        polls,
        containers,
      );
    });
    const dataset = closePoll(current, subject, actor, at, records.flat());
    // Verification filters untrusted statements for reading. Closing only adds statements and
    // must not drop unrelated data from the original day.
    const updated = new Store([...doc.dataset, ...dataset]);
    return { url, dataset, etag: await saveChat(fetch, room, url, updated, condition) };
  });
}
export function deleteOwnMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  at: Date,
) {
  return mutate(
    fetch,
    room,
    subject,
    (dataset) => tombstoneMessage(dataset, subject, actor, at),
    actor,
  );
}
export function saveMessageTask(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  actor: string,
  task: MessageTask,
  at: Date,
  due?: Date,
) {
  return mutate(
    fetch,
    room,
    subject,
    (dataset) => {
      const result = turnIntoTask(dataset, subject, actor, task, at);
      if (due) new ChatNode(subject, result, DataFactory).setDate(`${NS.WF}dateDue`, due);
      return result;
    },
    actor,
  );
}
export function removeMessage(
  fetch: typeof globalThis.fetch,
  room: string,
  subject: string,
  owner: string,
  at: Date,
) {
  return mutate(
    fetch,
    room,
    subject,
    (dataset) => {
      const message = readMessages(dataset).find((message) => message.id === subject);
      if (!message?.author) throw new ChatModelError("missing-message");
      return tombstoneMessage(dataset, subject, message.author, at);
    },
    owner,
    true,
  );
}
/** The access document of the pod's root, if it has one. */
async function rootRules(
  fetch: typeof globalThis.fetch,
  base: string,
): Promise<ChatDocument | undefined> {
  try {
    return await loadChat(fetch, base, await advertisedAcl(fetch, base, base));
  } catch (error) {
    if ((error instanceof RdfFetchError || error instanceof ChatIoError) && error.status === 404)
      return undefined;
    throw error;
  }
}
/** Which rules the server follows, given the access document it advertises for a folder. */
const modelFor = (
  fetch: typeof globalThis.fetch,
  base: string,
  document: string,
): Promise<AccessModel> => accessModel(fetch, base, document, () => rootRules(fetch, base));
/** The folders `container` is in, from the pod's root down. */
function foldersAbove(base: string, container: string): string[] {
  const names = container.slice(base.length).split("/").slice(0, -2);
  return [base, ...names.map((_, index) => `${base}${names.slice(0, index + 1).join("/")}/`)];
}
/** The access rules each folder has of its own, read afresh. */
async function readRules(
  fetch: typeof globalThis.fetch,
  base: string,
  folders: readonly string[],
): Promise<FolderRules[]> {
  return mapConcurrent(
    folders,
    async (folder) => {
      const document = await advertisedAcl(fetch, base, folder);
      const { dataset } = (await optionalCondition(fetch, base, document)).document;
      return { folder, document, dataset };
    },
    4,
  );
}
function openTo(code: "access-elsewhere" | "folder-shared", openings: readonly Opening[]) {
  const error = new ChatModelError(code);
  error.openings = openings;
  return error;
}
/**
 * Under ACP the rules of the folders a room is in reach everything in it. Rejects with
 * `folder-shared` when they let in anyone but `owner` and `members`, so that nobody is brought
 * into a conversation that others can read.
 */
async function assertFoldersClosed(
  fetch: typeof globalThis.fetch,
  base: string,
  room: string,
  owner: string,
  members: readonly string[],
): Promise<void> {
  const above = await readRules(fetch, base, foldersAbove(base, room));
  const inside = new Set([owner, ...members]);
  const openings = acpOpenings(above, undefined, (person) => !inside.has(person));
  if (openings.length) throw openTo("folder-shared", openings);
}
/**
 * Creates a new container, the access document it advertises, then its descriptor. Never
 * overwrites a room. Rejects with `folder-shared` before anyone is let in when the rules of a
 * folder above would let in someone else too.
 */
export async function createRoom(
  fetch: typeof globalThis.fetch,
  storage: string,
  slug: string,
  input: RoomInput,
  { resume = false, solidOs = false }: { resume?: boolean; solidOs?: boolean } = {},
): Promise<ChatDocument> {
  if (solidOs && resume) throw new ChatModelError("invalid-input");
  const base = roomContainer(storage);
  const room = `${base}chat/rooms/${segment(slug)}/`;
  const dataset = solidOs ? buildSolidOsRoom(room, input) : await buildRoomV2(room, input);
  await ensureContainer(fetch, base, `${base}chat/`);
  await ensureContainer(fetch, base, `${base}chat/rooms/`);
  // `resume` finishes a room in the caller's own storage whose creation was interrupted after
  // the container was claimed: existing container, ACL or index are kept, never overwritten.
  const tolerated = (response: Response) =>
    resume && containerExists(response) ? response : checked(response);
  const claim = async (container: string) => {
    const answer = await scoped(fetch, base)(container, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: `<${NS.LDP}BasicContainer>; rel="type"`,
      },
      body: "",
    });
    // Community Solid Server answers 409, not 412, for a room that is already there. Say 412, so
    // the caller tries its next name; a 409 that names another conflict still surfaces.
    if (
      !resume &&
      answer.status === 409 &&
      (await scoped(fetch, base)(container, { method: "HEAD" })).ok
    )
      throw new ChatIoError(412, answer.headers.get("etag"));
    const response = tolerated(answer);
    let aclRef = response.ok ? aclLink(response.headers.get("link")) : undefined;
    if (!aclRef) {
      const discovery = checked(await scoped(fetch, base)(container, { method: "HEAD" }));
      aclRef = aclLink(discovery.headers.get("link"));
    }
    if (!aclRef) throw new ChatModelError("invalid-input");
    return assertWithinPodScope(base, new URL(aclRef, container).href);
  };
  const aclUrl = await claim(room);
  const create = async (target: string, data: Store) => {
    try {
      return await saveChat(fetch, base, target, data, { ifNoneMatch: "*" });
    } catch (error) {
      if (resume && error instanceof ChatIoError && error.status === 412) return null;
      throw error;
    }
  };
  const url = roomIndex(room);
  if (resume) {
    // An existing index decides what the room is; never touch its ACL on the caller's behalf.
    try {
      return await loadChat(fetch, base, url);
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
    }
  }
  let model: AccessModel;
  try {
    model = await modelFor(fetch, base, aclUrl);
    if (model === "acp") await assertFoldersClosed(fetch, base, room, input.creator, input.members);
  } catch (error) {
    // Nothing is in the folder just made: give its name back. A pod deletes only an empty one.
    if (!resume)
      await scoped(fetch, base)(room, { method: "DELETE" })
        .then(checked)
        .catch(() => undefined);
    throw error;
  }
  if (solidOs) {
    // One shared document per day. Only the people chosen can read and append.
    assertWithinPodScope(room, aclUrl);
    const rules = buildRoomAcl(room, aclUrl, input.creator, input.members, "v1");
    await create(aclUrl, rulesFor(model, room, aclUrl, rules));
    return { url, dataset, etag: await create(url, dataset) };
  }
  const rootAcl = await create(
    aclUrl,
    rulesFor(model, room, aclUrl, buildRoomAcl(room, aclUrl, input.creator, input.members, "v2")),
  );
  if (rootAcl === null) {
    const existing = await loadChat(fetch, base, aclUrl);
    // Members may only read the root: any other mode (Append, Write, Control or unknown) for
    // anyone but the owner refuses, typed or not, since some WAC servers honour untyped rules.
    if (letsOthersWrite(model, room, aclUrl, existing.dataset, input.creator))
      throw new ChatModelError("unsafe-acl");
    if (model === "acp")
      await syncAcl(fetch, base, room, (acl) =>
        buildRoomAcl(room, acl, input.creator, input.members, "v2"),
      );
  }
  await ensureContainer(fetch, base, `${room}members/`);
  for (const member of new Set([input.creator, ...input.members])) {
    const container = await memberContainer(room, member);
    const acl = await claim(container);
    const rules = buildRoomAcl(container, acl, input.creator, input.members, "v2", member);
    // What an earlier attempt left may be WAC rules, which an ACP server does not follow.
    if ((await create(acl, rulesFor(model, container, acl, rules))) === null && model === "acp")
      await syncAcl(fetch, base, container, () => rules);
  }
  const etag = await create(url, dataset);
  if (etag === null && resume) return loadChat(fetch, base, url);
  return { url, dataset, etag };
}
/**
 * The ACL a container advertises, read with HEAD; never guessed. It must lie inside the pod and
 * inside the container it governs (as `<container>.acl` does), so a recheck of one room or member
 * folder never writes rules into a document elsewhere in the pod.
 */
async function advertisedAcl(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
): Promise<string> {
  const response = checked(await scoped(fetch, base)(container, { method: "HEAD" }));
  const ref = aclLink(response.headers.get("link"));
  if (!ref) throw new ChatModelError("invalid-input");
  const acl = assertWithinPodScope(base, new URL(ref, container).href);
  return assertWithinPodScope(container, acl);
}
/**
 * Bring an ACL's Chat-owned rules (`#owner`, `#members`, `#writer`) to the ones `build` returns,
 * said in the server's own access model, conditional on the version that was read. Every other rule in the document is kept as it is:
 * only the pod owner holds Control, so those are grants the owner made by other means (finding
 * 4). Nothing is written when the owned rules already match. Returns the document as it now is.
 */
async function syncAcl(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  build: (acl: string, current: Store) => Store | Promise<Store>,
  vouched?: Set<string>,
): Promise<FolderRules> {
  const acl = await advertisedAcl(fetch, base, container);
  const { document, condition } = await optionalCondition(fetch, base, acl);
  for (const person of namedPeople(acl, document.dataset)) vouched?.add(person);
  const owned = managedStatement(acl);
  const model = await modelFor(fetch, base, acl);
  const built = rulesFor(model, container, acl, await build(acl, document.dataset));
  const kept = new Store();
  let stale = 0;
  let same = 0;
  for (const quad of document.dataset) {
    if (built.has(quad)) same++;
    else if (!owned(quad)) kept.add(quad);
    else stale++;
  }
  if (!stale && same === built.size)
    return { folder: container, document: acl, dataset: document.dataset };
  const dataset = new Store([...kept, ...built]);
  await saveChat(fetch, base, acl, dataset, condition);
  return { folder: container, document: acl, dataset };
}
/**
 * Whom rules Chat does not own let into a room, among the people `counts` picks and those no rule
 * names. `rules` are those of the room and its member folders. Under WAC each folder's own rules
 * replace those above, so only these matter. Under ACP the rules of every folder above add to them.
 */
async function roomOpenings(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  rules: readonly FolderRules[],
  counts: (person: string) => boolean,
): Promise<Opening[]> {
  const openings: Opening[] = [];
  const room = rules.find(({ folder }) => folder === container) as FolderRules;
  const inside = rules.filter((folder) => folder !== room);
  if ((await modelFor(fetch, base, room.document)) === "wac")
    openings.push(...rules.flatMap((folder) => wacOpenings(folder, counts)));
  else {
    const folders = [...foldersAbove(base, container), `${container}members/`];
    const above = await readRules(fetch, base, folders);
    const members = above.pop() as FolderRules;
    openings.push(
      ...acpOpenings(above, room, counts),
      ...inside.flatMap((folder) => acpOpenings([...above, room, members], folder, counts)),
    );
  }
  // Each member folder repeats what the folders above it say.
  return [...new Map(openings.map((found) => [JSON.stringify(found), found])).values()];
}
/**
 * Rejects with `folder-shared` when anyone but these people can read the room, so that nobody is
 * brought into a conversation that others can read. Somebody the owner named in the room's own
 * rules was given that room on purpose, and does not count.
 */
async function assertRoomClosed(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  rules: readonly FolderRules[],
  people: readonly string[],
): Promise<void> {
  const inside = new Set(people);
  const found = await roomOpenings(fetch, base, container, rules, (one) => !inside.has(one));
  const others = found.filter(({ folder, to }) => to !== "people" || !folder.startsWith(container));
  if (others.length) throw openTo("folder-shared", others);
}
/**
 * Rejects with `access-elsewhere` when rules Chat does not own let someone in (see
 * `roomOpenings`) though the room's own rules, as `reconcile` left them, are right.
 */
async function assertShutOut(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  rules: readonly FolderRules[],
  counts: (person: string) => boolean,
): Promise<void> {
  const openings = await roomOpenings(fetch, base, container, rules, counts).catch((error) => {
    throw unverified(error);
  });
  if (openings.length) throw openTo("access-elsewhere", openings);
}
/** `list-changed`, naming the people the member list has whom the owner never let in. */
function listChanged(strangers: readonly string[]): ChatModelError {
  const error = new ChatModelError("list-changed");
  error.people = strangers;
  return error;
}
/**
 * The people of `listed` whom the owner never let in. Anyone who may write in a room's folder can
 * change its member list, but only the owner its access rules: somebody the list has and none of
 * Chat's rules name was put there by someone else. `vouched` holds the people known to be let in
 * already, and gains those the rules name.
 */
async function findStrangers(
  fetch: typeof globalThis.fetch,
  base: string,
  folders: readonly string[],
  listed: Iterable<string>,
  vouched: Set<string>,
): Promise<string[]> {
  const people = [...listed];
  const missing = () => people.filter((person) => !vouched.has(person));
  for (const folder of folders) {
    if (!missing().length) break;
    try {
      const acl = await advertisedAcl(fetch, base, folder);
      const { dataset } = (await optionalCondition(fetch, base, acl)).document;
      for (const person of namedPeople(acl, dataset)) vouched.add(person);
    } catch (error) {
      if (!notFound(error)) throw error;
    }
  }
  return missing();
}
/** The folder names Chat gives member containers (see `memberContainer`): 32 hex digits. */
const MEMBER_FOLDER = /^[a-f0-9]{32}\/$/;
/**
 * The owner of a member folder the descriptor does not name: the agent its `#writer` rule names
 * who is listed and whose own member container this folder is. A folder's name is derived from
 * its owner's WebID, so at most one agent qualifies however many the rule names; every other
 * agent of the rule is dropped.
 */
async function folderOwner(
  room: string,
  folder: string,
  acl: string,
  dataset: Store,
  listed: ReadonlySet<string>,
): Promise<string | undefined> {
  for (const agent of writers(acl, dataset))
    if (listed.has(agent) && (await memberContainer(room, agent)) === folder) return agent;
  return undefined;
}
const notFound = (error: unknown) => error instanceof ChatIoError && error.status === 404;
/** The most people one call may add, so a single request cannot fan out without bound. */
export const MAX_PEOPLE_PER_ADD = 50;
/** Attempts when a concurrent change wins a conditional write (HTTP 412). */
const ADD_ATTEMPTS = 3;
/** Passes of the reconcile sweep while the descriptor keeps changing underneath it. */
const RECONCILE_PASSES = 3;
/**
 * The ACLs an add rewrote, across every attempt: member container or room URL to the owner of
 * the member container (undefined for the room).
 */
type Granted = Map<string, string | undefined>;
/** `access-unverified`, carrying the failure that led to it (if any) as `cause`. */
function unverified(cause?: unknown): ChatModelError {
  const error = new ChatModelError("access-unverified");
  if (cause !== undefined) error.cause = cause;
  return error;
}
/**
 * Add people to a member-container (v2) room the actor created. Access comes first: each new
 * member gets their own container (Write for them, Read for everyone), every existing member
 * container and the room grant Read to the full list, and only then does the descriptor list
 * them, so a listed member can always read and post. Only the rules Chat owns are changed in
 * each ACL; rules the owner added by other means stay.
 *
 * Every write is conditional. When a concurrent change wins one (412), the whole add reruns from
 * a fresh descriptor. Whatever the outcome, once any ACL was touched the access is rechecked
 * against the descriptor as it is then: every ACL any attempt rewrote, the room's, every listed
 * member container's and every other folder under `members/` is read back and, where it differs,
 * rewritten to the listed people. So a concurrent add's failed cleanup cannot leave a listed
 * member without access, and a failed add leaves no reader or writer who is not listed.
 *
 * Rejects with `folder-shared`, with nothing changed, when somebody who would not be a member can
 * read the room (see `assertRoomClosed`), and with `list-changed` when the list has somebody the
 * owner never let in (see `findStrangers`): adding others must not let them in too.
 *
 * When that recheck cannot confirm every ACL, the call rejects with `access-unverified` (the
 * original failure, if any, is its `cause`): the caller must not report either outcome as final,
 * and `repairRoomAccess` runs the recheck again.
 */
export async function addRoomMembers(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
  people: readonly string[],
): Promise<{ document: ChatDocument; added: string[] }> {
  if (people.length > MAX_PEOPLE_PER_ADD) throw new ChatModelError("too-many");
  const wanted = [...new Set(people.map(httpIri))];
  const base = roomContainer(storage);
  const container = assertWithinPodScope(base, roomContainer(room));
  const granted: Granted = new Map();
  const vouched = new Set([actor, ...wanted]);
  for (let attempt = 1; ; attempt++) {
    let result: { document: ChatDocument; added: string[] };
    try {
      result = await addOnce(fetch, base, container, actor, wanted, granted, vouched);
    } catch (error) {
      const conflict = error instanceof ChatIoError && error.status === 412;
      if (conflict && attempt < ADD_ATTEMPTS) continue;
      if (granted.size && !(await reconcile(fetch, base, container, actor, granted, vouched, true)))
        throw unverified(error);
      throw error;
    }
    if (granted.size) {
      const confirmed = await reconcile(fetch, base, container, actor, granted, vouched);
      if (!confirmed) throw unverified();
      if (confirmed.strangers.length) throw listChanged(confirmed.strangers);
    }
    return result;
  }
}
/** A room the actor created, by its descriptor. */
async function createdRoom(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  actor: string,
) {
  const index = await loadChat(fetch, base, roomIndex(container));
  const layout = await readRoomLayout(container, index.dataset);
  const containers = layout?.memberContainers;
  if (!layout || !containers) throw new ChatModelError("invalid-input");
  if (layout.creator !== actor) throw new ChatModelError("not-author");
  return { layout, containers };
}
/**
 * Bring the rules of a room that was made with WAC rules on an ACP pod, whose server ignores
 * them, to what they were meant to say, so that its members can open it. For use without the
 * owner asking: the people let in are those the old rules name, which only the owner could write.
 * Resolves to false, with nothing changed, when the member list says otherwise, and rejects with
 * `folder-shared`, with nothing changed, when others can read the room. A room without such rules
 * is left alone. Rejects too when the pod could not be asked or the change not confirmed.
 */
export async function mendRoomAccess(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
): Promise<boolean> {
  const base = roomContainer(storage);
  const container = assertWithinPodScope(base, roomContainer(room));
  const document = await advertisedAcl(fetch, base, container);
  if ((await modelFor(fetch, base, document)) === "wac") return true;
  const { layout, containers } = await createdRoom(fetch, base, container, actor);
  const folders = await readRules(fetch, base, [container, ...containers.map(({ url }) => url)]);
  const old = folders.flatMap((rules) => wacMembers(rules) ?? []);
  if (!old.length) return true;
  const listed = new Set([actor, ...layout.members]);
  if (old.some((people) => people.size !== listed.size || [...people].some((p) => !listed.has(p))))
    return false;
  await assertRoomClosed(fetch, base, container, folders, [...listed]);
  if (!(await reconcile(fetch, base, container, actor, new Map(), listed))) throw unverified();
  return true;
}
/**
 * Recheck a room the actor created: every ACL under it is brought to the people the descriptor
 * lists (see `addRoomMembers`). Rejects with `access-unverified` when that cannot be confirmed,
 * with `list-changed` when the list has people the owner never let in, who are not let in now
 * either unless `allowed` names them, and with `access-elsewhere` when access is as it should be,
 * but rules the owner made let in someone else too.
 */
export async function repairRoomAccess(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
  allowed: readonly string[] = [],
): Promise<ChatDocument> {
  const base = roomContainer(storage);
  const container = assertWithinPodScope(base, roomContainer(room));
  await createdRoom(fetch, base, container, actor);
  const vouched = new Set([actor, ...allowed]);
  const confirmed = await reconcile(fetch, base, container, actor, new Map(), vouched);
  if (!confirmed) throw unverified();
  if (confirmed.strangers.length) throw listChanged(confirmed.strangers);
  const inside = new Set([actor, ...confirmed.members]);
  await assertShutOut(fetch, base, container, confirmed.rules, (person) => !inside.has(person));
  return loadChat(fetch, base, roomIndex(container));
}
/**
 * Take people off a member-container (v2) room the actor created. The member list changes first,
 * conditional on the version read (a concurrent change reruns it, three attempts), so no add or
 * recheck that starts afterwards can grant them anything again. Then access is brought to the
 * list as in `addRoomMembers`: the people removed lose Read on the room and on every member
 * folder, and Write on their own folder. That folder stays described, so what they posted while
 * members remains readable history. Only the rules Chat owns change; other rules stay.
 *
 * When the member-list write fails with an unknown outcome, access is rechecked and the list read
 * again: if it no longer names them, the write landed and the call succeeds.
 * Someone the list no longer names is still checked: an earlier removal may not have got so far.
 * When access cannot be confirmed afterwards (or the member-list write failed in a way that
 * leaves its outcome unknown and the recheck fails too), the call rejects with
 * `access-unverified`: they may still read the room until `repairRoomAccess` confirms.
 * `access-elsewhere` means the room is right, but a rule the owner made on a folder still lets
 * them in; only changing that rule helps. `list-changed` means they are out, and that the list
 * has somebody else the owner never let in (see `findStrangers`).
 */
export async function removeRoomMembers(
  fetch: typeof globalThis.fetch,
  storage: string,
  room: string,
  actor: string,
  people: readonly string[],
): Promise<{ document: ChatDocument; removed: string[] }> {
  if (people.length > MAX_PEOPLE_PER_ADD) throw new ChatModelError("too-many");
  const unwanted = [...new Set(people.map(httpIri))];
  const isUnwanted = (person: string) => unwanted.includes(person);
  // The creator holds Control through the owner rule; Chat never takes it off the list.
  if (unwanted.includes(actor)) throw new ChatModelError("invalid-input");
  const base = roomContainer(storage);
  const container = assertWithinPodScope(base, roomContainer(room));
  const vouched = new Set([actor]);
  const settle = async (confirmed: Reconciled) => {
    await assertShutOut(fetch, base, container, confirmed.rules, isUnwanted);
    if (confirmed.strangers.length) throw listChanged(confirmed.strangers);
  };
  for (let attempt = 1; ; attempt++) {
    const index = await loadChat(fetch, base, roomIndex(container));
    const layout = await readRoomLayout(container, index.dataset);
    if (!layout || layout.memberContainers === undefined || layout.name === "")
      throw new ChatModelError("invalid-input");
    if (layout.creator !== actor) throw new ChatModelError("not-author");
    const removed = unwanted.filter((person) => layout.members.includes(person));
    if (!removed.length) {
      const confirmed = await reconcile(fetch, base, container, actor, new Map(), vouched);
      if (!confirmed) throw unverified();
      await settle(confirmed);
      return { document: index, removed };
    }
    const ifMatch = strongEtag(index.etag);
    const granted: Granted = new Map();
    for (const person of removed) granted.set(await memberContainer(container, person), person);
    const dataset = new Store([...index.dataset]);
    unlistMembers(dataset, container, removed);
    let etag: string | null;
    try {
      etag = await saveChat(fetch, base, index.url, dataset, { ifMatch });
    } catch (error) {
      if (error instanceof ChatIoError && error.status === 412 && attempt < ADD_ATTEMPTS) continue;
      // The write may have landed: access follows whatever the list is now.
      const confirmed = await reconcile(fetch, base, container, actor, granted, vouched);
      if (!confirmed) throw unverified(error);
      // Access is confirmed for the list as it is now. If that list no longer names them, the
      // write landed and the removal is done; otherwise it did not, and the failure stands.
      const now = await loadChat(fetch, base, index.url).catch(() => undefined);
      const listed = now && (await readRoomLayout(container, now.dataset))?.members;
      // Not known to have failed either: the room stays marked for a check.
      if (!now || !listed) throw unverified(error);
      if (removed.some((person) => listed.includes(person))) throw error;
      await settle(confirmed);
      return { document: now, removed };
    }
    const confirmed = await reconcile(fetch, base, container, actor, granted, vouched);
    if (!confirmed) throw unverified();
    await settle(confirmed);
    return { document: { url: index.url, dataset, etag }, removed };
  }
}
async function addOnce(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  actor: string,
  wanted: readonly string[],
  granted: Granted,
  vouched: Set<string>,
): Promise<{ document: ChatDocument; added: string[] }> {
  const index = await loadChat(fetch, base, roomIndex(container));
  const layout = await readRoomLayout(container, index.dataset);
  // Direct messages (unnamed rooms) stay between their two people.
  if (!layout || layout.memberContainers === undefined || layout.name === "")
    throw new ChatModelError("invalid-input");
  if (layout.creator !== actor) throw new ChatModelError("not-author");
  const listed = new Set([actor, ...layout.members]);
  const added = wanted.filter((person) => !listed.has(person));
  if (!added.length) return { document: index, added };
  // The descriptor is written last and conditionally: refuse before any grant if it cannot be.
  const ifMatch = strongEtag(index.etag);
  const members = [...listed, ...added].filter((member) => member !== actor);
  const own = [container, ...layout.memberContainers.map(({ url }) => url)];
  const rules = await readRules(fetch, base, own);
  for (const { document, dataset } of rules)
    for (const person of namedPeople(document, dataset)) vouched.add(person);
  const strangers = [...listed].filter((person) => !vouched.has(person));
  if (strangers.length) throw listChanged(strangers);
  await assertRoomClosed(fetch, base, container, rules, [actor, ...members]);
  // Security L3: every grant below comes from the list read above. If the list changed since
  // (another tab removed someone), writing it could give a removed person access again after
  // their removal's recheck. So each ACL sync is preceded by a fresh read of the descriptor, and
  // a different version aborts the attempt as a conflict: the add reruns from the new list. Only
  // a write already in flight when the list changes can still carry the old list; the rerun (or
  // the recheck after a failed add) takes that grant away again.
  const current = async () => {
    const now = await loadChat(fetch, base, index.url);
    if (now.etag !== index.etag) throw new ChatIoError(412, now.etag);
  };
  for (const member of added) {
    const own = await memberContainer(container, member);
    await ensureContainer(fetch, base, own);
    granted.set(own, member);
    await current();
    await syncAcl(
      fetch,
      base,
      own,
      (acl) => buildRoomAcl(own, acl, actor, members, "v2", member),
      vouched,
    );
  }
  for (const { url, owner } of layout.memberContainers) {
    await current();
    granted.set(url, owner);
    await syncAcl(
      fetch,
      base,
      url,
      (acl) => buildRoomAcl(url, acl, actor, members, "v2", owner),
      vouched,
    );
  }
  await current();
  granted.set(container, undefined);
  await syncAcl(
    fetch,
    base,
    container,
    (acl) => buildRoomAcl(container, acl, actor, members, "v2"),
    vouched,
  );
  const dataset = new Store([...index.dataset]);
  await listMembers(dataset, container, added);
  const etag = await saveChat(fetch, base, index.url, dataset, { ifMatch });
  return { document: { url: index.url, dataset, etag }, added };
}
/**
 * The member folders directly under the room's `members/`, as the pod lists them. Only names
 * Chat itself gives a member container count: a folder the owner made there for another purpose
 * is not Chat's to manage.
 */
async function memberFolders(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
): Promise<string[]> {
  const folder = `${container}members/`;
  const listing = await loadChat(fetch, base, folder);
  return [...new Container(folder, listing.dataset, DataFactory).contains]
    .map((child) => child.id)
    .filter((url) => url.startsWith(folder) && MEMBER_FOLDER.test(url.slice(folder.length)));
}
/**
 * Delete the folder a failed add made for someone who is still not listed, when it is empty and
 * nobody was given Write on it since. Conditional on the listing that showed it empty.
 */
async function removeEmptyFolder(
  fetch: typeof globalThis.fetch,
  base: string,
  url: string,
): Promise<void> {
  const acl = await advertisedAcl(fetch, base, url);
  const rules = await optionalCondition(fetch, base, acl);
  if (writers(acl, rules.document.dataset).size) return;
  const listing = await loadChat(fetch, base, url);
  if (new Container(url, listing.dataset, DataFactory).contains.size) return;
  checked(
    await scoped(fetch, base)(url, {
      method: "DELETE",
      headers: conditions({ ifMatch: strongEtag(listing.etag) }),
    }),
  );
}
/** What an access recheck confirmed. */
interface Reconciled {
  /** The people listed and let in, but for the owner. */
  members: readonly string[];
  /** The people listed whom the owner never let in, and who were not let in now. */
  strangers: readonly string[];
  /** The rules of the room and every member folder. */
  rules: FolderRules[];
}
/**
 * The access recheck. Reads the descriptor afresh (so a concurrent add that succeeded keeps its
 * grants) and brings the Chat-owned rules of every ACL to the people it lists: the given ACLs,
 * the room's, every listed member container's, and every other folder under `members/` (left by
 * an earlier add whose cleanup failed). A member container's owner keeps Write only while listed;
 * for a folder whose owner is not known, the listed agent of its `#writer` rule whose member
 * container it is stands in (see `folderOwner`). An ACL
 * that already matches is not written. A listed member's container that is missing is created
 * again. When the descriptor changed during the sweep, it runs again with the new list (bounded).
 *
 * People on the list whom neither `vouched` nor the rules as they were name are given nothing (see
 * `findStrangers`).
 *
 * Returns the people listed and the rules of every folder, but only when the descriptor was read,
 * every ACL was confirmed or rewritten, and the descriptor was unchanged afterwards. When the descriptor cannot be read nothing is rewritten,
 * since guessing the list could remove a listed member's access.
 *
 * With `tidy`, a confirmed sweep ends by deleting the empty folders in `granted` whose owner is
 * not listed (best effort).
 */
async function reconcile(
  fetch: typeof globalThis.fetch,
  base: string,
  container: string,
  actor: string,
  granted: Granted,
  vouched: Set<string>,
  tidy = false,
): Promise<Reconciled | undefined> {
  const described = async () => {
    try {
      const index = await loadChat(fetch, base, roomIndex(container));
      const layout = await readRoomLayout(container, index.dataset);
      const containers = layout?.memberContainers;
      return layout && containers ? { etag: index.etag, layout, containers } : undefined;
    } catch {
      return undefined;
    }
  };
  let current = await described();
  for (let pass = 0; current && pass < RECONCILE_PASSES; pass++) {
    let strangers: string[];
    try {
      const own = [container, ...current.containers.map(({ url }) => url)];
      strangers = await findStrangers(fetch, base, own, current.layout.members, vouched);
    } catch {
      return undefined;
    }
    const listed = new Set(current.layout.members.filter((member) => !strangers.includes(member)));
    const members = [...listed].filter((member) => member !== actor);
    const known = new Set(current.containers.map(({ url }) => url));
    // `null`: a folder found under `members/` whose owner is not known.
    const targets = new Map<string, string | undefined | null>(granted);
    targets.set(container, undefined);
    for (const { url, owner } of current.containers) targets.set(url, owner);
    let confirmed = true;
    const rules: FolderRules[] = [];
    try {
      for (const url of await memberFolders(fetch, base, container))
        if (!targets.has(url)) targets.set(url, null);
    } catch {
      confirmed = false;
    }
    const sync = (url: string, owner: string | undefined | null) =>
      syncAcl(
        fetch,
        base,
        url,
        async (acl, existing) => {
          const writer =
            owner === null ? await folderOwner(container, url, acl, existing, listed) : owner;
          return buildRoomAcl(
            url,
            acl,
            actor,
            members,
            "v2",
            writer !== undefined && listed.has(writer) ? writer : undefined,
          );
        },
        vouched,
      );
    for (const [url, owner] of targets) {
      try {
        rules.push(await sync(url, owner));
      } catch (error) {
        // A folder that is gone grants nothing. A listed member's is needed: make it again.
        if (!notFound(error) || url === container) confirmed = false;
        else if (known.has(url)) {
          try {
            await ensureContainer(fetch, base, url);
            rules.push(await sync(url, owner));
          } catch {
            confirmed = false;
          }
        }
        // Best effort: the remaining ACLs are still reconciled.
      }
    }
    const next = await described();
    if (next?.etag === current.etag) {
      const result = confirmed ? { members, strangers, rules } : undefined;
      if (!result || !tidy) return result;
      let removed = false;
      for (const [url, owner] of granted)
        if (owner !== undefined && !listed.has(owner) && !known.has(url)) {
          await removeEmptyFolder(fetch, base, url).catch(() => undefined);
          removed = true;
        }
      if (!removed) return result;
      // Another add may have listed that person between the check and the delete (a folder's
      // ETag does not move with its ACL). Look once more: a changed list gets another sweep,
      // which makes a listed member's folder again.
      const after = await described();
      if (after?.etag === current.etag) return result;
      current = after;
      continue;
    }
    current = next;
  }
  return undefined;
}
