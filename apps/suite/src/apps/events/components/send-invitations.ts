// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { count, nameList } from "../lib/format";
import { cancellationEmail, changeEmail, guestPage } from "../lib/links";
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
/** Few enough that on a phone the message leaves the event's own buttons in reach. */
const names = (guests: readonly InviteeData[]) =>
  nameList(
    guests.map((guest) => guest.displayName ?? shortWebId(guest.webId)),
    4,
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
/** Tell guests that when or where an event is has changed, and say who could not be reached.
 * `rest` names others who can't be told from here. */
export async function tellOfChange(
  session: PodSession,
  {
    before,
    event,
    guests,
    rest,
  }: {
    before: Invitation;
    event: Invitation;
    guests: readonly InviteeData[];
    rest?: string | undefined;
  },
): Promise<void> {
  const { reached, missed } = await tellGuests(session, event, guests, "changed");
  const said = [
    reached.length > 0 && `Sent to the Solid inbox of ${names(reached)}.`,
    missed.length > 0 && `Couldn't reach ${names(missed)} through their inbox.`,
    rest,
  ]
    .filter(Boolean)
    .join(" ");
  if (!missed.length && !rest) {
    toast.success(said);
    return;
  }
  const page = guestPage(event.url, window.location.origin);
  toast.warning(said, {
    duration: 30_000,
    action: {
      label: "Email guests",
      onClick: () =>
        void emailsOf(
          session,
          missed.map(({ webId }) => webId),
        ).then((emails) => openEmail(changeEmail(before, event, page, emails))),
    },
  });
}
/** Open a draft to everybody who was invited or replied, as far as Contacts has their address. */
export async function emailGuests(
  session: PodSession,
  webIds: readonly (string | undefined)[],
  draft: (to: readonly string[]) => string,
): Promise<void> {
  const people = new Set(webIds.filter((webId) => webId && webId !== session.webId));
  const emails = await emailsOf(session, [...people]);
  openEmail(draft(emails));
  const missing = people.size - emails.length;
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
