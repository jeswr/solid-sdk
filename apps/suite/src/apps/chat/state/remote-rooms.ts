// AUTHORED-BY Claude Opus 5.6
"use client";
import { AddressSet } from "@/lib/chat-blocked";
import {
  type ChatClient,
  type JoinedRoom,
  RemoteRoomError,
  type Room,
  RoomGrants,
  type RoomSummary,
} from "../lib/client";
import type { ChatLocalState } from "./local-state";

const current = { account: "", grants: new RoomGrants() };
/**
 * The rooms in other pods this account may open. Kept outside React, so moving to another app and
 * back does not ask again; a different account, or the end of this one's session, closes them all.
 */
export function roomGrantsFor(account: string): RoomGrants {
  if (current.account !== account) {
    const { grants } = current;
    current.account = account;
    current.grants = new RoomGrants();
    // Not during the render that notices the change: closing tells whoever is still listening.
    queueMicrotask(() => grants.closeAll());
  }
  return current.grants;
}

interface Entry {
  room?: Room;
  summary?: RoomSummary;
  /** Why the last read failed; the room as it was stays shown beside it. */
  error?: unknown;
  failures: number;
  /** No read starts before this, unless the person asks for one. */
  next: number;
  reading: boolean;
  /** Something changed while it was being read. */
  again?: boolean;
  /** Something changed too soon after a read: the next one, once it is due. */
  timer?: ReturnType<typeof setTimeout> | undefined;
}
/** Reads of one room come no closer together than this, however often the list changes. */
export const REMOTE_REFRESH_MS = 5_000;
/** The first wait after a failed read, doubled each time up to the last. */
const RETRY_MS = 30_000;
const MAX_RETRY_MS = 600_000;

/**
 * The open rooms in other pods, each read on its own: one that is slow or down delays no other
 * room, and is asked less and less often until it answers.
 */
export class RemoteRooms {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  constructor(
    private readonly client: ChatClient,
    private readonly local: ChatLocalState,
    private readonly now: () => number = Date.now,
  ) {}
  /** Read every open room of `urls` that is due; `force` ignores the waits. */
  refresh(urls: readonly string[], force = false): void {
    const open = new Set(urls.filter((url) => this.client.grants.isOpen(url)));
    for (const url of this.entries.keys())
      if (!open.has(url)) {
        this.entries.delete(url);
        this.changed();
      }
    for (const url of open) {
      const entry = this.entries.get(url) ?? { failures: 0, next: 0, reading: false };
      this.entries.set(url, entry);
      if (entry.reading) entry.again = true;
      else if (force || this.now() >= entry.next) void this.read(url, entry);
      else this.later(url, entry);
    }
  }
  /** One read when it is due. A room that fails waits for the next refresh instead. */
  private later(url: string, entry: Entry): void {
    if (entry.timer || entry.failures) return;
    entry.timer = setTimeout(
      () => {
        entry.timer = undefined;
        // Not for a room since closed or read, nor once nothing on screen shows the list.
        const wanted = this.listeners.size > 0 && this.entries.get(url) === entry;
        if (wanted && this.client.grants.isOpen(url) && !entry.reading && this.now() >= entry.next)
          void this.read(url, entry);
        // A little late, as timers and the clock can differ by a moment.
      },
      entry.next - this.now() + 10,
    );
  }
  private async read(url: string, entry: Entry): Promise<void> {
    entry.reading = true;
    try {
      const room = await this.client.room(url);
      entry.room = room;
      const summaries = await this.client.roomSummaries([{ url, created: room.created }]);
      const summary = summaries[url] as RoomSummary;
      const latest =
        summary.latest ??
        (summary.older ? await this.client.latestMessage(url).catch(() => undefined) : undefined);
      entry.summary = latest ? { ...summary, latest } : summary;
      entry.error = undefined;
      entry.failures = 0;
      entry.next = this.now() + REMOTE_REFRESH_MS;
      const partner = room.isDirect
        ? room.members.find((member) => member !== this.client.webId)
        : undefined;
      const name = partner ? await this.client.profile(partner) : room.name;
      // Not after leaving, which forgets the name.
      if (this.entries.get(url) === entry && this.client.grants.isOpen(url))
        this.local.setKnownRoom(url, { name, ...(partner && { partner }) });
    } catch (error) {
      entry.error = error;
      entry.next = this.now() + Math.min(RETRY_MS * 2 ** entry.failures++, MAX_RETRY_MS);
    } finally {
      entry.reading = false;
      if (this.entries.get(url) === entry) this.changed();
      if (entry.again) this.later(url, entry);
      entry.again = false;
    }
  }
  /** The joined list with what is known of each room in another pod. */
  overlay(joined: readonly JoinedRoom[]): JoinedRoom[] {
    return joined.map((room) => {
      if (!("error" in room) && !room.remote) return room;
      if (this.client.canOpen(room.url)) return room;
      const entry = this.entries.get(room.url);
      if (entry?.room) return entry.room;
      // With no error yet, an open room is still being read.
      const closed = !this.client.grants.isOpen(room.url);
      return {
        url: room.url,
        error: closed ? new RemoteRoomError("closed") : entry?.error,
        known: this.local.knownRoom(room.url),
      };
    });
  }
  /**
   * The open rooms that are the direct conversation with one person, or only say they are: when
   * that person is blocked, the account stops being used in all of them.
   */
  directWith(webId: string): string[] {
    const them = new AddressSet([webId]);
    return [...this.entries].flatMap(([url, { room }]) =>
      room?.claimedPartner !== undefined && them.has(room.claimedPartner) ? [url] : [],
    );
  }
  summaries(): Record<string, RoomSummary> {
    return Object.fromEntries(
      [...this.entries].flatMap(([url, { summary }]) => (summary ? [[url, summary]] : [])),
    );
  }
  private changed(): void {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }
  snapshot = (): number => this.revision;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
