// AUTHORED-BY Claude Opus 5.6
// "Seen": writing how far one has read, and reading how far the others have (see model/seen.ts).
// Nothing here ever rejects: a receipt that can't be written or read is simply not there.
import type { ConcurrentMapper } from "../../../../lib/parallel";
import {
  deleteSeen,
  loadSeen,
  type MemberContainer,
  type SeenReceipt,
  type StoredReceipt,
  saveSeen,
} from "../model";
import type { Room } from "./client";

/** Members whose receipts are read; a room with more shows only that a message was sent. */
export const MAX_SEEN_MEMBERS = 32;

/** What receipts need of the client. */
export interface ReceiptSource {
  readonly webId: string;
  /** Rooms already read, own ones and open ones elsewhere. */
  rooms(): Room[];
  knownRoom(url: string): Room | undefined;
  /** Throws for a room in another pod that is not open. */
  reach(url: string, requests: number): { fetch: typeof globalThis.fetch; map: ConcurrentMapper };
  /** Whether the person shares and sees receipts; undefined until their settings were read. */
  sharing(): boolean | undefined;
  isBlocked(webId: string): boolean;
  /** Reads the list of blocked people from the pod. */
  blockedPeople(): Promise<ReadonlySet<string>>;
  /** The time of the newest message by somebody else, not blocked, that was read by `at`. */
  newestRead(url: string, at: Date): Date | undefined;
}

const NOTHING: ReadonlyMap<string, SeenReceipt> = new Map();

/** Everyone in a room whose receipt may show: its members now, without oneself. */
export function receiptMembers(
  room: Room | undefined,
  webId: string,
  isBlocked: (webId: string) => boolean,
): MemberContainer[] {
  const others = (room?.memberContainers ?? []).filter(({ owner }) => owner !== webId);
  return others.length > MAX_SEEN_MEMBERS ? [] : others.filter(({ owner }) => !isBlocked(owner));
}

export class Receipts {
  private readonly stored = new Map<string, Map<string, StoredReceipt>>();
  private readonly shown = new Map<string, ReadonlyMap<string, SeenReceipt>>();
  private readonly listeners = new Set<() => void>();
  /** The newest own message each room on screen shows: whoever has read that far is asked no more. */
  private readonly wanted = new Map<string, number>();
  /** How far one's own receipt is known to stand. */
  private readonly written = new Map<string, number>();
  /** What is still to be written. */
  private readonly waiting = new Map<string, number>();
  private readonly writing = new Map<string, Promise<void>>();
  private readonly reading = new Map<string, Promise<void>>();
  /** Rooms where one's own receipt was taken back since sharing was switched off. */
  private readonly withdrawn = new Set<string>();
  private listed: Promise<ReadonlySet<string>> | undefined;
  constructor(private readonly source: ReceiptSource) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  /** How far each other member has read, as last known; the same object until that changes. */
  of(room: string): ReadonlyMap<string, SeenReceipt> {
    return this.shown.get(room) ?? NOTHING;
  }
  private show(room: string): void {
    const next = new Map<string, SeenReceipt>();
    for (const [owner, { receipt }] of this.stored.get(room) ?? [])
      if (receipt) next.set(owner, receipt);
    if (JSON.stringify([...next]) === JSON.stringify([...this.of(room)])) return;
    this.shown.set(room, next);
    for (const listener of [...this.listeners]) listener();
  }
  /** Say which own message is waiting to be seen, or that none is. */
  want(room: string, newest: number | undefined): void {
    if (newest === undefined) this.wanted.delete(room);
    else this.wanted.set(room, newest);
  }
  /** The members who may still have to see the newest own message on screen. */
  pending(room: string): MemberContainer[] {
    const newest = this.wanted.get(room);
    if (newest === undefined || !this.source.sharing()) return [];
    const { source } = this;
    const known = this.of(room);
    return receiptMembers(source.knownRoom(room), source.webId, (id) =>
      source.isBlocked(id),
    ).filter(
      ({ owner }) => !((known.get(owner)?.upTo.getTime() ?? Number.NEGATIVE_INFINITY) >= newest),
    );
  }
  /** Ask how far the others are, where that is still open; and write what could not be written. */
  refresh(room: string): Promise<void> {
    const started = this.reading.get(room);
    if (started) return started;
    const work = this.read(room)
      .catch(() => undefined)
      .finally(() => this.reading.delete(room));
    this.reading.set(room, work);
    return work;
  }
  private async read(room: string): Promise<void> {
    if (this.source.sharing() === false) {
      if (this.stored.delete(room)) this.show(room);
      await this.takeBack(room);
      return;
    }
    if (this.waiting.has(room)) void this.write(room);
    const people = this.pending(room);
    if (!people.length) return;
    const { fetch, map } = this.source.reach(room, people.length);
    const stored = this.stored.get(room) ?? new Map<string, StoredReceipt>();
    this.stored.set(room, stored);
    await map(people, async (member) => {
      const known = stored.get(member.owner);
      const next = await loadSeen(fetch, room, member, known).catch(() => known);
      if (!next) return;
      // Nobody unreads a message, whatever their document says next.
      const kept =
        next.receipt && known?.receipt && known.receipt.upTo > next.receipt.upTo
          ? { ...next, receipt: known.receipt }
          : next;
      stored.set(member.owner, kept);
    });
    this.show(room);
  }
  /** The room has been read up to `at`. Writes only when that takes in somebody else's message. */
  async mark(room: string, at: Date): Promise<void> {
    if (this.source.sharing() === false) return this.takeBack(room);
    const upTo = this.source.newestRead(room, at)?.getTime();
    if (
      upTo === undefined ||
      upTo <= (this.written.get(room) ?? Number.NEGATIVE_INFINITY) ||
      !this.own(room)
    )
      return;
    this.waiting.set(room, Math.max(upTo, this.waiting.get(room) ?? upTo));
    await this.write(room);
  }
  private own(url: string): { room: Room; folder: MemberContainer } | undefined {
    const room = this.source.knownRoom(url);
    const folder = room?.memberContainers?.find(({ owner }) => owner === this.source.webId);
    return room && folder && { room, folder };
  }
  /** Whether this is the direct conversation with somebody blocked. The list has to be known. */
  private async withBlocked(room: Room): Promise<boolean> {
    const partner =
      room.claimedPartner ??
      (room.isDirect ? room.members.find((member) => member !== this.source.webId) : undefined);
    if (partner === undefined) return false;
    this.listed ??= this.source.blockedPeople();
    const listed = this.listed;
    try {
      const first = await listed;
      // Later changes reach the client's own list; the first read stands in until that is there.
      return this.source.isBlocked(partner) || first.has(partner);
    } catch (error) {
      this.listed = undefined;
      throw error;
    }
  }
  /** Somebody was blocked or unblocked: what the pod said at first no longer stands. */
  blockedChanged(): void {
    if (this.listed) this.listed = Promise.resolve(new Set());
  }
  private write(room: string): Promise<void> {
    const started = this.writing.get(room);
    if (started) return started;
    const work = (async () => {
      for (let upTo = this.waiting.get(room); upTo !== undefined; upTo = this.waiting.get(room)) {
        const own = this.own(room);
        if (!this.source.sharing() || !own) return;
        if (await this.withBlocked(own.room)) {
          this.waiting.delete(room);
          return;
        }
        const { fetch } = this.source.reach(room, 4);
        const stands = await saveSeen(fetch, room, own.folder, new Date(upTo));
        this.withdrawn.delete(room);
        this.written.set(room, Math.max(upTo, stands.getTime()));
        if (this.waiting.get(room) === upTo) this.waiting.delete(room);
      }
    })()
      // What is left waiting is tried again with the next refresh.
      .catch(() => undefined)
      .finally(() => this.writing.delete(room));
    this.writing.set(room, work);
    return work;
  }
  /** Receipts were switched off: take back one's own from every room that can be reached now. */
  async withdraw(): Promise<void> {
    await Promise.all(this.source.rooms().map(({ url }) => this.takeBack(url)));
  }
  private async takeBack(room: string): Promise<void> {
    this.waiting.delete(room);
    this.written.delete(room);
    const own = this.own(room);
    if (!own || this.withdrawn.has(room)) return;
    this.withdrawn.add(room);
    try {
      await this.writing.get(room);
      await deleteSeen(this.source.reach(room, 4).fetch, room, own.folder);
    } catch {
      // The next time the room is opened.
      this.withdrawn.delete(room);
    }
  }
}
