// AUTHORED-BY Claude Opus 5.6
"use client";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { type Shortcut, useShortcut } from "@/shell/shortcuts/provider";

export type AppShortcut = readonly [keys: string, label: string, run: () => void, ready?: boolean];

function Binding({ group, shortcut }: { group: string; shortcut: AppShortcut }) {
  const [keys, label, run, ready = true] = shortcut;
  const binding: Shortcut = {
    id: `${group.toLowerCase()}.${keys}`,
    keys,
    label,
    group,
    run,
    // A control that is switched off while a dialog saves gives up the keyboard, not the dialog.
    when: () =>
      ready &&
      !isShortcutLayerTarget(document.activeElement) &&
      !document.querySelector('[role="dialog"][data-state="open"]'),
  };
  useShortcut(binding);
  return null;
}
/**
 * An app's single-key shortcuts, off while a field, menu or dialog has the keyboard. Render it
 * inside AppFrame: the shell, which listens for keys, is only there.
 */
export function AppShortcuts({
  group,
  shortcuts,
}: {
  group: string;
  shortcuts: readonly AppShortcut[];
}) {
  return shortcuts.map((shortcut) => (
    <Binding key={shortcut[0]} group={group} shortcut={shortcut} />
  ));
}
