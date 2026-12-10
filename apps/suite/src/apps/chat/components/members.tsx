// AUTHORED-BY Claude Opus 5.5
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
  toast,
} from "@jeswr/suite-ui";
import { type ReactNode, useState } from "react";
import { RequiresOnline } from "@/shell/sync/requires-online";
import type { Room } from "../lib/client";
import { ChatModelError } from "../lib/model";
import { useChatActions } from "../state/chat-context";

/** Whether `actor` may take `member` off the room's list: its creator, in a named v2 room. */
export function canRemoveMember(room: Room, actor: string, member: string): boolean {
  return (
    room.memberContainers !== undefined &&
    !room.isDirect &&
    room.creator === actor &&
    member !== actor
  );
}

/**
 * The creator's Remove control for one member, with a confirmation. The person loses access to
 * the room; what they already posted stays in its history.
 */
export function RemoveMember({
  room,
  webId,
  name,
}: {
  room: Room;
  webId: string;
  name: ReactNode;
}) {
  const actions = useChatActions();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <RequiresOnline>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
          Remove
        </Button>
      </RequiresOnline>
      <AlertDialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name} from this room?</AlertDialogTitle>
            <AlertDialogDescription>
              They will no longer be able to read or post here. Messages they already sent stay in
              the conversation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                setBusy(true);
                void actions
                  .removeMembers(room.url, [webId])
                  .then(
                    () => {
                      toast.success("Removed from this room");
                      setOpen(false);
                    },
                    (failure: unknown) => {
                      setOpen(false);
                      toast.error(
                        failure instanceof ChatModelError && failure.code === "access-unverified"
                          ? "Removed from the member list, but couldn't confirm their access was removed. Check access from Add people."
                          : "Couldn't remove this person. Try again.",
                      );
                    },
                  )
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
