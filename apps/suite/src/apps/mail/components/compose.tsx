// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";
import { Button, formatBytes, Input, Label, Textarea, toast } from "@jeswr/suite-ui";
import { Paperclip } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { decodeRef, encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import type { RecentRecipient } from "../lib/address";
import {
  isReplyMode,
  mailErrorMessage,
  type ReplyMode,
  recentCorrespondents,
  replyPrefill,
} from "../lib/client";
import { type DraftAttachment, MailError, type SavedDraft } from "../lib/model";
import { useMail } from "../state/mail-context";
import { RecipientField } from "./recipient-field";

/**
 * Comma, semicolon or newline separated addresses; a `Name <a@b>` form keeps the address, and
 * separators inside a quoted display name ("Example, Bob") do not split it.
 */
export function parseRecipients(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    if (!quoted && /[,;\n]/.test(char)) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => /<([^<>]+)>\s*$/.exec(part)?.[1]?.trim() ?? part);
}
function draftRef(ref: string | null): string | null {
  try {
    return ref ? decodeRef(ref) : null;
  } catch {
    return null;
  }
}
interface Fields {
  to: string;
  cc: string;
  subject: string;
  text: string;
}
const EMPTY: Fields = { to: "", cc: "", subject: "", text: "" };

const HEADINGS: Record<ReplyMode, string> = {
  reply: "Reply",
  all: "Reply all",
  forward: "Forward",
};

/** Remounts the form whenever the draft changes, so a new message never inherits an old one. */
export function ComposePage() {
  const params = useSearchParams();
  const requested = params.get("draft");
  const reply = requested ? null : params.get("reply");
  const mode = params.get("mode") ?? "reply";
  return (
    <ComposeForm
      key={requested ?? (reply ? `${mode}:${reply}` : "new")}
      requested={requested}
      reply={reply}
      mode={mode}
    />
  );
}
function ComposeForm({
  requested,
  reply,
  mode,
}: {
  requested: string | null;
  reply: string | null;
  mode: string;
}) {
  const { client, account: current, invalidate, session } = useMail();
  const router = useRouter();
  const editing = draftRef(requested);
  const answering = isReplyMode(mode) ? draftRef(reply) : null;
  const [saved, setSaved] = useState<SavedDraft | null>(null);
  /** A reply is saved in the answered message's account; it joins that conversation. */
  const [target, setTarget] = useState<{ account: string; inReplyTo?: string } | null>(null);
  /** A forward not saved yet: the message whose files the first save copies onto the draft. */
  const [carry, setCarry] = useState<{ from: string; count: number }>();
  const [people, setPeople] = useState<readonly RecentRecipient[]>([]);
  /** Recent mail is read only once someone types an address; it can be a large read. */
  const [wantPeople, setWantPeople] = useState(false);
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [savedFields, setSavedFields] = useState<Fields>(EMPTY);
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "unanswerable" | "failed">(
    editing || answering ? "loading" : requested ? "missing" : reply ? "unanswerable" : "ready",
  );
  const account = target?.account ?? current;
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  const ids = {
    to: useId(),
    cc: useId(),
    subject: useId(),
    text: useId(),
    note: useId(),
    files: useId(),
    error: useId(),
  };
  const described = error ? ids.error : undefined;
  useEffect(() => {
    if (!answering || !isReplyMode(mode)) return;
    let live = true;
    void replyPrefill(client, answering, mode).then(
      (prefill) => {
        if (!live) return;
        setTarget({
          account: prefill.account,
          ...(prefill.inReplyTo ? { inReplyTo: prefill.inReplyTo } : {}),
        });
        if (prefill.carries) setCarry({ from: answering, count: prefill.carries });
        setFields({
          to: prefill.to.join(", "),
          cc: prefill.cc.join(", "),
          subject: prefill.subject,
          text: prefill.text,
        });
        setStatus("ready");
      },
      (failure: unknown) => {
        if (!live) return;
        // Only a message that is gone (or a malformed link) is "not here"; others are errors.
        if (
          (failure instanceof MailError && failure.code === "not-found") ||
          failure instanceof TypeError
        )
          setStatus("unanswerable");
        else {
          setLoadError(mailErrorMessage(failure));
          setStatus("failed");
        }
      },
    );
    return () => {
      live = false;
    };
  }, [client, answering, mode]);
  useEffect(() => {
    if (!wantPeople) return;
    let live = true;
    void recentCorrespondents(client, account).then(
      (found) => live && setPeople(found),
      // Suggestions are optional; the fields still take typed addresses.
      () => live && setPeople([]),
    );
    return () => {
      live = false;
    };
  }, [client, account, wantPeople]);
  useEffect(() => {
    if (!editing) return;
    let live = true;
    void client.draft(editing).then(
      (draft) => {
        if (!live) return;
        setTarget({ account: client.accountOf(draft.iri) });
        setSaved({ iri: draft.iri, etag: draft.etag });
        setFiles(draft.attachments);
        const next = {
          to: draft.to.join(", "),
          cc: draft.cc.join(", "),
          subject: draft.subject,
          text: draft.text,
        };
        setFields(next);
        setSavedFields(next);
        setStatus("ready");
      },
      () => live && setStatus("missing"),
    );
    return () => {
      live = false;
    };
  }, [client, editing]);
  const change = (key: keyof Fields) => (value: string) => {
    if (key === "to" || key === "cc") setWantPeople(true);
    setFields((current) => ({ ...current, [key]: value }));
  };
  const sendAvailable =
    session.mode === "demo" &&
    status === "ready" &&
    parseRecipients(fields.to).length + parseRecipients(fields.cc).length > 0;
  const canSend = sendAvailable && !busy;
  const persist = async () => {
    const next = await client.saveDraft(
      account,
      {
        to: parseRecipients(fields.to),
        cc: parseRecipients(fields.cc),
        subject: fields.subject,
        text: fields.text,
        ...(!saved && target?.inReplyTo ? { inReplyTo: target.inReplyTo } : {}),
      },
      saved ?? undefined,
    );
    setSaved(next);
    setSavedFields(fields);
    if (!saved && carry) {
      // The draft exists now; a file that can't be copied is reported, not fatal.
      setCarry(undefined);
      let conflict: unknown;
      const result = await client.carryAttachments(next, carry.from).catch((failure: unknown) => {
        if (failure instanceof MailError && failure.code === "conflict") conflict = failure;
        return undefined;
      });
      if (result?.conflict) conflict = new MailError("conflict", 412);
      const skipped = result ? result.skipped : carry.count;
      let current = result?.draft ?? next;
      if (result) setSaved(current);
      if (result || conflict) {
        const stored = await client.draft(next.iri).catch(() => undefined);
        if (stored) setFiles(stored.attachments);
        if (stored && conflict) {
          // The draft changed elsewhere while its files were copied. The form shows the stored
          // version and later saves start from it, so the next save never overwrites the other
          // edit unseen.
          current = { iri: stored.iri, etag: stored.etag };
          const shown = {
            to: stored.to.join(", "),
            cc: stored.cc.join(", "),
            subject: stored.subject,
            text: stored.text,
          };
          setSaved(current);
          setFields(shown);
          setSavedFields(shown);
        }
      }
      if (conflict) {
        // The draft exists: its own URL means a reload opens it instead of a second forward.
        router.replace(`/mail/compose?draft=${encodeRef(next.iri)}`);
        toast(
          "This draft changed elsewhere while its files were copied. It now shows the stored version.",
        );
      }
      if (skipped)
        toast(
          skipped === 1
            ? "1 file from the original message couldn't be attached."
            : `${skipped} files from the original message couldn't be attached.`,
        );
      invalidate();
      // Said plainly instead of going on to send a version this form does not show.
      if (conflict) throw conflict;
      return current;
    }
    invalidate();
    return next;
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || sending.current) return;
    setBusy(true);
    setError("");
    try {
      const next = await persist();
      // The new URL remounts the form, which reloads exactly what was saved.
      if (!saved) router.replace(`/mail/compose?draft=${encodeRef(next.iri)}`);
      toast("Draft saved");
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!canSend || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const next =
        saved && JSON.stringify(fields) === JSON.stringify(savedFields) ? saved : await persist();
      const sent = await client.sendDemo(next.iri, next.etag);
      invalidate();
      toast("Saved in Sent (demo, not delivered)", {
        duration: 8000,
        action: <Link href={`/mail/t/${encodeRef(sent.thread)}`}>View</Link>,
      });
      router.push("/mail/sent");
    } catch (failure) {
      setError(mailErrorMessage(failure));
      invalidate();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  /** Attaching saves a new message as a draft first: files live with a saved draft. */
  const attach = async (list: File[]) => {
    if (busy || sending.current || list.length === 0) return;
    setBusy(true);
    setError("");
    let next = saved;
    try {
      next ??= await persist();
      for (const file of list) {
        next = await client.attachToDraft(next, file);
        setSaved(next);
      }
      toast(list.length === 1 ? "File attached" : `${list.length} files attached`);
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      if (next) {
        const current = next;
        await client.draft(current.iri).then(
          (draft) => setFiles(draft.attachments),
          () => undefined,
        );
        invalidate();
        // A new draft gets its own URL, which reloads exactly what was saved.
        if (!saved) router.replace(`/mail/compose?draft=${encodeRef(current.iri)}`);
      }
      setBusy(false);
    }
  };
  const detach = async (file: DraftAttachment) => {
    if (busy || sending.current || !saved) return;
    setBusy(true);
    setError("");
    try {
      const { leftover, ...next } = await client.detachFromDraft(saved, file.url);
      setSaved(next);
      setFiles((current) => current.filter((item) => item.url !== file.url));
      if (leftover) toast("Removed from the draft. The stored copy couldn't be deleted.");
      invalidate();
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    if (busy || sending.current) return;
    if (!saved) {
      router.push("/mail/inbox");
      return;
    }
    if (!window.confirm("Discard this draft? It is deleted from your pod.")) return;
    setBusy(true);
    try {
      await client.discardDraft(saved);
      invalidate();
      toast("Draft discarded");
      router.push("/mail/drafts");
    } catch (failure) {
      setError(mailErrorMessage(failure));
      setBusy(false);
    }
  };
  if (status === "failed")
    return (
      <div className="mail-page mail-compose">
        <AppHeading className="mail-page-title">Couldn't open this message</AppHeading>
        <p className="mail-error" role="alert">
          {loadError}
        </p>
        <a className="mail-action-link" href="/mail/compose">
          Start a new message
        </a>
      </div>
    );
  if (status === "unanswerable")
    return (
      <div className="mail-page mail-compose">
        <AppHeading className="mail-page-title">This message isn't here any more</AppHeading>
        <p className="mail-muted">It may have been deleted, or the link is incomplete.</p>
        <a className="mail-action-link" href="/mail/compose">
          Start a new message
        </a>
      </div>
    );
  if (status === "missing")
    return (
      <div className="mail-page mail-compose">
        <AppHeading className="mail-page-title">This draft isn't here any more</AppHeading>
        <p className="mail-muted">It may have been discarded or sent from another device.</p>
        <a className="mail-action-link" href="/mail/compose">
          Start a new message
        </a>
      </div>
    );
  return (
    <div className="mail-page mail-compose">
      <AppHeading className="mail-page-title">
        {saved || editing
          ? "Edit draft"
          : answering && isReplyMode(mode)
            ? HEADINGS[mode]
            : "New message"}
      </AppHeading>
      {status === "loading" ? (
        <p className="mail-muted" role="status">
          Loading draft…
        </p>
      ) : (
        <form
          className="mail-form mail-compose-form"
          onSubmit={save}
          aria-busy={busy}
          onKeyDown={(event) => {
            if (canSend && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void send();
            }
          }}
        >
          <Label htmlFor={ids.to}>To</Label>
          <RecipientField
            id={ids.to}
            readOnly={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={described}
            value={fields.to}
            onValueChange={change("to")}
            people={people}
            placeholder="name@example.org, …"
          />
          <Label htmlFor={ids.cc}>Cc</Label>
          <RecipientField
            id={ids.cc}
            readOnly={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={described}
            value={fields.cc}
            onValueChange={change("cc")}
            people={people}
          />
          <Label htmlFor={ids.subject}>Subject</Label>
          <Input
            id={ids.subject}
            readOnly={busy}
            value={fields.subject}
            onChange={(event) => change("subject")(event.target.value)}
          />
          <Label htmlFor={ids.text}>Message</Label>
          <Textarea
            id={ids.text}
            readOnly={busy}
            rows={12}
            value={fields.text}
            onChange={(event) => change("text")(event.target.value)}
          />
          <section className="mail-compose-files" aria-label="Attachments">
            {carry && (
              <p className="mail-muted">
                {carry.count === 1
                  ? "The original message's file is attached when you save this draft."
                  : `The original message's ${carry.count} files are attached when you save this draft.`}
              </p>
            )}
            {files.length > 0 && (
              <ul>
                {files.map((file) => (
                  <li key={file.url}>
                    <span>
                      {file.name} <span className="mail-muted">· {formatBytes(file.size)}</span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-disabled={busy}
                      aria-label={`Remove ${file.name}`}
                      onClick={() => void detach(file)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <label htmlFor={ids.files} className="mail-visually-hidden">
              Files to attach
            </label>
            <input
              id={ids.files}
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])];
                event.target.value = "";
                void attach(chosen);
              }}
            />
            <Button
              type="button"
              variant="outline"
              aria-disabled={busy}
              onClick={() => picker.current?.click()}
            >
              <Paperclip size={16} aria-hidden="true" />
              Attach files
            </Button>
          </section>
          {error && (
            <p id={ids.error} ref={errorRef} className="mail-error" role="alert" tabIndex={-1}>
              {error}
            </p>
          )}
          <div className="mail-compose-actions">
            <Button type="submit" aria-disabled={busy}>
              Save draft
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!sendAvailable}
              aria-disabled={busy || !sendAvailable}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              aria-describedby={ids.note}
              onClick={() => void send()}
            >
              Send
            </Button>
            <Button type="button" variant="ghost" aria-disabled={busy} onClick={discard}>
              Discard
            </Button>
          </div>
          <p id={ids.note} className="mail-muted">
            {session.mode === "demo"
              ? "Demo pod: Send files the message in Sent. Nothing leaves your browser."
              : "Sending needs a connected mail account. Drafts are saved in your pod."}
          </p>
        </form>
      )}
    </div>
  );
}
