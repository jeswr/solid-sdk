// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  toast,
} from "@jeswr/suite-ui";
import { Ban, Flag } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { encodeIdentifierRef } from "@/lib/refs";
import {
  type JoinedRoom,
  MAX_REPORT_NOTE,
  type Message,
  REPORT_REASONS,
  type ReportReason,
  type Room,
  reportText,
  roomTitle,
} from "../lib/client";
import { messagePlainText } from "../lib/text";
import { type SafetyQuestion, useChat } from "../state/chat-context";
import { useSetBlocked } from "../state/set-blocked";
import { ChatAvatar } from "./avatar";
import { canRemoveMember, RemoveMember } from "./members";
import { nameWithoutAsking, roomHost } from "./remote-room";

export const BlockIcon = Ban;
export const ReportIcon = Flag;

/** Whether a conversation is only with someone blocked, so the list leaves it out. */
export function useHiddenRoom(): (room: JoinedRoom) => boolean {
  const { blocked, session } = useChat();
  const { ids } = blocked;
  return useCallback(
    (room) => {
      const partner =
        "error" in room
          ? room.known?.partner
          : room.isDirect
            ? room.members.find((member) => member !== session.webId)
            : // Only its own word, but enough to leave it out.
              room.claimedPartner;
      return partner !== undefined && ids.has(partner);
    },
    [ids, session.webId],
  );
}
/** Focus goes back to what asked, or to the page when that is gone. */
const restore = (question: SafetyQuestion) => (event: Event) => {
  event.preventDefault();
  const target = question.returnTo?.();
  (target?.isConnected ? target : document.getElementById("main-content"))?.focus();
};

const DEVICE_ONLY =
  "Your pod couldn't confirm a private place for the list, so it wasn't saved there. Block them on your other devices too.";

function BlockDialog({ question }: { question: Extract<SafetyQuestion, { kind: "block" }> }) {
  const { askSafety } = useChat();
  const setBlocked = useSetBlocked();
  const { webId, name, claimed } = question;
  return (
    <AlertDialog open onOpenChange={(open) => !open && askSafety(undefined)}>
      <AlertDialogContent className="chat-dialog" onCloseAutoFocus={restore(question)}>
        <AlertDialogHeader>
          <AlertDialogTitle>Block {name}?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div>
              <p>
                You won't see their messages, invitations or your direct conversation with them, on
                any device where you use Chat with this account.
              </p>
              <p>
                They aren't told. In rooms you share they can still write, and can still read what
                you write.
              </p>
              {claimed && (
                <p>
                  Chat can't check who sent an invitation. This blocks the person it names, who may
                  not have sent it.
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              void setBlocked(webId, true, name).then(
                (kept) =>
                  toast(
                    kept === "pod" ? `${name} is blocked` : `${name} is blocked on this device`,
                    {
                      ...(kept === "device" && { description: DEVICE_ONLY }),
                      action: {
                        label: "Undo",
                        onClick: () => {
                          void setBlocked(webId, false).catch(() => toast.error("Couldn't undo"));
                        },
                      },
                    },
                  ),
                () => toast.error("Couldn't save the block. Try again."),
              );
            }}
          >
            Block
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Unblock, with its own busy and failure states. */
export function UnblockButton({ webId, name }: { webId: string; name: string }) {
  const setBlocked = useSetBlocked();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      aria-label={`Unblock ${name}`}
      onClick={() => {
        setBusy(true);
        void setBlocked(webId, false)
          .then(
            () => toast(`${name} is unblocked`),
            () => toast.error("Couldn't unblock. Try again."),
          )
          .finally(() => setBusy(false));
      }}
    >
      Unblock
    </Button>
  );
}

function BlockedPeopleDialog({ question }: { question: SafetyQuestion }) {
  const { client, blocked, local, askSafety } = useChat();
  const list = useRef<HTMLDivElement>(null);
  const count = useRef(blocked.people.length);
  // The button pressed goes with its row: the keyboard stays in the list.
  useEffect(() => {
    if (blocked.people.length < count.current) list.current?.focus();
    count.current = blocked.people.length;
  }, [blocked.people.length]);
  return (
    <Dialog open onOpenChange={(open) => !open && askSafety(undefined)}>
      <DialogContent className="chat-dialog" onCloseAutoFocus={restore(question)}>
        <DialogHeader>
          <DialogTitle>Blocked people</DialogTitle>
          <DialogDescription>
            Their messages and invitations are hidden.{" "}
            {blocked.here.size > 0
              ? `${blocked.here.size === blocked.people.length ? "The list is" : "Some of the list is"} kept on this device only, because your pod couldn't confirm a private place for it. Your other devices still show ${blocked.here.size === 1 ? "that person" : "those people"}.`
              : blocked.former
                ? "The list is in your pod's settings folder. Next time you block or unblock someone, it moves to a folder only you can open."
                : "The list is kept in your pod, in a folder only you can open."}
          </DialogDescription>
        </DialogHeader>
        <div ref={list} tabIndex={-1}>
          {blocked.people.length ? (
            <ul className="chat-blocked-people">
              {blocked.people.map(({ webId }) => {
                const name =
                  client.knownName(webId) ??
                  local.blockedName(webId) ??
                  nameWithoutAsking(client, webId);
                const host = roomHost(webId);
                return (
                  <li key={webId}>
                    <ChatAvatar id={webId} name={name} />
                    <span className="chat-member-name">
                      <strong>{name}</strong>
                      {!name.includes(host) && <span className="chat-member-host">{host}</span>}
                      {blocked.here.has(webId) && (
                        <span className="chat-member-host">On this device only</span>
                      )}
                    </span>
                    <UnblockButton webId={webId} name={name} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>You haven't blocked anyone.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Who a report can go to, or why it can't. */
export function reportRecipient(
  room: Room,
  message: Message,
  reader: string,
  delivers: boolean,
  /** Whether a room elsewhere is known to be in its creator's own storage; undefined until then. */
  kept?: boolean,
): { to: string } | { why: "own" | "creator" | "unknown" | "demo" | "checking" | "unproven" } {
  if (room.creator === reader && !room.remote) return { why: "own" };
  if (!room.creator || room.creator === reader) return { why: "unknown" };
  if (room.creator === message.author) return { why: "creator" };
  // The room names its own creator: it must not choose who is sent what the reader writes.
  if (room.remote && !kept) return { why: kept === undefined ? "checking" : "unproven" };
  return delivers ? { to: room.creator } : { why: "demo" };
}

function ReportDialog({ question }: { question: Extract<SafetyQuestion, { kind: "report" }> }) {
  const { client, blocked, askSafety } = useChat();
  const setBlocked = useSetBlocked();
  const { room, message, name } = question;
  const [reason, setReason] = useState<ReportReason>();
  const [note, setNote] = useState("");
  const author = message.author;
  const canBlock = author !== undefined && !blocked.ids.has(author);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const id = useId();
  const [kept, setKept] = useState<boolean>();
  useEffect(() => {
    if (!room.remote || !room.creator) return;
    let live = true;
    void client.keeps(room.creator, room.url).then((known) => live && setKept(known));
    return () => {
      live = false;
    };
  }, [client, room]);
  const recipient = reportRecipient(room, message, client.webId, client.notifyAgents, kept);
  const host = roomHost(room.url);
  const runner = "to" in recipient ? nameWithoutAsking(client, recipient.to) : undefined;
  const report = {
    roomName: room.isDirect ? "Direct message" : roomTitle(room),
    link: `${client.inviteLink(room.url, location.origin)}?message=${encodeIdentifierRef(message.id)}`,
    message: { ...message, content: messagePlainText(message.content, room.url) },
    reason: reason ?? "other",
    note,
  };
  const why =
    "why" in recipient
      ? {
          own: "You run this conversation, so there is nobody else to report this to. Here is what you can do.",
          creator: `${name} runs this conversation, so a report would only go to them. Here is what you can do instead.`,
          demo: "This is a demo pod, so nothing can be sent from it. You can copy the report to see what it says.",
          checking: "Checking who runs this conversation…",
          unproven: `Chat can't confirm who runs this conversation, so it won't send them a report. You can copy it and send it to whoever provides the pod at ${host}.`,
          unknown:
            "This conversation doesn't say who runs it, so Chat can't send a report. Here is what you can do instead.",
        }[recipient.why]
      : undefined;
  const close = () => askSafety(undefined);
  const copy = () => {
    void navigator.clipboard.writeText(reportText(report)).then(
      () => toast.success("Report copied"),
      () => toast.error("Couldn't copy the report"),
    );
  };
  const block = async () => {
    if (!alsoBlock || !author) return;
    await setBlocked(author, true, name).then(
      (kept) =>
        kept === "device" &&
        toast(`${name} is blocked on this device`, { description: DEVICE_ONLY }),
      () => toast.error("Couldn't save the block. Try again."),
    );
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="chat-dialog" onCloseAutoFocus={restore(question)}>
        <DialogHeader>
          <DialogTitle>{sent ? "Report sent" : "Report message"}</DialogTitle>
          <DialogDescription>
            {sent
              ? `${runner} will see it in their notifications. They decide what to do, and nobody else was told.`
              : runner
                ? `Your report goes to ${runner}, who runs this conversation. It says it is from you and quotes the message. They decide what to do. The makers of this app don't see it.`
                : why}
          </DialogDescription>
        </DialogHeader>
        {sent ? (
          <DialogFooter>
            <Button variant="outline" onClick={copy}>
              Copy report
            </Button>
            <Button onClick={close}>Done</Button>
          </DialogFooter>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!("to" in recipient)) {
                void block().then(close);
                return;
              }
              if (!reason) {
                setError("Choose a reason.");
                return;
              }
              setBusy(true);
              setError("");
              void client
                .report(recipient.to, report)
                .catch(() => false)
                .then(async (delivered) => {
                  await block();
                  if (delivered) setSent(true);
                  else
                    setError(
                      `Couldn't deliver the report to ${runner}. Copy it and send it another way.`,
                    );
                })
                .finally(() => setBusy(false));
            }}
          >
            <blockquote className="chat-report-quote">
              <strong>{name}</strong>
              <p>{report.message.content || "No text"}</p>
            </blockquote>
            <fieldset className="chat-fieldset">
              <legend>Reason</legend>
              {(Object.keys(REPORT_REASONS) as ReportReason[]).map((value) => (
                <label key={value} className="chat-choice">
                  <input
                    type="radio"
                    name={`${id}-reason`}
                    checked={reason === value}
                    onChange={() => {
                      setReason(value);
                      setError("");
                    }}
                  />
                  {REPORT_REASONS[value]}
                </label>
              ))}
            </fieldset>
            <Label htmlFor={`${id}-note`}>Note (optional)</Label>
            <textarea
              id={`${id}-note`}
              className="chat-report-note"
              rows={3}
              maxLength={MAX_REPORT_NOTE}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            {author &&
              canRemoveMember(room, client.webId, author) &&
              room.members.includes(author) && (
                <p className="chat-report-step">
                  <span>
                    {removed
                      ? `${name} can no longer read or write here.`
                      : `Remove ${name} so they can no longer read or write here.`}
                  </span>
                  {!removed && (
                    <RemoveMember
                      room={room}
                      webId={author}
                      name={name}
                      label="Remove from room"
                      onRemoved={() => setRemoved(true)}
                    />
                  )}
                </p>
              )}
            {canBlock && (
              <label className="chat-choice">
                <input
                  type="checkbox"
                  checked={alsoBlock}
                  onChange={(event) => setAlsoBlock(event.target.checked)}
                />
                Also block {name}
              </label>
            )}
            <p className="chat-hint">
              For something serious, copy the report and send it to whoever provides the pod at{" "}
              {host}, where this message's conversation is kept. If someone is in danger, contact
              the emergency services.
            </p>
            {error && <p role="alert">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={copy} disabled={busy}>
                Copy report
              </Button>
              {"to" in recipient ? (
                <Button type="submit" disabled={busy}>
                  {busy ? "Sending…" : "Send report"}
                </Button>
              ) : (
                <Button type="submit" disabled={busy}>
                  {alsoBlock ? "Block and close" : "Close"}
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The one place the block and report questions show, whatever asked them. */
export function SafetyDialogs() {
  const { safety } = useChat();
  if (!safety) return null;
  if (safety.kind === "block") return <BlockDialog key={safety.webId} question={safety} />;
  if (safety.kind === "report") return <ReportDialog key={safety.message.id} question={safety} />;
  return <BlockedPeopleDialog question={safety} />;
}
/** At the end of the conversation list, once someone is blocked. */
export function BlockedPeopleEntry() {
  const { blocked, askSafety } = useChat();
  const button = useRef<HTMLButtonElement>(null);
  if (blocked.unknown)
    return (
      <p className="chat-hint" role="status">
        Couldn't check whom you've blocked, so their messages may show.{" "}
        <Button variant="ghost" size="sm" onClick={() => blocked.reread.current()}>
          Try again
        </Button>
      </p>
    );
  if (!blocked.people.length) return null;
  return (
    <Button
      ref={button}
      variant="ghost"
      size="sm"
      className="chat-blocked-entry"
      onClick={() => askSafety({ kind: "blocked-people", returnTo: () => button.current })}
    >
      <BlockIcon size={16} aria-hidden="true" />
      Blocked people ({blocked.people.length})
    </Button>
  );
}
