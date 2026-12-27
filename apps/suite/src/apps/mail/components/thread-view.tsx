// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  Badge,
  Button,
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, MailOpen, Star, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { changeQuery } from "@/lib/change-query";
import { formatDateTime } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import { AppHeading } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type AttachmentView, type MessageView, mailErrorMessage, placesOf } from "../lib/client";
import { PLACES, type Place } from "../lib/model";
import { useFolders, useMail, useMailActions, useThread } from "../state/mail-context";
import { MailAsync } from "./async";
import { MailAttachment } from "./attachment";
import { ConfirmDeleteForever, FilingButtons } from "./filing";
import { comingNext, neighbour, nowReading, setComing, without } from "./list-place";
import { MailText } from "./mail-text";
import { MessageHtml } from "./message-html";
import { ReplyActions, replyHref } from "./reply-actions";
import { ThreadShortcuts } from "./thread-shortcuts";

const Invitation = lazy(() =>
  import("./invitation").then((module) => ({ default: module.Invitation })),
);
const isInvitation = ({ contentType, name, size }: AttachmentView) =>
  size <= 1024 * 1024 && (/^text\/calendar\b/i.test(contentType) || /\.ics$/i.test(name));

/**
 * The raw .eml lives in the (access-controlled, cross-origin) pod, where a plain link would
 * carry no credentials and `download` is ignored. Fetch it through the pod-scoped transport
 * (which refuses URLs outside the storage) and save it from a blob URL.
 */
function OriginalDownload({ url }: { url: string }) {
  const { client } = useMail();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="mail-action-link"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void client
          .binaryFetch(url)
          .then(async (response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // A fixed message type: the browser never renders sender-controlled content.
            const href = URL.createObjectURL(
              new Blob([await response.arrayBuffer()], { type: "message/rfc822" }),
            );
            const link = document.createElement("a");
            link.href = href;
            link.download = decodeURIComponent(
              new URL(url).pathname.split("/").pop() || "message.eml",
            );
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(href), 1000);
          })
          .catch((error: unknown) => toast.error(mailErrorMessage(error)))
          .finally(() => setBusy(false));
      }}
    >
      Download the original message
    </button>
  );
}

/** `Name <address>` as its two parts; a bare address has only the second. */
function person(value: string): { name: string; address?: string } {
  const match = /^(.*?)\s*<([^<>]+)>$/.exec(value);
  if (!match) return { name: value };
  return { name: match[1] || (match[2] as string), address: match[2] as string };
}
/** Everyone with their address, but for the reader. */
const recipients = (people: readonly string[]) =>
  people.map((value) => (person(value).name === "me" ? "me" : value)).join(", ");
/** Who it went to, with those the others don't know of named as such. */
function addressees({ to, cc, bcc = [] }: MessageView): string {
  const open = recipients([...to, ...cc]);
  const hidden = recipients(bcc);
  if (!hidden) return `to ${open || "undisclosed recipients"}`;
  return open ? `to ${open}, bcc ${hidden}` : `bcc ${hidden}`;
}

function MessageCard({
  message,
  thread,
  last,
  expandAll,
}: {
  message: MessageView;
  thread: string;
  last: boolean;
  expandAll: boolean | undefined;
}) {
  const { session } = useMail();
  const [open, setOpen] = useState(last || !message.read);
  /** For this visit only: whether images from the web are shown is not kept anywhere. */
  const [showImages, setShowImages] = useState(false);
  useEffect(() => {
    if (expandAll !== undefined) setOpen(expandAll);
  }, [expandAll]);
  const visible = open;
  const said = message.quoted.segments
    .filter((s) => s.kind === "body" || s.kind === "signature")
    .map((s) => s.text)
    .join("");
  const sender = person(message.from);
  const mine = message.fromMe;
  const initials = sender.name
    .split(/[\s@.]+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  return (
    <article className="mail-message">
      <button
        type="button"
        className="mail-message-header"
        aria-expanded={visible}
        onClick={() => setOpen(!visible)}
      >
        <span className="mail-avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="mail-message-person">
          <span className="mail-message-line">
            <strong dir="auto">{sender.name}</strong>
            {visible && !mine && sender.address && (
              <span className="mail-sender-address mail-muted">{`<${sender.address}>`}</span>
            )}
          </span>
          <span className="mail-message-line mail-message-to mail-muted">
            {visible ? (
              addressees(message)
            ) : (
              <span dir="auto">
                {(said.trim() || message.text).replace(/\s+/g, " ").trim().slice(0, 140)}
              </span>
            )}
          </span>
        </span>
        {message.undated ? (
          <span className="mail-muted">No date</span>
        ) : (
          <time
            className="mail-muted"
            dateTime={message.date.toISOString()}
            title={formatDateTime(message.date)}
          >
            {formatDateTime(message.date)}
          </time>
        )}
      </button>
      {visible && (
        <div className="mail-message-content">
          {message.html !== undefined ? (
            <MessageHtml
              html={message.html}
              title={`Message from ${message.from}`}
              original={message.originalUrl}
              webImages={message.webImages}
              showImages={showImages}
              onShowImages={() => setShowImages(true)}
            />
          ) : (
            <>
              <div className="mail-message-text" dir="auto">
                <MailText text={said.trimEnd()} />
              </div>
              {message.quoted.hasQuotedHistory && (
                // A message that is nothing but history, such as a bare forward, shows it.
                <details className="mail-quotes" open={!said.trim()}>
                  <summary>Show quoted text</summary>
                  <blockquote dir="auto">
                    <MailText
                      text={message.quoted.segments
                        .filter((s) => !["body", "signature"].includes(s.kind))
                        .map((s) => s.text)
                        .join("")}
                    />
                  </blockquote>
                </details>
              )}
            </>
          )}
          {session.mode === "demo" && message.demoSent && (
            <p className="mail-muted">Sent from the demo pod. Not delivered.</p>
          )}
          {message.draft && (
            <p className="mail-draft-note">
              <span className="mail-muted">Draft, not sent.</span>{" "}
              <Link
                className="mail-action-link"
                href={`/mail/compose?draft=${encodeRef(message.iri)}`}
              >
                Edit draft
              </Link>
            </p>
          )}
          {message.truncated && (
            <p className="mail-muted">
              This message is shown as a plain-text preview.{" "}
              {message.originalUrl && <OriginalDownload url={message.originalUrl} />}
            </p>
          )}
          {message.attachments.filter(isInvitation).map((attachment) => (
            <Suspense key={attachment.url}>
              <Invitation attachment={attachment} />
            </Suspense>
          ))}
          {message.attachments.length > 0 && (
            <section className="mail-attachments" aria-label="Attachments">
              {message.attachments.map((a) => (
                <MailAttachment attachment={a} key={a.url} />
              ))}
            </section>
          )}
          {!message.draft && (
            <ReplyActions
              iri={message.iri}
              others={replyTargets(message)}
              sender={mine ? undefined : sender}
              subject={message.subject}
              message={{
                owner: session.webId,
                body: () =>
                  message.quoted.segments
                    .filter((s) => s.kind === "body")
                    .map((s) => s.text)
                    .join("")
                    .trim(),
              }}
              thread={thread}
              details={
                <dl className="mail-details">
                  <dt>From</dt>
                  <dd>{message.from}</dd>
                  <dt>To</dt>
                  <dd>{message.to.join(", ") || "Undisclosed recipients"}</dd>
                  {message.cc.length > 0 && (
                    <>
                      <dt>Cc</dt>
                      <dd>{message.cc.join(", ")}</dd>
                    </>
                  )}
                  {message.bcc && (
                    <>
                      <dt>Bcc</dt>
                      <dd>{message.bcc.join(", ")}</dd>
                    </>
                  )}
                  <dt>Date</dt>
                  <dd>{message.undated ? "No date" : formatDateTime(message.date)}</dd>
                </dl>
              }
            />
          )}
        </div>
      )}
    </article>
  );
}
/** Everyone but the reader, which decides whether Reply all differs from Reply. */
const replyTargets = (message: MessageView) =>
  (message.fromMe ? 0 : 1) +
  [...message.to, ...message.cc].filter((value) => person(value).name !== "me").length;
/**
 * The place whose actions a conversation offers: the open folder, when it has mail there. Otherwise
 * Spam or Trash only when all of it is there, so newer mail keeps the usual actions.
 */
function placeOf(messages: readonly MessageView[], folder?: string): Place | "" {
  const each = messages.map((message) => placesOf(message.labels));
  const places = new Set(each.flat());
  const open = PLACES.find((place) => place === folder);
  if (open && places.has(open)) return open;
  const usual = (["inbox", "archive"] as const).find((place) => places.has(place));
  if (usual) return usual;
  const allAway = each.every((kept) => kept.some((place) => place === "spam" || place === "trash"));
  return (allAway && (["spam", "trash"] as const).find((place) => places.has(place))) || "";
}
/** Its button goes with the label: the focus moves to another label's, or on to "Add label". */
function focusBeside(button: HTMLElement): void {
  const chips = button.closest(".mail-chips");
  const others = [...(chips?.querySelectorAll<HTMLElement>("button") ?? [])];
  const at = others.indexOf(button);
  const heading = button.closest(".mail-thread")?.querySelector<HTMLElement>("h1, h2");
  (others[at + 1] ?? others[at - 1] ?? heading)?.focus();
}
/** Shown on a label that only an unsent draft carries: it cannot be changed from the thread. */
const DRAFT_LABEL_NOTE = "Applies when the draft is sent";
export function ThreadView({
  iri,
  back = "/mail/inbox",
  folder,
  headingLevel = 1,
}: {
  iri: string;
  back?: string;
  /** The key of the folder it was opened from, when known. */
  folder?: string | undefined;
  headingLevel?: 1 | 2;
}) {
  const state = useThread(iri);
  const folders = useFolders();
  const { client, invalidate, offlineCopy } = useMail();
  const online = useConnectionState() === "online" && !offlineCopy;
  const actions = useMailActions();
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const pathname = usePathname();
  const params = useSearchParams();
  /** Read beside its list, rather than on a page of its own. */
  const beside = params.has("t");
  const section = useRef<HTMLElement>(null);
  const opened = useRef<string | undefined>(undefined);
  const markedRead = useRef<string | undefined>(undefined);
  const [expandAll, setExpandAll] = useState<boolean | undefined>(undefined);
  const unread = state.data?.messages.filter((m) => !m.read).map((m) => m.iri);
  const markRead = actions.markRead;
  useEffect(() => {
    setComing(undefined);
    nowReading(iri);
  }, [iri]);
  // Drafts is a list of messages to go on writing. One with several drafts shows them first.
  const drafts = folder === "drafts" ? (state.data?.messages.filter((m) => m.draft) ?? []) : [];
  const editing = drafts.length === 1 ? drafts[0]?.iri : undefined;
  useEffect(() => {
    if (editing) router.replace(`/mail/compose?draft=${encodeRef(editing)}`);
  }, [editing, router]);
  useEffect(() => {
    // Offline nothing can be saved, so it waits for the connection.
    if (!state.data || editing || !online || markedRead.current === iri) return;
    markedRead.current = iri;
    if (unread?.length) void markRead(unread, true, iri);
  }, [iri, state.data, unread, markRead, editing, online]);
  useEffect(() => {
    if (!state.data || editing || opened.current === iri) return;
    opened.current = iri;
    // A long conversation opens where the reading goes on: the first unread message, or the last.
    const view = section.current;
    view?.closest(".mail-reading-panel")?.scrollTo?.({ top: 0 });
    const firstUnread = state.data.messages.findIndex((m) => !m.read);
    const card = [...(view?.querySelectorAll(".mail-message") ?? [])].at(firstUnread);
    if (card && card.getBoundingClientRect().top > window.innerHeight / 2)
      card.scrollIntoView({ block: "start" });
  }, [iri, state.data, editing]);
  const show = (next: string) => {
    setComing(next);
    const query = new URLSearchParams(params);
    if (beside) query.set("t", encodeRef(next));
    // Going back leads to the list, not through everything read on the way.
    const href = beside
      ? `${pathname}?${query}`
      : `/mail/t/${encodeRef(next)}?back=${encodeURIComponent(back)}`;
    if (!beside || !changeQuery(href, "replace")) router.replace(href, { scroll: !beside });
  };
  const step = (by: 1 | -1) => {
    const next = neighbour(comingNext() ?? iri, by);
    if (next) show(next);
  };
  const close = () => {
    if (!beside) return router.push(back);
    // Closing the pane keeps the rest of the list's address, such as a chosen account.
    const query = new URLSearchParams(params);
    query.delete("t");
    const list = query.toString() ? `${pathname}?${query}` : pathname;
    if (!changeQuery(list, "push")) router.push(back);
  };
  /** After filing or deleting: the next conversation beside a list, else back to the list. */
  const goOn = () => {
    const next = without(iri);
    if (next && beside) return show(next);
    setComing("");
    close();
  };
  /** A key that acts on this conversation waits while another one is on its way here. */
  const once = (run: () => void) => () => {
    const next = comingNext();
    if (next === undefined || next === iri) run();
  };
  return (
    <section className="mail-thread" aria-label="Conversation" ref={section}>
      {!state.data?.messages.some((m) => !m.draft) && (
        <ThreadShortcuts next={() => step(1)} previous={() => step(-1)} close={close} />
      )}
      {beside && (
        <p className="sr-only" role="status">
          {state.data && !editing && `Opened: ${state.data.subject}`}
        </p>
      )}
      <MailAsync state={state}>
        {(thread) => {
          if (editing) return <p className="mail-muted">Opening your draft…</p>;
          // Thread actions leave reply drafts alone: a draft stays only in Drafts, and its
          // version stays the one an open Compose holds.
          const sent = thread.messages.filter((m) => !m.draft);
          const iris = sent.map((m) => m.iri);
          const starred = sent.some((m) => m.starred);
          const labels = [...new Set(thread.messages.flatMap((m) => m.labels))];
          // Only a sent message's labels can change here: one another app put on an unsent
          // draft shows, but applies (and can be removed) once the message is sent.
          const sentLabels = new Set(sent.flatMap((m) => m.labels));
          const from = placeOf(sent, folder);
          const conversation = [{ iri, subject: thread.subject }];
          const move = (place: Place) => {
            void actions.move(conversation, place, from);
            goOn();
          };
          const latest = sent.at(-1);
          const label = async (folderIri: string, on: boolean) => {
            const name = folders.data?.find((f) => f.iri === folderIri)?.title;
            try {
              for (const id of iris) await client.label(id, folderIri, on);
              toast(on ? `Labelled “${name}”` : `Took off the label “${name}”`);
              invalidate();
            } catch (error) {
              toast.error(mailErrorMessage(error));
              invalidate();
            }
          };
          return (
            <>
              <div className="mail-actions">
                <Link className="mail-back" href={back}>
                  <ArrowLeft size={18} className="suite-rtl-mirror" aria-hidden="true" />
                  Back
                </Link>
                {sent.length > 0 && (
                  <FilingButtons
                    from={from}
                    onMove={move}
                    onDeleteForever={() => setDeleting(true)}
                  />
                )}
                <IconButton
                  label="Mark unread"
                  variant="ghost"
                  onClick={() => void actions.markRead(iris, false, iri)}
                >
                  <MailOpen size={18} aria-hidden="true" />
                </IconButton>
                <IconButton
                  label={starred ? "Unstar thread" : "Star thread"}
                  variant="ghost"
                  aria-pressed={starred}
                  onClick={() => void actions.star(iris, !starred, iri)}
                >
                  <Star size={18} fill={starred ? "currentColor" : "none"} aria-hidden="true" />
                </IconButton>
              </div>
              {latest && (
                <ThreadShortcuts
                  next={() => step(1)}
                  previous={() => step(-1)}
                  close={close}
                  answer={(mode) => once(() => router.push(replyHref(latest.iri, mode)))()}
                  star={once(() => void actions.star(iris, !starred, iri))}
                  unread={once(() => void actions.markRead(iris, false, iri))}
                  {...(from === "trash" || from === "spam"
                    ? { remove: once(() => setDeleting(true)) }
                    : {
                        // Mail that is archived already has nowhere to go.
                        ...(from === "archive" ? {} : { archive: once(() => move("archive")) }),
                        spam: once(() => move("spam")),
                        remove: once(() => move("trash")),
                      })}
                />
              )}
              {deleting && (from === "trash" || from === "spam") && (
                <ConfirmDeleteForever
                  count={1}
                  from={from}
                  onClose={() => setDeleting(false)}
                  onConfirm={() => {
                    void actions.deleteForever(conversation, from);
                    goOn();
                  }}
                />
              )}
              <AppHeading level={headingLevel} tabIndex={-1}>
                <span dir="auto">{thread.subject}</span>
              </AppHeading>
              <div className="mail-chips">
                {labels.map((iri) => {
                  const folder = folders.data?.find((f) => f.iri === iri);
                  const draftOnly = !!folder && !folder.system && !sentLabels.has(iri);
                  return (
                    folder && (
                      <Badge
                        variant="secondary"
                        className="mail-chip"
                        key={iri}
                        {...(draftOnly ? { title: DRAFT_LABEL_NOTE } : {})}
                      >
                        {folder.title}
                        {draftOnly && (
                          <span className="sr-only">{`, ${DRAFT_LABEL_NOTE.toLowerCase()}`}</span>
                        )}
                        {!folder.system && sentLabels.has(iri) && (
                          <IconButton
                            size="icon-sm"
                            label={`Remove ${folder.title} label`}
                            variant="ghost"
                            onClick={(event) => {
                              focusBeside(event.currentTarget);
                              void label(iri, false);
                            }}
                          >
                            <X size={14} aria-hidden="true" />
                          </IconButton>
                        )}
                      </Badge>
                    )
                  );
                })}
                {folders.data?.some((f) => !f.system && !sentLabels.has(f.iri)) && (
                  <Select value="" onValueChange={(value) => void label(value, true)}>
                    <SelectTrigger aria-label="Add label">
                      <SelectValue placeholder="Add label" />
                    </SelectTrigger>
                    <SelectContent>
                      {folders.data
                        .filter((f) => !f.system && !sentLabels.has(f.iri))
                        .map((f) => (
                          <SelectItem key={f.iri} value={f.iri}>
                            {f.title}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              {thread.messages.length > 1 && (
                <Button
                  className="mail-expand"
                  variant="ghost"
                  size="sm"
                  onClick={() => setExpandAll(!expandAll)}
                >
                  {expandAll ? "Collapse messages" : "Expand all"}
                </Button>
              )}
              {thread.messages.map((m, i) => (
                <MessageCard
                  key={m.iri}
                  message={m}
                  thread={thread.iri}
                  last={i === thread.messages.length - 1}
                  expandAll={expandAll}
                />
              ))}
            </>
          );
        }}
      </MailAsync>
    </section>
  );
}
