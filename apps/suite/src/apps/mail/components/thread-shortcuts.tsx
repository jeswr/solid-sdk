// AUTHORED-BY Claude Opus 5.6
"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useShortcut } from "@/shell/shortcuts/provider";
import type { ReplyMode } from "../lib/client";
import { setReader } from "./list-place";

export function MailKey({ keys, label, run }: { keys: string; label: string; run: () => void }) {
  useShortcut({
    id: `mail.${keys}`,
    keys,
    label,
    group: "Mail",
    allowInEditable: false,
    // A dialog or menu over the conversation keeps its own keys.
    when: () =>
      !document.querySelector('[role="dialog"], [role="alertdialog"]') &&
      !isShortcutLayerTarget(document.activeElement),
    run,
  });
  return null;
}
/** Writes a new message from anywhere in Mail. */
export function ComposeKey() {
  const router = useRouter();
  const composing = usePathname() === "/mail/compose";
  if (composing) return null;
  return <MailKey keys="c" label="New message" run={() => router.push("/mail/compose")} />;
}
export interface ThreadKeys {
  next: () => void;
  previous: () => void;
  close: () => void;
  answer?: (mode: ReplyMode) => void;
  star?: () => void;
  unread?: () => void;
  snooze?: () => void;
  archive?: () => void;
  spam?: () => void;
  remove?: () => void;
}
/** Each key once: as the list hands it on, as it is registered, what it is called, what it does. */
function bindings(keys: ThreadKeys) {
  const { answer, star, unread, snooze, archive, spam, remove } = keys;
  return [
    { key: "j", keys: "j", label: "Next conversation", run: keys.next },
    { key: "k", keys: "k", label: "Previous conversation", run: keys.previous },
    { key: "u", keys: "u", label: "Back to the list", run: keys.close },
    { key: "Escape", keys: "Escape", label: "Back to the list", run: keys.close },
    ...(answer
      ? [
          { key: "r", keys: "r", label: "Reply", run: () => answer("reply") },
          { key: "a", keys: "a", label: "Reply all", run: () => answer("all") },
          { key: "f", keys: "f", label: "Forward", run: () => answer("forward") },
        ]
      : []),
    ...(star ? [{ key: "s", keys: "s", label: "Star or unstar", run: star }] : []),
    ...(unread ? [{ key: "U", keys: "shift+u", label: "Mark unread", run: unread }] : []),
    ...(snooze ? [{ key: "b", keys: "b", label: "Snooze", run: snooze }] : []),
    ...(archive ? [{ key: "e", keys: "e", label: "Archive", run: archive }] : []),
    ...(spam ? [{ key: "!", keys: "shift+!", label: "Report spam", run: spam }] : []),
    ...(remove
      ? [
          { key: "#", keys: "#", label: "Delete", run: remove },
          { key: "Delete", keys: "Delete", label: "Delete", run: remove },
        ]
      : []),
  ];
}
/** Every one of these keys acts on the conversation on screen, wherever the focus is. */
export function ThreadShortcuts(keys: ThreadKeys) {
  const all = bindings(keys);
  const latest = useRef(all);
  latest.current = all;
  useEffect(() => {
    const run = (key: string) => {
      const found = latest.current.find((binding) => binding.key === key);
      found?.run();
      return !!found;
    };
    setReader(run);
    return () => setReader(undefined);
  }, []);
  return all.map(({ keys, label, run }) => (
    <MailKey key={keys} keys={keys} label={label} run={run} />
  ));
}
