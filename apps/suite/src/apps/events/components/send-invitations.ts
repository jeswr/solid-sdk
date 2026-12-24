// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { count, nameList } from "../lib/format";
import { cancellationEmail, guestPage } from "../lib/links";
import { tellCancelled } from "../state/cancellation";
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
    ? await tellCancelled(session, event, guests)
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
