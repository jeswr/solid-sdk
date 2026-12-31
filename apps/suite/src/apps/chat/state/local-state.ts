// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
import { createAccountIdSet } from "@/lib/account-id-set";
import { blockedListWritten, CHAT_STATE_PREFIX as PREFIX } from "@/lib/chat-blocked";
import type { ChatClient, KnownRoom } from "../lib/client";
import { INBOX_SCAN_LIMIT } from "../lib/client/invitations";
import {
  type DraftEntry,
  DraftVersions,
  draftKey,
  draftPart,
  isPollDraft,
  legacyMarker,
  markWriting,
  mayBeWriting,
  storageKeys,
  withPollLock,
} from "./draft-storage";

export { pollDraftKey } from "./draft-storage";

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
interface StoredEnvelope {
  data: unknown;
  at?: unknown;
  revision?: unknown;
}

/** A sign-out notice can be on screen before a busy room allows its markers to be checked. */
const pollChecks = new Set<(webId: string, count: number) => void>();
export function onPollMarkersChecked(listener: (webId: string, count: number) => void) {
  pollChecks.add(listener);
  return () => void pollChecks.delete(listener);
}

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
  private drafts = new Map<string, DraftEntry>();
  private readonly versions: DraftVersions;
  private marks = new Map<string, AccessMark | undefined>();
  /** People blocked here whom storage would not keep: they stay blocked for this visit. */
  private unkept = new Map<string, readonly string[]>();
  private listeners = new Set<() => void>();
  constructor(readonly webId: string) {
    this.versions = new DraftVersions(webId);
  }
  /** Remove legacy room queues after importing them into the SDK outbox. */
  removeOutbox(room: string): void {
    try {
      localStorage.removeItem(keyFor("outbox", this.webId, room));
    } catch {
      /* Best effort. */
    }
  }
  read(kind: Kind, room: string): unknown {
    if (kind === "draft") {
      const version = this.version();
      return version === undefined ? undefined : this.savedDraft(room, version)?.data;
    }
    return this.envelope(kind, room)?.data;
  }
  private envelope(kind: Kind, room: string, key?: string) {
    try {
      return this.storedEnvelope(kind, room, key);
    } catch {
      /* Disabled storage and corrupt entries are cache misses. */
      return undefined;
    }
  }
  /** Marker clean-up needs to distinguish a missing draft from a failed read. */
  private storedEnvelope(
    kind: Kind,
    room: string,
    key = keyFor(kind, this.webId, room),
  ): StoredEnvelope | undefined {
    const raw = localStorage.getItem(key);
    if (!raw) return undefined;
    const envelope = JSON.parse(raw);
    if (envelope.v === 1 && envelope.webId === this.webId && envelope.room === room)
      return envelope;
    return undefined;
  }
  write(kind: Kind, room: string, data: unknown, at?: number, revision?: string): boolean {
    if (kind !== "draft")
      return this.writeAt(keyFor(kind, this.webId, room), room, data, at, revision);
    try {
      // A finishing legacy reservation belongs to the original room key. New
      // direct saves belong to the current version even during the old key's removal.
      const legacy =
        revision && localStorage.getItem(draftPart(this.webId, room, revision, "")) !== null;
      const version = legacy ? "" : this.versions.read();
      const key = draftKey(this.webId, room, version);
      return this.writeAt(key, room, data, at, revision) && !this.removeIfDiscarded(key, version);
    } catch {
      return false;
    }
  }
  private writeAt(
    key: string,
    room: string,
    data: unknown,
    at?: number,
    revision?: string,
  ): boolean {
    try {
      if (key.startsWith(`${PREFIX}draft:`)) this.versions.publishPending();
      localStorage.setItem(
        key,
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
      // Rotate before looking for keys. A delayed save can no longer restore text,
      // and the new sign-in never writes to an address this scan could remove.
      const version = kinds.includes("draft")
        ? this.versions.advance((key) => !!this.ownKeyParts(key, "draft"))
        : undefined;
      if (version) {
        this.drafts.clear();
        this.notify();
      }
      // A legacy writer could turn a marker into a draft as we remove it.
      for (let pass = 0; pass < 2; pass++) {
        for (const key of storageKeys()) {
          if (kinds.includes("outbox") && this.ownKeyParts(key, "outbox"))
            localStorage.removeItem(key);
          if (!version) continue;
          const parts = this.ownKeyParts(key, "draft");
          if (!parts || parts[3] === version) continue;
          if (this.versions.read() !== version) return;
          localStorage.removeItem(key);
          // A previous release could already have checked the marker and be
          // finishing the write. Do not keep Discard waiting behind that tab.
          const marker = this.pollMarker(key, "");
          if (marker && legacyMarker(marker.revision)) {
            const name = draftKey(this.webId, marker.room);
            void withPollLock(name, () => {
              if (this.envelope("draft", marker.room, name)?.revision === marker.revision)
                this.remove(name);
            });
          }
        }
      }
    } catch {
      /* Unavailable storage holds nothing to remove. */
    }
  }
  private pollMarker(key: string, version: string) {
    const parts = this.ownKeyParts(key, "draft");
    if (!parts || parts.length > 4 || (parts[3] ?? "") !== version) return undefined;
    const [, room, revision] = parts;
    return typeof room === "string" && isPollDraft(room) && typeof revision === "string"
      ? { room, revision }
      : undefined;
  }
  /**
   * Current writers normally join the lock queue before publishing a marker. A legacy
   * writer or one still seeking admission may be live. Never sweep markers added later.
   * Sign-out must still count live edits immediately, even if another tab holds the lock.
   */
  async clearAbandonedPollMarkers(): Promise<void> {
    try {
      const locks = globalThis.navigator?.locks;
      if (!locks) return;
      const groups = new Map<string, Map<string, string>>();
      const version = this.versions.read();
      for (const key of storageKeys()) {
        const marker = this.pollMarker(key, version);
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
            const saved = this.storedEnvelope("draft", room, draftKey(this.webId, room, version));
            for (const [key, revision] of markers) {
              if (saved?.revision === revision || mayBeWriting(revision)) continue;
              const value = localStorage.getItem(key);
              if (value === "1" || value === "0") localStorage.removeItem(key);
            }
            if (pollChecks.size) {
              const remaining = this.unsentCount();
              for (const listener of pollChecks) listener(this.webId, remaining);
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
      const version = this.versions.read();
      for (const key of storageKeys()) {
        const room = this.outboxRoom(key);
        if (room !== undefined) {
          const queued = this.read("outbox", room);
          if (Array.isArray(queued)) count += queued.length;
        } else {
          const [, room, revision, generation = "", part] = this.ownKeyParts(key, "draft") ?? [];
          if (typeof room !== "string" || generation !== version) continue;
          const words =
            typeof revision === "string" && part !== "retry"
              ? localStorage.getItem(key) === "1"
              : hasDraftText(room, this.envelope("draft", room, key)?.data);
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
      for (const key of storageKeys()) {
        const room = this.outboxRoom(key);
        if (room !== undefined) rooms.push(room);
      }
    } catch {
      /* Unavailable storage is an empty outbox. */
    }
    return rooms;
  }
  private notify = () => {
    for (const listener of this.listeners) listener();
  };
  private onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === this.versions.key) this.notify();
  };
  private onPageShow = () => {
    // We may have seen Discard just before the page slept, then missed the
    // replacement draft. Only refresh empty placeholders, never live edits.
    for (const [room, entry] of this.drafts)
      if (
        isPollDraft(room) &&
        entry.version &&
        !entry.revision &&
        !entry.text &&
        !entry.unsavedFrom
      )
        this.drafts.delete(room);
    this.notify();
  };
  private version(): string | undefined {
    try {
      return this.versions.read();
    } catch {
      return undefined;
    }
  }
  /** The other tab's room draft takes priority. Its successful send can reveal
   * a separate attempt that lost its reply, complete with the original retry ID. */
  private savedDraft(room: string, version: string) {
    const primary = this.envelope("draft", room, draftKey(this.webId, room, version));
    if (primary || !isPollDraft(room)) return primary;
    let latest: StoredEnvelope | undefined;
    try {
      for (const key of storageKeys()) {
        const parts = this.ownKeyParts(key, "draft");
        if (parts?.[1] !== room || parts[3] !== version || parts[4] !== "retry") continue;
        const retry = this.envelope("draft", room, key);
        if (retry?.revision !== parts[2] || typeof retry?.at !== "number") continue;
        if (!latest || typeof latest.at !== "number" || latest.at < retry.at) latest = retry;
      }
    } catch {
      // No access to the remaining copies.
    }
    return latest;
  }
  /** Stable snapshot for React. Keep independent edits in two tabs, but never use
   * the cached words, revision or timestamp from before a Discard. */
  draftEntry(room: string): DraftEntry {
    const cached = this.drafts.get(room);
    const version = this.version();
    if (cached && (version === undefined || cached.version === version)) return cached;
    const stored = version === undefined ? undefined : this.savedDraft(room, version);
    const entry = {
      version: version ?? "",
      text: typeof stored?.data === "string" ? stored.data : "",
      at: typeof stored?.at === "number" ? stored.at : 0,
      ...(typeof stored?.revision === "string" && { revision: stored.revision }),
    };
    this.drafts.set(room, entry);
    return entry;
  }
  draft = (room: string): string => this.draftEntry(room).text;
  /** When the draft was last written, in this visit or an earlier one; 0 when that isn't known. */
  draftAt(room: string): number {
    return this.draftEntry(room).at;
  }
  /** A restored document can receive input before its first storage event. Drop
   * edits based on the discarded fields and show what the current session kept. */
  private forEdit(room: string, viewed = this.drafts.get(room)): DraftEntry | undefined {
    const current = this.draftEntry(room);
    if (!viewed || viewed.version === current.version) return viewed ?? current;
    this.notify();
    return undefined;
  }
  setDraft = (room: string, text: string): void => {
    if (isPollDraft(room)) {
      void this.savePollDraft(room, text);
      return;
    }
    const previous = this.forEdit(room);
    if (!previous) return;
    const { version } = previous;
    const at = Date.now();
    const key = draftKey(this.webId, room, version);
    this.drafts.set(room, { text, at, version });
    if (this.writeAt(key, room, text, at)) this.removeIfDiscarded(key, version);
    this.notify();
  };
  /** Recheck immediately after a write too. A Discard in between storage calls
   * retires the entire address, so a later sign-in's words are safe to keep. */
  private removeIfDiscarded(key: string, version: string): boolean {
    const current = this.version();
    if (current === undefined || current === version) return false;
    this.remove(key);
    return true;
  }
  private remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // A later count can clean up a marker left behind by unavailable storage.
    }
  }
  /** Return the saved revision, or an empty string if cancelled or unable to
   * persist it. Create must never post without a durable retry ID. */
  async savePollDraft(
    room: string,
    text: string,
    sending = false,
    viewed = this.drafts.get(room),
  ): Promise<string> {
    const previous = this.forEdit(room, viewed);
    if (!previous) return "";
    const base = previous.unsavedFrom ?? previous;
    const { version } = previous;
    const revision = `p-${crypto.randomUUID()}`;
    const at = Date.now();
    const entry = { text, at, revision, version };
    this.drafts.set(room, entry);
    const marker = draftPart(this.webId, room, revision, version);
    const primary = draftKey(this.webId, room, version);
    let key = primary;
    let pending = false;
    let saved = false;
    const unmark = () => {
      if (pending) this.remove(marker);
      pending = false;
    };
    const waiting = () => {
      try {
        this.versions.publishPending();
        localStorage.setItem(marker, hasDraftText(room, text) ? "1" : "0");
        pending = true;
        if (this.version() !== version) unmark();
      } catch {
        // A full device may still have room to replace the existing draft.
      }
    };
    const write = () => {
      if (this.version() !== version) return;
      if (sending) {
        const current = this.storedEnvelope("draft", room, primary);
        if (current && (current.revision !== base.revision || current.data !== base.text))
          key = draftPart(this.webId, room, revision, version, true);
      }
      saved = this.writeAt(key, room, text, at, revision);
      if (!saved && pending) {
        // Only our own marker can be sacrificed. Never remove the previous draft to make space.
        unmark();
        if (this.version() === version) saved = this.writeAt(key, room, text, at, revision);
      }
      if (saved && this.removeIfDiscarded(key, version)) saved = false;
      // Retire a previous attempt only once its replacement is safely stored.
      if (saved && base.revision)
        this.remove(draftPart(this.webId, room, base.revision, version, true));
    };
    markWriting(revision, true);
    try {
      const operation = withPollLock(draftKey(this.webId, room), write, waiting);
      this.notify();
      await operation;
    } catch {
      // The draft is still editable even if reading or writing storage was denied.
    } finally {
      unmark();
      markWriting(revision, false);
    }
    const current = this.version();
    if (current !== undefined && current !== version) {
      if (saved) this.remove(key);
      this.notify();
      return "";
    }
    if (!saved || current === undefined) {
      if (this.drafts.get(room) === entry) {
        this.drafts.set(room, { ...entry, unsavedFrom: base });
        this.notify();
      }
      return "";
    }
    return revision;
  }
  /** A successful send can clear only its own revision, even if a second tab typed the same words. */
  async clearSentPoll(room: string, revision: string): Promise<void> {
    await withPollLock(draftKey(this.webId, room), () => {
      const entry = this.drafts.get(room);
      if (entry?.revision !== revision) return;
      const primary = draftKey(this.webId, room, entry.version);
      if (this.envelope("draft", room, primary)?.revision === revision) this.remove(primary);
      this.remove(draftPart(this.webId, room, revision, entry.version, true));
      this.drafts.delete(room);
      this.notify();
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
    if (this.listeners.size === 1 && typeof window !== "undefined") {
      window.addEventListener("pageshow", this.onPageShow);
      window.addEventListener("storage", this.onStorage);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size && typeof window !== "undefined") {
        window.removeEventListener("pageshow", this.onPageShow);
        window.removeEventListener("storage", this.onStorage);
      }
    };
  };
}
