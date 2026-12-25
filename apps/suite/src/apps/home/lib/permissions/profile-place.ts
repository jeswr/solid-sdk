// AUTHORED-BY Claude Opus 5.6
// Apart from public-profile.ts, which brings the rules of Permissions with it: the share dialog
// asks this in every app, and Home's first page says it.

export const PROFILE_PUBLIC = "Your profile is public so people can find you.";

/** The document that describes the account: its WebID without the fragment. */
export const profileOf = (webId: string): string => webId.split("#")[0] as string;
/** Whether a folder has the account's profile somewhere in it. */
export const holdsProfile = (folder: string, webId: string): boolean =>
  folder.endsWith("/") && profileOf(webId).startsWith(folder);
