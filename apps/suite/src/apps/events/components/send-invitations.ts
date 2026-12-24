// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { count, nameList } from "../lib/format";
import { planChange, planOf } from "../lib/invitations";
import { cancellationEmail, changeEmail, guestPage, noteEmail } from "../lib/links";
import { emailsOf } from "../state/contacts";
import type { EventsController } from "../state/controller";
import { tellGuests } from "../state/telling";

export function copyInviteLink(event: Invitation): void {
  navigator.clipboard.writeText(guestPage(event.url, window.location.origin)).then(
    () => toast.success("Invite link copied"),
    () => toast.error("Couldn't copy the link. Open the guest page and copy its address instead."),
  );
}
/** Open a draft in the person's own mail program. */
export function openEmail(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.click();
}
const names = (guests: readonly InviteeData[]) =>
  nameList(
    guests.map((guest) => guest.displayName ?? shortWebId(guest.webId)),
    Number.POSITIVE_INFINITY,
  );
/**
 * Say that an event is cancelled, and who knows. Inboxes are only written to when `tell` was
 * ticked; an email is only offered, as a draft. `rest` names others who can't be told from here.
 */
export async function afterCancelling(
  session: PodSession,
  event: Invitation,
  {
    guests,
    tell,
    rest,
  }: { guests: readonly InviteeData[]; tell: boolean; rest?: string | undefined },
): Promise<void> {
  const { reached, missed } = tell
    ? await tellGuests(session, event, guests, "cancelled")
    : { reached: [], missed: [...guests] };
  const said = [
    "Event cancelled.",
    reached.length > 0 && `Sent to the Solid inbox of ${names(reached)}.`,
    missed.length > 0 &&
      (tell
        ? `Couldn't reach ${names(missed)} through their inbox.`
        : `${names(missed)} ${missed.length === 1 ? "hasn't" : "haven't"} been told.`),
    rest,
  ]
    .filter(Boolean)
    .join(" ");
  if (!missed.length && !rest) {
    toast.success(said);
    return;
  }
  const emails = await emailsOf(
    session,
    missed.map(({ webId }) => webId),
  );
  toast.warning(said, {
    duration: 30_000,
    action: { label: "Email guests", onClick: () => openEmail(cancellationEmail(event, emails)) },
  });
}
/**
 * After an edit that moved an event people can already open: say that the guests don't know yet,
 * and offer to tell them. Nothing is sent, or drafted, until the person presses the button.
 */
export function offerToTell(
  session: PodSession,
  before: Invitation,
  event: Invitation,
  invitees: readonly InviteeData[],
): void {
  const change = planChange(planOf(before), event);
  if (!change || before.publication !== "published" || event.eventStatus !== before.eventStatus)
    return;
  const guests = invitees.filter(({ webId }) => webId && webId !== session.webId);
  const page = guestPage(event.url, window.location.origin);
  const email = async (people: readonly InviteeData[]) =>
    openEmail(
      changeEmail(
        before,
        event,
        page,
        await emailsOf(
          session,
          people.map(({ webId }) => webId),
        ),
      ),
    );
  const tell = async () => {
    const { reached, missed } = await tellGuests(session, event, guests, "changed");
    const sent = `Sent to the Solid inbox of ${names(reached)}.`;
    if (!missed.length) {
      toast.success(sent);
      return;
    }
    toast.warning(
      `${reached.length ? `${sent} ` : ""}Couldn't reach ${names(missed)} through their inbox.`,
      { duration: 30_000, action: { label: "Email them", onClick: () => void email(missed) } },
    );
  };
  const what = [change.when && "time", change.where && "place"].filter(Boolean).join(" and ");
  toast.success(`The new ${what} ${change.when && change.where ? "are" : "is"} saved`, {
    description: "Guests see it when they open the event. They haven't been told.",
    duration: 30_000,
    action: guests.length
      ? { label: "Tell guests", onClick: () => void tell() }
      : { label: "Email guests", onClick: () => void email([]) },
  });
}
/** A draft to everyone on the guest list whose address is in Contacts, for the host to write. */
export async function emailGuests(
  session: PodSession,
  event: Invitation,
  guests: readonly InviteeData[],
): Promise<void> {
  const emails = await emailsOf(
    session,
    guests.map(({ webId }) => webId),
  );
  openEmail(noteEmail(event, guestPage(event.url, window.location.origin), emails));
  const missing = guests.length - emails.length;
  if (missing > 0)
    toast.info(
      `Contacts has no email address for ${count(missing, "guest")}, so add ${missing === 1 ? "it" : "them"} yourself.`,
    );
}
/** Tell guests through their own inboxes, and name anyone who could not be reached. */
export async function sendInvitations(
  controller: EventsController,
  event: Invitation,
  guests: readonly InviteeData[],
): Promise<void> {
  const people = guests.filter((guest) => guest.webId);
  if (!people.length) return;
  const copy = { label: "Copy link", onClick: () => copyInviteLink(event) };
  try {
    const results = await controller.repository.notify(
      event,
      people.map((guest) => guest.webId as string),
    );
    const missed = people.filter((_, index) => !results[index]?.delivered);
    if (!missed.length) {
      toast.success(`Invitation sent to ${count(people.length, "guest")}`);
      return;
    }
    toast.warning(
      `Couldn't reach ${names(missed)} through their inbox. Send ${missed.length === 1 ? "them" : "each of them"} the invite link instead.`,
      { action: copy, duration: 10_000 },
    );
  } catch {
    toast.error("Couldn't send the invitations. You can share the invite link instead.", {
      action: copy,
    });
  }
}
