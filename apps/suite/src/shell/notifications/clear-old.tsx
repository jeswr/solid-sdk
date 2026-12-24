// AUTHORED-BY Claude Opus 5.6
"use client";
import { OLD_NOTIFICATION_DAYS } from "@jeswr/pod-access/notify";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useState } from "react";
import { useNotifications } from "./provider";

type Found = Awaited<ReturnType<ReturnType<typeof useNotifications>["findOld"]>>;
type Step =
  | { name: "checking" | "failed" }
  | { name: "ready" | "clearing"; found: Found }
  | { name: "done"; cleared: number; kept: number; more: boolean };

const notifications = (count: number) => `${count} notification${count === 1 ? "" : "s"}`;
const total = (found: Found) => found.reduce((sum, { urls }) => sum + urls.length, 0);

/** Deletes old, read news for good: it looks first, says how much goes and what stays, then asks. */
export function ClearOldNotifications({ onClose }: { onClose(): void }) {
  const { findOld, clearOld } = useNotifications();
  const [step, setStep] = useState<Step>({ name: "checking" });
  const [work] = useState(() => new AbortController());
  const check = useCallback(
    async (signal: AbortSignal) => {
      setStep({ name: "checking" });
      try {
        const found = await findOld(signal);
        if (!signal.aborted) setStep({ name: "ready", found });
      } catch {
        if (!signal.aborted) setStep({ name: "failed" });
      }
    },
    [findOld],
  );
  useEffect(() => {
    const checking = new AbortController();
    void check(checking.signal);
    return () => checking.abort();
  }, [check]);
  const clear = async (found: Found) => {
    setStep({ name: "clearing", found });
    try {
      const result = await clearOld(found, work.signal);
      if (work.signal.aborted) return;
      setStep({ name: "done", ...result, more: found.some(({ truncated }) => truncated) });
    } catch {
      if (!work.signal.aborted) setStep({ name: "failed" });
    }
  };
  const count = "found" in step ? total(step.found) : 0;
  const offer = (step.name === "ready" && count > 0) || step.name === "clearing";
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (open) return;
        work.abort();
        onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Clear old notifications</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes notifications you've read that are more than {OLD_NOTIFICATION_DAYS} days
            old. Access requests, invitations and notices about things shared with you are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p role="status">
          {step.name === "checking" && "Looking for old notifications…"}
          {step.name === "ready" &&
            (count
              ? `${notifications(count)} will be deleted. This can't be undone.`
              : "There are no old notifications to clear.")}
          {step.name === "clearing" && `Deleting ${notifications(count)}…`}
          {step.name === "done" &&
            [
              `${notifications(step.cleared)} deleted.`,
              step.kept ? `${notifications(step.kept)} couldn't be deleted. Try again later.` : "",
              step.more ? "There may be more to clear." : "",
            ]
              .filter(Boolean)
              .join(" ")}
        </p>
        {step.name === "failed" && (
          <p role="alert">Couldn't reach your notifications. Nothing more was deleted.</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>
            {offer || step.name === "checking" || step.name === "failed" ? "Cancel" : "Close"}
          </AlertDialogCancel>
          {offer && "found" in step && (
            <Button
              variant="destructive"
              disabled={step.name === "clearing"}
              onClick={() => void clear(step.found)}
            >
              Delete {notifications(count)}
            </Button>
          )}
          {(step.name === "failed" || (step.name === "done" && step.more)) && (
            <Button variant="outline" onClick={() => void check(work.signal)}>
              {step.name === "failed" ? "Try again" : "Look for more"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
