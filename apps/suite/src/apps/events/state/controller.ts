// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import {
  type createEventsRepository,
  type EventData,
  type Invitation,
  type InviteeData,
  InviteesError,
  PublicationError,
  RepliesClosedError,
  UnshareError,
} from "@jeswr/solid-events";

/** Deleting stopped part way or was refused; the event is still listed and can be deleted again. */
export class EventDeletionError extends Error {
  constructor(cause: unknown) {
    super(
      "Couldn't delete the event, or only part of it. Check your connection and delete it again.",
      { cause },
    );
    this.name = "EventDeletionError";
  }
}
/** What is stored is not the version that was opened, so saving would undo somebody's change. */
export class EventChangedError extends Error {
  constructor(cause?: unknown) {
    super(
      "This event was changed or deleted somewhere else after you opened it, so this wasn't saved. Open it again to see the latest version.",
      { cause },
    );
    this.name = "EventChangedError";
  }
}
const isChange = (error: unknown) => {
  const { code, status } = Object(error) as { code?: unknown; status?: unknown };
  return code === "precondition-failed" || status === 412 || status === 404;
};
/** What to tell the person about a change that failed. */
export function explain(error: unknown): string {
  return error instanceof PublicationError ||
    error instanceof RepliesClosedError ||
    error instanceof UnshareError ||
    error instanceof InviteesError ||
    error instanceof EventDeletionError ||
    error instanceof EventChangedError
    ? error.message
    : "Couldn't save the event. Check your connection and try again.";
}
/** Changes to a guest list that go with an event's details. */
export interface GuestListChanges {
  added: readonly InviteeData[];
  removed: readonly string[];
}

type Repository = ReturnType<typeof createEventsRepository>;
// A controller can outlive its provider while a save completes. Carry only an invalidation
// signal across remounts; each listener re-reads through its own account's repository.
const savesSettled = new Set<(source: EventsController) => void>();
export interface EventsSnapshot {
  events: Invitation[];
  loading: boolean;
  error: boolean;
  saving: number;
}
/** An account-owned controller; confirmed rows plus ordered optimistic invitations.
 * Failed generations disappear without rolling back a newer edit or an unrelated event. */
export class EventsController {
  private confirmed = new Map<string, Invitation>();
  private edits = new Map<symbol, Invitation>();
  /** Which version each save made here started from, and what it became. */
  private successors = new Map<string, Invitation>();
  private listeners = new Set<() => void>();
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private active = true;
  private state: EventsSnapshot = { events: [], loading: true, error: false, saving: 0 };
  private onSavesSettled = (source: EventsController) => {
    if (source !== this && source.repository.base === this.repository.base && !this.edits.size)
      void this.refresh();
  };
  constructor(
    readonly repository: Repository,
    /** Receives the failure, so a `PublicationError` can be explained rather than hidden. */
    readonly onFailure: (error: unknown) => void,
    readonly onWarning: (message: string) => void = () => {},
  ) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit(patch: Partial<EventsSnapshot> = {}) {
    const rows = new Map(this.confirmed);
    for (const event of this.edits.values()) rows.set(event.url, event);
    this.state = { ...this.state, ...patch, events: [...rows.values()], saving: this.edits.size };
    if (this.active) for (const listener of this.listeners) listener();
  }
  /** `first`: a listing already under way for the opening. It is ignored once anything else has
   * refreshed or saved, because it may then be older than what is shown. */
  async refresh(first?: Promise<Invitation[]>) {
    const generation = ++this.generation;
    try {
      let events = first && generation === 1 ? await first.catch(() => []) : [];
      const unread = new Set<string>();
      if (!events.length) events = await this.repository.list((folder) => unread.add(folder));
      if (!this.active || generation !== this.generation) return;
      // One that couldn't be read just now is still there, and may be open in a form.
      const kept = [...this.confirmed.values()].filter(({ url }) =>
        unread.has(new URL(".", url).href),
      );
      this.confirmed = new Map([...events, ...kept].map((e) => [e.url, e]));
      this.emit({ loading: false, error: false });
    } catch {
      if (this.active && generation === this.generation) this.emit({ loading: false, error: true });
    }
  }
  /** Where the event made with this `id` will be. */
  addressOf(id: string): string {
    return new URL(`${id}/index.ttl`, this.repository.base).href;
  }
  /** Save in the background; a failure goes to `onFailure`. Returns the event's address. */
  save(
    data: EventData,
    invitees: InviteeData[] = [],
    existing?: Invitation,
    id: string = crypto.randomUUID(),
  ): string {
    this.start(data, { added: existing ? [] : invitees, removed: [] }, existing, id);
    return existing?.url ?? this.addressOf(id);
  }
  /** Save for somebody who is waiting: rejects with what went wrong instead of reporting it.
   * Guests are changed first, and nothing else is saved when that fails: publishing would let in
   * somebody who is still on the list. Doing it all again after a failure is safe. */
  async submit(
    data: EventData,
    guests: GuestListChanges,
    existing?: Invitation,
    id: string = crypto.randomUUID(),
  ): Promise<Invitation> {
    let failure: { error: unknown } | undefined;
    let saved: Invitation | undefined;
    this.start(
      data,
      guests,
      existing,
      id,
      (error) => {
        failure = { error };
      },
      (result) => {
        saved = result;
      },
    );
    await this.queue;
    if (failure) throw failure.error;
    return saved as Invitation;
  }
  private start(
    data: EventData,
    { added, removed }: GuestListChanges,
    existing: Invitation | undefined,
    id: string,
    onFailure = this.onFailure,
    onSaved: (result: Invitation) => void = () => {},
  ) {
    const url = existing?.url ?? this.addressOf(id);
    const token = Symbol();
    ++this.generation;
    this.edits.set(token, { ...data, url, etag: existing?.etag ?? null });
    this.emit();
    this.enqueue(
      token,
      async () => {
        let result: Invitation;
        let from: string | null = null;
        if (existing) {
          result = await this.changing(existing, async (current) => {
            from = current.etag;
            for (const webId of removed) await this.repository.removeInvitee(current, webId);
            if (added.length) await this.repository.addInvitees(current, added);
            return this.repository.update(current, data);
          });
        } else {
          result = await this.repository.create(data, added, id);
        }
        this.succeed(from, result);
        if ("registrationWarning" in result && typeof result.registrationWarning === "string")
          this.onWarning(result.registrationWarning);
        onSaved(result);
      },
      onFailure,
    );
  }
  private succeed(from: string | null, result: Invitation) {
    this.confirmed.set(result.url, result);
    if (from === result.etag) return;
    // The newest version has no successor, even if an older one was the same.
    this.successors.delete(`${result.url} ${result.etag}`);
    this.successors.set(`${result.url} ${from}`, result);
  }
  private async changing<T>(
    existing: Invitation,
    work: (current: Invitation) => Promise<T>,
  ): Promise<T> {
    const current = this.current(existing);
    try {
      return await work(current);
    } catch (error) {
      throw isChange(error) ? new EventChangedError(error) : error;
    }
  }
  /** The stored version to change, given the one the person was looking at. They may differ by
   * this controller's own saves only: anything else is somebody's change, on another device or in
   * another tab, that they haven't seen. */
  private current(existing: Invitation): Invitation {
    const held = this.confirmed.get(existing.url);
    const latest = this.latest(existing);
    // A cached listing can be older than a save made here, so both are followed forward.
    if (held && this.latest(held).etag !== latest.etag) throw new EventChangedError();
    return latest === existing ? (held ?? existing) : latest;
  }
  /** What this controller's own saves made of a version. */
  private latest(version: Invitation): Invitation {
    for (;;) {
      const next = this.successors.get(`${version.url} ${version.etag}`);
      if (!next) return version;
      version = next;
    }
  }
  /** The stored version of an event, once a save of it has been confirmed. */
  saved(url: string): Invitation | undefined {
    return this.confirmed.get(url);
  }
  /** Share a published invitation again (e.g. after a publication left it with no audience).
   * Queued behind any edit and judged by the repository from the stored invitation. */
  reshare(existing: Invitation): Promise<boolean> {
    return this.sharing(existing, "reshare");
  }
  /** Stop sharing a published invitation; it becomes a private draft (sst-4dzw). For a draft,
   * withdraw the access that a failed publication left. Queued like
   * `reshare` and judged by the repository from the stored invitation. */
  unshare(existing: Invitation): Promise<boolean> {
    return this.sharing(existing, "unshare");
  }
  private async sharing(existing: Invitation, action: "reshare" | "unshare"): Promise<boolean> {
    const done = await this.queued(existing, async (current) => {
      this.succeed(current.etag, await this.repository[action](current));
      return true;
    });
    return done ?? false;
  }
  /** Invite more people, or take someone off: the new guest list, or undefined when it failed. */
  invite(existing: Invitation, guests: readonly InviteeData[]) {
    return this.queued(existing, (current) => this.repository.addInvitees(current, guests));
  }
  uninvite(existing: Invitation, webId: string) {
    return this.queued(existing, (current) => this.repository.removeInvitee(current, webId));
  }
  /** Delete a draft or a cancelled event with everything in it. */
  async remove(existing: Invitation): Promise<boolean> {
    const done = await this.queued(existing, async (current) => {
      try {
        await this.repository.remove(current);
      } catch (error) {
        throw error instanceof UnshareError || isChange(error)
          ? error
          : new EventDeletionError(error);
      }
      this.confirmed.delete(current.url);
      return true;
    });
    return done ?? false;
  }
  /** Put a deleted draft back where it was, with its whole guest list: false when that failed, and
   * then it can be tried again. */
  async restore(
    { url, etag: _etag, ...data }: Invitation,
    invitees: readonly InviteeData[],
  ): Promise<boolean> {
    const id = new URL(".", url).pathname.split("/").at(-2);
    return this.submit(data, { added: invitees, removed: [] }, undefined, id).then(
      () => true,
      () => false,
    );
  }
  /** Runs behind earlier edits, on the version they left; undefined when it failed. */
  private queued<T>(
    existing: Invitation,
    work: (current: Invitation) => Promise<T>,
  ): Promise<T | undefined> {
    const token = Symbol();
    ++this.generation;
    this.edits.set(token, this.confirmed.get(existing.url) ?? existing);
    this.emit();
    let result: T | undefined;
    this.enqueue(token, async () => {
      result = await this.changing(existing, work);
    });
    return this.queue.then(() => result);
  }
  private enqueue(token: symbol, work: () => Promise<void>, onFailure = this.onFailure) {
    this.queue = this.queue
      .then(work)
      .catch((error: unknown) => {
        onFailure(error);
      })
      .finally(() => {
        this.edits.delete(token);
        if (this.active) {
          this.emit();
          if (!this.edits.size) void this.refresh();
        }
        if (!this.edits.size) for (const listener of savesSettled) listener(this);
      });
  }
  settled() {
    return this.queue;
  }
  activate() {
    this.active = true;
    savesSettled.add(this.onSavesSettled);
  }
  dispose() {
    this.active = false;
    savesSettled.delete(this.onSavesSettled);
    ++this.generation;
    this.listeners.clear();
  }
}
