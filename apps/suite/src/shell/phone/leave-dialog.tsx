// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { answerLeaving } from "@/shell/lib/leave-warning";

/**
 * The browser's own warning about unsaved work needs a page load, which going back inside the app
 * is not, and iOS web views never show it. The phone app asks for itself.
 */
export function LeaveDialog() {
  const [leave, setLeave] = useState<{ go: () => void }>();
  useEffect(() => answerLeaving((go) => setLeave({ go })), []);
  return (
    // Without a history entry of its own: taking that away would overtake the Back that "Leave"
    // does. The phone's Back closes it by itself.
    <AlertDialog
      open={!!leave}
      backLayer={false}
      onOpenChange={(open) => !open && setLeave(undefined)}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>
            What you haven't saved on this page will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => setLeave(undefined)}>
            Stay
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setLeave(undefined);
              leave?.go();
            }}
          >
            Leave
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
