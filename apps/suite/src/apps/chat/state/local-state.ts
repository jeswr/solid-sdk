// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { createAccountIdSet } from "@/lib/account-id-set";
import { blockedListWritten, CHAT_STATE_PREFIX as PREFIX } from "@/lib/chat-blocked";
import type { ChatClient, KnownRoom } from "../lib/client";
import { INBOX_SCAN_LIMIT } from "../lib/client/invitations";

// AUTHORED-BY Codex GPT-6.1-Sol

export const INVITATIONS_JOINED = "chat-invitations-joined";
export const DISMISSALS_CHANGED = "chat-invitation-dismissals-changed";
export const invitationDismissalKey = (webId: string) =>
  `${PREFIX}invitation-dismissals:${JSON.stringify([webId])}`;
/** Well above one scan's rows, so every dismissed room of the current scan fits. */
export const MAX_DISMISSALS = 2 * INBOX_SCAN_LIMIT;
export const invitationDismissals = (webId: string) =>
  createAccountIdSet(invitationDismissalKey(webId), webId, MAX_DISMISSALS);
/**
 * Hide the invitations to a room the user has just left (sst-ndcw F18): inbox Offers are never
 * deleted, so they would otherwise come back once the room is no longer joined. The room URL is
 * the legacy dismissal key; the next scan replaces it with the room's inbox items, so an Offer
 * that arrives after that shows again.
 */
export function dismissRoomInvitations(webId: string, room: string): void {
  const store = invitationDismissals(webId);
  store.save(new Set([room]));
  // Also when storage is denied: open panels hide the room for this page's lifetime.
  const rooms = [...new Set([...store.load(), room])];
  window.dispatchEvent(new CustomEvent(DISMISSALS_CHANGED, { detail: { webId, rooms } }));
}
/**
 * Replace the room URL `dismissRoomInvitations` saved with the inbox items behind it, straight
 * after leaving. Left as a URL it would also hide the first invitation sent after leaving, which
 * nothing could then tell from the old one. An inbox read only in part keeps it.
 */
export async function settleRoomDismissal(client: ChatClient, room: string): Promise<void> {
  const scan = await client.invitations();
  const items = scan.notifications?.[room] ?? [];
  // Not all of the inbox was read, or a scan that names no items still lists the room.
  if (
    !items.length &&
    (scan.truncated || scan.listingCut || scan.invitations.some((found) => found.room === room))
  )
    return;
  const { webId } = client;
  const store = invitationDismissals(webId);
  store.save(new Set(items));
  store.remove?.(new Set([room]));
  // Also when storage is denied: open panels keep the old invitations hidden for this visit.
  const rooms = [...new Set([...store.load(), ...items])].filter((key) => key !== room);
  window.dispatchEvent(new CustomEvent(DISMISSALS_CHANGED, { detail: { webId, rooms } }));
}
type Kind =
  | "outbox"
  | "draft"
  | "access"
  | "mended"
  | "room"
  | "blocked"
  | "blocked-here"
  | "blocked-name";
/**
 * What still has to be settled about who can open a room: whether it matches the member list, or
 * that it does, while rules on a folder let in someone who isn't on it.
 */
export type AccessMark = "unchecked" | "elsewhere";
/** Raised when rooms already looked at have to be looked at again. */
const MENDED = 1;
const keyFor = (kind: Kind, webId: string, room: string) =>
  `${PREFIX}${kind}:${JSON.stringify([webId, room])}`;

export const pollDraftKey = (room: string) => `${room}#poll`;
const isPollDraft = (key: string) => key.endsWith("/#poll");

/** Keep the number of answer boxes and the switch, but only count words at sign-out. */
function hasDraftText(key: string, text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  if (!isPollDraft(key)) return true;
  try {
    const { question, rows } = JSON.parse(text) as { question: string; rows: { text: string }[] };
    return !!question.trim() || rows.some((row) => row.text.trim());
  } catch {
    // Count an unrecognised draft rather than risk overlooking someone's words.
    return true;
  }
}

/** Best-effort local intent storage. Identity and room are checked twice on read. */
export class ChatLocalState {
  private drafts = new Map<string, { text: string; revision?: string }>();
  private draftTimes = new Map<string, number>();
  private marks = new Map<string, AccessMark | undefined>();
  /** People blocked here whom storage would not keep: they stay blocked for this visit. */
  private unkept = new Map<string, readonly string[]>();
  private listeners = new Set<() => void>();
  constructor(readonly webId: string) {}
  /** Remove legacy room queues after importing them into the SDK outbox. */
  removeOutbox(room: string): void {
    try {
      localStorage.removeItem(keyFor("outbox", this.webId, room));
    } catch {
      /* Best effort. */
    }
  }
  read(kind: Kind, room: string): unknown {
    return this.envelope(kind, room)?.data;
  }
  private envelope(kind: Kind, room: string) {
    try {
      return this.storedEnvelope(kind, room);
    } catch {
      /* Disabled storage and corrupt entries are cache misses. */
      return undefined;
    }
  }
  /** Marker clean-up needs to distinguish a missing draft from a failed read. */
  private storedEnvelope(
    kind: Kind,
    room: string,
  ): { data: unknown; at?: unknown; revision?: unknown } | undefined {
    const raw = localStorage.getItem(keyFor(kind, this.webId, room));
    if (!raw) return undefined;
    const envelope = JSON.parse(raw);
    if (envelope.v === 1 && envelope.webId === this.webId && envelope.room === room)
      return envelope;
    return undefined;
  }
  write(kind: Kind, room: string, data: unknown, at?: number, revision?: string): boolean {
    try {
      localStorage.setItem(
        keyFor(kind, this.webId, room),
        JSON.stringify({ v: 1, webId: this.webId, room, data, at, revision }),
      );
      return true;
    } catch {
      /* Keep the live intent usable when storage is unavailable/full. */
    }
    return false;
  }
  outboxRoom(key: string | null): string | undefined {
    if (!key?.startsWith(`${PREFIX}outbox:`)) return undefined;
    try {
      const pair: unknown = JSON.parse(key.slice(`${PREFIX}outbox:`.length));
      if (
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair[0] === this.webId &&
        typeof pair[1] === "string"
      )
        return pair[1];
    } catch {
      /* A corrupt key must not hide other rooms' pending sends. */
    }
    return undefined;
  }
  /**
   * Remove this account's unsent text: legacy queue copies and drafts. Other accounts' keys and
   * the access-check reminders stay. Never throws.
   */
  discardUnsent(kinds: ("outbox" | "draft")[] = ["outbox", "draft"]): void {
    try {
      const keys: string[] = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key && kinds.some((kind) => this.ownKeyParts(key, kind))) keys.push(key);
      }
      for (const key of keys) {
        localStorage.removeItem(key);
        // The writer may have replaced this marker with its draft since we listed the keys.
        const marker = this.pollMarker(key);
        if (marker) this.discardPollRevision(marker.room, marker.revision);
      }
    } catch {
      /* Unavailable storage holds nothing to remove. */
    }
  }
  private discardPollRevision(room: string, revision: string): void {
    if (this.envelope("draft", room)?.revision === revision)
      localStorage.removeItem(keyFor("draft", this.webId, room));
  }
  private pollMarker(key: string) {
    const parts = this.ownKeyParts(key, "draft");
    if (parts?.length !== 3) return undefined;
    const [, room, revision] = parts;
    return typeof room === "string" && isPollDraft(room) && typeof revision === "string"
      ? { room, revision }
      : undefined;
  }
  /**
   * A writer queues for its poll lock before publishing its marker. Once we get that lock,
   * every writer in this snapshot has finished or gone away. Never sweep markers added later.
   * Sign-out must still count live edits immediately, even if another tab holds the lock.
   */
  async clearAbandonedPollMarkers(): Promise<void> {
    try {
      const locks = globalThis.navigator?.locks;
      if (!locks) return;
      const groups = new Map<string, Map<string, string>>();
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key) continue;
        const marker = this.pollMarker(key);
        if (!marker) continue;
        const { room, revision } = marker;
        const markers = groups.get(room) ?? new Map<string, string>();
        markers.set(key, revision);
        groups.set(room, markers);
      }
      await Promise.allSettled(
        Array.from(groups, ([room, markers]) => {
          const name = keyFor("draft", this.webId, room);
          const clean = () => {
            const saved = this.storedEnvelope("draft", room);
            for (const [key, revision] of markers) {
              if (saved?.revision === revision) continue;
              const value = localStorage.getItem(key);
              if (value === "1" || value === "0") localStorage.removeItem(key);
            }
          };
          return locks.request(name, { ifAvailable: true }, (lock) => {
            if (lock) clean();
            else void locks.request(name, clean).catch(() => {});
          });
        }),
      );
    } catch {
      // Without access to the lock or storage, leave any existing markers alone.
    }
  }
  /**
   * How many unsent messages this account keeps in localStorage: legacy queue entries and
   * non-empty drafts. Never throws.
   */
  unsentCount(): number {
    let count = 0;
    const drafts = new Set<string>();
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = String(localStorage.key(index));
        const room = this.outboxRoom(key);
        if (room !== undefined) {
          const queued = this.read("outbox", room);
          if (Array.isArray(queued)) count += queued.length;
        } else {
          const [, room, revision] = this.ownKeyParts(key, "draft") ?? [];
          if (typeof room !== "string") continue;
          const words =
            revision === undefined
              ? hasDraftText(room, this.read("draft", room))
              : localStorage.getItem(key) === "1";
          if (words) drafts.add(room);
        }
      }
    } catch {
      /* Unavailable storage holds nothing. */
    }
    return count + drafts.size;
  }
  private ownKeyParts(key: string, kind: Kind): unknown[] | undefined {
    if (!key.startsWith(`${PREFIX}${kind}:`)) return undefined;
    try {
      const parts: unknown = JSON.parse(key.slice(`${PREFIX}${kind}:`.length));
      if (Array.isArray(parts) && parts[0] === this.webId) return parts;
    } catch {
      /* Ignore damaged keys. */
    }
    return undefined;
  }
  pendingRooms(): string[] {
    const rooms: string[] = [];
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const room = this.outboxRoom(localStorage.key(index));
        if (room !== undefined) rooms.push(room);
      }
    } catch {
      /* Unavailable storage is an empty outbox. */
    }
    return rooms;
  }
  draft = (room: string): string => {
    const cached = this.drafts.get(room);
    if (cached) return cached.text;
    const stored = this.envelope("draft", room);
    const text = typeof stored?.data === "string" ? stored.data : "";
    this.drafts.set(room, {
      text,
      ...(typeof stored?.revision === "string" && { revision: stored.revision }),
    });
    return text;
  };
  /** When the draft was last written, in this visit or an earlier one; 0 when that isn't known. */
  draftAt(room: string): number {
    if (!this.draftTimes.has(room)) {
      const at = this.envelope("draft", room)?.at;
      this.draftTimes.set(room, typeof at === "number" ? at : 0);
    }
    return this.draftTimes.get(room) as number;
  }
  setDraft = (room: string, text: string): void => {
    if (isPollDraft(room)) {
      void this.savePollDraft(room, text);
      return;
    }
    const at = Date.now();
    this.write("draft", room, text, at);
    this.drafts.set(room, { text });
    this.draftTimes.set(room, at);
    for (const listener of this.listeners) listener();
  };
  /** Only the storage operation takes the lock. Typing and sending never hold it over a request. */
  private async withPollLock(key: string, update: () => void): Promise<void> {
    try {
      const locks = globalThis.navigator?.locks;
      if (locks) {
        await locks.request(keyFor("draft", this.webId, key), update);
        return;
      }
    } catch {
      // Private windows can deny access to the lock manager or to the lock itself.
    }
    update();
  }
  /** A send adds its retry details only to the draft the sender was looking at. */
  async savePollDraft(key: string, text: string, sending = false): Promise<string> {
    const previous = this.drafts.get(key);
    const revision = crypto.randomUUID();
    const at = Date.now();
    this.drafts.set(key, { text, revision });
    this.draftTimes.set(key, at);
    const write = () => {
      if (sending) {
        const current = this.envelope("draft", key);
        if (current && (current.revision !== previous?.revision || current.data !== previous?.text))
          return;
      }
      this.write("draft", key, text, at, revision);
    };
    let started = false;
    let pending: string | undefined;
    const saved = this.withPollLock(key, () => {
      started = true;
      if (!pending) return write();
      try {
        if (localStorage.getItem(pending) === null) return;
        write();
        // Discard in another tab can run between two synchronous storage calls.
        if (localStorage.getItem(pending) !== null) localStorage.removeItem(pending);
        else this.discardPollRevision(key, revision);
      } catch {
        // Keep the live draft if storage becomes unavailable.
      }
    });
    // Publish only after joining the lock queue, so a clean-up that sees the marker
    // always runs after this edit. Synchronous writes need no marker.
    if (!started) {
      pending = `${PREFIX}draft:${JSON.stringify([this.webId, key, revision])}`;
      try {
        localStorage.setItem(pending, hasDraftText(key, text) ? "1" : "0");
      } catch {
        // The live draft is still editable when the browser denies storage.
      }
    }
    for (const listener of this.listeners) listener();
    await saved;
    return revision;
  }
  /** A successful send can clear only its own revision, even if a second tab typed the same words. */
  async clearSentPoll(key: string, revision: string): Promise<void> {
    await this.withPollLock(key, () => {
      if (this.drafts.get(key)?.revision !== revision) return;
      if (this.envelope("draft", key)?.revision === revision) {
        this.write("draft", key, "", Date.now());
      }
      this.drafts.delete(key);
      this.draftTimes.delete(key);
      for (const listener of this.listeners) listener();
    });
  }
  /**
   * What still has to be settled about who can open a room this account created: a change to its
   * members started and never confirmed (the recheck failed, the dialog was cancelled, or the tab
   * closed part-way), or it was, and someone else still gets in.
   */
  accessMark = (room: string): AccessMark | undefined => {
    if (!this.marks.has(room)) {
      const stored = this.read("access", room);
      this.marks.set(
        room,
        stored === true ? "unchecked" : stored === "elsewhere" ? stored : undefined,
      );
    }
    return this.marks.get(room);
  };
  accessUnchecked = (room: string): boolean => this.accessMark(room) === "unchecked";
  setAccessUnchecked = (room: string, unchecked: boolean): void =>
    this.setAccessMark(room, unchecked ? "unchecked" : undefined);
  setAccessMark = (room: string, mark: AccessMark | undefined): void => {
    if (mark) this.write("access", room, mark === "unchecked" ? true : mark);
    else
      try {
        localStorage.removeItem(keyFor("access", this.webId, room));
      } catch {
        /* Best effort: the in-memory answer below still holds for this visit. */
      }
    this.marks.set(room, mark);
    for (const listener of this.listeners) listener();
  };
  /** Whether a room's rules were found, or made, to be of the kind its pod follows. */
  roomMended(room: string): boolean {
    return this.read("mended", room) === MENDED;
  }
  setRoomMended(room: string): void {
    this.write("mended", room, MENDED);
  }
  /** What a room in another pod was called when it was last open here, to name it until it is. */
  knownRoom(room: string): KnownRoom | undefined {
    const value = this.read("room", room) as (KnownRoom & { proven?: unknown }) | undefined;
    if (typeof value?.name !== "string") return undefined;
    if (value.partner === undefined) return { name: value.name };
    // Written before Chat checked whose storage a room is in: only the room's own word for it.
    if (typeof value.partner !== "string" || value.proven !== true) return undefined;
    return { name: value.name, partner: value.partner };
  }
  setKnownRoom(room: string, known: KnownRoom | undefined): void {
    if (known) {
      if (JSON.stringify(this.knownRoom(room)) !== JSON.stringify(known))
        this.write("room", room, {
          ...known,
          ...(known.partner !== undefined && { proven: true }),
        });
      return;
    }
    try {
      localStorage.removeItem(keyFor("room", this.webId, room));
    } catch {
      /* Best effort. */
    }
  }
  /** The blocked list as last read, so blocked people never show while it loads. */
  blocked(storage: string): string[] {
    return this.people("blocked", storage);
  }
  /** Whether the blocked list has ever been read on this device. */
  hasBlocked(storage: string): boolean {
    return this.read("blocked", storage) !== undefined;
  }
  /** People blocked on this device only, because the pod could not keep the list private. */
  blockedHere(storage: string): string[] {
    return [...(this.unkept.get(storage) ?? this.people("blocked-here", storage))];
  }
  setBlockedHere(storage: string, people: readonly string[]): void {
    if (this.write("blocked-here", storage, people)) this.unkept.delete(storage);
    else this.unkept.set(storage, people);
    blockedListWritten();
  }
  private people(kind: Kind, storage: string): string[] {
    const value = this.read(kind, storage);
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  }
  setBlocked(storage: string, people: readonly string[]): void {
    this.write("blocked", storage, people);
    blockedListWritten();
  }
  /** What someone was called when blocked here: their server is not asked for it again. */
  blockedName(person: string): string | undefined {
    const value = this.read("blocked-name", person);
    return typeof value === "string" ? value : undefined;
  }
  setBlockedName(person: string, name: string | undefined): void {
    if (name !== undefined) {
      this.write("blocked-name", person, name);
      return;
    }
    try {
      localStorage.removeItem(keyFor("blocked-name", this.webId, person));
    } catch {
      /* Best effort. */
    }
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
