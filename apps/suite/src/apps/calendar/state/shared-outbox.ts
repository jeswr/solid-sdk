// AUTHORED-BY GPT-6.3 Astra
import { isAllowed } from "@/lib/other-pods/agreements";
import type { PodSession } from "@/lib/session/pod-session";
import { CalendarHttpError, calendarIO, validateEvent } from "../lib/model";
import { calendarHolding, eventDocument } from "./editing";
import { unreachable } from "./offline-cache";
import { createEventOutbox, networkUnavailable, outboxKey } from "./outbox";
import { type EventWrite, eventContainer, eventMutations } from "./repository";
import { SharedSaveError, statusOf } from "./shared";
import type { SharedRow } from "./shared-calendars";
import { versionOf } from "./undo-change";
import { type CalendarInfo, isReadOnly, type SharedFrom } from "./view";

/** Covered by the shell's count and discard of unsaved Calendar changes, scoped to one account. */
export const sharedOutboxKey = ({ webId, storageUrl }: PodSession) =>
  `${outboxKey(webId)}\u0000${storageUrl}\u0000shared`;

export function sharedRowFor(rows: readonly SharedRow[], url: string) {
  return rows.find((row) => url.startsWith(eventContainer(row.url)));
}

export function stoppedBy(error: unknown): NonNullable<EventWrite["stopped"]> {
  const status = statusOf(error);
  if (status === 401 || status === 403) return "access";
  return status === 409 || status === 412 ? "changed" : "failed";
}

/** A missing or refused calendar can be marked as such without asking to send anything.
 * For an open calendar both this page's agreement and a live access check are needed. */
export function readyToReview(session: PodSession, row: SharedRow | undefined) {
  if (!row || [403, 404, 410].includes(statusOf(row.error) ?? 0)) return true;
  if (!row.calendar || row.checking || row.calendar.shared?.savedAccess) return false;
  return session.mode !== "solid" || isAllowed(session, eventContainer(row.url));
}

/** The list and the agreement can both change while a write is waiting. Never replay from a
 * stored address alone. Each change still uses the original version and the shared transport. */
export function createSharedOutbox(
  session: PodSession,
  current: () => { rows: readonly SharedRow[]; calendars: readonly CalendarInfo[] },
  pending: (writes: EventWrite[]) => void,
  reload: () => void,
  changed: (entries: EventWrite[], offline: boolean, kept?: boolean, failed?: boolean) => void,
) {
  const at = (url: string) => calendarHolding(current().calendars, url);
  const send = eventMutations(
    session,
    pending,
    () => undefined,
    () => undefined,
    (url) => at(url)?.shared?.account,
  );
  return createEventOutbox(
    session.webId,
    {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    },
    async (write, followed) => {
      const calendar = at(write.url) as CalendarInfo & { shared: SharedFrom };
      if (!navigator.onLine || calendar.shared.savedAccess) throw networkUnavailable();
      try {
        const etag = await send(write);
        reload();
        if (etag || !followed || write.kind === "delete") return etag;
        const { fetch, storageUrl } = calendar.shared.account;
        return versionOf(calendarIO(fetch, storageUrl).loadEvent, write.url, write.data).catch(
          () => null,
        );
      } catch (error) {
        // Refreshing also checks access and retries waiting writes. A dropped connection
        // needs a real reconnect or a manual refresh, not an immediate retry loop.
        if (statusOf(error) === undefined && unreachable(error)) throw networkUnavailable();
        reload();
        throw new SharedSaveError(calendar, error, false);
      }
    },
    changed,
    (write) => {
      const calendar = at(write.url);
      if (!calendar || session.active?.() === false) throw new CalendarHttpError(403, null);
      eventDocument(write.url, session.storageUrl, current().calendars);
      if (isReadOnly(calendar))
        throw Object.assign(new Error(`You can only view ${calendar.title}.`), { status: 403 });
      if (write.kind !== "delete") {
        validateEvent(write.data);
        if (write.data.inCalendar && write.data.inCalendar !== `${calendar.url}#it`)
          throw new TypeError("The event belongs to another calendar.");
      }
    },
    undefined,
    {
      key: sharedOutboxKey(session),
      ready: (write) => readyToReview(session, sharedRowFor(current().rows, write.url)),
      problem: stoppedBy,
    },
  );
}
