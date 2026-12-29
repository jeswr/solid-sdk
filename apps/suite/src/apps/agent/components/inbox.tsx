// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Account } from "@jeswr/agent-model";
import { Button, Sheet, SheetContent, SheetDescription, SheetTitle } from "@jeswr/suite-ui";
import { CalendarDays, FileText, Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { providerName, providerTabLabels } from "../lib/accounts";
import { readArchive } from "../lib/archive";
import { collection, metadataOf } from "../lib/collections";
import { archiveKey, deviceState } from "../lib/device-state";
import { formatStamp, formatTime, formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { archiveView, messageSender, triageLabel } from "../lib/inbox";
import { resourceSlug } from "../lib/paths";
import { type InboxMessage, loadedRecords, readAccounts, readInboxes } from "../lib/readers";
import { createAgentSigner } from "../lib/sign";
import { createAgentVerifier } from "../lib/verify";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { useMobileSheet } from "./responsive-sheet";
import { QueryRows, Screen } from "./states";

const isSpam = (message: InboxMessage) => message.triage?.primary === "spam";
const accountSlug = (message: InboxMessage) => new URL(message.id).pathname.split("/").at(-2) ?? "";

function MessageCards({ message }: { message: InboxMessage }) {
  return message.cards.map((part, index) => (
    <article className="agent-message-card" key={index.toString()}>
      {part.kind === "calendar" ? (
        <CalendarDays size={18} aria-hidden="true" />
      ) : (
        <FileText size={18} aria-hidden="true" />
      )}
      <div>
        <h3>{part.title}</h3>
        {part.kind === "calendar" ? (
          <p>
            {part.start ? formatWhen(part.start) : "No time given"}
            {part.end && ` to ${formatTime(part.end)}`}
            {part.location && ` · ${part.location}`}
          </p>
        ) : (
          <p>{part.type}</p>
        )}
        <small className="agent-muted">
          {part.model
            ? "Your agent's AI worked this out, so check it against the message."
            : "Your agent read this from the message."}
        </small>
      </div>
    </article>
  ));
}

function MessageBody({
  message,
  accounts,
  archive,
}: {
  message: InboxMessage;
  accounts: readonly Account[];
  archive(): void;
}) {
  const sender = messageSender(message, accounts);
  const slug = resourceSlug(message.id);
  const inbox = accounts.find((a) => resourceSlug(a.id) === accountSlug(message));
  return (
    <>
      <dl className="agent-message-facts">
        <div>
          <dt>From</dt>
          <dd>
            {sender.name}
            {sender.address && <span className="agent-muted"> {sender.address}</span>}
          </dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>
            {formatWhen(message.receivedAt)}
            {inbox?.label && ` in ${inbox.label}`}
          </dd>
        </div>
        {message.triage?.primary && (
          <div>
            <dt>Your agent's view</dt>
            <dd>{triageLabel(message.triage.primary)}</dd>
          </div>
        )}
      </dl>
      <p className="agent-notice" data-tone={isSpam(message) ? "bad" : "warn"}>
        <TriangleAlert size={16} aria-hidden="true" />
        <span>
          {isSpam(message)
            ? "Your agent thinks this could be spam, and nobody has checked who sent it. Don't share money or passwords because of it."
            : "Nobody has checked that this is really from them. Be careful with anything it asks for."}
        </span>
      </p>
      <p className="agent-plaintext agent-message-text">{message.text}</p>
      <MessageCards message={message} />
      <div className="agent-message-actions">
        {slug && (
          <Button asChild>
            <Link href={`/agent/chat?about=${encodeURIComponent(slug)}`}>
              Ask the agent to reply
            </Link>
          </Button>
        )}
        <Button variant="outline" onClick={archive}>
          Archive
        </Button>
        <p className="agent-muted">Archiving hides it on all your devices. It isn't deleted.</p>
      </div>
    </>
  );
}

/** Wide enough for a reading pane beside the list, with the app's own sidebar in view. */
function useReadingPane() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const media = matchMedia("(min-width: 1100px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return wide;
}

export function InboxScreen({ binding }: { binding?: string }) {
  const { client, session } = useAgentWorkspace();
  const mobile = useMobileSheet();
  const pane = useReadingPane();
  const device = useApprovalDevice();
  const [selected, setSelected] = useState<InboxMessage>();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [archiveError, setArchiveError] = useState(false);
  const openerId = useRef<string | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reading = useRef<HTMLHeadingElement>(null);
  const accounts = useSteady(
    useAgentQuery(client.paths.accounts, readAccounts),
    client.paths.accounts,
  );
  const everyone = accounts.status === "ready" ? loadedRecords(accounts.data) : [];
  const readable = everyone.filter((a) => a.restrictions.read === true);
  const labels = providerTabLabels(readable.map((row) => row.provider));
  const shownAccounts = readable.filter((a) => binding === undefined || a.provider === binding);
  const providers = [...new Set(shownAccounts.map((a) => a.provider))].sort();
  const allowedIds = new Set(shownAccounts.map((a) => resourceSlug(a.id)));
  const allowed = shownAccounts.length > 0;
  // The loader checks which accounts may be read for itself, so nothing else is ever requested.
  const messagesKey = `${client.paths.inbox}${binding === undefined ? "" : `${binding}/`}`;
  const messages = useSteady(
    useAgentQuery(messagesKey, async (c) => {
      const mayRead = loadedRecords(await readAccounts(c)).filter(
        (a) => a.restrictions.read === true && (binding === undefined || a.provider === binding),
      );
      return readInboxes(c, [...new Set(mayRead.map((a) => a.provider))]);
    }),
    messagesKey,
  );
  const readableNow = providers.join(" ");
  const loadedFor = useRef<string | undefined>(undefined);
  const reloadMessages = messages.reload;
  useEffect(() => {
    if (accounts.status !== "ready") return;
    if (loadedFor.current !== undefined && loadedFor.current !== readableNow) reloadMessages();
    loadedFor.current = readableNow;
  }, [accounts.status, readableNow, reloadMessages]);
  // Archive is a signed owner control, so it holds on every device and for the agent.
  const archived = useSteady(
    useAgentQuery(client.paths.archive, (c) =>
      readArchive(c, createAgentVerifier(session), new Date()),
    ),
    client.paths.archive,
  );
  // Messages archived on this device before signed archiving stay hidden here.
  useEffect(() => {
    if (messages.status === "ready")
      setHidden(
        new Set(
          loadedRecords(messages.data)
            .filter((m) => deviceState(archiveKey(session.webId, m.id)) === "true")
            .map((m) => m.id),
        ),
      );
  }, [messages, session.webId]);
  const archiveState = archiveView(archived, session.webId, Date.now());
  const signedArchive = "targets" in archiveState ? archiveState.targets : new Set<string>();
  useEffect(() => {
    if (!allowed) setSelected(undefined);
  }, [allowed]);
  const visible = (message: InboxMessage) =>
    !hidden.has(message.id) &&
    !signedArchive.has(message.id) &&
    allowedIds.has(accountSlug(message));
  const archive = (message: InboxMessage) =>
    void device.requireKey(async () => {
      setArchiveError(false);
      try {
        await createAgentSigner(session, client).signControl("Archive", { target: message.id });
        setHidden((current) => new Set([...current, message.id]));
        setSelected(undefined);
        if (pane) heading.current?.focus();
      } catch {
        setArchiveError(true);
      }
    });
  const rowsQuery =
    // Until the archive is known, showing messages would briefly resurface archived ones.
    (archiveState.status === "loading" || accounts.status === "loading") &&
    messages.status === "ready"
      ? ({ status: "loading", reload: messages.reload } as const)
      : messages.status === "ready"
        ? {
            ...messages,
            data: collection(
              messages.data.filter((row) => !("record" in row) || visible(row.record)),
              metadataOf(messages.data),
            ),
          }
        : messages;
  const rows = rowsQuery.status === "ready" ? loadedRecords(rowsQuery.data) : [];
  // Beside the list there is always something to read; elsewhere the person opens it.
  const current =
    (selected && rows.find((m) => m.id === selected.id)) ?? (pane ? rows[0] : selected);
  const returnToList = () => {
    const opener = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>("[data-agent-message-id]") ?? []),
    ].find((button) => button.dataset.agentMessageId === openerId.current);
    (opener ?? heading.current)?.focus();
  };
  return (
    <Screen
      title="Inbox"
      lead="Messages your agent has read for you."
      wide
      actions={
        labels.size > 1 && (
          <nav aria-label="Show messages from" className="agent-tabs">
            {[["", "All"] as const, ...labels].map(([value, label]) => (
              <Link
                key={value}
                href={value ? `/agent/inbox/${encodeURIComponent(value)}` : "/agent/inbox"}
                aria-current={value === (binding ?? "") ? "page" : undefined}
                onClick={() => setSelected(undefined)}
              >
                {label}
              </Link>
            ))}
          </nav>
        )
      }
    >
      {accounts.status === "error" && (
        <div role="alert" className="agent-notice" data-tone="bad">
          <p>Couldn't read your accounts, so there is nothing to show.</p>
          <Button variant="outline" onClick={accounts.reload}>
            Try again
          </Button>
        </div>
      )}
      {archiveError && (
        <p role="alert" className="agent-notice" data-tone="bad">
          Couldn't archive this message. Try again.
        </p>
      )}
      {(archiveState.status === "error" || archiveState.status === "partial") && (
        <div role={archiveState.status === "error" ? "alert" : "status"} className="agent-notice">
          <p>
            {archiveState.status === "error"
              ? "Couldn't load your archived messages, so some may show here."
              : "Some archived messages couldn't be checked, so they may show here."}
          </p>
          <Button variant="outline" size="sm" onClick={archived.reload}>
            Try again
          </Button>
        </div>
      )}
      <div className="agent-inbox" data-pane={(pane && rows.length > 0) || undefined}>
        <div ref={list} className="agent-inbox-list">
          <h2 ref={heading} tabIndex={-1} className="sr-only">
            Messages
          </h2>
          {accounts.status === "ready" && !allowed ? (
            <div className="agent-empty">
              <Info size={20} aria-hidden="true" />
              <h3>
                {binding
                  ? `Your agent can't read ${providerName(binding)}`
                  : "Your agent can't read any messages yet"}
              </h3>
              <p className="agent-muted">
                Turn on “Read messages” for an account and what arrives there shows up here.
              </p>
              <Button asChild variant="outline">
                <Link href="/agent/accounts">Go to Accounts</Link>
              </Button>
            </div>
          ) : (
            <QueryRows
              query={rowsQuery}
              empty={{
                title: "No messages",
                body: "New messages appear here once your agent has read them.",
              }}
            >
              {(items) => (
                <ul className="agent-messages">
                  {items.map((message) => {
                    const sender = messageSender(message, everyone);
                    const kind = message.triage?.primary;
                    return (
                      <li key={message.id}>
                        <button
                          type="button"
                          data-agent-message-id={message.id}
                          aria-current={pane && current?.id === message.id ? "true" : undefined}
                          onClick={() => {
                            openerId.current = message.id;
                            setSelected(message);
                            if (pane) requestAnimationFrame(() => reading.current?.focus());
                          }}
                        >
                          <span className="agent-message-top">
                            <strong>{sender.name}</strong>
                            <time dateTime={message.receivedAt}>
                              {formatStamp(message.receivedAt)}
                            </time>
                          </span>
                          <span className="agent-message-subject">
                            {message.subject ?? "No subject"}
                          </span>
                          <span className="agent-message-snippet">
                            {message.text.replace(/\s+/g, " ").slice(0, 160)}
                          </span>
                          {(kind || message.triageError !== undefined) && (
                            <span className="agent-message-kind" data-kind={kind}>
                              {kind ? triageLabel(kind) : "Your agent couldn't sort this one"}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </QueryRows>
          )}
        </div>
        {pane && current && (
          <section
            className="agent-card agent-reading"
            aria-label="Message"
            onKeyDown={(event) => {
              if (event.key === "Escape") returnToList();
            }}
          >
            <h2 ref={reading} tabIndex={-1}>
              {current.subject ?? "No subject"}
            </h2>
            <MessageBody
              key={current.id}
              message={current}
              accounts={everyone}
              archive={() => archive(current)}
            />
          </section>
        )}
      </div>
      <Sheet
        open={Boolean(selected) && !pane}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      >
        <SheetContent
          side={mobile ? "bottom" : "right"}
          className="agent-app agent-detail-sheet"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnToList();
          }}
        >
          <SheetTitle>{current?.subject ?? "No subject"}</SheetTitle>
          <SheetDescription className="sr-only">
            The message and what your agent read
          </SheetDescription>
          {current && (
            <MessageBody message={current} accounts={everyone} archive={() => archive(current)} />
          )}
        </SheetContent>
      </Sheet>
    </Screen>
  );
}
