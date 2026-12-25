// AUTHORED-BY Claude Opus 5.6
/** Apart from `offline-changes.ts`, so that the shell can count changes without loading Trips. */
/** `trips:changes:<webId>\0<storage>`: changes made with no connection, until the pod has them. */
export const TRIP_CHANGES_PREFIX = "trips:changes:";
export const tripChangesKey = (webId: string, storageUrl: string) =>
  `${TRIP_CHANGES_PREFIX}${webId}\u0000${storageUrl}`;
