// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";

/**
 * How a dialog is left. A tap outside, Escape and Back ask first when something was entered that
 * isn't saved, and do nothing while it is being saved. The dialog takes `backLayer` for Back.
 */
export function useLeaving({
  entered,
  saving = false,
  onClose,
}: {
  entered: boolean;
  saving?: boolean;
  onClose: () => void;
}): {
  asking: boolean;
  /** Goes, or asks first. */
  leave: () => void;
  onOpenChange: (open: boolean) => void;
  question: ReactNode;
} {
  const [asked, setAsked] = useState(false);
  // Something that was saved meanwhile needs no answer, and what is entered next is asked about anew.
  if (asked && !entered) setAsked(false);
  const asking = asked && entered;
  const leave = () => {
    if (saving) return;
    if (entered) setAsked(true);
    else onClose();
  };
  useEffect(() => (entered ? warnBeforeLeaving() : undefined), [entered]);
  return {
    asking,
    leave,
    onOpenChange: (open) => {
      if (open) return;
      if (asking) setAsked(false);
      else leave();
    },
    question: asking && (
      <div role="alert" className="media-dialog-actions media-dialog-ask">
        <p>Discard what you entered?</p>
        <Button type="button" variant="destructive" onClick={onClose}>
          Discard
        </Button>
        <Button type="button" variant="outline" autoFocus onClick={() => setAsked(false)}>
          Keep editing
        </Button>
      </div>
    ),
  };
}
