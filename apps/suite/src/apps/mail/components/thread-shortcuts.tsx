// AUTHORED-BY Claude Opus 5.6
"use client";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useShortcut } from "@/shell/shortcuts/provider";
import type { ReplyMode } from "../lib/client";

function MailKey({ keys, label, run }: { keys: string; label: string; run: () => void }) {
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
/** Keys for the open conversation. A focused row in the list handles its own keys first. */
export function ThreadShortcuts({
  answer,
  star,
  unread,
  close,
  archive,
  spam,
  remove,
}: {
  answer: (mode: ReplyMode) => void;
  star: () => void;
  unread: () => void;
  close: () => void;
  archive?: () => void;
  spam?: () => void;
  remove: () => void;
}) {
  return (
    <>
      <MailKey keys="r" label="Reply" run={() => answer("reply")} />
      <MailKey keys="a" label="Reply all" run={() => answer("all")} />
      <MailKey keys="f" label="Forward" run={() => answer("forward")} />
      <MailKey keys="s" label="Star or unstar" run={star} />
      <MailKey keys="shift+u" label="Mark unread" run={unread} />
      <MailKey keys="u" label="Back to the list" run={close} />
      {archive && <MailKey keys="e" label="Archive" run={archive} />}
      {spam && <MailKey keys="shift+!" label="Report spam" run={spam} />}
      <MailKey keys="#" label="Delete" run={remove} />
    </>
  );
}
