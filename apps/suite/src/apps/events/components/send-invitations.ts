// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import type { WhenWhere } from "../lib/changes";
import { count, nameList } from "../lib/format";
import { cancellationEmail, changeEmail, guestPage } from "../lib/links";
import { type Told, tellGuests } from "../state/cancellation";
import { emailsOf } from "../state/contacts";
import type { EventsController } from "../state/controller";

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
    8,
  );
/** Say who heard of it, and offer an email, as a draft, to those who didn't. */
async function report(
  session: PodSession,
  {
    said,
    told: { reached, missed },
    untold = missed,
    rest,
    email,
  }: {
    said: string[];
    told: Told;
    /** Who the email is for, when it isn't those that a message missed. */
    untold?: readonly InviteeData[];
    rest?: string | undefined;
    email(to: readonly string[]): string;
  },
): Promise<void> {
  const words = [
    ...said,
    reached.length > 0 && `Sent to the Solid inbox of ${names(reached)}.`,
    missed.length > 0 && `Couldn't reach ${names(missed)} through their inbox.`,
    rest,
  ]
    .filter(Boolean)
    .join(" ");
  if (!missed.length && !rest) {
    toast.success(words);
    return;
  }
  const emails = await emailsOf(
    session,
    untold.map(({ webId }) => webId),
  );
  toast.warning(words, {
    duration: 30_000,
    action: { label: "Email guests", onClick: () => openEmail(email(emails)) },
  });
}
/** Tell guests that when or where an event is has changed, and say who could not be reached. */
export async function afterChanging(
  session: PodSession,
  event: Invitation,
  {
    before,
    guests,
    rest,
  }: { before: WhenWhere; guests: readonly InviteeData[]; rest?: string | undefined },
): Promise<void> {
  await report(session, {
    said: [],
    told: await tellGuests(session, event, guests, "changed"),
    rest,
    email: (to) => changeEmail(event, before, guestPage(event.url, window.location.origin), to),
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
  const without = people.size - emails.length;
  if (without > 0)
    toast.info(
      `Your contacts have no email address for ${count(without, "guest")}. Add ${without === 1 ? "it" : "them"} in the email yourself.`,
    );
}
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
  const untold =
    !tell &&
    guests.length > 0 &&
    `${names(guests)} ${guests.length === 1 ? "hasn't" : "haven't"} been told.`;
  await report(session, {
    said: ["Event cancelled."],
    told: tell
      ? await tellGuests(session, event, guests, "cancelled")
      : { reached: [], missed: [] },
    rest: [untold, rest].filter(Boolean).join(" ") || undefined,
    ...(!tell && { untold: guests }),
    email: (to) => cancellationEmail(event, to),
  });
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
