// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// "Bob is typing": saying that one is writing, and reading who else is (see model/typing.ts).
// Nothing here ever rejects: a note that can't be written or read is simply not there.
import {
  ChatIoError,
  deleteTyping,
  isStrongEtag,
  loadTyping,
  type MemberContainer,
  nextTyping,
  saveTyping,
  type TypingMark,
} from "../model";
import type { Room } from "./client";
import { MAX_SEEN_MEMBERS, type ReceiptSource, receiptMembers } from "./receipts";

/** The least time between two looks at the notes of one room. */
export const TYPING_LOOK_MS = 3_000;
/** A note is written again after this, while its writer goes on. */
export const TYPING_AGAIN_MS = 8_000;
/** Without a key for this long, somebody is no longer writing. */
export const TYPING_QUIET_MS = 6_000;

/** What this needs of the client. */
export interface TypingSource
  extends Pick<ReceiptSource, "webId" | "knownRoom" | "reach" | "isBlocked"> {
  /** Whether the person shows that they write, and sees it of others; undefined until known. */
  sharing(): boolean | undefined;
  /** Whether a room is the direct conversation with somebody blocked. */
  withBlocked(room: Room): Promise<boolean>;
}
interface Own {
  since: Date;
  quiet: ReturnType<typeof setTimeout> | undefined;
  again: ReturnType<typeof setInterval>;
  restart?: ReturnType<typeof setTimeout>;
}
const NOBODY: readonly string[] = [];

export class Typing {
  private readonly marks = new Map<string, Map<string, TypingMark>>();
  private readonly shown = new Map<string, readonly string[]>();
  private readonly lapse = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lookedAt = new Map<string, number>();
  /** Authors whose message arrived while the room's typing notes were being read. */
  private readonly reading = new Map<string, Set<string>>();
  private readonly listeners = new Set<() => void>();
  /** Rooms the person is writing in just now. */
  private readonly own = new Map<string, Own>();
  /** Only a version confirmed by this tab's last write is safe to remove. */
  private readonly standing = new Map<string, string>();
  /** Allow two consecutive starts, then at most one per look, even on repeated type / clear. */
  private readonly nextStart = new Map<string, number>();
  /** Reads already on the wire must not restore marks withdrawn meanwhile. */
  private generation = 0;
  /** Rooms whose note is to be written or deleted, and those where that is under way. */
  private readonly due = new Set<string>();
  private readonly busy = new Set<string>();
  /** Rooms whose pod takes no note from this person: not asked again. */
  private readonly refused = new Set<string>();
  constructor(private readonly source: TypingSource) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  /** Who is writing in a room, as last known; the same object until that changes. */
  of(room: string): readonly string[] {
    return this.shown.get(room) ?? NOBODY;
  }
  private show(room: string): void {
    clearTimeout(this.lapse.get(room));
    this.lapse.delete(room);
    const now = Date.now();
    const writing = [...(this.marks.get(room) ?? [])].filter(([, { until }]) => until > now);
    if (writing.length) {
      const next = Math.min(...writing.map(([, { until }]) => until));
      this.lapse.set(
        room,
        setTimeout(() => this.show(room), next - now),
      );
    }
    const people = writing.map(([owner]) => owner);
    if (JSON.stringify(people) === JSON.stringify(this.of(room))) return;
    this.shown.set(room, people);
    for (const listener of [...this.listeners]) listener();
  }
  /**
   * Looks at whether `people` are writing, unless that was done a moment ago (`now` looks all the
   * same). Resolves to whether anybody is.
   */
  async refresh(room: string, people: readonly string[], now = false): Promise<boolean> {
    if (!this.source.sharing() || !this.folder(room)) {
      this.stopped(room);
      if (this.marks.delete(room)) this.show(room);
      return false;
    }
    // A look comes a little early or late: that must not make this wait for the one after it.
    const early = Date.now() - (this.lookedAt.get(room) ?? 0) < TYPING_LOOK_MS - 100;
    // Never two at once: an older answer that came last would pass for a new note.
    if (this.reading.has(room) || (early && !now)) return this.of(room).length > 0;
    this.lookedAt.set(room, Date.now());
    const { source } = this;
    const members = receiptMembers(source.knownRoom(room), source.webId, (id) =>
      source.isBlocked(id),
    ).filter(({ owner }) => people.includes(owner));
    if (!members.length) return false;
    const heard = new Set<string>();
    this.reading.set(room, heard);
    const generation = this.generation;
    try {
      const { fetch, map } = source.reach(room, members.length);
      const read = await map(members, async (member) => ({
        owner: member.owner,
        // Undefined where the pod did not answer: what was known then stands until it lapses.
        found: await loadTyping(fetch, room, member).then(
          (end) => ({ end }),
          () => undefined,
        ),
      }));
      if (generation !== this.generation || !source.sharing() || !this.folder(room)) return false;
      const marks = this.marks.get(room) ?? new Map<string, TypingMark>();
      this.marks.set(room, marks);
      const current = source.knownRoom(room)?.memberContainers;
      for (const owner of marks.keys())
        if (!current?.some((member) => member.owner === owner)) marks.delete(owner);
      for (const { owner, found } of read) {
        if (!found || !current?.some((member) => member.owner === owner)) continue;
        // Retain the old note's end so even the next identical read cannot show it again.
        const readAt = Date.now();
        const mark = heard.has(owner)
          ? { end: found.end, until: 0 }
          : nextTyping(marks.get(owner), found.end, readAt);
        marks.set(owner, { ...mark, readAt });
      }
      this.show(room);
    } catch {
      // A room in another pod that was closed meanwhile.
    } finally {
      this.reading.delete(room);
    }
    return this.of(room).length > 0;
  }
  /** Only active members may subscribe, and never to a blocked person's note. */
  canRead(room: string, owner: string): boolean {
    return (
      !!this.source.sharing() &&
      !!this.folder(room) &&
      owner !== this.source.webId &&
      !this.source.isBlocked(owner) &&
      !!this.source.knownRoom(room)?.memberContainers?.some((member) => member.owner === owner)
    );
  }
  /** A former member's last note must disappear even when there is nobody left to ask. */
  membersChanged(room: string): void {
    if (!this.folder(room)) this.stopped(room);
    const marks = this.marks.get(room);
    if (!marks) return;
    for (const owner of marks.keys()) if (!this.canRead(room, owner)) marks.delete(owner);
    this.show(room);
  }
  /** Apply changes to an open conversation without waiting for another key or refresh. */
  blockedChanged(): void {
    this.generation++;
    for (const [room, marks] of this.marks) {
      for (const owner of marks.keys()) if (this.source.isBlocked(owner)) marks.delete(owner);
      this.show(room);
    }
    for (const room of this.own.keys()) {
      const known = this.source.knownRoom(room);
      const partner =
        known?.claimedPartner ??
        (known?.isDirect ? known.members.find((id) => id !== this.source.webId) : undefined);
      if (partner && this.source.isBlocked(partner)) this.stopped(room);
    }
  }
  /** Somebody's message arrived: what they were writing is there. */
  heard(room: string, author: string): void {
    this.reading.get(room)?.add(author);
    const marks = this.marks.get(room);
    const mark = marks?.get(author);
    if (!marks || !mark?.until) return;
    marks.set(author, { ...mark, until: 0 });
    this.show(room);
  }

  private folder(room: string): MemberContainer | undefined {
    const folders = this.source.knownRoom(room)?.memberContainers;
    // The person's own folder is one of them.
    if (!folders || folders.length < 2 || folders.length > MAX_SEEN_MEMBERS + 1) return undefined;
    return folders.find(({ owner }) => owner === this.source.webId);
  }
  /** A key was pressed in the message field of a room. */
  typed(room: string): void {
    if (!this.source.sharing() || this.refused.has(room) || !this.folder(room)) return;
    let own = this.own.get(room);
    if (!own) {
      own = {
        since: new Date(),
        quiet: undefined,
        again: setInterval(() => this.settle(room), TYPING_AGAIN_MS),
      };
      this.own.set(room, own);
      const delay = (this.nextStart.get(room) ?? 0) - Date.now() - TYPING_LOOK_MS;
      if (delay > 0) own.restart = setTimeout(() => this.settle(room), delay);
      else this.settle(room);
    }
    clearTimeout(own.quiet);
    own.quiet = setTimeout(() => this.stopped(room), TYPING_QUIET_MS);
  }
  /** Sent, deleted, or left. */
  stopped(room: string): void {
    const own = this.own.get(room);
    if (!own) return;
    clearTimeout(own.quiet);
    clearInterval(own.again);
    clearTimeout(own.restart);
    this.own.delete(room);
    if (this.standing.has(room) || this.busy.has(room)) this.settle(room);
  }
  /** The account can no longer open this room. Clear the names and any outstanding reads. */
  forget(room: string): void {
    this.generation++;
    this.stopped(room);
    this.lookedAt.delete(room);
    this.marks.delete(room);
    this.show(room);
  }
  /** Switched off: nobody is told any more, and nobody else's writing shows. */
  withdraw(): void {
    this.generation++;
    this.lookedAt.clear();
    for (const room of [...this.own.keys()]) this.stopped(room);
    const rooms = [...this.marks.keys()];
    this.marks.clear();
    for (const room of rooms) this.show(room);
  }
  /** Brings the pod in line with what the person does now, one request at a time. */
  private settle(room: string): void {
    this.due.add(room);
    if (this.busy.has(room)) return;
    this.busy.add(room);
    void (async () => {
      while (this.due.delete(room))
        try {
          await this.bring(room);
        } catch (error) {
          // It lapses by itself. A pod that says no will say so each time.
          if (error instanceof ChatIoError && [401, 403, 405].includes(error.status)) {
            this.refused.add(room);
            this.standing.delete(room);
            this.stopped(room);
          }
        }
      this.busy.delete(room);
    })();
  }
  private async bring(room: string): Promise<void> {
    const { source } = this;
    const known = source.knownRoom(room);
    const folder = this.folder(room);
    if (!known || !folder) {
      this.standing.delete(room);
      return;
    }
    const own = this.own.get(room);
    if (own) {
      if (await source.withBlocked(known)) return;
      // Stopped, switched off or lost membership while that was looked up.
      if (own !== this.own.get(room) || !source.sharing() || this.folder(room)?.url !== folder.url)
        return;
      const { fetch } = source.reach(room, 1);
      this.nextStart.set(
        room,
        Math.max(Date.now(), this.nextStart.get(room) ?? 0) + TYPING_LOOK_MS,
      );
      this.standing.delete(room);
      const etag = await saveTyping(fetch, room, folder, own.since);
      if (isStrongEtag(etag)) this.standing.set(room, etag);
    } else {
      const version = this.standing.get(room);
      this.standing.delete(room);
      if (version !== undefined)
        await deleteTyping(source.reach(room, 1).fetch, room, folder, version);
    }
  }
}
