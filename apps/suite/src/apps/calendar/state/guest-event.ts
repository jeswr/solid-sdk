// AUTHORED-BY GPT-6.3 Astra
import {
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  entities,
  type Invitation,
  type InviteeData,
  validateEvent,
} from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { DataFactory } from "n3";
import {
  openEmail,
  sendInvitations,
  tellOfChange,
} from "@/apps/events/components/send-invitations";
import { calendarEntry } from "@/apps/events/lib/calendar";
import { inviteesFrom, MAX_INVITED } from "@/apps/events/lib/forms";
import { planChange, planOf, rememberHostOffer } from "@/apps/events/lib/invitations";
import { guestPage, invitationEmail } from "@/apps/events/lib/links";
import { sessionGuard } from "@/apps/events/lib/reply-session";
import {
  EventChangedError,
  EventsController,
  explain,
  withInvitationLock,
} from "@/apps/events/state/controller";
import type { PodSession } from "@/lib/session/pod-session";
import { type CalendarEvent, calendarIO, type StoredItem } from "../lib/model";
import { entryDocumentName, entryEvent, sameEntry } from "./add-to-calendar";
import {
  applySeriesPlan,
  type SeriesMutations,
  type SeriesReplacement,
  storedEvent,
} from "./editing";
import { type GuestList, guestEmail } from "./new-event";
import { versionOf } from "./undo-change";
import type { CalendarInfo } from "./view";

export interface Hosting {
  event: Invitation;
  guests: readonly InviteeData[];
}
export interface EmailDraft {
  label: string;
  recipients: string;
  /** Open the person's mail app or explain which addresses need checking. */
  open(recipients: string): string | undefined;
}
interface Save {
  source: StoredItem<CalendarEvent>;
  target: CalendarInfo;
  edited: CalendarEvent;
  guests: GuestList;
  hosting?: Hosting | undefined;
  mutations: SeriesMutations;
  replacement: SeriesReplacement;
}

/** Only text, place and times go in an invitation. Reminders and the calendar stay here. */
function details(
  { name, start, end, location, description }: CalendarEvent,
  owner: string,
  link: boolean,
  before?: Invitation,
): EventData {
  const now = new Date();
  const data: EventData = {
    ...before,
    name,
    startDate: start as Date,
    endDate: end as Date,
    organizer: owner,
    visibility: link ? "link" : "invitees",
    guestListVisible: false,
    publication: "published",
    eventStatus: EVENT_STATUS.scheduled,
    created: before?.created ?? now,
    modified: now,
  };
  if (location?.trim()) data.location = location.trim();
  else delete data.location;
  if (description?.trim()) data.description = description.trim();
  else delete data.description;
  validateEvent(data);
  return data;
}

function accessDenied(error: unknown): boolean {
  const seen = new Set();
  while (error && !seen.has(error)) {
    seen.add(error);
    const { status, code, cause } = Object(error);
    if (status === 403 || code === "forbidden") return true;
    error = cause;
  }
  return false;
}

export function guestProblem(error: unknown, task: "open" | "save" = "save"): string {
  if (task === "open")
    return accessDenied(error)
      ? "You don't have access to the invitation."
      : "Couldn't check the invitation.";
  if (accessDenied(error)) return "You don't have access. Your changes are still here.";
  if (error instanceof GuestError) return error.message;
  if ((error as { status?: number } | null)?.status === 412 || error instanceof EventChangedError)
    return "This event changed elsewhere. Check the latest version before inviting anyone.";
  return explain(error);
}
class GuestError extends Error {}

function sameGuests(expected: readonly InviteeData[], listed: readonly InviteeData[]): boolean {
  const records = (guests: readonly InviteeData[]) =>
    guests
      .map(({ webId, displayName, invitedAt }) => JSON.stringify([webId, displayName, invitedAt]))
      .sort();
  const other = records(listed);
  return (
    expected.length === listed.length && records(expected).every((record, i) => record === other[i])
  );
}

/**
 * One per form, including retries. Get the actual document of a private draft first, as a pod
 * can choose a different address. Once its Calendar entry is confirmed, publish that very draft.
 * The usual Events follower isn't installed here. The editor already saved the entry in the
 * chosen calendar, under the same name and UID the follower uses.
 */
export class GuestEvent {
  private readonly controller: EventsController;
  private readonly current;
  private readonly id = crypto.randomUUID();
  private draft?: Invitation;
  private revised?: Invitation;
  private reviewed: Hosting | undefined;
  /** Guest records this form has successfully put on its private draft. */
  private readonly added = new Map<string, InviteeData>();
  private entry?: StoredItem<CalendarEvent>;
  private pending: StoredItem<CalendarEvent> | undefined;
  private move:
    | { url: string; data: CalendarEvent; check(): Promise<string | undefined>; finish?: () => Promise<void> }
    | undefined;
  constructor(private readonly session: PodSession) {
    this.current = sessionGuard(session);
    this.controller = new EventsController(
      createEventsRepository({
        fetch: session.fetch,
        storageRoot: session.storageUrl,
        owner: session.webId,
        demo: session.mode === "demo",
        factory: DataFactory,
        checkInvitees: (url, listed) => {
          if (url === this.reviewed?.event.url && !sameGuests(this.reviewed.guests, listed))
            throw new EventChangedError();
          if (url !== this.draft?.url) return;
          // An identical account, name and time can be another tab's replacement record.
          if (
            listed.some((guest) => !guest.addedToDraft) ||
            !sameGuests([...this.added.values()], listed)
          )
            throw new EventChangedError();
        },
      }),
      // Only submit() is used here. It reports errors to the form.
      guestProblem,
      (message) => {
        if (this.current()) toast.warning(message);
      },
    );
  }

  /** Don't publish private notes or flatten a richer location from an Events invitation. */
  async open(url: string, mine: CalendarEvent): Promise<Hosting | undefined> {
    const { repository } = this.controller;
    const event = await repository.read(url);
    if (
      event.organizer !== this.session.webId ||
      event.publication !== "published" ||
      event.eventStatus !== EVENT_STATUS.scheduled ||
      event.guestListVisible ||
      event.address ||
      event.onlineUrl ||
      !sameEntry(mine, entryEvent(calendarEntry(event)))
    )
      return undefined;
    return { event, guests: await repository.invitees(event) };
  }

  get stored() {
    return this.entry;
  }

  /** Keep the identity after a successful write even if the following read is interrupted.
   * Only the exact contents just written are a starting point for another edit. */
  async confirm(): Promise<void> {
    if (this.move) {
      const { url, data, check, finish } = this.move;
      const etag = await check();
      if (etag) {
        const found = await storedEvent(this.session, url);
        if (found?.url !== url || found.etag !== etag) throw new EventChangedError();
        await versionOf(async () => found, url, data);
        await finish?.();
        this.entry = found;
      }
      this.move = undefined;
    }
    if (this.pending) {
      // A lost response is different from a refusal. If the old version is still there
      // the write can be retried. Only adopt a new version that matches our entire edit.
      const { url, data, etag } = this.pending;
      const found = await storedEvent(this.session, url);
      if (found && found.etag !== etag) {
        const version = await versionOf(async () => found, url, data).catch(() => null);
        if (!version || found.url !== url) throw new EventChangedError();
        this.entry = found;
      }
      this.pending = undefined;
    }
    if (this.entry && !this.entry.etag) {
      const io = calendarIO(this.session.fetch, this.session.storageUrl);
      this.entry.etag = await versionOf(io.loadEvent, this.entry.url, this.entry.data);
    }
  }

  async save({
    source,
    target,
    edited,
    guests,
    hosting,
    mutations,
    replacement,
  }: Save): Promise<EmailDraft | undefined> {
    const { people, emails } = guests;
    const before = hosting?.event;
    if (target.shared || target.imported || target.hosted)
      throw new GuestError("Choose a calendar of your own to invite people.");
    if (
      edited.recurrence ||
      source.data.recurrence ||
      !(edited.start instanceof Date) ||
      !(edited.end instanceof Date)
    )
      throw new GuestError("Choose a start and end time for one event to invite people.");
    if (people.length + emails.length > MAX_INVITED)
      throw new GuestError(`Invite up to ${MAX_INVITED} people at a time.`);
    if (people.some(({ webId }) => webId === this.session.webId))
      throw new GuestError("You're hosting this event. Remove yourself from the guests.");
    if (emails.length && before?.visibility === "invitees")
      throw new GuestError(
        "Only invited accounts can open this event. Remove the email addresses or use account IDs.",
      );
    if (emails.some((email) => guestEmail(email) !== email))
      throw new GuestError("Check the email addresses before sharing.");
    const link = before ? before.visibility === "link" : emails.length > 0;
    const data = details(edited, this.session.webId, link, before ?? this.draft);
    let chosen: InviteeData[];
    try {
      chosen = inviteesFrom(people);
    } catch {
      throw new GuestError("Check the guest account IDs before inviting anyone.");
    }
    const known = new Set(hosting?.guests.map(({ webId }) => webId));
    const additions = chosen.filter(({ webId }) => !known.has(webId));
    if (!before && !link && !additions.length) throw new GuestError("Choose a guest to invite.");
    const { controller } = this;
    const { repository } = controller;
    if (!before && !this.draft) {
      this.draft = await controller.submit(
        { ...data, publication: "draft" },
        { added: [], removed: [] },
        undefined,
        this.id,
      );
    }
    const invitation = (this.revised ?? before ?? this.draft) as Invitation;
    if (before && (await repository.read(before.url)).etag !== invitation.etag)
      throw new EventChangedError();
    // Guest records can change independently of the invitation. For a new draft, the
    // repository also checks the exact records when it removes or grants access.
    const listed = await repository.invitees(invitation);
    if (hosting && !sameGuests(hosting.guests, listed)) throw new EventChangedError();
    const uid = entities.Event.subject(invitation.url);
    const url = new URL(entryDocumentName(uid), target.container).href;
    const written = { ...edited, uid, inCalendar: `${target.url}#it` };
    await this.confirm();
    const from = this.entry ?? source;
    const progress: SeriesReplacement = {
      current: replacement.current,
      trackMove: (check, retry) => {
        this.move = { url, data: written, check };
        if (retry) this.move.finish = async () => {
          if (await storedEvent(this.session, from.url)) await retry();
        };
      },
    };
    try {
      await applySeriesPlan({
        source: from,
        target,
        mode: "all",
        plan: { original: written },
        mutations,
        replacement: progress,
        invitation: uid,
      });
    } catch (error) {
      // The calendar journal owns recovery of moves. A single write whose answer
      // was lost needs checking before a second attempt, even if the target changes.
      const status = Object(error).status;
      if ((!from.url || from.url === url) && !(status >= 400 && status < 500))
        this.pending = { url, data: written, etag: from.etag };
      throw error;
    } finally {
      replacement.current = progress.current;
    }
    this.entry = { url, data: written, etag: null };
    await this.confirm();
    if (!before) {
      await repository.invitees(invitation);
      for (const webId of this.added.keys()) {
        if (additions.some((guest) => guest.webId === webId)) continue;
        await repository.removeInvitee(invitation, webId);
        this.added.delete(webId);
      }
      const missing = additions.filter((guest) => !this.added.has(guest.webId as string));
      if (missing.length) {
        await repository.addInvitees(invitation, missing);
        for (const guest of missing) this.added.set(guest.webId as string, guest);
      }
    }
    // Check the guests the host saw up to the write itself. Only then add anyone new,
    // so they can't see text the host just removed.
    this.reviewed = hosting;
    let saved: Invitation;
    try {
      saved = await controller.submit(data, { added: [], removed: [] }, invitation);
    } finally {
      this.reviewed = undefined;
    }
    if (!this.current()) throw new GuestError("You've signed out.");
    rememberHostOffer(this.session, saved, true);
    if (before && additions.length) {
      this.revised = saved;
      await withInvitationLock(saved.url, () => repository.addInvitees(saved, additions));
      if (!this.current()) return;
    }
    // All writes are confirmed. A failed delivery must never repeat the save.
    if (additions.length) void sendInvitations(controller, saved, additions, this.session);
    if (hosting?.guests.length && planChange(planOf(hosting.event), saved))
      void tellOfChange(this.session, {
        before: hosting.event,
        event: saved,
        guests: hosting.guests,
      });
    if (!emails.length) return;
    return {
      label: "Email invitation",
      recipients: emails.join(", "),
      open: (value) => {
        if (!this.current()) return "Open this invitation again with the account you used.";
        const addresses = value.split(/[,\n]/);
        if (addresses.length + people.length > MAX_INVITED)
          return `Invite up to ${MAX_INVITED} people at a time.`;
        const to = new Map<string, string>();
        for (const address of addresses) {
          const email = guestEmail(address);
          if (!email) return "Check the email addresses. Separate them with commas.";
          to.set(email.toLowerCase(), email);
        }
        const link = guestPage(saved.url);
        openEmail(invitationEmail(saved, link, [...to.values()]));
      },
    };
  }
}
