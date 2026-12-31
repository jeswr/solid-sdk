// AUTHORED-BY GPT-6.3 Astra
import { EVENT_STATUS, readInvitation } from "@jeswr/solid-events";
import { calendarEntry } from "@/apps/events/lib/calendar";
import { readReceipt } from "@/apps/events/lib/invitations";
import { sessionGuard } from "@/apps/events/lib/reply-session";
import { checkedTimeUpdate } from "@/apps/events/state/own-calendar";
import { invitationFetch } from "@/apps/events/state/transport";
import { mayOpenAddress } from "@/lib/other-pods/address";
import type { PodSession } from "@/lib/session/pod-session";
import { type CalendarEvent, calendarIO } from "../lib/model";
import { EntryChangedError, entryEvent, sameSchedule, updateSchedule } from "./add-to-calendar";
import { guestInvitationDocument } from "./invitation";
import { statusOf } from "./shared";
import type { Occurrence } from "./view";

export interface TimeChange {
  before: CalendarEvent;
  after: CalendarEvent;
  update(): Promise<boolean>;
}
export type InvitationTime = TimeChange | "cancelled" | "same" | "unavailable" | "private";

/** A date in the grid may be one repeat. Check its master and exact source before asking the
 * host. Opening it never infers an RSVP, creates an entry or sends the guest's notes. */
export async function checkInvitationTime(
  session: PodSession,
  { url, calendar, data }: Occurrence,
  current: () => boolean,
): Promise<InvitationTime> {
  const invitation = guestInvitationDocument({ url, uid: data.uid }, session.storageUrl);
  if (
    !invitation ||
    calendar.shared ||
    calendar.imported ||
    calendar.hosted ||
    !mayOpenAddress(session, invitation)
  )
    throw new EntryChangedError();
  const signedIn = sessionGuard(session);
  const active = () => signedIn() && current();
  const item = await calendarIO(session.fetch, session.storageUrl).loadEvent(url);
  if (!active() || !item || item.url !== url || item.data.uid !== data.uid)
    throw new EntryChangedError();
  const fetch = invitationFetch(session, invitation);
  const read = () =>
    readInvitation(
      (input, init) => fetch(input, { ...init, cache: "no-store", referrerPolicy: "no-referrer" }),
      invitation,
    );
  const revision = readReceipt(session.webId, invitation)?.revision;
  const event = await read().catch((error: unknown) => {
    const status = statusOf(error);
    if (status === 401 || status === 403) return undefined;
    throw error;
  });
  if (!event) return "private";
  if (!active() || event.url !== invitation) throw new EntryChangedError();
  if (event.eventStatus === EVENT_STATUS.cancelled) return "cancelled";
  if (event.publication !== "published") return "unavailable";
  const entry = calendarEntry(event);
  if (entry.unavailable) return "unavailable";
  const before = item.data;
  const after = entryEvent(entry);
  // A time zone chosen for display on one appointment is still the guest's choice.
  if (!before.recurrence && !after.recurrence) after.timeZone = before.timeZone;
  if (sameSchedule(before, after)) return "same";
  const commit = checkedTimeUpdate(session, event, revision, active, () =>
    updateSchedule(session, {
      url,
      calendar,
      start: before.start,
      outcome: "unchanged",
      different: { saved: before, review: { offered: after, version: item.etag } },
    }),
  );
  return { before, after, update: async () => active() && commit(await read()) };
}
