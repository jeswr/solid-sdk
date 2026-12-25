// AUTHORED-BY Claude Opus 5.6
// "Bob is typing": saying that one is writing, and reading who else is (see model/typing.ts).
// Nothing here ever rejects: a note that can't be written or read is simply not there.
import {
  ChatIoError,
  deleteTyping,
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
}
const NOBODY: readonly string[] = [];

export class Typing {
  private readonly marks = new Map<string, Map<string, TypingMark>>();
  private readonly shown = new Map<string, readonly string[]>();
  private readonly lapse = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lookedAt = new Map<string, number>();
  private readonly reading = new Set<string>();
  private readonly listeners = new Set<() => void>();
  /** Rooms the person is writing in just now. */
  private readonly own = new Map<string, Own>();
  /** Rooms whose note may be in the pod. */
  private readonly standing = new Set<string>();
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
    if (!this.source.sharing()) {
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
    this.reading.add(room);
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
      if (!source.sharing()) return false;
      const marks = this.marks.get(room) ?? new Map<string, TypingMark>();
      this.marks.set(room, marks);
      for (const { owner, found } of read)
        if (found) marks.set(owner, nextTyping(marks.get(owner), found.end, Date.now()));
      this.show(room);
    } catch {
      // A room in another pod that was closed meanwhile.
    } finally {
      this.reading.delete(room);
    }
    return this.of(room).length > 0;
  }
  /** Somebody's message arrived: what they were writing is there. */
  heard(room: string, author: string): void {
    const marks = this.marks.get(room);
    const mark = marks?.get(author);
    if (!marks || !mark?.until) return;
    marks.set(author, { ...mark, until: 0 });
    this.show(room);
  }

  private folder(room: string): MemberContainer | undefined {
    const folders = this.source.knownRoom(room)?.memberContainers;
    // The person's own folder is one of them.
    if (!folders || folders.length > MAX_SEEN_MEMBERS + 1) return undefined;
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
      this.settle(room);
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
    this.own.delete(room);
    this.settle(room);
  }
  /** Switched off: nobody is told any more, and nobody else's writing shows. */
  withdraw(): void {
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
          if (error instanceof ChatIoError && error.status < 429) this.refused.add(room);
        }
      this.busy.delete(room);
    })();
  }
  private async bring(room: string): Promise<void> {
    const { source } = this;
    const known = source.knownRoom(room);
    const folder = this.folder(room);
    if (!known || !folder) return;
    const { fetch } = source.reach(room, 1);
    if (this.own.has(room)) {
      if (await source.withBlocked(known)) return;
      // Stopped while that was looked up: nothing was said yet.
      const own = this.own.get(room);
      if (!own || !source.sharing()) return;
      this.standing.add(room);
      await saveTyping(fetch, room, folder, own.since);
    } else if (this.standing.delete(room)) await deleteTyping(fetch, room, folder);
  }
}
