// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** Apart from `offline-changes.ts`, so that the shell can count changes without loading Trips. */
/** `trips:changes:<webId>\0<storage>`: changes made with no connection, until the pod has them. */
export const TRIP_CHANGES_PREFIX = "trips:changes:";
export const tripChangesKey = (webId: string, storageUrl: string) =>
  `${TRIP_CHANGES_PREFIX}${webId}\u0000${storageUrl}`;

/** `trips:saved:<webId>\0<storage>`, which signing out and "Clear saved copies" remove. */
export const SAVED_TRIPS_PREFIX = "trips:saved:";
/** `<prefix>[webId, storageUrl]`. Listed in `lib/session/device-databases.ts`. */
export const TICKET_COPIES_PREFIX = "suite.trips.tickets:";
/** `<prefix><webId>\0<storage>`. Listed in `lib/session/device-storage.ts`. */
export const SPARE_TICKETS_PREFIX = "trips:spare-tickets:";

/** Pending uploads are separate from copies. Clearing saved copies must leave them in place. */
export const TICKET_UPLOADS_PREFIX = "suite.trips.uploads:";
export const PENDING_TICKET = "pending-ticket:";
export function ticketsWait(webId: string) {
  try {
    const prefix = TRIP_CHANGES_PREFIX + webId + "\u0000";
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix) && localStorage.getItem(key)?.includes(PENDING_TICKET))
        return true;
    }
    return false;
  } catch {
    return true;
  }
}
