// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import {
  classifySharedItem,
  resolveSuiteResource,
  type SharedItem,
  sharedItemName,
} from "@jeswr/suite-sdk/shared";
import type { DrivePreferences } from "@/apps/drive/state/prefs";
import { isSharedList, sharedHref as sharedMediaHref } from "@/apps/media/lib/shared/address";
import { sharedHref, sharedListPod } from "@/apps/music/lib/shared/address";
import { encodeRef } from "@/lib/refs";
import { isDemoAddress } from "../demo-pod/constants";
import { ANNOUNCED_QUERY } from "./announced";

export { sharedApps } from "@jeswr/suite-sdk/shared";
export const appLabel = (app: string) => app.charAt(0).toUpperCase() + app.slice(1);
export function openedSharedItems(entries: DrivePreferences["openedShared"]): SharedItem[] {
  return entries.map((entry) => ({
    url: entry.url,
    name: entry.name ?? sharedItemName(entry.url),
    ...classifySharedItem({
      url: entry.url,
      ...(entry.name ? { name: entry.name } : {}),
      ...(entry.contentType ? { contentType: entry.contentType } : {}),
    }),
    ...(entry.contentType ? { contentType: entry.contentType } : {}),
    sharedAt: entry.openedAt,
    source: "opened",
    ...(entry.announced ? { announced: true } : {}),
  }));
}
/** Use the apps' existing encoded resource reference routes. */
export function sharedItemHref(item: SharedItem, storageUrl?: string): string {
  // Music asks before it contacts another server, and its address says what it is.
  if (sharedListPod(item.url) && !(storageUrl && isWithinPodScope(storageUrl, item.url)))
    return sharedHref(item.url);
  if (isSharedList(item.url)) return sharedMediaHref(item.url);
  const { href } = resolveSuiteResource(
    {
      url: item.url,
      // Titles are unverified display text, never routing evidence.
      ...(item.contentType ? { contentType: item.contentType } : {}),
      ...(item.rdfTypes ? { rdfTypes: item.rdfTypes } : {}),
    },
    {
      encodeRef,
      shared: true,
      ...(storageUrl ? { storageUrl } : {}),
      // The demo's friends are its own fiction, so their items open in the apps that can show them.
      // The pod boundary, not the origin: one host may serve many path-based pods.
      // `announced` is sticky: recording a preview as opened never lifts it for a sender's link.
      previewOnly:
        !(isDemoAddress(item.url) && isDemoAddress(storageUrl ?? "")) &&
        (item.announced === true ||
          (item.source === "inbox" &&
            (item.fromAnotherPod === true ||
              !storageUrl ||
              !isWithinPodScope(storageUrl, item.url)))),
    },
  );
  // The preview records the open with this provenance, so it survives the inbox forgetting it.
  return item.announced === true && href.startsWith("/drive/")
    ? `${href}?${ANNOUNCED_QUERY}`
    : href;
}
const THINGS: Readonly<Record<string, string>> = {
  album: "an album",
  audio: "a track",
  calendar: "a calendar",
  document: "a document",
  event: "an event",
  folder: "a folder",
  note: "a note",
  photo: "a photo",
  playlist: "a playlist",
  presentation: "a presentation",
  spreadsheet: "a spreadsheet",
  task: "a task",
  "task-list": "a task list",
};
/** What a shared item is, in words: "a document". */
export function sharedThing(item: Pick<SharedItem, "kind" | "url">): string {
  return THINGS[item.kind] ?? (item.url.endsWith("/") ? "a folder" : "a file");
}
/** Display the sender assertion without fetching an untrusted third-party profile. */
export function sharedSender(value: string | undefined): string {
  if (!value) return "Unknown sender";
  try {
    return new URL(value).hostname || "Unknown sender";
  } catch {
    return value;
  }
}
