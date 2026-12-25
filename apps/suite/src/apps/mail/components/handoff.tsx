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
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import { useEffect, useRef, useState } from "react";
import { emailAppLink, type HandoffPart, mailErrorMessage, unsentMessage } from "../lib/client";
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

/** One file to save; its address lives as long as the link. */
function SaveLink({ file, children }: { file: File; children: string }) {
  const [href, setHref] = useState<string>();
  useEffect(() => {
    const url = downloadBlobUrl(file);
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <a className="mail-action-link" href={href} download={file.name}>
      {children}
    </a>
  );
}

/**
 * A link can't carry files to an email app. A phone's share sheet can, and so can a message saved
 * as a file; the files themselves are there for every other app.
 */
function HandoffFiles({
  message,
  load,
  onOpened,
}: {
  message: DraftInput;
  load: () => Promise<File[]>;
  onOpened: () => void;
}) {
  const [ready, setReady] = useState<{ files: File[]; whole: File | undefined }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ message, load });
  latest.current = { message, load };
  useEffect(() => {
    // `attempt` reads them again after Try again.
    void attempt;
    let live = true;
    setError("");
    const { message, load } = latest.current;
    load()
      .then(async (files) => ({ files, whole: await unsentMessage(message, files) }))
      .then(
        (found) => live && setReady(found),
        (failure: unknown) => live && setError(mailErrorMessage(failure)),
      );
    return () => {
      live = false;
    };
  }, [attempt]);
  if (error)
    return (
      <p role="alert">
        The attached files couldn't be read. {error}{" "}
        <Button variant="outline" size="sm" onClick={() => setAttempt((count) => count + 1)}>
          Try again
        </Button>
      </p>
    );
  if (!ready) return <p role="status">Getting the attached files…</p>;
  const { files, whole } = ready;
  const shared = { files, title: message.subject, text: message.text };
  const share = async () => {
    try {
      await navigator.share(shared);
      onOpened();
    } catch (failure) {
      // Closing the share sheet is not a failure.
      if (!(failure instanceof DOMException && failure.name === "AbortError"))
        toast.error("Couldn't share the files. Save them here, then add them in your email app.");
    }
  };
  return (
    <section className="mail-handoff-files" aria-label="Attached files">
      <p>Your email app opens without the attached files. Save them, then add them there:</p>
      <ul>
        {files.map((file, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two files can have one name
          <li key={index}>
            <SaveLink file={file}>{file.name}</SaveLink>
          </li>
        ))}
      </ul>
      {navigator.canShare?.(shared) && (
        <p>
          Or{" "}
          <Button variant="outline" size="sm" onClick={() => void share()}>
            Share the message with its files
          </Button>{" "}
          and choose your email app. Add the addresses there:{" "}
          <CopyButton name="To addresses" value={message.to.join(", ")} />
        </p>
      )}
      {whole && (
        <p>
          Or <SaveLink file={whole}>save the whole message as a file</SaveLink>. Some desktop email
          apps, such as Outlook for Windows, open it ready to send.
        </p>
      )}
    </section>
  );
}

/**
 * Sending from a pod: a Solid server stores mail but doesn't deliver it, so the person's own
 * email app does, and the draft is filed in Sent once they say it went.
 */
export function Handoff({
  message,
  files,
  load,
  onSent,
  onClose,
}: {
  message: DraftInput;
  files: readonly string[];
  /** Reads the attached files. */
  load: () => Promise<File[]>;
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
        {files.length > 0 && (
          <HandoffFiles message={message} load={load} onOpened={() => setOpened(true)} />
        )}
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
