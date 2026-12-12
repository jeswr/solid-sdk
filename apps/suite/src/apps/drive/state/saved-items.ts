// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { isGrantableTarget } from "@jeswr/pod-access/roles";
import { isPublicHttpsUrl } from "@jeswr/suite-sdk/shared";
import { useCallback, useSyncExternalStore } from "react";
import { z } from "zod";

export type DriveScope = { webId: string; storageUrl: string; active?: () => boolean };
const target = z.string().max(4096);
const shortcut = z.object({
  id: z.string().startsWith("shortcut:").max(80),
  type: z.literal("schema:ListItem"),
  item: target,
});
const pin = z.object({
  url: target,
  items: z.array(target).min(1).max(128),
  partial: z.boolean(),
  saved: z.number(),
});
const preferences = z.object({
  version: z.literal(1),
  webId: z.string(),
  storageUrl: z.string(),
  pins: z.array(pin).max(100),
  shortcuts: z.array(shortcut).max(100),
});
export type DrivePin = z.infer<typeof pin>;
export type Shortcut = z.infer<typeof shortcut>;
type SavedItems = z.infer<typeof preferences>;

// An opaque SDK cache partition, used only for explicit copies. Never sent as an identity.
export function pinScope({ webId, storageUrl }: DriveScope) {
  return `suite.drive.prefs.saved.${JSON.stringify([webId, storageUrl])}`;
}
export function visibleTarget(url: string, root: string) {
  return (
    url.length <= 4096 &&
    url.startsWith(root) &&
    isGrantableTarget(url, root) &&
    !decodeURIComponent(url.slice(root.length))
      .split("/")
      .some((name) => name.startsWith("."))
  );
}
/** One shared file can be saved explicitly. Folder walks and shortcuts stay
 * inside the account's own storage, including its reserved-path exclusions. */
export function pinRoot(url: string, storageUrl: string) {
  if (url.startsWith(storageUrl)) return visibleTarget(url, storageUrl) ? storageUrl : undefined;
  if (url.endsWith("/") || !isPublicHttpsUrl(url)) return;
  const origin = `${new URL(url).origin}/`;
  if (visibleTarget(url, origin)) return new URL(".", url).href;
}
export function resolveShortcut(id: string, shortcuts: readonly Shortcut[], root: string) {
  const seen = new Set<string>();
  let url = id;
  while (url.startsWith("shortcut:")) {
    if (seen.size >= 16 || seen.has(url)) return;
    seen.add(url);
    const rows = shortcuts.filter((row) => row.id === url);
    if (rows.length !== 1 || !rows[0]) return;
    url = rows[0].item;
  }
  return visibleTarget(url, root) ? url : undefined;
}

const changed = "suite-drive-saved-changed";
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(changed, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(changed, callback);
  };
}
function decode(scope: DriveScope, raw: string | null): SavedItems {
  const { webId, storageUrl } = scope;
  if (raw === null) return { version: 1, webId, storageUrl, pins: [], shortcuts: [] };
  const value = preferences.parse(JSON.parse(raw));
  if (
    value.webId !== webId ||
    value.storageUrl !== storageUrl ||
    value.pins.some(
      (p) =>
        p.items[0] !== p.url ||
        p.items.some(
          (url) =>
            !pinRoot(url, storageUrl) ||
            !(url === p.url || (p.url.endsWith("/") && url.startsWith(p.url))),
        ),
    )
  )
    throw new Error("Invalid saved items");
  return value;
}
export function savedItems(scope: DriveScope) {
  if (scope.active?.() === false) throw new Error("Account changed");
  return decode(scope, localStorage.getItem(pinScope(scope)));
}
export function changeSaved(scope: DriveScope, change: (prefs: SavedItems) => void) {
  const prefs = savedItems(scope);
  change(prefs);
  const json = JSON.stringify(preferences.parse(prefs));
  decode(scope, json);
  if (!prefs.pins.length && !prefs.shortcuts.length) localStorage.removeItem(pinScope(scope));
  else localStorage.setItem(pinScope(scope), json);
  window.dispatchEvent(new Event(changed));
}
export function clearSaved(scope: DriveScope) {
  localStorage.removeItem(pinScope(scope));
  window.dispatchEvent(new Event(changed));
}
// Row menus share one decoded snapshot for the active session object.
const snapshots = new WeakMap<DriveScope, { raw: string | null; value: SavedItems }>();
export function useSavedItems(scope: DriveScope) {
  const read = useCallback(() => {
    try {
      return scope.active?.() === false ? null : localStorage.getItem(pinScope(scope));
    } catch {
      return null;
    }
  }, [scope]);
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const last = snapshots.get(scope);
  if (last && last.raw === raw) return last.value;
  try {
    const value = decode(scope, raw);
    snapshots.set(scope, { raw, value });
    return value;
  } catch {
    return decode(scope, null);
  }
}
export function toggleShortcut(scope: DriveScope, url: string) {
  if (!visibleTarget(url, scope.storageUrl)) throw new Error("Outside this pod");
  changeSaved(scope, (prefs) => {
    const found = prefs.shortcuts.find((row) => row.item === url);
    if (found) prefs.shortcuts = prefs.shortcuts.filter((item) => item !== found);
    else
      prefs.shortcuts.push({
        id: `shortcut:${crypto.randomUUID()}`,
        type: "schema:ListItem",
        item: url,
      });
  });
}
