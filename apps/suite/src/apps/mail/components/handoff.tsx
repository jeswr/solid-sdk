// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { emailAppLink } from "../lib/client";
import type { DraftInput } from "../lib/model";

/**
 * Sending from a pod: a Solid server stores mail but doesn't deliver it, so the person's own
 * email app does, and the draft is filed in Sent once they say it went.
 */
export function Handoff({
  message,
  files,
  onSent,
  onClose,
}: {
  message: DraftInput;
  files: readonly string[];
  onSent: () => void;
  onClose: () => void;
}) {
  const { href, paste } = emailAppLink(message);
  const [opened, setOpened] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Send with your email app</DialogTitle>
        <DialogDescription>
          Your pod keeps this message but can't deliver it. Open it in your email app, send it
          there, then mark it as sent.
        </DialogDescription>
        {paste && (
          <p>
            The text is too long to hand over. Copy it, then paste it into the new email.{" "}
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void navigator.clipboard.writeText(message.text).then(
                  () => toast("Text copied"),
                  () => toast.error("Couldn't copy. Select the text in the message instead."),
                )
              }
            >
              Copy text
            </Button>
          </p>
        )}
        {files.length > 0 && <p>Add the attached files there too: {files.join(", ")}.</p>}
        <div className="mail-handoff">
          <Button asChild variant={opened ? "outline" : "default"}>
            <a href={href} onClick={() => setOpened(true)}>
              Open email app
            </a>
          </Button>
          <Button variant={opened ? "default" : "outline"} onClick={onSent}>
            Mark as sent
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
