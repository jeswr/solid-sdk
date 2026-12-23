// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { toast } from "@jeswr/suite-ui";
import { shortWebId } from "@/lib/profile/display-name";
import { count, nameList } from "../lib/format";
import { guestPage } from "../lib/links";
import type { EventsController } from "../state/controller";

export function copyInviteLink(event: Invitation): void {
  navigator.clipboard.writeText(guestPage(event.url, window.location.origin)).then(
    () => toast.success("Invite link copied"),
    () => toast.error("Couldn't copy the link. Open the guest page and copy its address instead."),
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
    const names = nameList(missed.map((guest) => guest.displayName ?? shortWebId(guest.webId)));
    toast.warning(
      `Couldn't reach ${names} through their inbox. Send ${missed.length === 1 ? "them" : "each of them"} the invite link instead.`,
      { action: copy, duration: 10_000 },
    );
  } catch {
    toast.error("Couldn't send the invitations. You can share the invite link instead.", {
      action: copy,
    });
  }
}
