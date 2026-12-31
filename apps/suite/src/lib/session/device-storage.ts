// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * What the suite keeps on this device for one account, in one list: which browser-storage keys and
 * IndexedDB databases, how to tell whose they are, and what signing out does with them. Sign-out,
 * "Sign out of all accounts", an account that ended elsewhere and Settings → "Clear saved copies"
 * all use it. A test fails when the source names an account in a storage key that is not here.
 *
 * `atSignOut`:
 * - "delete": goes with the account.
 * - "unsaved": the only copy of work that has not reached the pod. It stays for that account, and
 *   is counted in the sign-out notice, which offers Discard.
 * - "kept": a setting or record that holds none of the account's documents; `why` says what for.
 */
import { CALENDAR_CACHE_PREFIX } from "@/apps/calendar/state/offline-cache";
import { CONTACTS_CACHE_PREFIX, CONTACTS_OUTBOX_PREFIX } from "@/apps/contacts/state/offline-cache";
import { DOCS_LIST_PREFIX } from "@/apps/docs/lib/list-cache";
import { DRIVE_LISTINGS_PREFIX } from "@/apps/drive/state/listings-key";
import { forgetReplies } from "@/apps/events/lib/reply-session";
import { HEALTH_PENDING_PREFIX } from "@/apps/health/lib/browser/pending-key";
import { GET_STARTED_PREFIX } from "@/apps/home/state/get-started";
import { HOME_TODAY_PREFIX } from "@/apps/home/state/today-copy-key";
import { INSIGHTS_CACHE_PREFIX } from "@/apps/insights/state/offline-cache-key";
import {
  clearSignatureCopy,
  compactSignatureDraft,
  SIGNATURE_COPY,
  SIGNATURE_PENDING,
  SIGNATURE_PREFIX,
} from "@/apps/mail/state/signature-storage";
import { ENDINGS_PREFIX, FILES_PREFIX } from "@/apps/music/state/unfinished";
import {
  CAPTURE_QUEUE_PREFIX,
  CHANGE_QUEUE_PREFIX,
  NOTES_SNAPSHOT_PREFIX,
} from "@/apps/notes/lib/offline/keys";
import { forgetSavedPeople, PHOTO_ACCESS_PREFIX } from "@/apps/photos/state/access-saved";
import { NEW_PLACES_PREFIX, SAVED_PLACES_PREFIX } from "@/apps/places/lib/offline-key";
import {
  purgeCacheKey,
  CACHE_PREFIX as TASKS_CACHE_PREFIX,
} from "@/apps/tasks/state/offline-cache-key";
import { readChanges as compactTrips } from "@/apps/trips/lib/data/edit-log";
import {
  SAVED_TRIPS_PREFIX,
  SPARE_TICKETS_PREFIX,
  TRIP_CHANGES_PREFIX,
} from "@/apps/trips/lib/data/offline-key";
import {
  removeWalletCopy,
  WALLET_ARCHIVE_PREFIX,
  WALLET_CACHE_PREFIX,
} from "@/apps/wallet/state/offline-cache-key";
import { AGREEMENTS_PREFIX, forgetAgreements } from "@/lib/other-pods/agreements";
import type { SuiteAccount } from "@/shell/session/types";

export type DeviceAccount = Pick<SuiteAccount, "id" | "webId" | "storageUrl" | "kind">;
export type DeviceStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** The kinds of unsaved work counted from this list (see `KeptChanges`). */
export type UnsavedKind =
  | "noteDrafts"
  | "signatures"
  | "calendar"
  | "contacts"
  | "deletions"
  | "health"
  | "boards"
  | "presentations"
  | "pages"
  | "formAnswers"
  | "shopping"
  | "places"
  | "trips";
export type UnsavedCount = Partial<Record<UnsavedKind, number>>;

/** Whether the rest of a key (after the entry's prefix) names this account. */
type Owns = (rest: string, account: DeviceAccount, value: () => string | null) => boolean;
interface Base {
  prefix: string;
  owns: Owns;
  /** Whether it was written while no one was signed in, so no sign-out removes it. */
  signedOut?: (rest: string) => boolean;
  /**
   * Still used by another listed account: of that WebID, for what is keyed by the WebID alone, or
   * with "storage" only of that WebID and storage (`<webId>\0<storage>`).
   */
  shared?: true | "storage";
}
interface Deleted extends Base {
  atSignOut: "delete";
  /**
   * A copy of what the pod holds, which "Clear saved copies" removes as well. "offline": kept
   * only while Settings > Offline is on, under `<webId>\0<storage>`.
   */
  copy?: true | "offline";
  /** For keys of which a part must outlive the copy. */
  remove?: (storage: DeviceStorage, key: string) => void;
}
interface Unsaved extends Base {
  atSignOut: "unsaved";
  /** Counted by the app's own code when absent. */
  counts?: UnsavedKind;
  /** Drop cached records stored alongside older edits. Keep the edits themselves. */
  compact?: (storage: DeviceStorage, key: string) => void;
  /** What one key holds, as names that are equal for the same piece of work. */
  items?: (rest: string, value: string | null) => string[];
}
interface Kept extends Base {
  atSignOut: "kept";
  why: string;
}
export type DeviceEntry = Deleted | Unsaved | Kept;

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return undefined;
  }
};
const byId: Owns = (rest, { id }) => rest === id;
/** `<webId>`, alone or followed by one of the separators the apps use. */
const byWebId: Owns = (rest, { webId }) =>
  rest === webId || [":", ".", "\u0000"].some((mark) => rest.startsWith(`${webId}${mark}`));
const byEncodedWebId: Owns = (rest, { webId }) =>
  rest === encodeURIComponent(webId) || rest.startsWith(`${encodeURIComponent(webId)}:`);
const webIdAndStorage = ({ webId, storageUrl }: Pick<DeviceAccount, "webId" | "storageUrl">) =>
  `${webId}\u0000${storageUrl}`;
/** `[webId, …]` */
const byJson: Owns = (rest, { webId }) => {
  const parts = parsed(rest);
  return Array.isArray(parts) && parts[0] === webId;
};
/** `[webId, storageUrl]` */
const byJsonAccount: Owns = (rest, { webId, storageUrl }) =>
  rest === JSON.stringify([webId, storageUrl]);
const byDriveAccount: Owns = (rest, { webId, storageUrl }) =>
  rest.startsWith(`${JSON.stringify([storageUrl, webId])}.`);
/** Slides: `<kind>:<webId>:<storage>` */
const byKindAndWebId: Owns = (rest, account, value) =>
  byWebId(rest.slice(rest.indexOf(":") + 1), account, value);
/** Publish and Slides: `[webId, "<kind>:<storage>", …]` */
const byJsonStorage: Owns = (rest, account) =>
  byJson(rest, account, () => null) &&
  (parsed(rest) as unknown[])[1] === `${account.kind}:${account.storageUrl}`;

/** The length of a stored list, or one for a single record. */
const listItems = (rest: string, value: string | null, field?: string): string[] => {
  const stored = parsed(value);
  const list = field ? (stored as Record<string, unknown> | null | undefined)?.[field] : stored;
  return Array.isArray(list) ? list.map((_, index) => `${rest}\u0000${index}`) : [];
};

/** The addresses of the presentations in a Slides record (`slides/state/draft-storage.ts`). */
const presentations = (value: string | null): string[] => {
  const stored = parsed(value) as { windows?: Record<string, { value?: string }> } | null;
  const records = stored?.windows
    ? Object.values(stored.windows).map((entry) => parsed(entry?.value ?? null))
    : [stored];
  return records.flatMap((record) => {
    const { drafts, conflicts, conflict, trash } = (
      Array.isArray(record) ? { drafts: record } : (record ?? {})
    ) as Record<string, unknown>;
    return [drafts, conflicts, trash, conflict ? [conflict] : []].flatMap((entries) =>
      Array.isArray(entries) ? entries.map((entry) => String(entry?.url)) : [],
    );
  });
};

/** Longest prefix first where one begins another: the first match decides. */
export const DEVICE_KEYS: readonly DeviceEntry[] = [
  // Names of rooms in other pods and of blocked people; the pod keeps the rooms and the list.
  { prefix: "solid-suite:chat:v1:room:", owns: byJson, shared: true, atSignOut: "delete" },
  { prefix: "solid-suite:chat:v1:blocked:", owns: byJson, shared: true, atSignOut: "delete" },
  { prefix: "solid-suite:chat:v1:blocked-name:", owns: byJson, shared: true, atSignOut: "delete" },
  // Rooms whose access was put right; without the note it is checked once more.
  { prefix: "solid-suite:chat:v1:mended:", owns: byJson, shared: true, atSignOut: "delete" },
  // The emoji used last, and the skin tone chosen for them.
  { prefix: "solid-suite:chat:v1:emoji:", owns: byJson, shared: true, atSignOut: "delete" },
  // A named filter can contain text from a private cell. Each key is [webId, workbook, instance, sheet, id].
  { prefix: "suite.sheets.view.v1:", owns: byJson, shared: true, atSignOut: "delete" },
  { prefix: "suite.recent.v1.", owns: byId, atSignOut: "delete", copy: true },
  { prefix: "suite.recentSearches.v1.", owns: byId, atSignOut: "delete" },
  // The addresses of other people's files this person asked to open.
  { prefix: "suite.access-asked:", owns: byJson, shared: true, atSignOut: "delete" },
  {
    prefix: "suite.docs.start:",
    owns: (rest, account, value) =>
      byJson(rest, account, value) && (parsed(rest) as unknown[])[1] === account.storageUrl,
    atSignOut: "delete",
  },
  { prefix: "suite.docs.starred.v1.", owns: byId, atSignOut: "delete" },
  { prefix: DOCS_LIST_PREFIX, owns: byJsonAccount, atSignOut: "delete", copy: true },
  { prefix: "suite.mail.account.v1.", owns: byId, atSignOut: "delete" },
  { prefix: "suite.mail.account:", owns: byJson, shared: true, atSignOut: "delete" },
  { prefix: "suite.notification-digest.v1.", owns: byId, atSignOut: "delete" },
  { prefix: "suite.notification-demo-clock.v1.", owns: byId, atSignOut: "delete" },
  {
    prefix: "suite.feedback.draft.v2:",
    owns: (rest, { id }) => rest === `account:${id}`,
    signedOut: (rest) => !rest.startsWith("account:"),
    atSignOut: "delete",
  },
  {
    prefix: NOTES_SNAPSHOT_PREFIX,
    owns: byWebId,
    shared: true,
    atSignOut: "delete",
    copy: "offline",
  },
  {
    prefix: CONTACTS_CACHE_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
  },
  // Often a name, a job and a phone number.
  {
    prefix: SIGNATURE_PREFIX,
    owns: (rest, { webId }) => rest.startsWith(`${webId}\u0000`),
    shared: true,
    atSignOut: "unsaved",
    counts: "signatures",
    items: (rest) => [rest],
  },
  {
    prefix: SIGNATURE_PENDING,
    owns: byJson,
    shared: true,
    atSignOut: "unsaved",
    compact: compactSignatureDraft,
    counts: "signatures",
    items: (rest) => [rest],
  },
  {
    prefix: SIGNATURE_COPY,
    owns: (rest, account, value) =>
      byJson(rest, account, value) &&
      (!account.storageUrl || (parsed(rest) as unknown[])[1] === account.storageUrl),
    atSignOut: "delete",
    copy: true,
    remove: clearSignatureCopy,
  },
  {
    prefix: "suite.mail.cache.v1.",
    owns: byWebId,
    shared: true,
    atSignOut: "delete",
    copy: true,
  },
  // Field hashes used to recognise edits to an event added from another app.
  {
    prefix: "suite:calendar:offered:v1:",
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: true,
  },
  {
    prefix: CALENDAR_CACHE_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
  },
  {
    prefix: INSIGHTS_CACHE_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
  },
  {
    prefix: WALLET_CACHE_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
    remove: removeWalletCopy,
  },
  {
    prefix: WALLET_ARCHIVE_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
  },
  {
    prefix: HOME_TODAY_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
  },
  {
    prefix: DRIVE_LISTINGS_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: "offline",
  },
  {
    prefix: TASKS_CACHE_PREFIX,
    owns: byWebId,
    shared: true,
    atSignOut: "delete",
    copy: true,
    // Queued changes need their replay state after the next sign-in (sst-3j3j).
    remove: purgeCacheKey,
  },
  { prefix: "suite.notes.labels.", owns: byWebId, shared: true, atSignOut: "delete" },
  // Where other people's notes opened here are.
  { prefix: "suite.notes.opened.v1:", owns: byWebId, shared: true, atSignOut: "delete" },
  { prefix: "suite.notes.purged.", owns: byWebId, shared: true, atSignOut: "delete" },
  { prefix: "suite.drive.upload-job.", owns: byDriveAccount, atSignOut: "delete" },
  { prefix: "suite.drive.folder-draft.", owns: byDriveAccount, atSignOut: "delete" },
  { prefix: "suite.drive.share-retry.", owns: byDriveAccount, atSignOut: "delete" },
  { prefix: "music:queue:1:", owns: byJsonAccount, atSignOut: "delete" },
  // Only announces a sign-out to other tabs, and is removed at once.
  {
    prefix: "music:signed-out:",
    owns: (rest, { webId }) => rest === JSON.stringify(webId),
    shared: true,
    atSignOut: "delete",
  },
  {
    prefix: PHOTO_ACCESS_PREFIX,
    owns: (rest, { kind, webId, storageUrl }) => rest === JSON.stringify([kind, webId, storageUrl]),
    atSignOut: "delete",
    // Changes to who can open photos must still be finished after the next sign-in.
    remove: forgetSavedPeople,
  },
  { prefix: "publish:outdated:1:", owns: byJsonStorage, atSignOut: "delete" },
  // A diary's half-written entries never outlive the session (`journal/lib/drafts.ts`).
  {
    prefix: "journal:draft:1:",
    // Of any storage: the account may have moved to another one since they were written.
    owns: byJson,
    shared: true,
    atSignOut: "delete",
  },
  // When the newest answer to each form was last seen (`forms/lib/seen.ts`).
  { prefix: "forms:seen:1:", owns: byWebId, shared: true, atSignOut: "delete" },
  // Copies of the shopping list and of planned recipes (`recipes/state/device.ts`).
  { prefix: "recipes:copy:", owns: byWebId, shared: true, atSignOut: "delete", copy: true },
  // A single recipe's shopping ticks, cooking progress, timers and choices.
  {
    prefix: "recipes:device:",
    owns: byWebId,
    shared: true,
    signedOut: (rest) => rest.startsWith("anonymous:"),
    atSignOut: "delete",
  },
  // What this account agreed to open in other people's pods (`lib/other-pods/agreements.ts`). It
  // goes with its own account, whoever else is signed in, and with the saved copies of its WebID.
  {
    prefix: AGREEMENTS_PREFIX,
    owns: (rest, account, value) =>
      byJson(rest, account, value) &&
      (!account.storageUrl || (parsed(rest) as unknown[])[1] === account.storageUrl),
    atSignOut: "delete",
    copy: true,
    // Also ends what this page was allowed because of the list.
    remove: forgetAgreements,
  },
  // Other people's recipes opened here (`lib/other-pods/opened-items.ts`).
  { prefix: "recipes:opened:", owns: byWebId, shared: true, atSignOut: "delete" },
  // Other people's lists opened in Media, in the same way.
  { prefix: "media:opened:", owns: byWebId, shared: true, atSignOut: "delete" },
  // Starred places, without visits or journeys.
  {
    prefix: SAVED_PLACES_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: true,
  },
  // Own trips and editable shared trips (extra NUL and the trip URL). No separate bookings from other pods.
  {
    prefix: SAVED_TRIPS_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "delete",
    copy: true,
  },
  // Files of tickets that may be on no booking any more (`trips/lib/data/tickets.ts`).
  { prefix: SPARE_TICKETS_PREFIX, owns: byWebId, shared: "storage", atSignOut: "delete" },
  // Other people's trips and presentations opened here (`lib/other-pods/opened-items.ts`).
  { prefix: "trips:shared:", owns: byWebId, shared: true, atSignOut: "delete" },
  { prefix: "solid-slides:shared:", owns: byKindAndWebId, shared: true, atSignOut: "delete" },
  // One star per saved presentation so tabs can update different choices independently.
  { prefix: "solid-slides:starred:", owns: byJsonStorage, atSignOut: "delete" },
  // Other people's boards opened here (`whiteboard/lib/opened-boards.ts`).
  { prefix: "whiteboard.opened.v1:", owns: byEncodedWebId, shared: true, atSignOut: "delete" },
  // Text being typed in this tab, in its session storage.
  { prefix: "suite.tasks.draft.v1:", owns: byWebId, shared: true, atSignOut: "delete" },
  // Links still being saved, there too (`bookmarks/lib/unsent-links.ts`).
  { prefix: "suite.bookmarks.unsent.v1:", owns: byWebId, shared: "storage", atSignOut: "delete" },
  // The quick box keeps unfinished typing separate from links already submitted.
  { prefix: "suite.bookmarks.quick.v1:", owns: byWebId, shared: "storage", atSignOut: "delete" },
  // New event forms and unsent replies, including a guest's separate replies to individual dates.
  {
    prefix: "events:form:",
    owns: (rest, { webId }) => rest.split("\0", 1)[0] === webId,
    signedOut: (rest) => rest.startsWith("anonymous\0"),
    shared: true,
    atSignOut: "delete",
  },
  {
    prefix: "events:reply:",
    owns: byWebId,
    signedOut: (rest) => rest.startsWith("anonymous:"),
    atSignOut: "delete",
  },

  {
    prefix: "whiteboard.drafts.v1:",
    owns: byEncodedWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "boards",
    // One board may have a copy from each of several tabs, and one under the older shared key.
    items: (_rest, value) => {
      const { boards } = (parsed(value) ?? {}) as { boards?: unknown };
      return Array.isArray(boards) ? boards.map((board) => String(board?.id)) : [];
    },
  },
  {
    prefix: "solid-slides:drafts:",
    owns: byKindAndWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "presentations",
    items: (_rest, value) => presentations(value),
  },
  {
    prefix: "publish:editor:1:",
    owns: byJson,
    shared: true,
    atSignOut: "unsaved",
    counts: "pages",
    items: (rest, value) =>
      (parsed(value) as { draft?: unknown } | null | undefined)?.draft ? [rest] : [],
  },
  {
    prefix: "forms:answers:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "formAnswers",
    // One form, unless nothing is written in it any more.
    items: (rest, value) => {
      const { inputs } = (parsed(value) ?? {}) as { inputs?: object };
      return Object.values(inputs ?? {}).some((input) => input.length > 0) ? [rest] : [];
    },
  },
  // Health asks before keeping a reading or dose until this account can send it.
  {
    prefix: HEALTH_PENDING_PREFIX,
    owns: byJson,
    shared: true,
    atSignOut: "unsaved",
    counts: "health",
    items: (rest) => [rest],
  },
  // Changes to the shopping list that Recipes hasn't saved to the pod yet.
  {
    prefix: "recipes:list-changes:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "shopping",
    items: (rest, value) => listItems(rest, value),
  },
  // One entry per new place, kept until confirmed or explicitly discarded.
  {
    prefix: NEW_PLACES_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "unsaved",
    counts: "places",
    items: (rest) => [rest],
  },
  // Own and shared trip changes (extra NUL and the shared trip URL), until the pod has them.
  {
    prefix: TRIP_CHANGES_PREFIX,
    owns: byWebId,
    shared: "storage",
    atSignOut: "unsaved",
    counts: "trips",
    compact: compactTrips,
    items: (rest, value) => listItems(rest, value, "waiting"),
  },
  // A note typed on a recipe, until Recipes has saved it. Removed when it is.
  {
    prefix: "recipes:note-drafts:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "noteDrafts",
    items: (rest) => [rest],
  },
  // Where other people's spreadsheets are, of which only those with unsent edits stay listed
  // (`forgetOthersWorkbooks`). The edits themselves are a database, which is what is counted.
  { prefix: "suite.sheets.opened.v1:", owns: byWebId, shared: true, atSignOut: "unsaved" },
  { prefix: CAPTURE_QUEUE_PREFIX, owns: byWebId, shared: true, atSignOut: "unsaved" },
  { prefix: CHANGE_QUEUE_PREFIX, owns: byWebId, shared: true, atSignOut: "unsaved" },
  { prefix: CONTACTS_OUTBOX_PREFIX, owns: byWebId, shared: true, atSignOut: "unsaved" },
  { prefix: "solid-suite:chat:v1:outbox:", owns: byJson, shared: true, atSignOut: "unsaved" },
  { prefix: "solid-suite:chat:v1:draft:", owns: byJson, shared: true, atSignOut: "unsaved" },
  {
    prefix: "suite.notes.pending-drafts.",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "noteDrafts",
    // One note may have a draft from each of several tabs.
    items: (rest, value) => {
      const record = parsed(value) as {
        snapshot?: { note?: { url?: unknown } };
        drafts?: { note?: { url?: unknown } }[];
      } | null;
      const entries = Array.isArray(record?.drafts) ? record.drafts : [record?.snapshot];
      return entries.map((entry) => String(entry?.note?.url ?? rest));
    },
  },
  {
    prefix: "notes-capture-draft",
    owns: (_rest, { webId }, value) =>
      (parsed(value()) as { webId?: unknown } | null | undefined)?.webId === webId,
    shared: true,
    atSignOut: "unsaved",
    counts: "noteDrafts",
    items: (rest, value) => {
      const draft = parsed(value) as Partial<Record<string, unknown>> | null;
      const typed = [draft?.title, draft?.body].some(
        (text) => typeof text === "string" && text.trim() !== "",
      );
      const listed = [draft?.items, draft?.images].some(
        (list) => Array.isArray(list) && list.length > 0,
      );
      return typed || listed ? [`capture${rest}`] : [];
    },
  },
  {
    prefix: "suite:calendar:outbox:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "calendar",
    items: (rest, value) => listItems(rest, value, "writes"),
  },
  {
    prefix: "suite:calendar:intents:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "calendar",
    items: (rest, value) => listItems(rest, value, "intents"),
  },
  {
    prefix: "solid-suite:calendar:intent:",
    owns: byEncodedWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "calendar",
    items: (rest) => [rest],
  },
  {
    prefix: "solid-suite:contacts:intent:",
    owns: byEncodedWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "contacts",
    items: (rest) => [rest],
  },
  {
    prefix: "suite.home.pending-deletes:",
    owns: byWebId,
    shared: true,
    atSignOut: "unsaved",
    counts: "deletions",
    items: (rest, value) => listItems(rest, value),
  },

  ...(
    [
      ["suite.prefs.v1.", byId, "appearance, language and shell settings"],
      ["suite.prefs.pod.v1.", byId, "which of those settings the pod already has"],
      ["suite.outbox.v1.", byId, "the demo's sample queue"],
      ["suite:notification-reads:", byId, "notifications already read, so they stay read"],
      ["suite:notification-dismissals:", byId, "notifications cleared, so they stay cleared"],
      [
        "suite.requests.hidden.v1:",
        byWebId,
        "inbox items hidden from Requests, so they stay hidden",
      ],
      ["suite.notes.prefs.", byWebId, "Notes view settings"],
      ["suite.notes.picture-access.v1:", byWebId, "pictures whose access is still to be changed"],
      ["suite.notes.reminders.prompted.", byWebId, "whether Notes asked about reminders"],
      ["suite.notes.docs-reservations.", byJson, "unfinished copies to Docs to tidy up later"],
      ["suite.drive.prefs.saved.", byJson, "pinned files, which `purgeDrivePins` removes"],
      ["suite.drive.prefs.", byWebId, "Drive view settings"],
      ["suite.tasks.favourites:", byEncodedWebId, "favourite projects"],
      ["suite.tasks.shared:", byEncodedWebId, "projects opened from a link"],
      [
        "whiteboard.deleting.v1:",
        byJsonAccount,
        "boards deleted but still in the pod, so the next visit finishes it",
      ],
      ["suite.places.map-images.v1:", byEncodedWebId, "whether the map may load images"],
      ["suite.media.book-lookup.v1:", byEncodedWebId, "whether Media may look up books"],
      ["suite.places.map-images-declined.v1:", byEncodedWebId, "that map images were turned down"],
      ["suite.shared.hidden:", byEncodedWebId, "shared items hidden from lists"],
      ["suite.shared.inbox-offer:", byEncodedWebId, "that the offer of an inbox was dismissed"],
      ["solid-suite:contacts:starred:", byWebId, "stars not yet saved to the address book"],
      ["solid-suite:contacts:not-duplicates:", byWebId, "duplicate suggestions turned down"],
      ["solid-suite:contacts:sort:", byWebId, "whether contacts are sorted by last name"],
      ["solid-suite:contacts:usage:", byWebId, "the order of frequent contacts"],
      ["solid-suite:chat:v1:invitation-dismissals:", byJson, "invitations dismissed"],
      ["solid-suite:chat:v1:access:", byJson, "rooms whose access is still to be checked"],
      [
        "solid-suite:chat:v1:blocked-here:",
        byJson,
        "people blocked on this device only, so they stay blocked",
      ],
      ["suite:calendar:last:", byWebId, "the calendar last used for a new event"],
      ["suite:calendar:fired:", byWebId, "reminders already shown, so they show once"],
      ["suite:calendar:default-reminder:", byWebId, "a Calendar setting"],
      ["suite:calendar:second-zone:", byWebId, "a Calendar setting"],
      ["suite:calendar:show-tasks:", byWebId, "a Calendar setting"],
      ["suite:calendar:default-view:", byWebId, "a Calendar setting"],
      ["suite:calendar:settings:", byWebId, "which of those settings the pod already has"],
      ["suite:calendar:", byWebId, "Calendar view settings"],
      ["suite.connectors.v2:", byJson, "what was imported, so an import never repeats it"],
      ["suite.app-folder.kept:", byJson, "folders the person chose to keep sharing"],
      [ENDINGS_PREFIX, byJsonAccount, "shared lists still to be closed and deleted"],
      ["media:closing:", byJsonAccount, "Media list folders that still need to be closed"],
      [FILES_PREFIX, byJsonAccount, "files of deleted songs, still to be deleted"],
      ["suite.private-container.seal-pending:", byJson, "folders still to be made private"],
      [GET_STARTED_PREFIX, byWebId, "that Home's first steps were dismissed"],
      ["agent.lastRead:", byWebId, "how far each conversation was read"],
      ["agent.archived:", byWebId, "messages archived"],
      ["suite.insights.off.", byWebId, "apps that Insights was told not to read"],
    ] as const
  ).map(([prefix, owns, why]) => ({ prefix, owns, why, atSignOut: "kept" as const })),
];

export const entryFor = (key: string): DeviceEntry | undefined =>
  DEVICE_KEYS.find(({ prefix }) => key.startsWith(prefix));

const keysOf = (storage: Pick<Storage, "length" | "key">): string[] =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key) => key !== null,
  );

/** Every key of `storage` that `select` picks, with its entry. Never throws. */
function eachKey(
  storage: DeviceStorage | undefined,
  select: (entry: DeviceEntry) => boolean,
  run: (entry: DeviceEntry, key: string, rest: string) => void,
): void {
  let keys: string[] = [];
  try {
    if (storage) keys = keysOf(storage);
  } catch {
    /* Browser storage may be blocked. */
  }
  for (const key of keys) {
    const entry = entryFor(key);
    if (!entry || !select(entry)) continue;
    try {
      run(entry, key, key.slice(entry.prefix.length));
    } catch {
      /* One unreadable record must not stop the others. */
    }
  }
}

function browserStorages(): DeviceStorage[] {
  const found: DeviceStorage[] = [];
  for (const read of [() => localStorage, () => sessionStorage])
    try {
      found.push(read());
    } catch {
      /* Browser storage may be blocked. */
    }
  return found;
}

/**
 * Remove what goes with `account`, or, without one, with every account. `listed` are the accounts
 * still signed in: what is keyed by a WebID alone stays while one of them has that WebID, and a
 * copy of one storage while one of them has that storage too.
 */
export function purgeDeviceKeys(
  account?: DeviceAccount,
  listed: readonly Pick<DeviceAccount, "webId" | "storageUrl">[] = [],
  storages: readonly DeviceStorage[] = browserStorages(),
): void {
  forgetReplies(account?.webId);
  const inUse = listed.some(({ webId }) => webId === account?.webId);
  for (const storage of storages) {
    eachKey(
      storage,
      (entry) =>
        (entry.atSignOut === "delete" || (entry.atSignOut === "unsaved" && !!entry.compact)) &&
        !(entry.shared === true && inUse),
      (entry, key, rest) => {
        if (entry.shared === "storage" && listed.some((other) => rest === webIdAndStorage(other)))
          return;
        const mine = account
          ? entry.owns(rest, account, () => storage.getItem(key))
          : !entry.signedOut?.(rest);
        if (!mine) return;
        if (entry.atSignOut === "unsaved") return entry.compact?.(storage, key);
        const { remove } = entry as Deleted;
        if (remove) remove(storage, key);
        else storage.removeItem(key);
      },
    );
    try {
      // Whiteboard writes drafts for the owner named here only, and this names a person.
      const owner = storage.getItem("whiteboard.drafts.owner");
      if (owner && !inUse && (!account || owner === account.webId))
        storage.setItem("whiteboard.drafts.owner", "");
    } catch {
      /* Browser storage may be blocked. */
    }
  }
}

/** Remove the saved copies of what these WebIDs' pods hold, and nothing that is unsaved. */
export function clearCopiedKeys(
  webIds: readonly string[],
  storage: DeviceStorage | undefined = browserStorages()[0],
): void {
  for (const webId of new Set(webIds))
    eachKey(
      storage,
      (entry) =>
        (entry.atSignOut === "delete" && !!entry.copy) ||
        (entry.atSignOut === "unsaved" && !!entry.compact),
      (entry, key, rest) => {
        const account = { id: "", webId, storageUrl: "", kind: "solid" } as const;
        if (!storage || !entry.owns(rest, account, () => storage.getItem(key))) return;
        if (entry.atSignOut === "unsaved") return entry.compact?.(storage, key);
        const { remove } = entry as Deleted;
        if (remove && storage) remove(storage, key);
        else storage?.removeItem(key);
      },
    );
}

/** Settings > Offline was turned off for this account: its apps' offline copies go at once. */
export function clearOfflineCopies(
  account: Pick<DeviceAccount, "webId" | "storageUrl">,
  storage: DeviceStorage | undefined = browserStorages()[0],
): void {
  eachKey(
    storage,
    (entry) => entry.atSignOut === "delete" && entry.copy === "offline",
    (entry, key, rest) => {
      if (!storage || rest !== webIdAndStorage(account)) return;
      const { remove } = entry as Deleted;
      if (remove) remove(storage, key);
      else storage.removeItem(key);
    },
  );
}

/** The unsaved work of these WebIDs that this list counts, by kind. Kinds with none are absent. */
export function countUnsavedKeys(
  webIds: readonly string[],
  storage: DeviceStorage | undefined = browserStorages()[0],
): UnsavedCount {
  const found = new Map<UnsavedKind, Set<string>>();
  for (const webId of new Set(webIds))
    eachKey(
      storage,
      (entry) => entry.atSignOut === "unsaved" && !!entry.counts,
      (entry, key, rest) => {
        const { counts, items } = entry as Required<Unsaved>;
        const value = storage?.getItem(key) ?? null;
        const account = { id: "", webId, storageUrl: "", kind: "solid" } as const;
        if (!entry.owns(rest, account, () => value)) return;
        const names = found.get(counts) ?? new Set<string>();
        for (const name of items(rest, value)) names.add(`${webId}\u0000${entry.prefix}${name}`);
        found.set(counts, names);
      },
    );
  return Object.fromEntries(
    [...found].filter(([, names]) => names.size).map(([kind, names]) => [kind, names.size]),
  );
}

/** Someone who discarded their unsaved work must not get it back from an app's memory. */
const discardListeners = new Set<(webId: string) => void>();
export function onDiscardUnsaved(listener: (webId: string) => void): () => void {
  discardListeners.add(listener);
  return () => void discardListeners.delete(listener);
}

/**
 * Delete a WebID's unsaved work from browser storage. Chat's goes with its queue
 * (`discardUnsentChat`), which knows the storage each message was written for.
 */
export function discardUnsavedKeys(
  webId: string,
  storage: DeviceStorage | undefined = browserStorages()[0],
): void {
  eachKey(
    storage,
    (entry) =>
      entry.atSignOut === "unsaved"
        ? !entry.prefix.startsWith("solid-suite:chat:")
        : // What a copy left behind for changes that are discarded with the rest.
          entry.atSignOut === "delete" && !!entry.copy && !!entry.remove,
    (entry, key, rest) => {
      const account = { id: "", webId, storageUrl: "", kind: "solid" } as const;
      if (entry.owns(rest, account, () => storage?.getItem(key) ?? null)) storage?.removeItem(key);
    },
  );
  discarded.add(webId);
  for (const listener of [...discardListeners]) listener(webId);
}

/* ---------------------------------------------------------------- writes that finish late */

const discarded = new Set<string>();
/**
 * Whether this WebID's unsaved work was discarded since it last signed in: a save that fails
 * afterwards must not put a draft back. Signing in again allows drafts.
 */
export const deviceWritesEnded = ({ webId }: Pick<DeviceAccount, "webId">): boolean =>
  discarded.has(webId);
export const allowDeviceWrites = ({ webId }: Pick<DeviceAccount, "webId">): void =>
  void discarded.delete(webId);
