// AUTHORED-BY Claude Opus 5.6
"use client";
import { useShortcut } from "@/shell/shortcuts/provider";

type Entry = readonly [keys: string, label: string];
const never = () => false;
const nothing = () => undefined;

function ListedShortcut({ app, entry: [keys, label] }: { app: string; entry: Entry }) {
  const id = `${app.toLowerCase()}.${keys}`;
  useShortcut({ id, keys, label, group: app, when: never, run: nothing });
  return null;
}
/**
 * Keys that an app handles itself, listed so that `?` shows them; this never handles them.
 * Render it inside AppFrame, where the shell that lists the keys is.
 */
export function ListedShortcuts({ app, entries }: { app: string; entries: readonly Entry[] }) {
  return entries.map((entry) => <ListedShortcut key={entry[0]} app={app} entry={entry} />);
}
