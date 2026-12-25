// AUTHORED-BY Claude Opus 5.6
"use client";
import { useShortcut } from "./provider";

function Listed({ group, keys, label }: { group: string; keys: string; label: string }) {
  useShortcut({
    id: `${group.toLowerCase()}.${keys}`,
    keys,
    label,
    group,
    when: () => false,
    run: () => {},
  });
  return null;
}

/** Keys that something else in the app already handles, listed so `?` can show them. */
export function ListedShortcuts({
  group,
  shortcuts,
}: {
  group: string;
  shortcuts: readonly (readonly [keys: string, label: string])[];
}) {
  return shortcuts.map(([keys, label]) => (
    <Listed key={keys} group={group} keys={keys} label={label} />
  ));
}
