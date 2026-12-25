// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  IntegrationError,
  IntegrationSyncError,
  PrivateDestinationError,
  type ReplacementLoss,
} from "@jeswr/pod-connectors";

/** Refusals by Money and Bookmarks to save where other people could read, written for people. */
const PRIVACY_REFUSALS: readonly string[] = ["PrivateContainerError", "BookmarkPrivacyError"];
/** `dropped`: the connection was lost during the import, so a last check may not have been made. */
export function connectorErrorCopy(error: unknown, service: string, dropped = false): string {
  if (error instanceof PrivateDestinationError) {
    if (error.phase === "before-write")
      return "We stopped, because we couldn't make sure that only you would see this data. Open Permissions to check who can see your files, then try again.";
    if (dropped && !error.removed)
      return "The connection was lost while an item was being saved, so we couldn't make sure that only you can see it. It may be visible to other people. Add your data again to check it and to finish.";
  }
  if (error instanceof Error && PRIVACY_REFUSALS.includes(error.name)) return error.message;
  // Only the service's own answers carry a status; a pod's refusal never does.
  if (error instanceof IntegrationSyncError && error.status === 401)
    return `${service} didn't accept the sign-in or access key. It may be incomplete, or it may have ended. Try again with a new one.`;
  if (
    error instanceof IntegrationError &&
    !/(?:https?:|urn:|[/\\]|RDF|container|Type Index)/i.test(error.message)
  )
    return error.message;
  return `Couldn't import your ${service} data. Please try again.`;
}
/** Codes that adapters use for what they left out, in words. */
const LEFT_OUT: Readonly<Record<string, string>> = {
  "row-cap":
    "This file has more than we can add in one go, so it was left out. Export a shorter period.",
  "invalid-activity-file": "A file couldn't be read. It may be damaged; get it again to add it.",
  "no-activities-in-file": "There was no workout or route in one of the files.",
  "activity-missing-start": "A workout without a start time was left out.",
  "activity-time-out-of-range": "Times that can't be right were left out.",
  "activity-duration-dropped": "Times that can't be right were left out.",
  "retained-previous-activity": "The copy of a workout that you already had was kept.",
};
/** Adapters report limits as codes or as sentences; people only ever see sentences. */
export function warningCopy(warning: string): string {
  if (warning.includes(" ")) return warning;
  return (
    LEFT_OUT[warning] ??
    (warning.endsWith("cap-exceeded")
      ? "Some of this file was too large to add."
      : "Some of this file couldn't be added.")
  );
}
export function sizeCopy(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`;
}
/** Names in a sentence: "Health", "Health and Mobility", "Health, Mobility and Finance". */
export function listCopy(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
const lossDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
/** The question before stored items are replaced. It names what would go, and how much. */
export function replacementCopy(loss: ReplacementLoss, service: string) {
  if (loss.sample) return sampleCopy(loss, service);
  const one = loss.items === 1;
  const items = `${loss.items.toLocaleString("en-GB")} ${one ? "item" : "items"}`;
  const rest = loss.items - loss.names.length;
  const names = [
    ...loss.names.map((name) => `“${name}”`),
    ...(rest > 0 ? [`${rest.toLocaleString("en-GB")} more`] : []),
  ];
  const [from, to] = [loss.from, loss.to].map((date) => date && lossDay.format(date));
  return {
    heading: `Keep what you already have from ${service}?`,
    details: [
      `Your pod has ${items} from ${service} that ${one ? "isn't" : "aren't"} in what you're adding now${
        loss.names.length ? `: ${listCopy(names)}` : ""
      }.`,
      ...(from && to
        ? [
            from === to
              ? `${one ? "It is" : "They are"} from ${from}.`
              : `${one ? "It has" : "They have"} dates from ${from} to ${to}.`,
          ]
        : []),
      `If you remove ${one ? "it, you can't get it" : "them, you can't get them"} back here.`,
    ],
    keep: one ? "Keep it" : "Keep them",
    remove: `Remove ${items}`,
  };
}
/** Examples that somebody may have edited, before the person's own data arrives beside them. */
function sampleCopy({ names }: ReplacementLoss, service: string) {
  const examples = names.map((name) => `“${name}”`);
  return {
    heading: "Remove the invented examples first?",
    details: [
      `Your pod has sample data for ${service} in it${
        examples.length ? `, such as ${listCopy(examples)}` : ""
      }. None of it is about you.`,
      "If you changed any of the examples, your changes go with them.",
      "If you keep them, they will be mixed in with your own data. You can still remove them afterwards.",
    ],
    keep: "Keep the examples",
    remove: "Remove the examples",
  };
}
const counted = (count: number) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? "item" : "items"}`;
/** What an import did with the items in a file. */
export interface ItemCounts {
  readonly added: number;
  readonly updated: number;
  readonly already: number;
}
/** The one thing to say first about a finished import. */
export function resultCopy({ added, updated, already }: ItemCounts, place: string): string {
  if (added) return `Added ${counted(added)} to ${place}`;
  if (updated) return `Updated ${counted(updated)} in ${place}`;
  return already ? "You already have all of this" : "There was nothing to add";
}
/** The rest of the count, for what the first sentence leaves out. */
export function restCopy({ added, updated, already }: ItemCounts): string[] {
  const rest = [];
  if (added && updated)
    rest.push(`${counted(updated)} you already had ${updated === 1 ? "was" : "were"} updated`);
  if ((added || updated) && already)
    rest.push(`${counted(already)} ${already === 1 ? "was" : "were"} already there`);
  return rest;
}
export function skippedCopy(count: number): string {
  return count
    ? `${counted(count)} couldn't be read and ${count === 1 ? "was" : "were"} skipped`
    : "";
}
export function progressCopy(count: number, total?: number, collection = "items"): string {
  return total === undefined
    ? `Imported ${count} ${collection}`
    : `Imported ${count} of ${total} ${collection}`;
}
/** Most adapters report steps (`done` completed of `total`): name the step in progress, never a
 * count of data. Item-counting adapters (Gmail, Google Drive, Contacts) only send a total in
 * their final `done === total` report, so a finished or empty total reads as neutral copy. */
export function stepCopy(done: number, total: number): string {
  if (!Number.isFinite(total) || total < 1 || !(done < total)) return "Finishing…";
  const steps = Math.ceil(total);
  return `Step ${Math.min(steps, Math.max(1, Math.floor(done) + 1))} of ${steps}`;
}
export function relativeSync(value: string | undefined, now: number): string {
  const elapsed = value ? now - Date.parse(value) : Number.NaN;
  if (!Number.isFinite(elapsed)) return "Not synced yet";
  const minutes = Math.max(0, Math.floor(elapsed / 60000));
  if (!minutes) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Synced ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Synced ${days} ${days === 1 ? "day" : "days"} ago`;
}

const scopeLabels: Readonly<Record<string, string>> = {
  "user-top-read": "Your top music",
  "playlist-read-private": "Your private playlists",
  "playlist-read-collaborative": "Your shared playlists",
  "user-library-read": "Saved tracks",
  "user-follow-read": "Artists you follow",
  "user-read-recently-played": "Listening history",
  "read:user": "Your developer profile",
  repo: "Your repositories",
  read: "Your profile",
  "activity:read": "Your activities",
  identity: "Your profile",
  history: "Saved posts",
  mysubreddits: "Your communities",
  identify: "Your profile",
  guilds: "Your communities",
  "user:read:follows": "Channels you follow",
  "files.metadata.read": "Your file details",
  "account_info.read": "Your account details",
  "read:recovery": "Recovery and daily vitals",
  "read:cycles": "Daily activity and energy",
  "read:sleep": "Sleep and stages",
  "read:workout": "Workouts",
};
export function scopeLabel(scope: string): string {
  return scopeLabels[scope] ?? "Service data";
}
