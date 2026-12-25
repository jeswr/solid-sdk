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
import { emailAppLink, type HandoffPart } from "../lib/client";
import type { DraftInput } from "../lib/model";

const TOO_LONG: Record<HandoffPart, string> = {
  text: "The text is too long to hand over. Copy it, then paste it into the new email.",
  addresses:
    "There are too many addresses to hand over. Copy them, then paste them into the new email.",
  subject: "The subject is too long to hand over. Copy it, then paste it into the new email.",
};
function CopyButton({ name, value }: { name: string; value: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() =>
        void navigator.clipboard.writeText(value).then(
          () => toast("Copied"),
          () => toast.error("Couldn't copy. Select it in the message instead."),
        )
      }
    >
      Copy {name}
    </Button>
  );
}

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
  const copies: Record<HandoffPart, [name: string, value: string][]> = {
    text: [["text", message.text]],
    addresses: [
      ["To addresses", message.to.join(", ")],
      ["Cc addresses", message.cc.join(", ")],
      ["Bcc addresses", (message.bcc ?? []).join(", ")],
    ],
    subject: [["subject", message.subject]],
  };
  const [opened, setOpened] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Send with your email app</DialogTitle>
        <DialogDescription>
          Your pod keeps this message but can't deliver it. Open it in your email app, send it
          there, then mark it as sent.
        </DialogDescription>
        {paste.map((part) => (
          <p key={part}>
            {TOO_LONG[part]}{" "}
            {copies[part].map(
              ([name, value]) => value && <CopyButton key={name} name={name} value={value} />,
            )}
          </p>
        ))}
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
