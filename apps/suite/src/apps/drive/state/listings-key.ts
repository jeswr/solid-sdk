// AUTHORED-BY Claude Opus 5.6
/** Where the last folder listings of an account are kept, for looking around Drive offline. */
export const DRIVE_LISTINGS_PREFIX = "suite.drive.listings.v1.";
export const driveListingsKey = (webId: string, storageUrl: string) =>
  `${DRIVE_LISTINGS_PREFIX}${webId}\u0000${storageUrl}`;
