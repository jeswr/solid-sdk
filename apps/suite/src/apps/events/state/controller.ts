// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import {
  type createEventsRepository,
  type EventData,
  type Invitation,
  type InviteeData,
  UnshareError,
} from "@jeswr/solid-events";

/** Deleting stopped part way or was refused; the event is still listed and can be deleted again. */
export class EventDeletionError extends Error {
  constructor(cause: unknown) {
    super("Couldn't delete the event. Check your connection and try again.", { cause });
    this.name = "EventDeletionError";
  }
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
      if (!events.length) events = await this.repository.list();
      if (!this.active || generation !== this.generation) return;
      this.confirmed = new Map(events.map((e) => [e.url, e]));
      this.emit({ loading: false, error: false });
    } catch {
      if (this.active && generation === this.generation) this.emit({ loading: false, error: true });
    }
  }
  save(
    data: EventData,
    invitees: InviteeData[] = [],
    existing?: Invitation,
    id: string = crypto.randomUUID(),
  ): string {
    const url = existing?.url ?? new URL(`${id}/index.ttl`, this.repository.base).href;
    const token = Symbol();
    ++this.generation;
    this.edits.set(token, { ...data, url, etag: existing?.etag ?? null });
    this.emit();
    this.enqueue(token, async () => {
      let result: Invitation;
      if (existing) {
        result = await this.repository.update(this.confirmed.get(url) ?? existing, data);
      } else {
        result = await this.repository.create(data, invitees, id);
      }
      this.confirmed.set(result.url, result);
      if ("registrationWarning" in result && typeof result.registrationWarning === "string")
        this.onWarning(result.registrationWarning);
    });
    return url;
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
  /** Stop sharing a published invitation; it becomes a private draft (sst-4dzw). Queued like
   * `reshare` and judged by the repository from the stored invitation. */
  unshare(existing: Invitation): Promise<boolean> {
    return this.sharing(existing, "unshare");
  }
  private async sharing(existing: Invitation, action: "reshare" | "unshare"): Promise<boolean> {
    const done = await this.queued(existing, async (current) => {
      this.confirmed.set(current.url, await this.repository[action](current));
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
        throw error instanceof UnshareError ? error : new EventDeletionError(error);
      }
      this.confirmed.delete(current.url);
      return true;
    });
    return done ?? false;
  }
  /** Put a deleted draft back where it was, with its guest list. */
  restore({ url, etag: _etag, ...data }: Invitation, invitees: InviteeData[]): string {
    return this.save(data, invitees, undefined, new URL(".", url).pathname.split("/").at(-2));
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
      result = await work(this.confirmed.get(existing.url) ?? existing);
    });
    return this.queue.then(() => result);
  }
  private enqueue(token: symbol, work: () => Promise<void>) {
    this.queue = this.queue
      .then(work)
      .catch((error: unknown) => {
        this.onFailure(error);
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
