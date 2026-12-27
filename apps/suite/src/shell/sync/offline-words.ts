// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** Said in place of a page that has nothing to show while there is no connection. */
export const OFFLINE_PAGE = "You're offline. This page isn't saved on this device.";

/** Apps that keep an edit on this device and send it later, whichever account is signed in. */
const KEEPS_CHANGES = new Set<string>([
  "calendar",
  "chat",
  "contacts",
  "docs",
  "journal",
  "notes",
  "tasks",
]);
/** Said the first time an account goes offline: a promise only where the open app keeps it. */
export function offlineHint(app?: { slug: string; name: string }): string {
  return app && KEEPS_CHANGES.has(app.slug)
    ? `You're offline. Changes in ${app.name} are saved on this device and sync when you reconnect.`
    : "You're offline. Some changes can't be saved until you're back.";
}
