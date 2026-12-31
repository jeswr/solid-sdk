// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, formatBytes, Input, Label, Textarea } from "@jeswr/suite-ui";
import { Ellipsis, Paperclip, Send } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { decodeRef, encodeRef } from "@/lib/refs";
import { sessionToast } from "@/lib/session/session-toast";
import { AppHeading } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import {
  isForbidden,
  isReplyMode,
  mailErrorMessage,
  oneLine,
  type ReplyMode,
  replyPrefill,
} from "../lib/client";
import {
  type Draft,
  type DraftAttachment,
  type DraftCreation,
  isDraftAddress,
  MAX_DRAFT_ATTACHMENT_BYTES,
  MailError,
  type SavedDraft,
} from "../lib/model";
import { useMail } from "../state/mail-context";
import { usePeople } from "../state/people";
import { signed, useSignature, writingEnd } from "../state/signature";
import { ConfirmDelete } from "./filing";
import { Handoff } from "./handoff";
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
/** Only fold a reply's trailing attribution and quoted lines. An inline answer stays in sight. */
function replyQuote(text: string): string {
  const at = text.lastIndexOf("\n\n");
  if (at === -1) return "";
  const tail = text.slice(at + 2);
  return /^[^\n]+ wrote:\n> /.test(tail) && !/\n(?!> )/.test(tail) ? text.slice(at) : "";
}
interface Fields {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
}
const same = (a: Fields, b: Fields) =>
  a.to === b.to && a.cc === b.cc && a.bcc === b.bcc && a.subject === b.subject && a.text === b.text;
/** Everything written where addresses go. */
const recipientsOf = ({ to, cc, bcc }: Fields) => [to, cc, bcc].flatMap(parseRecipients);
/** How long typing has to stop before the draft is saved. */
export const AUTOSAVE_MS = 2000;

const HEADINGS: Record<ReplyMode, string> = {
  reply: "Reply",
  all: "Reply all",
  forward: "Forward",
};

interface Start {
  /** The draft to edit, as a link reference. */
  draft: string | null;
  reply: string | null;
  mode: string;
  to: string;
  subject: string;
}
const startOf = (params: URLSearchParams): Start => {
  const draft = params.get("draft");
  return {
    draft,
    reply: draft ? null : params.get("reply"),
    mode: params.get("mode") ?? "reply",
    to: oneLine(params.get("to") ?? ""),
    subject: oneLine(params.get("subject") ?? ""),
  };
};
/**
 * A new form for every other draft, reply or address, so a message never inherits an old one. The
 * first save of a new message gives it the draft's own URL; the form that saved it stays as it is,
 * because the person is still typing in it.
 */
export function ComposePage() {
  const start = startOf(useSearchParams());
  const wanted = JSON.stringify(start);
  const [form, setForm] = useState<{ id: number; wanted: string; start: Start; saved?: string }>({
    id: 0,
    wanted,
    start,
  });
  let shown = form;
  if (form.wanted !== wanted) {
    shown =
      start.draft && start.draft === form.saved
        ? { id: form.id, wanted, start: form.start }
        : { id: form.id + 1, wanted, start };
    setForm(shown);
  }
  const id = shown.id;
  const onCreated = useCallback(
    (draft: string) =>
      setForm((current) => (current.id === id ? { ...current, saved: draft } : current)),
    [id],
  );
  return <ComposeForm key={id} start={shown.start} onCreated={onCreated} />;
}
function ComposeForm({ start, onCreated }: { start: Start; onCreated: (draft: string) => void }) {
  const { client, account: current, accountReady, settledAccount, invalidate, session } = useMail();
  const live = () => session.active?.() !== false;
  const notify = sessionToast(session);
  const router = useRouter();
  const { mode } = start;
  const editing = draftRef(start.draft);
  const answering = isReplyMode(mode) ? draftRef(start.reply) : null;
  const [saved, setSaved] = useState<SavedDraft | null>(null);
  const [needsCopy, setNeedsCopy] = useState(false);
  const [redirected, setRedirected] = useState<string[]>();
  const [answeredDraft, setAnsweredDraft] = useState<string>();
  const [headerError, setHeaderError] = useState<string>();
  /** A reply is saved in the answered message's account; it joins that conversation. */
  const [target, setTarget] = useState<{ account: string; inReplyTo?: string } | null>(null);
  /** A forward not saved yet: the message whose files the first save copies onto the draft. */
  const [carry, setCarry] = useState<{ from: string; count: number }>();
  /** People are read only once someone types an address; it can be a large read. */
  const [wantPeople, setWantPeople] = useState(false);
  const { editor: signatureEditor } = useSignature(
    client,
    session,
    target?.account ?? current,
    !editing && (answering ? !!target : accountReady !== false),
  );
  const signature = accountReady === false && !target ? "" : signatureEditor.forComposer;
  const touched = useRef(false);
  const originalBody = useRef("");
  const [fields, setFields] = useState<Fields>({
    to: start.to,
    cc: "",
    bcc: "",
    subject: start.subject,
    text: editing || answering ? "" : signed(signature),
  });
  /** What the pod has, or for a message not saved yet, what the form opened with. */
  const [savedFields, setSavedFields] = useState<Fields>(fields);
  // Only the editor folds the quote. Every save and every way of sending uses the whole text.
  const [folded, setFolded] = useState("");
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "unanswerable" | "failed">(
    editing || answering
      ? "loading"
      : start.draft
        ? "missing"
        : start.reply
          ? "unanswerable"
          : "ready",
  );
  const account = target?.account ?? current;
  const people = usePeople(account, wantPeople);
  const [saving, setSaving] = useState<{ state: "saving" | "saved" | "failed"; note?: string }>();
  const [confirming, setConfirming] = useState(false);
  const [handing, setHanding] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [askedBcc, setAskedBcc] = useState(false);
  const sending = useRef(false);
  /** Sent or discarded: nothing in the form is worth saving any more. */
  const finished = useRef(false);
  const mounted = useRef(true);
  /** A link was followed and its page is still loading. */
  const leaving = useRef(false);
  /** An answer: once it is sent, the conversation shows it. */
  const answer = useRef(Boolean(answering) && mode !== "forward");
  /** Repeated first saves finish one draft instead of leaving a copy each. */
  /** The first save, until one succeeds: trying again finishes it in the same account. */
  const creation = useRef<{ account: string; draft: DraftCreation }>(undefined);
  /**
   * Saved without showing its URL: on the way to Sent, or while a link was loading. It gets its
   * URL after all when sending fails, or at the next save if the person is still here.
   */
  const unaddressed = useRef<SavedDraft | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** The newest values, for a save that starts after they were typed. */
  const latest = useRef({
    saved,
    fields,
    savedFields,
    carry,
    needsCopy,
    ready: status === "ready",
  });
  const home = useRef(target);
  home.current = target;
  latest.current = { saved, fields, savedFields, carry, needsCopy, ready: status === "ready" };
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  const ids = {
    to: useId(),
    cc: useId(),
    bcc: useId(),
    subject: useId(),
    text: useId(),
    quote: useId(),
    files: useId(),
    error: useId(),
  };
  /** Where the writing starts: in the message, or for a new one with whom it is for. */
  const box = useRef<HTMLTextAreaElement>(null);
  const quote = folded || (answer.current ? replyQuote(fields.text) : "");
  const toggleQuote = () => {
    const writing = fields.text.slice(0, -quote.length);
    const caret = box.current?.selectionStart ?? 0;
    // Changing the text moves the cursor to its end. Put it back where the person was writing,
    // or above the signature when it was in the quote that goes away.
    flushSync(() => setFolded(folded ? "" : quote));
    const at = caret <= writing.length ? caret : writingEnd(writing);
    box.current?.focus();
    box.current?.setSelectionRange(at, at);
  };
  const ready = status === "ready";
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the form opens
  useEffect(() => {
    if (!ready) return;
    if (!editing && !answering && !fields.to) {
      document.getElementById(ids.to)?.focus();
      return;
    }
    const field = box.current;
    if (!field) return;
    // Above what is quoted, or after what was written so far.
    const quoted = /^(?:>|-{5,})/m.test(field.value);
    const at = quoted || !editing ? 0 : writingEnd(field.value);
    field.focus();
    field.setSelectionRange(at, at);
    if (at === 0) field.scrollTop = 0;
  }, [ready]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let height = viewport.height;
    // A phone's keyboard takes half the page: what is left of it goes to the message, not to the
    // addresses above it. Someone further down in the text is followed by the browser.
    const resized = () => {
      const opened = viewport.height < height - 150;
      height = viewport.height;
      const field = box.current;
      if (!opened || !field || document.activeElement !== field) return;
      if (!field.value.slice(0, field.selectionStart).includes("\n"))
        field.scrollIntoView({ block: "start" });
    };
    viewport.addEventListener("resize", resized);
    return () => viewport.removeEventListener("resize", resized);
  }, []);
  const described = error ? ids.error : undefined;
  useEffect(() => {
    // A renewed connection replaces the client in an open form. Reply details
    // seed it only once, before the person can type or change recipients.
    if (status !== "loading" || !answering || !isReplyMode(mode)) return;
    let live = true;
    void replyPrefill(client, answering, mode).then(
      (prefill) => {
        if (!live) return;
        if (prefill.replyError) {
          setLoadError(prefill.replyError);
          setStatus("failed");
          return;
        }
        setRedirected(prefill.replyTo);
        setTarget({
          account: prefill.account,
          ...(prefill.inReplyTo ? { inReplyTo: prefill.inReplyTo } : {}),
        });
        if (prefill.carries) setCarry({ from: answering, count: prefill.carries });
        // A text field drops carriage returns, so the quote has to match without them.
        const text = prefill.text.replace(/\r\n/g, "\n");
        originalBody.current = text;
        setFolded(prefill.inReplyTo ? text : "");
        const next = {
          to: prefill.to.join(", "),
          cc: prefill.cc.join(", "),
          bcc: "",
          subject: prefill.subject,
          text,
        };
        setFields(next);
        setSavedFields(next);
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
  }, [client, answering, mode, status]);
  useEffect(() => {
    if (ready || !editing) return;
    let live = true;
    void client.draft(editing).then(
      (draft) => {
        if (!live) return;
        setTarget({ account: client.accountOf(draft.iri) });
        setSaved({ iri: draft.iri, etag: draft.etag });
        setFiles(draft.attachments);
        answer.current = draft.inReplyTo !== undefined;
        setAnsweredDraft(draft.inReplyTo);
        setFolded(answer.current ? replyQuote(draft.text) : "");
        const next = {
          to: draft.to.join(", "),
          cc: draft.cc.join(", "),
          bcc: (draft.bcc ?? []).join(", "),
          subject: draft.subject,
          text: draft.text,
        };
        setFields(next);
        setSavedFields(next);
        setStatus("ready");
      },
      (failure: unknown) => {
        if (!live) return;
        if (failure instanceof MailError && failure.code === "not-found") setStatus("missing");
        else {
          setLoadError(mailErrorMessage(failure));
          setStatus("failed");
        }
      },
    );
    return () => {
      live = false;
    };
  }, [client, editing, ready]);
  // The original may have gone since this reply was saved. Its header is a notice
  // only. Opening the draft never waits for it or replaces the saved recipients.
  useEffect(() => {
    if (!answeredDraft || headerError) return;
    let live = true;
    void replyPrefill(client, answeredDraft, "reply").then(
      (original) => {
        if (!live) return;
        setHeaderError(original.replyError);
        setRedirected(original.replyTo);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [answeredDraft, client, headerError]);
  // A late signature is part of the initial form, never a new edit. A reply must first know
  // which account it is in. Keep the exact quote even when the person has unfolded it.
  useLayoutEffect(() => {
    if (!ready || editing || touched.current || saved || busy || creation.current) return;
    const text = signed(signature, originalBody.current);
    const insert = (old: Fields) => (old.text === text ? old : { ...old, text });
    setFields(insert);
    setSavedFields(insert);
  }, [ready, editing, saved, busy, signature]);
  useLayoutEffect(() => {
    if (ready && fields.text && !editing && !touched.current && !saved)
      box.current?.setSelectionRange(0, 0);
  }, [ready, editing, saved, fields.text]);
  const change = (key: keyof Fields) => (value: string) => {
    touched.current = true;
    if (key === "to" || key === "cc" || key === "bcc") setWantPeople(true);
    setFields((current) => ({ ...current, [key]: value }));
  };
  const sendAvailable = status === "ready" && !needsCopy && recipientsOf(fields).length > 0;
  const canSend = sendAvailable && !busy;
  /** Shows the draft's own URL, so that a reload opens it instead of a second new message. */
  const adopt = (draft: SavedDraft) => {
    // Replacing the URL now would cancel the page that is loading.
    if (leaving.current) {
      leaving.current = false;
      unaddressed.current = draft;
      return;
    }
    unaddressed.current = null;
    const ref = encodeRef(draft.iri);
    onCreated(ref);
    // A save that finishes after the person has gone elsewhere must not bring them back.
    if (mounted.current) router.replace(`/mail/compose?draft=${ref}`, { scroll: false });
  };
  /** Stores the form as it is now. An autosave leaves out addresses still being typed. */
  const persist = async (partial = false, copy = false) => {
    const { saved, fields, savedFields, carry } = latest.current;
    // Queued actions may have started before the conflict was known.
    if (latest.current.needsCopy && !copy) throw new MailError("conflict", 412);
    const list = (value: string) =>
      parseRecipients(value).filter((address) => !partial || isDraftAddress(address));
    // Someone can start typing before the pod's accounts are read. The draft then stays in the
    // account of its first save, whichever is chosen later.
    const target = home.current ?? {
      account: creation.current?.account ?? (await settledAccount()),
    };
    const input = {
      to: list(fields.to),
      cc: list(fields.cc),
      bcc: list(fields.bcc),
      subject: fields.subject,
      text: fields.text,
      ...(!saved && target.inReplyTo ? { inReplyTo: target.inReplyTo } : {}),
    };
    creation.current ??= { account: target.account, draft: { id: crypto.randomUUID() } };
    let next: SavedDraft;
    try {
      next = saved
        ? await client.saveDraft(target.account, input, saved)
        : await client.saveDraft(target.account, input, undefined, creation.current.draft);
    } catch (failure) {
      if (
        saved &&
        failure instanceof MailError &&
        ["conflict", "not-found", "no-validator"].includes(failure.code)
      ) {
        // Retrying this version cannot work. A copy gets its own URL and
        // never takes files or addresses from the remote draft.
        latest.current = { ...latest.current, saved: null, needsCopy: true };
        creation.current = undefined;
        unaddressed.current = null;
        setSaved(null);
        setNeedsCopy(true);
      }
      throw failure;
    }
    home.current = target;
    setTarget(target);
    // The next save in the queue can start before React has drawn this one.
    latest.current = { ...latest.current, saved: next, savedFields: fields, needsCopy: false };
    setNeedsCopy(false);
    if (copy) setFiles([]);
    setSaved(next);
    setSavedFields(fields);
    if (!saved && !carry) {
      // Sending in the demo goes straight on to Sent.
      if (sending.current && session.mode === "demo") unaddressed.current = next;
      else adopt(next);
    }
    if (saved && unaddressed.current && !sending.current) adopt(next);
    if (!saved && carry) {
      // The draft exists now; a file that can't be copied is reported, not fatal.
      latest.current.carry = undefined;
      setCarry(undefined);
      let conflict: unknown;
      const result = await client.carryAttachments(next, carry.from).catch((failure: unknown) => {
        if (failure instanceof MailError && failure.code === "conflict") conflict = failure;
        return undefined;
      });
      if (result?.conflict) conflict = new MailError("conflict", 412);
      const skipped = result ? result.skipped : carry.count;
      let current = result?.draft ?? next;
      if (result) {
        latest.current.saved = current;
        setSaved(current);
      }
      if (result || conflict) {
        const stored = await client.draft(next.iri).catch(() => undefined);
        if (
          conflict &&
          (!stored || !same(fields, savedFields) || !same(latest.current.fields, fields))
        ) {
          // The person may have been typing throughout the copy. Keep every field
          // and detach this form from the changed draft, including its recipients
          // and files. Only an explicit save can create a separate draft.
          latest.current = { ...latest.current, saved: null, carry, needsCopy: true };
          creation.current = undefined;
          setSaved(null);
          setNeedsCopy(true);
          setCarry(carry);
          setFiles([]);
        } else if (stored && conflict) {
          setFiles(stored.attachments);
          // The draft changed elsewhere while its files were copied. The form shows the stored
          // version and later saves start from it, so the next save never overwrites the other
          // edit unseen.
          current = { iri: stored.iri, etag: stored.etag };
          const shown = {
            to: stored.to.join(", "),
            cc: stored.cc.join(", "),
            bcc: (stored.bcc ?? []).join(", "),
            subject: stored.subject,
            text: stored.text,
          };
          latest.current = { ...latest.current, saved: current, fields: shown, savedFields: shown };
          setSaved(current);
          setFields(shown);
          setSavedFields(shown);
        } else if (stored) setFiles(stored.attachments);
      }
      if (!latest.current.needsCopy) adopt(next);
      if (conflict && !latest.current.needsCopy)
        notify(
          "This draft changed elsewhere while its files were copied. It now shows the stored version.",
        );
      if (skipped)
        notify(
          skipped === 1
            ? "1 file from the original message couldn't be attached."
            : `${skipped} files from the original message couldn't be attached.`,
        );
      invalidate();
      // Said plainly instead of going on to send a version this form does not show.
      if (conflict) throw conflict;
      return current;
    }
    // Reading every folder again is only worth it when the lists could show something new.
    if (!saved || !partial || !mounted.current) invalidate();
    return next;
  };
  /** One write at a time: each one starts from the version the last one left. */
  const enqueue = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(work);
    queue.current = run.catch(() => undefined);
    return run;
  };
  const autosave = () =>
    enqueue(async () => {
      const { fields, savedFields, saved } = latest.current;
      if (finished.current || latest.current.needsCopy || same(fields, savedFields)) return;
      if (!saved && !Object.values(fields).some((value) => value.trim())) return;
      setSaving({ state: "saving" });
      try {
        await persist(true);
        const typing = recipientsOf(fields).find((address) => !isDraftAddress(address));
        setSaving({
          state: "saved",
          ...(typing ? { note: `“${typing}” isn't an email address yet, so it isn't saved.` } : {}),
        });
      } catch (failure) {
        const note = mailErrorMessage(failure);
        setSaving({ state: "failed", note });
        // The form that shows this is gone once the person has left it.
        if (!mounted.current) notify.error(`Your last changes to a draft weren't saved. ${note}`);
      }
    });
  const saveNow = useRef(autosave);
  saveNow.current = autosave;
  const dirty = status === "ready" && (needsCopy || !same(fields, savedFields));
  // biome-ignore lint/correctness/useExhaustiveDependencies: every edit starts the wait again
  useEffect(() => {
    if (!dirty || busy || needsCopy) return;
    const timer = setTimeout(() => void saveNow.current(), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [dirty, busy, fields, needsCopy]);
  useEffect(() => {
    mounted.current = true;
    // An autosave leaves out what isn't an address yet, so that is still only in the form.
    const unsaved = () => {
      const { ready, fields, savedFields } = latest.current;
      return (
        ready &&
        !finished.current &&
        (latest.current.needsCopy ||
          !same(fields, savedFields) ||
          recipientsOf(fields).some((address) => !isDraftAddress(address)))
      );
    };
    const release = warnBeforeLeaving(unsaved, {
      // Moving on inside the suite keeps the draft and goes.
      save: async () => {
        // The address is no longer this form's: saving must not write the draft's into it.
        leaving.current = true;
        await saveNow.current();
        const kept = !unsaved();
        if (!kept) leaving.current = false;
        return kept;
      },
    });
    // A followed link has had its default action replaced by the time the click gets here.
    const follow = (event: MouseEvent) => {
      if (event.defaultPrevented && (event.target as Element | null)?.closest?.("a[href]"))
        leaving.current = true;
    };
    window.addEventListener("click", follow);
    return () => {
      mounted.current = false;
      window.removeEventListener("click", follow);
      release();
      // Going to another page keeps what was typed in the last moments.
      if (unsaved()) void saveNow.current();
    };
  }, []);
  /** After a refused save, marks only the address fields that hold something that isn't one. */
  const wrong = (value: string) =>
    (error && parseRecipients(value).some((address) => !isDraftAddress(address))) || undefined;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || sending.current) return;
    setBusy(true);
    setError("");
    try {
      await enqueue(() => persist(false, needsCopy));
      setSaving({ state: "saved" });
      notify("Draft saved");
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  /** The stored draft with everything in the form, for sending. */
  const upToDate = () =>
    enqueue(async () => {
      const { saved, fields, savedFields } = latest.current;
      const whole = recipientsOf(fields).every(isDraftAddress);
      return saved && whole && same(fields, savedFields) ? saved : persist();
    });
  const send = async () => {
    if (!canSend || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await upToDate();
      if (session.mode !== "demo") {
        // A previous refresh of the file list may have failed. Use one checked version for
        // the addresses, text and files, including when an empty draft has gained a file.
        const draft = await client.draft(next.iri, next.etag);
        if (!live()) return;
        setFiles(draft.attachments);
        setHanding(draft);
        return;
      }
      const sent = await client.sendDemo(next.iri, next.etag);
      finished.current = true;
      invalidate();
      if (!mounted.current || leaving.current || !live()) return;
      const conversation = `/mail/t/${encodeRef(sent.thread)}`;
      notify("Saved in Sent (demo, not delivered)", {
        duration: 8000,
        ...(answer.current ? {} : { action: <Link href={conversation}>View</Link> }),
      });
      router.push(answer.current ? conversation : "/mail/sent");
    } catch (failure) {
      setError(mailErrorMessage(failure));
      if (unaddressed.current) adopt(unaddressed.current);
      invalidate();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  /** The person's email app has sent it: the draft becomes the copy in Sent. */
  const markSent = async () => {
    if (!handing) return;
    setHanding(undefined);
    setBusy(true);
    try {
      const sent = await client.fileInSent(handing.iri, handing.etag);
      finished.current = true;
      if (!mounted.current || leaving.current || !live()) return;
      notify("Moved to Sent");
      router.push(answer.current ? `/mail/t/${encodeRef(sent.thread)}` : "/mail/sent");
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      invalidate();
      setBusy(false);
    }
  };
  /** Attaching saves a new message as a draft first: files live with a saved draft. */
  const attach = async (list: File[]) => {
    if (needsCopy || !list.length) return;
    if (busy || sending.current) {
      notify("Wait until the last change is saved, then try again.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      // All in one turn of the queue: a save in between would change the version being attached to.
      await enqueue(async () => {
        let current = latest.current.saved ?? (await persist(true));
        try {
          for (const file of list) {
            current = await client.attachToDraft(current, file);
            latest.current.saved = current;
            setSaved(current);
          }
        } finally {
          try {
            setFiles((await client.draft(current.iri, current.etag)).attachments);
          } catch (failure) {
            setError(`Couldn't check the attached files. ${mailErrorMessage(failure)}`);
          }
          invalidate();
        }
      });
      notify(list.length === 1 ? "File attached" : `${list.length} files attached`);
    } catch (failure) {
      setError(mailErrorMessage(failure));
      if (!mounted.current)
        notify.error(`Not every file was attached to your draft. ${mailErrorMessage(failure)}`);
    } finally {
      setBusy(false);
    }
  };
  const handoffChanged = useCallback((failure: MailError) => {
    setHanding(undefined);
    setError(mailErrorMessage(failure));
  }, []);
  /** Files dropped on the page or pasted into it. */
  const [dropping, setDropping] = useState(false);
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const drop = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    setDropping(false);
    const items = [...event.dataTransfer.items].filter((item) => item.kind === "file");
    const folders = items.filter((item) => item.webkitGetAsEntry?.()?.isDirectory);
    const chosen = items
      .filter((item) => !folders.includes(item))
      .flatMap((item) => item.getAsFile() ?? []);
    if (folders.length) notify("A folder can't be attached. Attach the files in it.");
    void attach(chosen);
  };
  const paste = (event: ClipboardEvent) => {
    const chosen = [...event.clipboardData.files];
    // Copied from a document, text comes with a picture of itself.
    if (!chosen.length || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    void attach(chosen);
  };
  const detach = async (file: DraftAttachment) => {
    if (busy || sending.current || !saved) return;
    setBusy(true);
    setError("");
    try {
      const { leftover, cause, ...next } = await enqueue(() =>
        client.detachFromDraft(latest.current.saved as SavedDraft, file.url),
      );
      latest.current.saved = next;
      setSaved(next);
      setFiles((current) => current.filter((item) => item.url !== file.url));
      if (leftover)
        notify(
          isForbidden(cause)
            ? "Removed from the draft. You don't have access to delete the stored copy."
            : "Removed from the draft. The stored copy couldn't be deleted.",
        );
      invalidate();
    } catch (failure) {
      setError(mailErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const askDiscard = () => {
    if (busy || sending.current) return;
    if (saved || dirty || creation.current) setConfirming(true);
    else router.push("/mail/inbox");
  };
  const discard = async () => {
    setBusy(true);
    finished.current = true;
    try {
      // A save under way may be creating the draft that is being discarded.
      const result = await enqueue(async () => {
        if (latest.current.saved) return client.discardDraft(latest.current.saved);
        if (creation.current)
          return client.discardCreation(creation.current.account, creation.current.draft);
      });
      invalidate();
      if (!mounted.current || leaving.current || !live()) return;
      if (result === "leftovers")
        notify.error(
          "Draft discarded. Some files or conversation details may still be in your storage.",
        );
      else notify("Draft discarded");
      router.push(latest.current.saved ? "/mail/drafts" : "/mail/inbox");
    } catch (failure) {
      finished.current = false;
      setError(mailErrorMessage(failure));
      setBusy(false);
    }
  };
  if (status === "failed")
    return (
      <div className="mail-page mail-compose">
        <AppHeading className="mail-page-title">
          {editing ? "Couldn't open this draft" : "Couldn't open this message"}
        </AppHeading>
        <p className="mail-error" role="alert">
          {loadError}
        </p>
        {answering && <Button onClick={() => setStatus("loading")}>Retry</Button>}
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
          data-dropping={dropping || undefined}
          onDragOver={(event) => {
            if (!carriesFiles(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDropping(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setDropping(false);
          }}
          onDrop={drop}
          onPaste={paste}
          onKeyDown={(event) => {
            if (canSend && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void send();
            }
          }}
        >
          {headerError && (
            <div className="mail-reply-destination" role="alert">
              {headerError}{" "}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setHeaderError(undefined)}
              >
                Retry
              </Button>
            </div>
          )}
          {redirected && (
            <p className="mail-reply-destination">
              Reply to: <bdi dir="ltr">{redirected.join(", ")}</bdi>. The sender asked for replies
              at a different address.
            </p>
          )}
          <Label htmlFor={ids.to}>To</Label>
          <RecipientField
            id={ids.to}
            readOnly={busy}
            aria-invalid={wrong(fields.to)}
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
            aria-invalid={wrong(fields.cc)}
            aria-describedby={described}
            value={fields.cc}
            onValueChange={change("cc")}
            people={people}
          />
          {askedBcc || fields.bcc ? (
            <>
              <Label htmlFor={ids.bcc}>Bcc</Label>
              <RecipientField
                id={ids.bcc}
                autoFocus={askedBcc}
                readOnly={busy}
                aria-invalid={wrong(fields.bcc)}
                aria-describedby={described}
                value={fields.bcc}
                onValueChange={(value) => {
                  // It stays when it is emptied.
                  setAskedBcc(true);
                  change("bcc")(value);
                }}
                people={people}
                placeholder="The others don't see these"
              />
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => setAskedBcc(true)}>
              Add Bcc
            </Button>
          )}
          <Label htmlFor={ids.subject}>Subject</Label>
          <Input
            dir="auto"
            id={ids.subject}
            readOnly={busy}
            value={fields.subject}
            onChange={(event) => change("subject")(event.target.value)}
          />
          <Label htmlFor={ids.text}>Message</Label>
          <Textarea
            dir="auto"
            ref={box}
            id={ids.text}
            readOnly={busy}
            rows={12}
            aria-describedby={folded ? ids.quote : undefined}
            value={folded ? fields.text.slice(0, -folded.length) : fields.text}
            onChange={(event) => change("text")(event.target.value + folded)}
          />
          {quote && (
            <div className="mail-compose-quote">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={!folded}
                aria-controls={ids.text}
                onClick={toggleQuote}
              >
                <Ellipsis size={16} aria-hidden="true" />
                {folded ? "Show quoted text" : "Hide quoted text"}
              </Button>
              {folded && (
                <span className="mail-muted" id={ids.quote}>
                  Quoted text will be sent with your reply.
                </span>
              )}
            </div>
          )}
          <section className="mail-compose-files" aria-label="Attachments">
            {dropping && <p className="mail-drop-note">Drop files to attach them</p>}
            {carry && (
              <p className="mail-muted">
                {carry.count === 1
                  ? "The original message's file is attached when you save this draft."
                  : `The original message's ${carry.count} files are attached when you save this draft.`}
              </p>
            )}
            {files.length > 0 && !needsCopy && (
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
              aria-disabled={busy || needsCopy}
              disabled={needsCopy}
              onClick={() => chooseFiles(picker.current, { maxBytes: MAX_DRAFT_ATTACHMENT_BYTES })}
            >
              <Paperclip size={16} aria-hidden="true" />
              Attach files
            </Button>
          </section>
          {needsCopy && (
            <p className="mail-error" role="status">
              {carry
                ? "This draft changed while the files were being copied. Your words are still here. Save as a new draft to keep both versions and try copying the original files again."
                : "Your words and addresses are still here. Save them as a new draft to keep your changes."}
              {files.length > 0 && " Attach files again after saving the new draft."}
            </p>
          )}
          {error && (
            <p id={ids.error} ref={errorRef} className="mail-error" role="alert" tabIndex={-1}>
              {error}
            </p>
          )}
          <div className="mail-compose-actions" data-form-actions>
            <Button
              type="button"
              disabled={!sendAvailable}
              aria-disabled={busy || !sendAvailable}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onClick={() => void send()}
            >
              <Send size={16} className="suite-rtl-mirror" aria-hidden="true" />
              Send
            </Button>
            <Button type="submit" variant="ghost" aria-disabled={busy}>
              {needsCopy ? "Save as a new draft" : "Save draft"}
            </Button>
            <Button type="button" variant="ghost" aria-disabled={busy} onClick={askDiscard}>
              Discard
            </Button>
            <span className="mail-muted mail-compose-status" role="status">
              {saving?.state === "saving"
                ? "Saving…"
                : saving?.state === "failed"
                  ? `Not saved. ${saving.note}`
                  : saving && !dirty
                    ? `Saved. ${saving.note ?? ""}`.trim()
                    : ""}
            </span>
          </div>
        </form>
      )}
      {confirming && (
        <ConfirmDelete
          title={needsCopy ? "Discard your changes?" : "Discard this draft?"}
          body={
            needsCopy
              ? "The other version will stay on your pod."
              : "It is deleted from your pod. This can't be undone."
          }
          action="Discard"
          onConfirm={() => void discard()}
          onClose={() => setConfirming(false)}
        />
      )}
      {handing && (
        <Handoff
          message={handing}
          onChanged={handoffChanged}
          onSent={() => void markSent()}
          onClose={() => setHanding(undefined)}
        />
      )}
    </div>
  );
}
