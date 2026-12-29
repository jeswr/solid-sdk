// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { type ReactNode, useState } from "react";
import { sessionToast } from "@/lib/session/session-toast";
import { RequiresOnline } from "@/shell/sync/requires-online";
import { classifyChatError, type Room } from "../lib/client";
import { ChatModelError } from "../lib/model";
import { attachmentLabel } from "../lib/text";
import { useChat, useChatActions } from "../state/chat-context";
import { type DescribeOpenings, useWhoElse } from "./who-else";

/** Whether `actor` may take `member` off the room's list: its creator, in a named v2 room. */
export function canRemoveMember(room: Room, actor: string, member: string): boolean {
  return (
    room.memberContainers !== undefined &&
    !room.remote &&
    !room.isDirect &&
    room.creator === actor &&
    member !== actor
  );
}

/** A details-pane action that needs a connection and a confirmation before it runs. */
function ConfirmAction({
  label,
  accessibleLabel,
  title,
  description,
  busyLabel,
  run,
  done,
  failed,
}: {
  label: string;
  /** The trigger's name, starting with `label`, so each row's button is told apart. */
  accessibleLabel: string;
  title: ReactNode;
  description: string;
  busyLabel: string;
  run: () => Promise<unknown>;
  done: string;
  failed: (error: unknown) => string;
}) {
  const notify = sessionToast(useChat().session);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <RequiresOnline>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={accessibleLabel}
          onClick={() => setOpen(true)}
        >
          {label}
        </Button>
      </RequiresOnline>
      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                setBusy(true);
                void run()
                  .then(
                    () => notify.success(done),
                    (error: unknown) =>
                      notify.error(
                        classifyChatError(error) === "forbidden"
                          ? "You don't have access"
                          : failed(error),
                      ),
                  )
                  .finally(() => {
                    setBusy(false);
                    setOpen(false);
                  });
              }}
            >
              {busy ? busyLabel : label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const removeMemberFailure = (failure: unknown, whoElse: DescribeOpenings): string => {
  const code = failure instanceof ChatModelError ? failure.code : undefined;
  if (code === "access-unverified")
    return "Removed from the member list, but couldn't confirm their access was removed. Check access from Add people.";
  if (code === "list-changed")
    return "Removed. Someone you didn't add is on the member list too: press Check access in the conversation to see who.";
  if (code === "access-elsewhere")
    return `Removed from the member list, but they can still open this room: ${whoElse(failure)}. Change that in Permissions.`;
  return "Couldn't remove this person. Try again.";
};
/**
 * The creator's Remove control for one member, named for them (`name` is plain text). The person
 * loses access to the room; what they already posted stays in its history.
 */
export function RemoveMember({
  room,
  webId,
  name,
  label,
  onRemoved,
}: {
  room: Room;
  webId: string;
  name: string;
  /** A fuller label, where the person is named beside the button. */
  label?: string;
  onRemoved?: () => void;
}) {
  const actions = useChatActions();
  const whoElse = useWhoElse();
  return (
    <ConfirmAction
      label={label ?? "Remove"}
      accessibleLabel={label ?? `Remove ${name}`}
      busyLabel="Removing…"
      title={<>Remove {name} from this room?</>}
      description="They will no longer be able to read or post here. Messages and files they already shared stay in the room; you can delete their files from the Files list."
      run={() => actions.removeMembers(room.url, [webId]).then(onRemoved)}
      done="Removed from this room"
      failed={(failure) => removeMemberFailure(failure, whoElse)}
    />
  );
}

/**
 * Delete a file the reader attached, or (`moderate`) one a former member attached in a room the
 * reader created. Messages that linked to it keep a link that no longer opens.
 */
export function DeleteFile({
  room,
  file,
  moderate = false,
}: {
  room: Room;
  file: string;
  moderate?: boolean;
}) {
  const actions = useChatActions();
  return (
    <ConfirmAction
      label="Delete"
      accessibleLabel={`Delete ${attachmentLabel(file)}`}
      busyLabel="Deleting…"
      title={`Delete ${attachmentLabel(file)}?`}
      description={`${moderate ? "Someone who has left this room shared this file. " : ""}Everyone in this room loses the file. Messages that link to it will show a link that no longer opens. This can't be undone.`}
      run={() => actions.deleteAttachment(room.url, file, moderate)}
      done="File deleted"
      failed={() => "Couldn't delete the file. Try again."}
    />
  );
}
