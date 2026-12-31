// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)

import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  createPodScopedFetch,
  isWithinPodRoot,
  isWithinPodScope,
  refuseRedirects,
} from "@jeswr/guarded-fetch";
import { createInboxReader, withAbortSignal } from "@jeswr/pod-access/notify";
import { AddressSet } from "../../../../lib/chat-blocked";
import {
  type ConcurrentMapper,
  createConcurrentMapper,
  mapConcurrent,
} from "../../../../lib/parallel";
import { ownerOnlyContainers } from "../../../../lib/private-container";
import { encodeRef } from "../../../../lib/refs";
import type { PodSession } from "../../../../lib/session/pod-session";
import {
  addRoomMembers as addModelRoomMembers,
  type BlockedList,
  ChatIoError,
  type ChatMessage,
  ChatModelError,
  castVote,
  closeOwnPoll,
  countUnread,
  countVotes,
  createRoom as createModelRoom,
  dayUrl,
  deleteAttachment as deleteModelAttachment,
  deleteOwnMessage,
  httpIri,
  isStrongEtag,
  loadBlocked,
  loadChat,
  loadDayAfter,
  loadDayBefore,
  loadLatestMessage,
  loadMessages,
  loadRoom,
  loadRooms,
  loadStarred,
  MAX_LATEST_FOLDERS,
  MAX_ROOM_DESCRIPTION,
  type MemberContainer,
  memberDocument,
  mendRoomAccess,
  messageResource,
  type PollInput,
  type PollVote,
  type Reaction,
  type RoomAboutInput,
  react,
  reactionDocument,
  reactToSolidOsMessage,
  readMessages,
  readReactions,
  type readRoom,
  readRoomLayout,
  readVotes,
  removeJoinedRoom,
  removeMessage,
  removeRoomMembers as removeModelRoomMembers,
  repairRoomAccess as repairModelRoomAccess,
  reviseSolidOsMessage,
  roomContainer,
  roomIndex,
  type StarChange,
  type StarredMessage,
  saveBlocked,
  saveJoinedRoom,
  saveMessageEdit,
  saveMessageTask,
  saveRoomAbout,
  saveSolidOsDetails,
  saveStarred,
  sendMessage,
  sharesReceipts,
  sharesTyping,
  solidOsDay,
  strongEtag,
  unreact,
  uploadAttachment,
  type VoteRecord,
} from "../model";
import { copyMessageTask, loadProfile, loadRoomFiles, type PersonProfile } from "../model/extras";
import { addSolidOsReactions, solidOsResource } from "../model/long-chat";
import type { Participation } from "../model/participation";
import type { SharedSettings, SolidOsChanges } from "../model/solid-os-settings";
import {
  evaluateQuery,
  MAX_MESSAGE_FIELD_LENGTH,
  MAX_MESSAGE_ID_LENGTH,
  MAX_MESSAGE_TEXT_LENGTH,
  MAX_MESSAGES,
  parseQuery,
  type SearchMessage,
  type SearchSnippet,
} from "../search";
import { hasLink } from "../search/match";
import { attachmentLinks, messagePlainText, personLabel } from "../text";
import { aggregateReactions, type ReactionSummary } from "../timeline";
import { classifyChatError } from "./errors";
import {
  deliverInvitations,
  deliveryFetch,
  INBOX_SCAN_LIMIT,
  type InboxCut,
  type InvitationDelivery,
  type InvitationRoomCache,
  type InvitationScan,
  readInvitations,
  solidOsInvitation,
} from "./invitations";
import { DocumentMarks } from "./marks";
import { anonymousFetch, photoReach, readPhoto } from "./photo";
import { PreferencesStore } from "./preferences-store";
import { Receipts } from "./receipts";
import {
  MAX_REMOTE_FOLDERS,
  MAX_REMOTE_LIST,
  MAX_REMOTE_MESSAGES,
  MAX_REMOTE_NAME,
  MAX_REMOTE_TEXT,
  plainLine,
  publicHost,
  REMOTE_FILE_TIMEOUT_MS,
  type RemoteFetchOptions,
  RemoteRoomError,
  RoomGrants,
  remoteRoom,
  remoteRoomFetch,
  withinDay,
} from "./remote";
import { deliverReport, type Report } from "./report";
import { findSolidOsChats, registerSolidOsChat } from "./solidos";
import { Typing } from "./typing";

export interface Room {
  url: string;
  name: string;
  members: string[];
  /** What the room is about, in its creator's words. */
  description?: string;
  creator: string | undefined;
  created: string | undefined;
  memberContainers?: MemberContainer[];
  /** Folders of people taken off the list: their history, which only the creator may moderate. */
  formerContainers?: MemberContainer[];
  /** A SolidOS LongChat. Its messages share one appendable document per day. */
  solidOs?: true;
  /** Recorded visits, independent of membership or access. */
  participants?: Participation[];
  sharedSettings?: SharedSettings;
  /** Kept in somebody else's pod, which serves whatever it likes: its owner controls never show. */
  remote?: true;
  isDirect: boolean;
  /**
   * In a room in another pod, the one person it says it is shared with. Only `isDirect` says that
   * it really is the conversation with them (see `ChatClient.directOf`).
   */
  claimedPartner?: string;
  lastActivity?: Date;
}
export interface CreatedRoom extends Room {
  invitations: InvitationDelivery[];
  /** The room exists but could not be added to the owner's private type index. */
  registrationFailed?: true;
}
/** What this device remembers of a room in another pod, to name it before it is opened again. */
export interface KnownRoom {
  name: string;
  /** The other person, in a direct message. */
  partner?: string;
}
/** A joined room that can't be shown for now; `error` is undefined while it is being opened. */
export interface UnreadableRoom {
  url: string;
  error: unknown;
  known?: KnownRoom | undefined;
}
export type JoinedRoom = Room | UnreadableRoom;
/** A room in another pod the person has not opened in this session. */
export const isClosedRoom = (room: JoinedRoom): boolean =>
  "error" in room && remoteRefusal(room.error) === "closed";
/** Why Chat kept away from a room in another pod, wherever in a failed read that is said. */
export function remoteRefusal(error: unknown): RemoteRoomError["code"] | undefined {
  for (let cause = error, depth = 0; cause instanceof Error && depth < 4; depth++) {
    if (cause instanceof RemoteRoomError) return cause.code;
    cause = cause.cause;
  }
  return undefined;
}
export interface Message extends ChatMessage {
  deleted: boolean;
  edited: boolean;
  reactions: ReactionSummary[];
  /** In a poll: who chose what, without the people who are blocked. */
  votes?: PollVote[];
}
/** What the conversation list says about one room, from the days its unread count reads. */
export interface RoomSummary {
  unread: number;
  /** The newest message of those days that still has text, the account's own included. */
  latest?: Message;
  /** Whether the room has older days, so a room without a `latest` may still have messages. */
  older: boolean;
}
/** Most rooms whose latest message is looked for outside the days the unread count reads. */
export const MAX_QUIET_ROOMS = 20;
export interface ChatSearchOptions {
  days?: number;
  maxRooms?: number;
  timeZone: string;
  signal?: AbortSignal | undefined;
}
/** A searched room; direct messages carry their members so the UI can name the other person. */
export interface ChatSearchRoom {
  url: string;
  name: string;
  isDirect: boolean;
  members: string[];
}
export interface ChatSearchResult {
  results: {
    room: ChatSearchRoom;
    message: Message;
    snippet: SearchSnippet;
    score: number;
  }[];
  searchedRooms: number;
  skipped: ChatSearchRoom[];
  truncated: boolean;
  truncationReasons: ("rooms" | "days" | "results" | "records")[];
  searchedDays: number;
  droppedRecords: number;
}
export class ChatClientError extends Error {
  override name = "ChatClientError";
  constructor(readonly code: "not-own-message" | "missing-message" | "direct-room-collision") {
    super(
      code === "direct-room-collision"
        ? "The direct message address is occupied by an unavailable or different conversation. Try again later."
        : `Chat: ${code}`,
    );
  }
}
function displayMessage(message: ChatMessage): Message {
  const deleted = message.tombstone || message.deletedAt !== undefined;
  return {
    ...message,
    content: deleted ? "Message deleted" : message.content,
    deleted,
    edited: !deleted && message.updated !== undefined,
    reactions: [],
  };
}
/** Whether a file in the room's Files list is one `webId` attached (and so may delete). */
export function ownAttachment(room: Room, webId: string, file: string): boolean {
  const own = room.memberContainers?.find((member) => member.owner === webId);
  return !!own && directlyIn(own.url, file);
}
/**
 * Whether `webId` created the room and the file is one a former member attached, so they may
 * delete it as moderation (see `deleteAttachment` with `moderate`).
 */
export function formerAttachment(room: Room, webId: string, file: string): boolean {
  return (
    !room.remote &&
    room.creator === webId &&
    !!room.formerContainers?.some((folder) => directlyIn(folder.url, file))
  );
}
function directlyIn(folder: string, file: string): boolean {
  return file.startsWith(folder) && !file.slice(folder.length).includes("/");
}
function roomResult(url: string, room: NonNullable<ReturnType<typeof readRoom>>): Room {
  return {
    url: roomContainer(url),
    name: room.name,
    ...(room.description !== undefined ? { description: room.description } : {}),
    members: room.members,
    creator: room.creator,
    created: room.created,
    ...(room.memberContainers !== undefined ? { memberContainers: room.memberContainers } : {}),
    ...(room.formerContainers !== undefined ? { formerContainers: room.formerContainers } : {}),
    ...(room.solidOs ? { solidOs: true as const } : {}),
    ...(room.participants && { participants: room.participants }),
    ...(room.sharedSettings && { sharedSettings: room.sharedSettings }),
    isDirect: room.members.length === 2 && (room.name === "" || room.name.startsWith("dm:")),
  };
}
/** What to call a room that is not a direct conversation; one elsewhere without a name, by its host. */
export function roomTitle(room: Pick<Room, "url" | "name" | "remote">): string {
  if (room.name) return room.name;
  return room.remote ? `Conversation at ${new URL(room.url).host}` : "Untitled room";
}
/** What this device notes about the rules of the account's own rooms (see `ChatClient.mendRooms`). */
export interface MendingNotes {
  /** Whether a room is known to need no mending. */
  done(room: string): boolean;
  finished(room: string): void;
  /**
   * Its owner has to look at it: its member list is not who its old rules name, or (`open`) others
   * can read it, so that nobody was let in.
   */
  unsure(room: string, open?: boolean): void;
}
function visitNotes(): MendingNotes {
  const rooms = new Set<string>();
  return {
    done: (room) => rooms.has(room),
    finished: (room) => void rooms.add(room),
    unsure: () => {},
  };
}
export interface RoomFile {
  url: string;
  modified: string | undefined;
}
/** People asked for their profile in one session: a room can't point Chat at endless addresses. */
export const MAX_PROFILES = 500;
/** How long somebody's server may take to give their profile. */
export const PROFILE_TIMEOUT_MS = 5_000;
/** A profile that could not be read is asked for again after this, when it decides something. */
export const PROFILE_RETRY_MS = 60_000;
function slug(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48)
      .replace(/-$/, "") || "room"
  );
}
/**
 * A room in another pod as Chat shows it: a bounded name and member list, the reader kept in it.
 * Whom it says it is a direct conversation with is only a claim here.
 */
function remoteResult(room: Room, reader: string): Room {
  const partner =
    room.isDirect && room.members.includes(reader)
      ? room.members.find((member) => member !== reader)
      : undefined;
  const members = room.members.includes(reader)
    ? [reader, ...room.members.filter((member) => member !== reader)]
    : room.members;
  return {
    ...room,
    remote: true,
    name: room.isDirect ? "" : plainLine(room.name, MAX_REMOTE_NAME),
    ...(room.description !== undefined
      ? { description: plainLine(room.description, MAX_ROOM_DESCRIPTION) }
      : {}),
    members: members.slice(0, MAX_REMOTE_LIST),
    ...(room.participants && { participants: room.participants.slice(0, MAX_REMOTE_LIST) }),
    isDirect: false,
    ...(partner !== undefined ? { claimedPartner: partner } : {}),
  };
}
/** The newest messages of a page from another pod that belong to the room, each bounded. */
function remoteMessages(
  room: string,
  messages: readonly ChatMessage[],
  time: (message: ChatMessage) => string | undefined,
): ChatMessage[] {
  return messages
    .filter((message) => isWithinPodScope(roomContainer(room), message.id))
    .slice(-MAX_REMOTE_MESSAGES)
    .map(({ published: _claimed, ...message }, index, kept) => {
      const at = time(kept[index] as ChatMessage);
      return {
        ...message,
        content: message.content.slice(0, MAX_REMOTE_TEXT),
        ...(at === undefined ? {} : { published: at }),
      };
    })
    .sort(byTime);
}
const byTime = (a: ChatMessage, b: ChatMessage) =>
  (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id);
/** When a room was created, or undefined when its claim is not a usable day before `now`. */
function roomStart(claim: string | undefined, now: Date): Date | undefined {
  const created = new Date(claim ?? NaN);
  return Number.isFinite(created.getTime()) &&
    created.getUTCFullYear() >= 1 &&
    created.getUTCFullYear() <= 9999 &&
    created.getTime() <= now.getTime()
    ? created
    : undefined;
}
/** Reaction sources kept for toggles; least recently loaded documents are evicted first. */
const MAX_REACTION_SOURCES = 512;
/** Attach cancellation without changing the RDF model's fetch seam (pod-access's one helper). */
function abortableFetch(
  fetch: typeof globalThis.fetch,
  signal?: AbortSignal,
): typeof globalThis.fetch {
  return signal ? withAbortSignal(fetch, signal) : fetch;
}
export class ChatClient {
  readonly fetch: typeof globalThis.fetch;
  readonly preferences: PreferencesStore;
  /** How far each person has read, where the room and their settings let that be known. */
  readonly receipts: Receipts;
  /** Who is writing just now, where the room and their settings let that be known. */
  readonly typing: Typing;
  /** What the conversation on screen, and the list of conversations, last read (see `news`). */
  private readonly marks = { room: new DocumentMarks(), list: new DocumentMarks() };
  /** When something was last said in each room, for looking at the busiest first. */
  private readonly heardAt = new Map<string, number>();
  private readonly readMap = createConcurrentMapper();
  /** The open room's timeline starts before queued search and unread reads. */
  private readonly timelineMap: ConcurrentMapper = (items, work) =>
    this.readMap(items, work, { priority: true });
  private readonly reactionSources = new Map<string, Map<string, Reaction[]>>();
  private readonly known = new Map<string, Message>();
  private readonly profiles = new Map<string, Promise<PersonProfile>>();
  /** When a profile could not be read. */
  private readonly unread = new Map<string, number>();
  /** People only a room in another pod, or an old-format message, has named so far. */
  private readonly hearsay = new Set<string>();
  /** People listed in the account's own rooms, or chosen by the person to write to. */
  private readonly chosen = new Set<string>();
  /** Whether somebody is in the account's address book, where there is one to look in. */
  inContacts: ((webId: string) => Promise<boolean>) | undefined;
  private readonly resolvedNames = new Map<string, string>();
  mendingNotes: MendingNotes = visitNotes();
  /** The account's own rooms, on a pod whose access documents are not named as WAC's are. */
  private readonly doubtful = new Set<string>();
  private readonly mending = new Map<string, Promise<void>>();
  /** Rooms looked at in the background: one that failed is left for the next visit. */
  private readonly looked = new Set<string>();
  private mendQueue: Promise<void> = Promise.resolve();
  private invitationSignal = new AbortController().signal;
  private inboxTruncated: InboxCut = false;
  private invitationQueue: Promise<unknown> = Promise.resolve();
  private invitationScan:
    | {
        controller: AbortController;
        callers: number;
        pending: Promise<InvitationScan>;
        generation: number;
      }
    | undefined;
  /** Bumped by every join and leave: a scan started before one read the old room list. */
  private roomsGeneration = 0;
  private readonly invitationRooms: InvitationRoomCache = new Map();
  private readonly inboxReader;
  private joinedCache: JoinedRoom[] | undefined;
  /** One queue per other host, so a slow one holds up nothing but its own rooms. */
  private readonly hosts = new Map<string, ConcurrentMapper>();
  /** The account's own rooms as last read, for when the pod can't be reached. */
  private readonly ownRooms = new Map<string, Room>();
  /** Rooms in other pods read in this session, for the list and search. */
  private readonly remoteRooms = new Map<string, Room>();
  /** People whose reactions, unread messages and previews are left out (see `setBlocked`). */
  private blocked: ReadonlySet<string> = new Set();
  /** Each quiet room's latest message, looked up once: its older days rarely change. */
  private readonly quiet = new Map<string, Promise<Message | undefined>>();
  constructor(
    private readonly sessionFetch: typeof globalThis.fetch,
    readonly storageUrl: string,
    readonly webId: string,
    private readonly publicFetch: typeof globalThis.fetch = globalThis.fetch,
    displayName?: string,
    /**
     * `notifyAgents`: whether invitations go to people's inboxes. Without it (in-browser demo
     * pods have no reachable inboxes) nothing is sent and every invitee gets the invite link.
     */
    readonly notifyAgents = true,
    /** Rooms in other pods the person agreed to open (see `RoomGrants`). */
    readonly grants: RoomGrants = new RoomGrants(),
    /** How the session reaches the pod, which decides how a folder is shown to be private. */
    readonly mode: PodSession["mode"] = "solid",
  ) {
    this.fetch = createPodScopedFetch(roomContainer(storageUrl), {
      fetch: refuseRedirects(sessionFetch),
      maxRedirects: 0,
    });
    this.inboxReader = createInboxReader({
      fetch: withAbortSignal(sessionFetch, () => this.invitationSignal),
      readOther: solidOsInvitation,
      maxItems: INBOX_SCAN_LIMIT,
      // Each scan reads only children this client has not read, so an inbox over the limit is
      // read a page per scan and flooding cannot hide later invitations for good (sst-r0im), up
      // to the listing's byte budget: children past that cut are never listed, and the scan
      // says so (`listingCut`) instead of promising that later scans read further.
      remember: true,
      onTruncated: (_listed, _read, cut) => {
        this.inboxTruncated = cut;
      },
    });
    httpIri(webId);
    this.preferences = new PreferencesStore(this.fetch, storageUrl);
    this.receipts = new Receipts({
      webId,
      rooms: () => [
        ...this.ownRooms.values(),
        ...[...this.remoteRooms.values()].filter(({ url }) => this.grants.isOpen(url)),
      ],
      knownRoom: (url) => this.knownRoom(url),
      reach: (url, requests) => this.at(url, { requests }),
      sharing: () => {
        const settings = this.preferences.snapshot()?.settings;
        return settings && sharesReceipts(settings);
      },
      isBlocked: (person) => this.blocked.has(person),
      blockedPeople: async () =>
        new AddressSet((await this.blockedPeople()).people.map((person) => person.webId)),
      newestRead: (url, at) => this.newestRead(url, at),
    });
    this.typing = new Typing({
      webId,
      knownRoom: (url) => this.knownRoom(url),
      reach: (url, requests) => this.at(url, { requests }),
      // Nobody else is in a demo pod, and each write there has all of Chat read again.
      sharing: () => {
        const settings = this.preferences.snapshot()?.settings;
        return settings && mode !== "demo" && sharesTyping(settings);
      },
      isBlocked: (person) => this.blocked.has(person),
      withBlocked: (room) => this.receipts.withBlocked(room),
    });
    if (displayName) this.resolvedNames.set(webId, displayName);
  }
  /** A name `profile` has already read, without a request. */
  knownName(webId: string): string | undefined {
    return this.resolvedNames.get(webId);
  }
  /** A room as this client last read it, without a request. */
  knownRoom(room: string): Room | undefined {
    const url = roomContainer(room);
    return (
      this.ownRooms.get(url) ?? (this.grants.isOpen(url) ? this.remoteRooms.get(url) : undefined)
    );
  }
  /** Whether `url` is in the account's own pod. */
  canOpen(url: string): boolean {
    return isWithinPodScope(this.storageUrl, url);
  }
  /**
   * How one operation reaches a room: the account's own pod, or, for a room in another pod, a
   * fetch that ends with the person's consent. Throws before any request for a room that was not
   * opened. `requests` bounds what the operation may ask of the other pod.
   */
  private at(room: string, options: RemoteFetchOptions = {}) {
    const url = roomContainer(room);
    if (this.canOpen(url))
      return { url, remote: false, fetch: this.fetch, map: this.readMap, urgent: this.timelineMap };
    if (!this.grants.isOpen(url)) throw new RemoteRoomError("closed");
    const { origin } = new URL(url);
    const map = this.hosts.get(origin) ?? createConcurrentMapper(4);
    this.hosts.set(origin, map);
    const urgent: ConcurrentMapper = (items, work) => map(items, work, { priority: true });
    const fetch = remoteRoomFetch(this.sessionFetch, this.grants, url, options);
    return { url, remote: true, fetch, map, urgent };
  }
  /** Read a file by its address: in the account's own pod, or in an open room elsewhere. */
  openFile = async (url: string, init?: RequestInit): Promise<Response> => {
    if (this.canOpen(url)) return this.fetch(url, init);
    const room = this.grants.holding(url);
    if (!room) throw new RemoteRoomError("closed");
    return this.at(room, { file: true }).fetch(url, init);
  };
  /** Leave these people's reactions, unread messages, previews and search results out. */
  setBlocked(people: ReadonlySet<string>): void {
    this.blocked = new AddressSet(people);
    this.receipts.blockedChanged();
    this.typing.blockedChanged();
  }
  blockedPeople(): Promise<BlockedList> {
    return loadBlocked(this.fetch, this.storageUrl, this.webId);
  }
  /**
   * Block or unblock one person, and block anyone in `also`. Rejects with `PrivateContainerError`
   * when the pod can't keep the list to its owner: nothing is then written.
   */
  saveBlocked(webId: string, blocked: boolean, also: readonly string[] = []): Promise<BlockedList> {
    const { storageUrl, webId: owner, mode, sessionFetch } = this;
    const folders = ownerOnlyContainers(
      { fetch: sessionFetch, storageUrl, webId: owner, mode },
      "blocked people",
    );
    return saveBlocked(this.fetch, storageUrl, owner, {
      block: [...(blocked ? [webId] : []), ...also.filter((person) => person !== webId)],
      ...(blocked ? {} : { unblock: webId }),
      at: new Date(),
      secure: folders.require,
    });
  }
  /** The messages this account has starred, the newest first. */
  starredMessages(): Promise<StarredMessage[]> {
    return loadStarred(this.fetch, this.storageUrl, this.webId);
  }
  /**
   * Star a message, or take a star away; resolves to the list as saved. Rejects with
   * `PrivateContainerError` when the pod can't keep the list to its owner: nothing is then written.
   */
  saveStar(change: Pick<StarChange, "star" | "unstar">): Promise<StarredMessage[]> {
    const { storageUrl, webId: owner, mode, sessionFetch } = this;
    const folders = ownerOnlyContainers(
      { fetch: sessionFetch, storageUrl, webId: owner, mode },
      "starred messages",
    );
    return saveStarred(this.fetch, storageUrl, owner, {
      ...change,
      at: new Date(),
      secure: folders.require,
    });
  }
  async joinedRooms({
    signal,
    cached = false,
  }: {
    signal?: AbortSignal | undefined;
    cached?: boolean;
  } = {}): Promise<JoinedRoom[]> {
    signal?.throwIfAborted();
    const { rooms } = await loadRooms(abortableFetch(this.fetch, signal), this.storageUrl).catch(
      (error: unknown) => {
        signal?.throwIfAborted();
        throw error;
      },
    );
    const joined: JoinedRoom[] = [];
    let cursor = 0;
    // Metadata reads share the same four-request bound as message loading.
    await Promise.all(
      Array.from({ length: Math.min(4, rooms.length) }, async () => {
        while (cursor < rooms.length) {
          signal?.throwIfAborted();
          const index = cursor++;
          const url = rooms[index] as string;
          // Another pod is never asked here: what is known of the room so far stands for it, so
          // one that is slow or down never holds up this list.
          if (!this.canOpen(url)) {
            joined[index] = (this.grants.isOpen(url) && this.remoteRooms.get(url)) || {
              url,
              error: this.grants.isOpen(url) ? undefined : new RemoteRoomError("closed"),
            };
            continue;
          }
          try {
            joined[index] =
              (cached &&
                this.joinedCache?.find((room) => room.url === url && !("error" in room))) ||
              (await this.room(url, { signal }));
          } catch (error) {
            signal?.throwIfAborted();
            // A room stays as it was known while the pod can't be reached; any other answer counts.
            const away = classifyChatError(error) === "unreachable";
            joined[index] = (away && this.knownRoom(url)) || { url, error };
          }
        }
      }),
    );
    this.joinedCache = joined;
    return joined;
  }
  /**
   * Chats SolidOS registered in the owner's type index (see `findSolidOsChats`), loaded four at
   * a time. Only registrations that read as a SolidOS chat are kept, and one
   * that cannot be read is left out rather than failing the list. The sidebar also requests
   * links outside the pod. These are unverified addresses, never fetched by discovery.
   */
  async solidOsChats({
    signal,
    includeShared,
  }: {
    signal?: AbortSignal | undefined;
    includeShared?: boolean;
  } = {}): Promise<Room[]> {
    const shared = includeShared ? new Set<string>() : undefined;
    const urls = await findSolidOsChats(
      this.sessionFetch,
      this.storageUrl,
      this.webId,
      signal,
      shared,
    );
    const rooms = await mapConcurrent(
      urls,
      (url) => this.room(url, { signal }).catch(() => undefined),
      4,
    );
    signal?.throwIfAborted();
    const found = rooms.filter((room): room is Room => room?.solidOs === true);
    if (shared)
      for (const url of shared) {
        const { host, pathname } = new URL(url);
        found.push({
          url,
          name: plainLine(host + pathname, MAX_REMOTE_NAME),
          creator: undefined,
          created: undefined,
          remote: true,
          solidOs: true,
          isDirect: false,
          members: [],
        });
      }
    return found;
  }
  /** A missing or invalid room cannot keep authorising activity from a previous read. */
  private forgetRoom(url: string): void {
    this.ownRooms.delete(url);
    this.remoteRooms.delete(url);
    this.typing.forget(url);
  }
  async room(url: string, { signal }: { signal?: AbortSignal | undefined } = {}): Promise<Room> {
    signal?.throwIfAborted();
    const at = this.at(url);
    const { room, acl } = await loadRoom(abortableFetch(at.fetch, signal), url).catch(
      (error: unknown) => {
        // The pod said no: what was known of the room no longer stands.
        if (!signal?.aborted && classifyChatError(error) !== "unreachable") this.forgetRoom(at.url);
        throw error;
      },
    );
    if (!room || (at.remote && !room.solidOs && !remoteRoom(at.url, this.storageUrl))) {
      this.forgetRoom(at.url);
      throw new ChatModelError("invalid-input");
    }
    if (room.memberContainers && !room.memberContainers.some(({ owner }) => owner === this.webId)) {
      // Even a misconfigured server returning the index to a stranger must not disclose the
      // roster, start following member profiles or subscribe to their activity.
      this.forgetRoom(at.url);
      return {
        url: at.url,
        name: "You don't have access",
        members: [],
        creator: undefined,
        created: undefined,
        memberContainers: [],
        isDirect: false,
        ...(at.remote && { remote: true as const }),
      };
    }
    for (const person of room.participants ?? []) this.hearsay.add(person.webId);
    if (!at.remote) {
      const own = roomResult(url, room);
      // Anyone may add themselves to a SolidOS chat's list.
      for (const member of own.members) (own.solidOs ? this.hearsay : this.chosen).add(member);
      if (
        own.creator === this.webId &&
        own.memberContainers?.length &&
        acl !== undefined &&
        !new URL(acl).pathname.endsWith(".acl") &&
        !this.mendingNotes.done(own.url)
      )
        this.doubtful.add(own.url);
      this.ownRooms.set(at.url, own);
      this.typing.membersChanged(at.url);
      return own;
    }
    const claimed = remoteResult(roomResult(url, room), this.webId);
    for (const member of claimed.members) this.hearsay.add(member);
    if (claimed.creator !== undefined) this.hearsay.add(claimed.creator);
    const result = await this.directOf(claimed);
    this.remoteRooms.set(at.url, result);
    this.typing.membersChanged(at.url);
    return result;
  }
  /**
   * Rooms made on an ACP pod before Chat wrote rules of its kind let nobody but their owner in.
   * This mends those among the rooms read so far, one after another, and never rejects. Pods that
   * name their access documents `.acl` are asked nothing.
   */
  mendRooms(signal?: AbortSignal): Promise<void> {
    this.mendQueue = this.mendQueue.then(async () => {
      for (const url of this.doubtful) {
        if (signal?.aborted) return;
        if (this.looked.has(url)) continue;
        this.looked.add(url);
        await this.mend(url);
      }
    });
    return this.mendQueue;
  }
  /** Mends one room if it may need it; a failure leaves it as it was. */
  private mend(url: string): Promise<void> {
    if (!this.doubtful.has(url)) return Promise.resolve();
    const started = this.mending.get(url);
    if (started) return started;
    const work = mendRoomAccess(this.fetch, this.storageUrl, url, this.webId)
      .then(
        (sure) => {
          this.doubtful.delete(url);
          this.mendingNotes[sure ? "finished" : "unsure"](url);
        },
        (error) => {
          if (error instanceof ChatModelError && error.code === "folder-shared")
            this.mendingNotes.unsure(url, true);
        },
      )
      .finally(() => this.mending.delete(url));
    this.mending.set(url, work);
    return work;
  }
  /**
   * The one place that decides whether a room in another pod is the direct conversation with the
   * person it names: only when it is inside a storage that person's own profile declares. Whoever
   * keeps the room chooses its member list, so that proves nothing; until it is known, the room is
   * an ordinary one.
   */
  private async directOf(room: Room): Promise<Room> {
    const { claimedPartner } = room;
    if (claimedPartner === undefined) return room;
    return { ...room, isDirect: await this.keeps(claimedPartner, room.url) };
  }
  /** Whether `url` is in a storage this person's own profile declares; unknown counts as no. */
  async keeps(webId: string, url: string): Promise<boolean> {
    const failed = this.unread.get(webId);
    if (failed !== undefined && Date.now() - failed >= PROFILE_RETRY_MS) {
      this.unread.delete(webId);
      this.profiles.delete(webId);
    }
    const profile = await this.person(webId);
    return !!profile?.storages.some((root) => isWithinPodRoot(root, url));
  }
  /** Note authors nothing vouches for: only a member folder in one's own pod ties one to a message. */
  private hear(
    room: string,
    messages: readonly ChatMessage[],
    reactions: readonly Pick<Reaction, "id" | "actorId">[] = [],
  ): void {
    const members = this.canOpen(room) ? `${roomContainer(room)}members/` : undefined;
    for (const { id, author } of messages)
      if (author !== undefined && !(members && id.startsWith(members))) this.hearsay.add(author);
    for (const { id, actorId } of reactions)
      if (!(members && id.startsWith(members))) this.hearsay.add(actorId);
  }
  /** Empty sources are dropped, so only documents that hold reactions count toward the cap. */
  private rememberSource(url: string, source: Map<string, Reaction[]>): void {
    this.reactionSources.delete(url);
    if (source.size === 0) return;
    this.reactionSources.set(url, source);
    for (const oldest of this.reactionSources.keys()) {
      if (this.reactionSources.size <= MAX_REACTION_SOURCES) break;
      this.reactionSources.delete(oldest);
    }
  }
  private remember(
    messages: ChatMessage[],
    reactions?: Map<string, Reaction[]>,
    votes?: ReadonlyMap<string, PollVote[]>,
  ): Message[] {
    return messages.map((message) => {
      const result = displayMessage(message);
      result.reactions = reactions
        ? aggregateReactions(
            (reactions.get(message.id) ?? []).filter(({ actorId }) => !this.blocked.has(actorId)),
            this.webId,
          )
        : (this.known.get(message.id)?.reactions ?? []);
      if (message.poll)
        result.votes = votes
          ? (votes.get(message.id) ?? []).filter(({ voter }) => !this.blocked.has(voter))
          : (this.known.get(message.id)?.votes ?? []);
      this.known.set(result.id, result);
      return result;
    });
  }
  /** When a message that claims to come from later than now was first read. */
  private readonly firstRead = new Map<string, string>();
  /**
   * The time a message goes by. A member's clock may be wrong: one still to come would hide all
   * after it as read. It gets the time it was first read, and keeps that, or it would be new again
   * at every read.
   */
  private readonly timeOf = (message: ChatMessage): string | undefined => {
    const { id, published } = message;
    const first = this.firstRead.get(id);
    if (first !== undefined || published === undefined) return first;
    const at = withinDay(id, published);
    if (at !== undefined && Date.parse(published) > Date.parse(at)) this.firstRead.set(id, at);
    return at;
  };
  /** Messages as they were read, each with a time that can be relied on. */
  private dated(url: string, messages: ChatMessage[], remote: boolean): ChatMessage[] {
    if (remote) return remoteMessages(url, messages, this.timeOf);
    const now = Date.now();
    const wrong = ({ id, published }: ChatMessage) =>
      this.firstRead.has(id) || (!!published && Date.parse(published) > now);
    if (!messages.some(wrong)) return messages;
    return messages
      .map((message) =>
        wrong(message) ? { ...message, published: this.timeOf(message) as string } : message,
      )
      .sort(byTime);
  }
  async messages(
    url: string,
    {
      before = new Date(),
      days = 7,
      since = new Date("1970-01-01T00:00:00Z"),
      signal,
      background = false,
    }: {
      before?: Date;
      days?: number;
      since?: Date | undefined;
      signal?: AbortSignal | undefined;
      /** Search and unread counts; the default is the interactive timeline. */
      background?: boolean;
    } = {},
  ): Promise<{ messages: Message[]; next: Date | null; dropped?: number }> {
    const at = this.at(url, { requests: 1 + days * MAX_REMOTE_FOLDERS });
    const page = await loadMessages(abortableFetch(at.fetch, signal), url, before, since, days, {
      reader: this.webId,
      map: background ? at.map : at.urgent,
    });
    const messages = this.dated(url, page.messages, at.remote);
    const reactions = new Map<string, Reaction[]>();
    const known = new Set(messages.map((message) => message.id));
    const polls = new Map(messages.flatMap(({ id, poll }) => (poll ? [[id, poll] as const] : [])));
    const votes: VoteRecord[] = [];
    const marks = background ? this.marks.list : this.marks.room;
    for (const document of page.documents) {
      marks.note(document.url, document.etag, document.dataset.size === 0);
      const source = readReactions(document.dataset, document.url, known, page.memberContainers);
      if (document.url.endsWith("/chat.ttl")) addSolidOsReactions(document, url, known, source);
      this.rememberSource(document.url, source);
      votes.push(...readVotes(document.dataset, document.url, polls, page.memberContainers));
      for (const [message, found] of source)
        reactions.set(message, [...(reactions.get(message) ?? []), ...found]);
    }
    this.hear(url, messages, [
      ...[...reactions.values()].flat(),
      ...votes.map(({ id, voter }) => ({ id, actorId: voter })),
    ]);
    return {
      messages: this.remember(messages, reactions, countVotes(votes, polls)),
      next: page.next,
      dropped: page.dropped + page.messages.length - messages.length,
    };
  }
  /** The time of the newest message by somebody else, not blocked, published by `at`. */
  private newestRead(room: string, at: Date): Date | undefined {
    const base = roomContainer(room);
    let newest = Number.NEGATIVE_INFINITY;
    for (const { id, author, published } of this.known.values()) {
      const time = Date.parse(published ?? "");
      if (
        time <= at.getTime() &&
        time > newest &&
        author !== undefined &&
        author !== this.webId &&
        id.startsWith(base) &&
        !this.blocked.has(author)
      )
        newest = time;
    }
    return Number.isFinite(newest) ? new Date(newest) : undefined;
  }
  /** Where the people named (everyone, without `people`) write on these days in a room. */
  private dayDocuments(room: string, days: readonly Date[], people?: readonly string[]): string[] {
    const known = this.knownRoom(room);
    if (!known) return [];
    const at = [...new Map(days.map((day) => [dayUrl(room, day), day])).values()];
    if (!known.memberContainers)
      return at.map((day) => (known.solidOs ? solidOsDay(dayUrl(room, day)) : dayUrl(room, day)));
    if (!known.memberContainers.some(({ owner }) => owner === this.webId)) return [];
    return known.memberContainers
      .filter(({ owner }) => !people || people.includes(owner))
      .flatMap(({ url }) => at.map((day) => dayUrl(url, day)));
  }
  /**
   * Whether somebody wrote, changed or reacted to something on these days that the conversation as
   * last read (by `messages`) does not have: one conditional request for each person and day.
   */
  async news(
    url: string,
    {
      days,
      people,
      signal,
    }: { days: readonly Date[]; people?: readonly string[]; signal?: AbortSignal | undefined },
  ): Promise<boolean> {
    const documents = this.dayDocuments(url, days, people);
    const at = this.at(url, { requests: documents.length });
    const found = await at.urgent(documents, (document) =>
      this.marks.room.changed(at.fetch, document, signal),
    );
    return found.includes(true);
  }
  /**
   * The same for the list: whether somebody else wrote today in one of the busiest of these rooms.
   * Reads at most `most` documents; a room in another pod that does not answer is passed over.
   */
  async newsElsewhere(
    urls: readonly string[],
    most: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const today = [new Date()];
    let left = most;
    const looks = urls
      .filter((url) => this.knownRoom(url))
      .sort((a, b) => (this.heardAt.get(b) ?? 0) - (this.heardAt.get(a) ?? 0))
      .flatMap((url) => {
        const others = this.knownRoom(url)?.members.filter((member) => member !== this.webId);
        const documents = this.dayDocuments(url, today, others);
        if (documents.length > left) return [];
        left -= documents.length;
        return [{ at: this.at(url, { requests: documents.length }), documents }];
      });
    const found = await Promise.all(
      looks.map(({ at, documents }) =>
        at
          .map(documents, (document) => this.marks.list.changed(at.fetch, document, signal))
          .catch(() => []),
      ),
    );
    return found.flat().includes(true);
  }
  async search(
    source: string,
    { days = 30, maxRooms = 50, timeZone, signal }: ChatSearchOptions,
  ): Promise<ChatSearchResult> {
    const parsed = parseQuery(source);
    evaluateQuery(parsed, [], timeZone);
    if (!Number.isSafeInteger(days) || days < 1 || !Number.isSafeInteger(maxRooms) || maxRooms < 1)
      throw new ChatModelError("invalid-input");
    signal?.throwIfAborted();
    const joined = await this.joinedRooms({ signal, cached: true });
    const budget = Math.min(days, 366);
    const query = {
      ...parsed,
      terms: parsed.terms.map((term) => {
        if (term.type !== "filter" || term.field !== "in") return term;
        const wanted = term.value.toLowerCase();
        // A room by its name, or a direct message by the other person's resolved name.
        const room = joined.find(
          (room) =>
            !("error" in room) &&
            (room.name.toLowerCase() === wanted ||
              (room.isDirect &&
                room.members.some(
                  (member) =>
                    member !== this.webId &&
                    this.resolvedNames.get(member)?.toLowerCase() === wanted,
                ))),
        );
        return room ? { ...term, value: room.url } : term;
      }),
    };
    // Room names can expand to a much longer (or malformed) IRI. Validate again before reads.
    evaluateQuery(query, [], timeZone);
    const included = query.terms.filter(
      (term) => term.type === "filter" && term.field === "in" && !term.negated,
    );
    const eligible = joined.filter((room) => included.every((term) => term.value === room.url));
    const rooms = included.length ? eligible : eligible.slice(0, maxRooms);
    const reasons = new Set<ChatSearchResult["truncationReasons"][number]>();
    if (rooms.length < eligible.length) reasons.add("rooms");
    const result: ChatSearchResult = {
      results: [],
      searchedRooms: 0,
      skipped: [],
      truncated: false,
      truncationReasons: [],
      searchedDays: budget,
      droppedRecords: 0,
    };
    const pages: { messages: Message[]; next: Date | null }[] = [];
    const before = new Date();
    const skipped = new Set<number>();
    const searchNext = (queue: number[], signal: AbortSignal | undefined) => async () => {
      for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
        signal?.throwIfAborted();
        const room = rooms[index] as JoinedRoom;
        try {
          if ("error" in room) throw room.error;
          const since = roomStart(room.created, before);
          const page = await this.messages(room.url, {
            before,
            days: budget,
            since,
            signal,
            background: true,
          });
          signal?.throwIfAborted();
          pages[index] = page;
          result.droppedRecords += page.dropped ?? 0;
          result.searchedRooms++;
          if (page.next) reasons.add("days");
        } catch {
          signal?.throwIfAborted();
          skipped.add(index);
        }
      }
    };
    const [own, elsewhere]: [number[], number[]] = [[], []];
    for (const [index, room] of rooms.entries())
      (this.canOpen(room.url) ? own : elsewhere).push(index);
    // Rooms in other pods are searched beside one's own, each host bounded by its own queue.
    await Promise.all([
      ...Array.from({ length: Math.min(4, own.length) }, searchNext(own, signal)),
      ...elsewhere.map((index) => searchNext([index], signal)()),
    ]);
    const snapshot = new Map<
      string,
      { room: ChatSearchRoom; message: Message; record: SearchMessage }
    >();
    // Merge in listed order, independent of request completion. A nested owning container wins.
    rooms.forEach((room, index) => {
      const summary: ChatSearchRoom =
        "error" in room
          ? { url: room.url, name: room.url, isDirect: false, members: [] }
          : {
              url: room.url,
              name: room.remote && !room.isDirect ? roomTitle(room) : room.name,
              isDirect: room.isDirect,
              members: room.members,
            };
      if (skipped.has(index)) result.skipped.push(summary);
      for (const message of pages[index]?.messages ?? []) {
        if (message.deleted || message.tombstone || message.deletedAt !== undefined) continue;
        if (message.author !== undefined && this.blocked.has(message.author)) continue;
        const createdAt = message.published ? Date.parse(message.published) : 0;
        const author = message.author ?? "unknown";
        try {
          if (
            message.id.length > MAX_MESSAGE_ID_LENGTH ||
            room.url.length > MAX_MESSAGE_ID_LENGTH ||
            !message.id.isWellFormed() ||
            (message.inReplyTo !== undefined &&
              (message.inReplyTo.length > MAX_MESSAGE_ID_LENGTH ||
                !message.inReplyTo.trim() ||
                !message.inReplyTo.isWellFormed())) ||
            !room.url.isWellFormed() ||
            !isWithinPodScope(room.url, httpIri(message.id)) ||
            message.content.length > MAX_MESSAGE_TEXT_LENGTH ||
            author.length > MAX_MESSAGE_FIELD_LENGTH ||
            !author.trim() ||
            !Number.isSafeInteger(createdAt) ||
            createdAt < -62_135_596_800_000 ||
            createdAt > 253_402_300_799_999
          )
            throw new ChatModelError("invalid-input");
        } catch {
          result.droppedRecords++;
          continue;
        }
        const previous = snapshot.get(message.id);
        if (previous && previous.room.url.length >= room.url.length) continue;
        if (!previous && snapshot.size >= MAX_MESSAGES) {
          reasons.add("records");
          result.droppedRecords++;
          continue;
        }
        const record: SearchMessage = {
          id: message.id,
          roomId: room.url,
          authorWebId: author.toWellFormed(),
          authorName: (this.resolvedNames.get(author) ?? message.author ?? "Unknown author")
            .slice(0, MAX_MESSAGE_FIELD_LENGTH)
            .toWellFormed(),
          // What a reader sees: an address behind a chip or a file name is never matched.
          text: messagePlainText(message.content, room.url)
            .slice(0, MAX_MESSAGE_TEXT_LENGTH)
            .toWellFormed(),
          hasLink: hasLink(message.content),
          createdAt,
          hasAttachment: attachmentLinks(message.content, room.url).length > 0,
          inReplyTo: message.inReplyTo ?? null,
        };
        snapshot.set(message.id, { room: summary, message, record });
      }
    });
    const matches = evaluateQuery(
      query,
      [...snapshot.values()].map(({ record }) => record),
      timeZone,
    );
    if (matches.length > 200) reasons.add("results");
    result.results = matches.slice(0, 200).map(({ message, snippet, score }) => {
      const entry = snapshot.get(message.id) as NonNullable<ReturnType<typeof snapshot.get>>;
      return { room: entry.room, message: entry.message, snippet, score };
    });
    result.truncationReasons = (["rooms", "days", "results", "records"] as const).filter((reason) =>
      reasons.has(reason),
    );
    result.truncated = result.truncationReasons.length > 0;
    return result;
  }
  /** Opening a type index entry is a preview. Even a queued send must check that it is joined. */
  private async confirmJoined(room: string, signal?: AbortSignal): Promise<void> {
    const { rooms } = await loadRooms(abortableFetch(this.fetch, signal), this.storageUrl);
    if (!rooms.includes(roomContainer(room))) throw new ChatModelError("read-only");
  }
  async send(
    room: string,
    text: string,
    {
      id = crypto.randomUUID(),
      at = new Date(),
      inReplyTo,
      forwarded,
      poll,
      signal,
    }: {
      id?: string;
      at?: Date;
      inReplyTo?: string | undefined;
      /** Passed on from another conversation, which the message does not say. */
      forwarded?: boolean | undefined;
      /** Makes it a poll; `text` is then its `pollText`. */
      poll?: PollInput | undefined;
      signal?: AbortSignal;
    } = {},
  ): Promise<Message> {
    // A reply names a message of this room, never an arbitrary IRI.
    if (inReplyTo !== undefined) {
      if (inReplyTo.includes("/chat.ttl#")) solidOsResource(room, inReplyTo);
      else messageResource(room, inReplyTo);
    }
    const input = {
      id,
      at,
      author: this.webId,
      content: text,
      ...(inReplyTo !== undefined ? { inReplyTo } : {}),
      ...(forwarded ? { forwarded } : {}),
      ...(poll ? { poll } : {}),
    };
    const fetch = abortableFetch(this.at(room).fetch, signal);
    const send = () => sendMessage(fetch, room, input, () => this.confirmJoined(room, signal));
    let document: Awaited<ReturnType<typeof sendMessage>>;
    try {
      document = await send();
    } catch (error) {
      if (!(error instanceof ChatIoError && error.status === 412)) throw error;
      // sendMessage re-reads the day, merging the append against the winner.
      document = await send();
    }
    const messages = this.remember(
      readMessages(document.dataset, { solidOs: document.url.endsWith("/chat.ttl") }),
    );
    return messages.find((message) => message.id === `${document.url}#${id}`) as Message;
  }
  async react(room: string, subject: string, emoji: string): Promise<void> {
    const { fetch } = this.at(room);
    if (subject.includes("/chat.ttl#")) {
      await this.confirmJoined(room);
      const day = await reactToSolidOsMessage(
        fetch,
        room,
        subject,
        this.webId,
        emoji,
        this.mode === "demo",
      );
      const messages = readMessages(day.dataset, { solidOs: true });
      const known = new Set(messages.map((message) => message.id));
      const source = readReactions(day.dataset, day.url, known);
      addSolidOsReactions(day, room, known, source);
      this.hear(room, messages, [...source.values()].flat());
      this.rememberSource(day.url, source);
      this.remember(messages, source);
      return;
    }
    messageResource(room, subject);
    let resolved: Awaited<ReturnType<typeof reactionDocument>>;
    try {
      resolved = await reactionDocument(fetch, room, subject, this.webId);
    } catch (error) {
      if (error instanceof ChatModelError && error.code === "missing-message")
        throw new ChatClientError("missing-message");
      throw error;
    }
    const { context, target } = resolved;
    let { document } = resolved;
    const message = readMessages(target.dataset).find((message) => message.id === subject);
    if (!message || message.tombstone || message.deletedAt !== undefined)
      throw new ChatClientError("missing-message");
    const mine = (
      readReactions(document.dataset, document.url, new Set([subject]), context?.containers).get(
        subject,
      ) ?? []
    ).filter((reaction) => reaction.actorId === this.webId && reaction.emoji === emoji);
    const input = { message: subject, actor: this.webId, at: new Date() };
    if (mine.length) {
      for (const reaction of mine) {
        if (!isStrongEtag(document.etag)) {
          // A PATCH response often has no ETag, or a weak one: re-read before the next write,
          // keeping the member filter so rejected statements never enter the cache.
          const fresh = await loadChat(fetch, roomContainer(room), document.url);
          document = context
            ? { ...fresh, dataset: memberDocument(fresh.dataset, fresh.url, this.webId).dataset }
            : fresh;
        }
        document = await unreact(
          fetch,
          room,
          {
            ...input,
            id: crypto.randomUUID(),
            reaction: reaction.id,
          },
          { ...resolved, document, condition: { ifMatch: strongEtag(document.etag) } },
        );
      }
    } else {
      document = await react(fetch, room, { ...input, id: crypto.randomUUID(), emoji }, resolved);
    }
    if (context)
      document.dataset = memberDocument(document.dataset, document.url, this.webId).dataset;
    const messages = [...readMessages(target.dataset), ...readMessages(document.dataset)];
    const known = new Set([...this.known.keys(), ...messages.map((message) => message.id)]);
    this.rememberSource(
      document.url,
      readReactions(document.dataset, document.url, known, context?.containers),
    );
    const reactions = new Map<string, Reaction[]>();
    for (const source of this.reactionSources.values())
      for (const [id, found] of source) reactions.set(id, [...(reactions.get(id) ?? []), ...found]);
    this.remember(messages, reactions);
  }
  /** Makes `answers` (their addresses) the account's vote; none takes it back. */
  async vote(room: string, subject: string, answers: readonly string[]): Promise<void> {
    await castVote(this.at(room).fetch, room, {
      id: crypto.randomUUID(),
      message: subject,
      actor: this.webId,
      answers,
      at: new Date(),
    });
  }
  async closePoll(room: string, subject: string): Promise<void> {
    this.own(subject);
    const { fetch, urgent } = this.at(room, { requests: 2 * (MAX_REMOTE_FOLDERS + 2) });
    const { dataset } = await closeOwnPoll(fetch, room, subject, this.webId, new Date(), urgent);
    this.remember(readMessages(dataset));
  }
  /** An edited or deleted message may be the one `latestMessage` found. */
  private changed(room: string): void {
    this.quiet.delete(roomContainer(room));
  }
  private own(subject: string): void {
    if (this.known.get(subject)?.author !== this.webId)
      throw new ChatClientError("not-own-message");
  }
  private async reviseSolidOs(
    room: string,
    subject: string,
    content: string | null,
  ): Promise<void> {
    const { fetch } = this.at(room);
    await this.confirmJoined(room);
    const { dataset } = await reviseSolidOsMessage(fetch, room, subject, this.webId, content);
    this.remember(readMessages(dataset, { solidOs: true }));
  }
  async edit(room: string, subject: string, text: string): Promise<void> {
    this.own(subject);
    this.changed(room);
    if (subject.includes("/chat.ttl#")) return this.reviseSolidOs(room, subject, text);
    this.remember(
      readMessages(
        (await saveMessageEdit(this.at(room).fetch, room, subject, this.webId, text, new Date()))
          .dataset,
      ),
    );
  }
  async remove(room: string, subject: string): Promise<void> {
    this.own(subject);
    this.changed(room);
    if (subject.includes("/chat.ttl#")) return this.reviseSolidOs(room, subject, null);
    this.remember(
      readMessages(
        (await deleteOwnMessage(this.at(room).fetch, room, subject, this.webId, new Date()))
          .dataset,
      ),
    );
  }
  async moderate(room: string, subject: string): Promise<void> {
    if (!this.known.has(subject)) throw new ChatClientError("missing-message");
    // Only rooms in one's own pod are one's own to moderate, whatever another pod says.
    if (!this.canOpen(room)) throw new ChatModelError("not-author");
    this.changed(room);
    this.remember(
      readMessages(
        (await removeMessage(this.at(room).fetch, room, subject, this.webId, new Date())).dataset,
      ),
    );
  }
  async toTask(room: string, subject: string, task: { title: string; due?: Date }): Promise<void> {
    const message = this.known.get(subject);
    if (!message) throw new ChatClientError("missing-message");
    if (message.author === this.webId) {
      this.remember(
        readMessages(
          (
            await saveMessageTask(
              this.at(room).fetch,
              room,
              subject,
              this.webId,
              { title: task.title, state: "open" },
              new Date(),
              task.due,
            )
          ).dataset,
        ),
      );
    } else {
      // Participants have Append, not Write: another author's message stays intact.
      await copyMessageTask(this.fetch, this.storageUrl, this.webId, message, task);
    }
  }
  /**
   * Sidebar and drawer copies share one in-flight scan. Each caller keeps its own cancellation;
   * the scan is aborted only once every caller has left. Scans run one at a time, so a scan's
   * discovery requests never run under a later scan's signal.
   */
  invitations({ signal }: { signal?: AbortSignal | undefined } = {}): Promise<InvitationScan> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let scan = this.invitationScan;
    // A scan started before a join or leave read the old joined rooms: later callers get a new
    // scan, queued behind it, while the old one still settles for the callers it already has.
    if (scan && scan.generation !== this.roomsGeneration) scan = undefined;
    if (!scan) {
      const controller = new AbortController();
      const read = () => {
        this.invitationSignal = controller.signal;
        this.inboxTruncated = false;
        return readInvitations({
          reader: this.inboxReader,
          joinedFetch: this.fetch,
          storage: this.storageUrl,
          webId: this.webId,
          signal: controller.signal,
          loadRoom: (url, signal) => this.room(url, { signal }),
          cache: this.invitationRooms,
          inboxTruncated: () => this.inboxTruncated,
        });
      };
      const pending = this.invitationQueue.then(read, read);
      this.invitationQueue = pending;
      const current = { controller, callers: 0, pending, generation: this.roomsGeneration };
      pending.then(
        () => this.endScan(current),
        () => this.endScan(current),
      );
      this.invitationScan = scan = current;
    }
    const shared = scan;
    shared.callers++;
    return new Promise<InvitationScan>((resolve, reject) => {
      let left = false;
      const leave = () => {
        left = true;
        signal?.removeEventListener("abort", abort);
        shared.callers--;
      };
      const abort = () => {
        leave();
        if (shared.callers === 0) {
          shared.controller.abort();
          this.endScan(shared);
        }
        reject((signal as AbortSignal).reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
      // Settling an already rejected caller is a no-op; only its count must not drop twice.
      const settle = () => {
        if (!left) leave();
      };
      shared.pending.then(
        (value) => {
          settle();
          resolve(value);
        },
        (error: unknown) => {
          settle();
          reject(error);
        },
      );
    });
  }
  private endScan(scan: NonNullable<ChatClient["invitationScan"]>) {
    if (this.invitationScan === scan) this.invitationScan = undefined;
  }

  /** Send a report of a message to the person who runs its conversation; false if it failed. */
  async report(recipient: string, report: Report): Promise<boolean> {
    const result = await deliverReport(
      deliveryFetch(this.sessionFetch, this.publicFetch),
      this.webId,
      this.resolvedNames.get(this.webId) ?? personLabel(this.webId),
      recipient,
      report,
      this.storageUrl,
    );
    return result.delivered;
  }
  private async invited(room: Room, signal?: AbortSignal): Promise<CreatedRoom> {
    if (!this.notifyAgents) return { ...room, invitations: [] };
    return {
      ...room,
      invitations: await deliverInvitations(
        // Other people's profiles are read without credentials; only the inbox POST is sent
        // through the session transport.
        deliveryFetch(this.sessionFetch, this.publicFetch),
        this.webId,
        room,
        this.resolvedNames.get(this.webId) ?? this.webId,
        this.storageUrl,
        signal,
      ),
    };
  }
  /** Add people to a room this account created; invitations go to the new members only. */
  async addMembers(
    url: string,
    people: readonly string[],
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<CreatedRoom> {
    signal?.throwIfAborted();
    const { document, added } = await addModelRoomMembers(
      this.fetch,
      this.storageUrl,
      url,
      this.webId,
      people,
    );
    const room = roomResult(
      url,
      (await readRoomLayout(url, document.dataset)) as NonNullable<ReturnType<typeof readRoom>>,
    );
    return {
      ...room,
      invitations: added.length
        ? (await this.invited({ ...room, members: [this.webId, ...added] }, signal)).invitations
        : [],
    };
  }
  /**
   * Take people off a room this account created. They lose access; what they posted stays.
   * Rejects with `access-unverified` when their access could not be confirmed as removed.
   */
  async removeMembers(url: string, people: readonly string[]): Promise<Room> {
    const { document } = await removeModelRoomMembers(
      this.fetch,
      this.storageUrl,
      url,
      this.webId,
      people,
    );
    const room = roomResult(
      url,
      (await readRoomLayout(url, document.dataset)) as NonNullable<ReturnType<typeof readRoom>>,
    );
    this.joinedCache = undefined;
    this.ownRooms.set(room.url, room);
    this.typing.membersChanged(room.url);
    return room;
  }
  /**
   * Recheck who can reach a room this account created against its member list, and fix any ACL
   * that differs. For when a change to who is in the room ends with `access-unverified` or
   * `access-elsewhere`; the second is thrown again while rules on a folder let in someone else.
   * `list-changed` names people the list has whom this account never let in: `allowed` does.
   */
  async repairAccess(url: string, allowed: readonly string[] = []): Promise<Room> {
    const document = await repairModelRoomAccess(
      this.fetch,
      this.storageUrl,
      url,
      this.webId,
      allowed,
    );
    return roomResult(
      url,
      (await readRoomLayout(url, document.dataset)) as NonNullable<ReturnType<typeof readRoom>>,
    );
  }
  async setSolidOsDetails(url: string, changes: SolidOsChanges): Promise<void> {
    if (!this.canOpen(url)) throw new ChatModelError("not-author");
    await this.confirmJoined(url);
    await saveSolidOsDetails(
      this.fetch,
      this.storageUrl,
      url,
      this.webId,
      changes,
      this.mode === "demo",
    );
    this.joinedCache = undefined;
    this.ownRooms.delete(roomContainer(url));
  }
  /** Changes the name or description of a room this account created, for everyone in it. */
  async describeRoom(url: string, about: RoomAboutInput): Promise<Room> {
    const layout = await saveRoomAbout(this.fetch, this.storageUrl, url, this.webId, about);
    const room = roomResult(url, layout);
    this.joinedCache = undefined;
    this.ownRooms.set(room.url, room);
    return room;
  }
  /**
   * Whether an address answers with a profile, as a Solid account does: false when nothing usable
   * was there just now, undefined when Chat may not ask.
   */
  async isAccount(webId: string): Promise<boolean | undefined> {
    const profile = await this.person(webId);
    return profile && !this.unread.has(webId);
  }
  async createRoom({
    name,
    members,
    solidOs = false,
    signal,
  }: {
    name: string;
    members: readonly string[];
    solidOs?: boolean;
    signal?: AbortSignal;
  }): Promise<CreatedRoom> {
    signal?.throwIfAborted();
    const base = slug(name);
    // Deterministic DM addresses are reserved: a named room never occupies one.
    const baseSlug = /^dm-[a-f\d]{16}$/.test(base) ? `${base}-room` : base;
    const room = await this.create(baseSlug, name, members, solidOs);
    if (!solidOs) return this.invited(room, signal);
    this.ownRooms.set(room.url, room);
    const registered = await registerSolidOsChat(
      this.sessionFetch,
      this.storageUrl,
      this.webId,
      room.url,
      this.mode,
    ).catch(() => false);
    // Give the creator the address to share. The SolidOS pane opens the room subject.
    return {
      ...room,
      members: [...new Set([this.webId, ...members])],
      invitations: [],
      ...(!registered && { registrationFailed: true }),
    };
  }
  private async create(
    baseSlug: string,
    name: string,
    members: readonly string[],
    solidOs: boolean,
  ): Promise<Room> {
    for (let suffix = 1; ; suffix++) {
      const extension = suffix === 1 ? "" : `-${suffix}`;
      const candidate = `${baseSlug.slice(0, 48 - extension.length).replace(/-$/, "")}${extension}`;
      let document: Awaited<ReturnType<typeof createModelRoom>>;
      try {
        document = await createModelRoom(
          this.fetch,
          this.storageUrl,
          candidate,
          {
            name,
            members,
            creator: this.webId,
            created: new Date(),
          },
          { solidOs },
        );
      } catch (error) {
        if (error instanceof ChatIoError && error.status === 412) continue;
        throw error;
      }
      const url = `${roomContainer(this.storageUrl)}chat/rooms/${candidate}/`;
      await this.join(url);
      return roomResult(
        url,
        (await readRoomLayout(url, document.dataset)) as NonNullable<ReturnType<typeof readRoom>>,
      );
    }
  }
  async createDirect(
    webId: string,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<CreatedRoom> {
    signal?.throwIfAborted();
    httpIri(webId);
    const people = [...new Set([this.webId, webId])].sort();
    if (people.length !== 2) throw new ChatModelError("invalid-input");
    this.chosen.add(webId);
    // A room elsewhere may only now be known to be theirs: they were not to be asked before.
    for (const [url, room] of this.remoteRooms)
      if (room.claimedPartner === webId && !room.isDirect)
        this.remoteRooms.set(url, await this.directOf(room));
    const existing = (await this.joinedRooms()).find(
      (room) =>
        !("error" in room) &&
        room.isDirect &&
        people.every((person) => room.members.includes(person)),
    );
    if (existing) {
      await this.mend(existing.url);
      return { ...(existing as Room), invitations: [] };
    }
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(people)),
    );
    const hash = [...new Uint8Array(digest)]
      .slice(0, 8)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const candidate = `dm-${hash}`;
    const url = `${roomContainer(this.storageUrl)}chat/rooms/${candidate}/`;
    let room: Room;
    let created = false;
    signal?.throwIfAborted();
    try {
      const document = await createModelRoom(this.fetch, this.storageUrl, candidate, {
        name: "",
        members: people,
        creator: this.webId,
        created: new Date(),
      });
      created = true;
      room = roomResult(
        url,
        (await readRoomLayout(url, document.dataset)) as NonNullable<ReturnType<typeof readRoom>>,
      );
    } catch (error) {
      if (!(error instanceof ChatIoError && error.status === 412)) throw error;
      room = await this.directWinner(url).catch(async (failure: unknown) => {
        // directWinner only fails with direct-room-collision. The DM lives in our own storage, so
        // an index that never appears means an earlier creation was interrupted: finish it
        // (never overwriting) instead of failing forever.
        const document = await createModelRoom(
          this.fetch,
          this.storageUrl,
          candidate,
          { name: "", members: people, creator: this.webId, created: new Date() },
          { resume: true },
        );
        const resumed = await readRoomLayout(url, document.dataset);
        if (!resumed) throw failure;
        created = true;
        return roomResult(url, resumed);
      });
      if (!room.isDirect || !people.every((person) => room.members.includes(person)))
        throw new ChatClientError("direct-room-collision");
    }
    await this.join(url);
    if (created) return this.invited(room, signal);
    await this.mend(url);
    return { ...room, invitations: [] };
  }
  private async directWinner(url: string): Promise<Room> {
    // The container is claimed before its ACL/index are written. Give the winner
    // a bounded chance to finish; never overwrite or suffix a deterministic DM.
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.room(url);
      } catch (error) {
        if (!(error instanceof RdfFetchError && error.status === 404) || attempt === 4)
          throw new ChatClientError("direct-room-collision");
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }
  async join(url: string): Promise<void> {
    this.joinedCache = undefined;
    try {
      try {
        await saveJoinedRoom(this.fetch, this.storageUrl, url);
      } catch (error) {
        if (!(error instanceof ChatIoError && error.status === 412)) throw error;
        // Joining is set insertion: re-read after a concurrent collection write.
        await saveJoinedRoom(this.fetch, this.storageUrl, url);
      }
    } finally {
      this.roomsGeneration++;
    }
  }
  async leave(url: string): Promise<void> {
    this.joinedCache = undefined;
    try {
      await removeJoinedRoom(this.fetch, this.storageUrl, url);
    } finally {
      this.roomsGeneration++;
    }
    // Leaving also ends the consent: nothing goes to that pod after it.
    this.remoteRooms.delete(url);
    this.grants.close(url);
    this.typing.forget(url);
  }
  async unreadCounts(rooms: readonly { url: string }[]): Promise<Record<string, number>> {
    const summaries = await this.roomSummaries(rooms);
    return Object.fromEntries(Object.entries(summaries).map(([url, { unread }]) => [url, unread]));
  }
  /** Each room's unread count and newest message, both from one read of its last seven days. */
  async roomSummaries(
    rooms: readonly { url: string; created?: string | undefined }[],
    { signal }: { signal?: AbortSignal | undefined } = {},
  ): Promise<Record<string, RoomSummary>> {
    const { data } = await this.preferences.read();
    // Rooms run together: the shared read limiter is the only bound. All settle before a failure.
    const pairs = await mapConcurrent(
      rooms,
      async ({ url, created }) => {
        const page = await this.messages(url, {
          background: true,
          signal,
          // Days before the room existed hold nothing.
          since: roomStart(created, new Date()),
        });
        const dated = page.messages.filter(
          (message) =>
            !message.deleted &&
            message.published !== undefined &&
            !(message.author !== undefined && this.blocked.has(message.author)),
        );
        const messages = dated
          .filter((message) => message.author !== undefined && message.author !== this.webId)
          .map((message) => ({
            id: message.id,
            roomId: url,
            senderId: message.author as string,
            timestamp: Date.parse(message.published as string),
            mentionIds: [],
          }));
        const latest = dated.at(-1);
        if (latest) this.heardAt.set(url, Date.parse(latest.published as string));
        // Writing in the room itself means having read what came before, here or on another device.
        const answered = dated
          .filter((message) => message.author === this.webId && !message.inReplyTo)
          .map((message) => Date.parse(message.published as string));
        const marked = data.find((marker) => marker.roomId === url)?.lastRead;
        const read = [...answered, ...(marked == null ? [] : [marked])];
        const summary: RoomSummary = {
          unread: countUnread(
            {
              roomId: url,
              lastRead: read.length ? Math.max(...read) : null,
              messages,
            },
            this.webId,
          ).unreadCount,
          ...(latest ? { latest } : {}),
          older: page.next !== null,
        };
        return [url, summary] as const;
      },
      Math.max(rooms.length, 1),
    );
    return Object.fromEntries(pairs);
  }
  /**
   * The newest message of a room with none in the last seven days, found through the room's
   * folders (see `loadLatestMessage`). Asked for once per room while this client lives; a failed
   * lookup is asked for again next time. One by somebody blocked is left out, unless asked for.
   */
  async latestMessage(
    url: string,
    { withBlocked = false }: { withBlocked?: boolean } = {},
  ): Promise<Message | undefined> {
    const message = await this.latest(url);
    return withBlocked || !(message?.author !== undefined && this.blocked.has(message.author))
      ? message
      : undefined;
  }
  /** The newest day up to `before` that anything was written on; see `loadDayBefore`. */
  dayBefore(url: string, before: Date, signal?: AbortSignal): Promise<Date | null | undefined> {
    const at = this.at(url, { requests: 1 + 8 * MAX_LATEST_FOLDERS });
    return loadDayBefore(abortableFetch(at.fetch, signal), url, before, {
      reader: this.webId,
      map: at.urgent,
    });
  }
  /** The oldest day from `after` on that anything was written on; see `loadDayAfter`. */
  dayAfter(url: string, after: Date, signal?: AbortSignal): Promise<Date | null | undefined> {
    const at = this.at(url, { requests: 1 + 8 * MAX_LATEST_FOLDERS });
    return loadDayAfter(abortableFetch(at.fetch, signal), url, after, {
      reader: this.webId,
      map: at.urgent,
    });
  }
  private latest(url: string): Promise<Message | undefined> {
    let found = this.quiet.get(url);
    if (!found) {
      found = this.newest(url);
      this.quiet.set(url, found);
      found.catch(() => this.quiet.delete(url));
    }
    return found;
  }
  private async newest(url: string): Promise<Message | undefined> {
    const at = this.at(url, { requests: 1 + 4 * MAX_LATEST_FOLDERS });
    const found = await loadLatestMessage(at.fetch, url, { reader: this.webId, map: at.map });
    const message = found && this.dated(url, [found], at.remote)[0];
    if (!message) return undefined;
    this.hear(url, [message]);
    return displayMessage(message);
  }
  inviteLink(room: string, origin: string): string {
    if (this.knownRoom(room)?.solidOs) return `${roomIndex(room)}#this`;
    return `${new URL(origin).origin}/chat/r/${encodeRef(roomContainer(room))}`;
  }
  /**
   * Whether a person's own server may be asked for their profile. Whoever keeps a room elsewhere,
   * or writes in an old-format one, chooses the addresses in it: asking there would tell those
   * hosts who is reading, and when. So a person only such a room names is asked for only on its
   * own host or one's own, or when they are in Contacts. Never a private address (`publicHost`).
   */
  private mayAsk(webId: string): boolean | Promise<boolean> {
    const near = [this.storageUrl, this.webId, ...this.grants.openRooms()];
    if (URL.canParse(webId) && near.some((url) => new URL(url).origin === new URL(webId).origin))
      return true;
    if (!publicHost(webId)) return false;
    if (!this.hearsay.has(webId) || this.chosen.has(webId)) return true;
    return this.inContacts?.(webId).catch(() => false) ?? false;
  }
  /** Somebody's profile, or undefined where it is not to be asked for. */
  private person(
    webId: string,
  ): Promise<PersonProfile> | Promise<PersonProfile | undefined> | undefined {
    const known = this.profiles.get(webId);
    if (known) return known;
    const may = this.mayAsk(webId);
    if (typeof may === "boolean") return may ? this.ask(webId) : undefined;
    return may.then((contact) => (contact ? this.ask(webId) : undefined));
  }
  private ask(webId: string): Promise<PersonProfile> | undefined {
    const known = this.profiles.get(webId);
    if (known || this.profiles.size >= MAX_PROFILES) return known;
    const publicFetch = withAbortSignal(this.publicFetch, () =>
      AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    );
    const pending = loadProfile(this.fetch, publicFetch, this.storageUrl, webId).catch(() => {
      this.unread.set(webId, Date.now());
      return { name: undefined, storages: [] };
    });
    this.profiles.set(webId, pending);
    return pending;
  }
  async profile(webId: string): Promise<string> {
    const profile = await this.person(webId);
    const name = profile?.name ?? personLabel(webId);
    if (profile) this.resolvedNames.set(webId, name);
    return name;
  }
  /** Upload a file into the room for a message to link to; returns its address. */
  async attach(room: string, file: Blob & { name: string }): Promise<string> {
    const at = this.at(room, { timeoutMs: REMOTE_FILE_TIMEOUT_MS });
    return uploadAttachment(at.fetch, room, this.webId, file, () => this.confirmJoined(room));
  }
  /**
   * Delete a file this account attached to the room (see `ownAttachment`), or, with `moderate`,
   * one a former member attached in a room this account created (see `formerAttachment`).
   */
  async deleteAttachment(
    room: string,
    url: string,
    { moderate = false }: { moderate?: boolean } = {},
  ): Promise<void> {
    if (moderate && !this.canOpen(room)) throw new ChatModelError("not-author");
    await deleteModelAttachment(this.at(room).fetch, room, this.webId, url, { moderate });
  }
  async files(room: string) {
    return (await this.roomFiles(room)).map(({ url }) => url);
  }
  /** The room's files, with when the pod says each was last changed. */
  async roomFiles(room: string): Promise<RoomFile[]> {
    const at = this.at(room, { requests: 1 + 20 * MAX_REMOTE_FOLDERS });
    const modified = new Map<string, string>();
    const options = { reader: this.webId, map: at.map, modified };
    const { files } = await loadRoomFiles(at.fetch, room, options);
    return (at.remote ? files.slice(0, MAX_REMOTE_LIST) : files).map((url) => ({
      url,
      modified: modified.get(url),
    }));
  }
  /**
   * The picture somebody's own profile gives, or undefined. It never asks for a profile: only one
   * that `profile` has read is used, and one's own. See `photoReach` for which hosts are asked.
   */
  async photo(webId: string, signal: AbortSignal): Promise<Blob | undefined> {
    const own = webId === this.webId;
    const url = (await (own ? this.person(webId) : this.profiles.get(webId)))?.photo;
    if (url === undefined) return undefined;
    if (this.canOpen(url)) return readPhoto(this.fetch, url, signal);
    const reach = photoReach(webId, url);
    const allowed =
      reach === "same" ||
      (reach === "elsewhere" && (own || (await this.inContacts?.(webId).catch(() => false))));
    return allowed ? readPhoto(anonymousFetch(this.publicFetch), url, signal) : undefined;
  }
}
