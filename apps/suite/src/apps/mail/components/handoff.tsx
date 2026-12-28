// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import {
  emailAppLink,
  type HandoffPart,
  MAX_HANDOFF_BYTES,
  type MailClient,
  mailErrorMessage,
  unsentMessage,
} from "../lib/client";
import { type Draft, type DraftAttachment, MailError, mailHttpError } from "../lib/model";
import { cappedBlob } from "../lib/model/draft-files";
import { useMail } from "../state/mail-context";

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

class FilesTooLarge extends Error {}

/** Read at most one handover's worth of bytes, even if the sizes in the draft are wrong. */
async function readFiles(
  client: MailClient,
  draft: Draft,
  selection: readonly DraftAttachment[],
  signal: AbortSignal,
) {
  let remaining = MAX_HANDOFF_BYTES;
  const files: File[] = [];
  for (const { url, name, contentType } of selection) {
    signal.throwIfAborted();
    const response = await client.binaryFetch(url, { cache: "no-store", signal });
    if (!response.ok) throw mailHttpError(response.status);
    const blob = await cappedBlob(response, remaining);
    if (!blob) throw new FilesTooLarge();
    remaining -= blob.size;
    files.push(new File([blob], name, { type: contentType }));
  }
  // Another tab can reuse a removed file's address during any read, including a retry.
  signal.throwIfAborted();
  await client.draft(draft.iri, draft.etag);
  return files;
}

/** Keep the warning beside the link even if the files are still loading or can't be read. */
function HandoffFiles({
  message,
  warningId,
  onChanged,
  onOpened,
  copies,
}: {
  message: Draft;
  warningId: string;
  onChanged: (failure: MailError) => void;
  onOpened: () => void;
  copies: ReactNode;
}) {
  const { client, session } = useMail();
  /** Nothing of this message is shown or saved once its account's session has ended. */
  const ended = useCallback(
    (signal: AbortSignal) => signal.aborted || session.active?.() === false,
    [session],
  );
  const [ready, setReady] = useState<File[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [separate, setSeparate] = useState(
    () => message.attachments.reduce((total, file) => total + file.size, 0) > MAX_HANDOFF_BYTES,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const current = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    // A retry reads the entire selection again and checks its version.
    void attempt;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setError("");
    if (!separate) {
      void readFiles(client, message, message.attachments, signal).then(
        (files) => {
          if (!ended(signal)) setReady(files);
        },
        (failure: unknown) => {
          if (ended(signal)) return;
          if (failure instanceof FilesTooLarge) setSeparate(true);
          else if (failure instanceof MailError && failure.code === "conflict") onChanged(failure);
          else setError(mailErrorMessage(failure));
        },
      );
    }
    return () => controller.abort();
  }, [client, message, onChanged, attempt, separate, ended]);

  const save = async (attachment?: DraftAttachment, index = 0) => {
    const signal = current.current?.signal;
    if (!signal || signal.aborted || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const file = attachment
        ? (ready?.[index] ?? (await readFiles(client, message, [attachment], signal))[0])
        : await unsentMessage(message, ready ?? []);
      if (ended(signal)) return;
      if (!file) {
        setSaveError("Couldn't make an email file. Save the attached files separately.");
        return;
      }
      await saveBlob(file, file.name, file.type);
    } catch (failure) {
      if (ended(signal)) return;
      if (failure instanceof MailError && failure.code === "conflict") onChanged(failure);
      else if (failure instanceof FilesTooLarge) setSaveError("This file is larger than 25 MB.");
      else setSaveError(mailErrorMessage(failure));
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  };

  const shared = ready && { files: ready, title: message.subject, text: message.text };
  const share = async (data: ShareData) => {
    const signal = current.current?.signal;
    try {
      await navigator.share(data);
      if (!signal?.aborted) onOpened();
    } catch (failure) {
      if (
        !(signal && ended(signal)) &&
        !(failure instanceof DOMException && failure.name === "AbortError")
      )
        toast.error("Couldn't share the files. Save them here, then add them in your email app.");
    }
  };
  const loading = !ready && !separate && !error;
  return (
    <section className="mail-handoff-files" aria-label="Attached files">
      <p id={warningId}>
        Your email app opens without the attached files. Save them here and add them there.
      </p>
      {loading && <p role="status">Getting the attached files…</p>}
      {separate && <p>These files add up to more than 25 MB. Save them one at a time.</p>}
      {error && (
        <p role="alert">
          The attached files couldn't be read. {error}{" "}
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => setAttempt((count) => count + 1)}
          >
            Try again
          </Button>
        </p>
      )}
      <ul id={`${warningId}-names`}>
        {message.attachments.map((attachment, index) => (
          <li key={attachment.url}>
            <Button
              variant="link"
              size="sm"
              disabled={loading || saving}
              aria-label={`Save ${attachment.name}`}
              onClick={() => void save(attachment, index)}
            >
              {attachment.name}
            </Button>
          </li>
        ))}
      </ul>
      {shared && navigator.canShare?.(shared) && (
        <>
          <Button variant="outline" size="sm" onClick={() => void share(shared)}>
            Share the message with its files
          </Button>
          <p>Sharing leaves out the addresses. Add them in your email app.</p>
          <div className="mail-handoff">{copies}</div>
        </>
      )}
      {ready && (
        <p>
          You can also{" "}
          <Button variant="link" size="sm" disabled={saving} onClick={() => void save()}>
            save the whole message as a file
          </Button>
          . Some desktop email apps open it ready to send.
        </p>
      )}
      {saving && <p role="status">Saving…</p>}
      {saveError && <p role="alert">{saveError}</p>}
    </section>
  );
}

/**
 * Sending from a pod: a Solid server stores mail but doesn't deliver it, so the person's own
 * email app does, and the draft is filed in Sent once they say it went.
 */
export function Handoff({
  message,
  onChanged,
  onSent,
  onClose,
}: {
  message: Draft;
  onChanged: (failure: MailError) => void;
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
  const warningId = useId();
  const copy = (part: HandoffPart) =>
    copies[part].map(
      ([name, value]) => value && <CopyButton key={name} name={name} value={value} />,
    );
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
            {TOO_LONG[part]} {copy(part)}
          </p>
        ))}
        {message.attachments.length > 0 && (
          <HandoffFiles
            message={message}
            warningId={warningId}
            onChanged={onChanged}
            onOpened={() => setOpened(true)}
            copies={!paste.includes("addresses") && copy("addresses")}
          />
        )}
        <div className="mail-handoff">
          <Button asChild variant={opened ? "outline" : "default"}>
            <a
              href={href}
              onClick={() => setOpened(true)}
              aria-describedby={
                message.attachments.length ? `${warningId} ${warningId}-names` : undefined
              }
            >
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
