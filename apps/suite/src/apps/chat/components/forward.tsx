// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { Forward } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { boundedBlob } from "@/apps/drive/lib/preview/image-resolver";
import { encodeRef } from "@/lib/refs";
/** Passing a message on to other conversations, and the mark on a message that was. */
import { sessionToast } from "@/lib/session/session-toast";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type ChatClient, type Message, type Room, roomTitle } from "../lib/client";
import { ChatModelError, MAX_ATTACHMENT_BYTES } from "../lib/model";
import { attachmentLabel, filesToCopy, messageLine, personLabel, withCopies } from "../lib/text";
import { useChat, useRoomSummaries, useRooms } from "../state/chat-context";
import { directPartner, RoomAvatar } from "./avatar";
import { RoomName } from "./chat-app";
import { openRoom } from "./room-link";
import { useHiddenRoom } from "./safety";

/** Conversations one message goes to at once: each may need its own copy of large files. */
export const MAX_FORWARD_TARGETS = 20;

/** Whether a message can be passed on: one that has arrived and still says something. */
export const canForward = (message: Pick<Message, "deleted"> & { status?: unknown }): boolean =>
  !message.deleted && message.status === undefined;

/** Shown above the text of a message that was passed on. It names nobody, and no conversation. */
export function ForwardedMark() {
  return (
    <p className="chat-forwarded">
      <Forward className="suite-rtl-mirror" size={14} aria-hidden="true" />
      Forwarded
    </p>
  );
}

class ForwardError extends Error {}
/** Reads a room's file whole, as this person. */
async function readFile(client: ChatClient, url: string): Promise<File> {
  const name = attachmentLabel(url);
  const response = await client.openFile(url);
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new ForwardError(
      response.status === 404 || response.status === 410
        ? `${name} is no longer available, so this message can't be forwarded.`
        : `Couldn't read ${name}. Try again.`,
    );
  }
  const blob = await boundedBlob(response, MAX_ATTACHMENT_BYTES, new AbortController().signal);
  if (!blob) throw new ForwardError(`${name} is too large to forward.`);
  return new File([blob], name, { type: blob.type });
}
/** Copies the files into one conversation: all of them, or none that stays behind. */
async function copyFiles(client: ChatClient, target: string, files: ReadonlyMap<string, File>) {
  const copies = new Map<string, string>();
  try {
    for (const [url, file] of files) copies.set(url, await client.attach(target, file));
  } catch (error) {
    for (const copy of copies.values())
      void client.deleteAttachment(target, copy).catch(() => undefined);
    throw error;
  }
  return copies;
}

/** The conversations someone can write in, the latest first. */
function useTargets() {
  const { client, session } = useChat();
  const rooms = useRooms();
  const hidden = useHiddenRoom();
  const summaries = useRoomSummaries(rooms.data).data;
  const targets = useMemo(() => {
    const at = (room: Room) => summaries?.[room.url]?.latest?.published ?? room.created ?? "";
    return rooms.data
      ?.filter(
        (room): room is Room =>
          !("error" in room) &&
          !room.solidOs &&
          room.members.includes(session.webId) &&
          !hidden(room),
      )
      .sort((a, b) => at(b).localeCompare(at(a)));
  }, [rooms.data, summaries, session.webId, hidden]);
  const nameOf = (room: Room) => {
    if (!room.isDirect) return roomTitle(room);
    const partner = directPartner(room, session.webId);
    return partner === session.webId
      ? session.displayName
      : client.knownName(partner) || personLabel(partner);
  };
  return { targets, failed: rooms.status === "error", retry: rooms.retry, nameOf };
}

export function ForwardDialog({
  message,
  room,
  back,
  onClose,
}: {
  message: Message;
  /** The address of the conversation the message is in. */
  room: string;
  /** The message to go back to, in the room or the thread it was forwarded from. */
  back: () => HTMLElement | undefined;
  onClose: () => void;
}) {
  const { client, send, session } = useChat();
  const notify = sessionToast(session);
  const { targets, failed, retry, nameOf } = useTargets();
  const offline = useConnectionState() !== "online";
  const id = useId();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const files = useMemo(() => filesToCopy(message.content, room), [message.content, room]);
  const wanted = query.trim().toLocaleLowerCase();
  // What is chosen stays in sight whatever is searched for next.
  const shown = targets?.filter(
    (target) => chosen.includes(target.url) || nameOf(target).toLocaleLowerCase().includes(wanted),
  );
  const preview = messageLine(message.content, room);
  const stuck = offline && files.length > 0;
  const names = (urls: readonly string[]) =>
    new Intl.ListFormat("en-GB").format(
      urls.flatMap((url) => {
        const target = targets?.find((one) => one.url === url);
        return target ? [nameOf(target)] : [];
      }),
    );
  const forward = async () => {
    setSending(true);
    setProblem("");
    const missed: string[] = [];
    let reason = "";
    try {
      const read = new Map<string, File>();
      for (const url of files) read.set(url, await readFile(client, url));
      for (const target of chosen) {
        try {
          const copies = await copyFiles(client, target, read);
          const at = Date.now();
          const words = comment.trim();
          if (words) send(target, words, undefined, { at: new Date(at) });
          // A moment later, so that everyone sees the comment first.
          send(target, withCopies(message.content, room, copies), undefined, {
            at: new Date(at + (words ? 1 : 0)),
            forwarded: true,
          });
        } catch (error) {
          missed.push(target);
          if (error instanceof ChatModelError && error.code === "too-large")
            reason = " A file is too large.";
        }
      }
    } catch (error) {
      setProblem(
        error instanceof ForwardError ? error.message : "Couldn't read the files. Try again.",
      );
      setSending(false);
      return;
    }
    const sent = chosen.filter((url) => !missed.includes(url));
    const [first] = sent;
    if (first !== undefined)
      notify.success(
        sent.length === 1
          ? `Forwarded to ${names(sent)}`
          : `Forwarded to ${sent.length} conversations`,
        sent.length === 1 && first !== room
          ? { action: { label: "Open", onClick: () => openRoom(`/chat/r/${encodeRef(first)}`) } }
          : undefined,
      );
    if (!missed.length) {
      onClose();
      return;
    }
    // Only the ones it did not reach are left to try again.
    setChosen(missed);
    setProblem(`Couldn't forward to ${names(missed)}.${reason || " Try again."}`);
    setSending(false);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent
        className="chat-dialog chat-forward"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          search.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const article = back();
          (
            article?.querySelector<HTMLButtonElement>('[aria-label="Message actions"]') ?? article
          )?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription>
            It's sent as your own message, marked “Forwarded”. It doesn't say who wrote it or where.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (chosen.length && !sending && !stuck) void forward();
          }}
        >
          <p dir="auto" className="chat-forward-preview">
            {preview.text}
          </p>
          <Input
            ref={search}
            type="search"
            aria-label="Search conversations"
            placeholder="Search conversations"
            autoComplete="off"
            value={query}
            disabled={sending}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter here is for the search, never for sending.
              if (event.key === "Enter") event.preventDefault();
            }}
          />
          {targets === undefined ? (
            failed ? (
              <div role="alert">
                <p>Couldn't load your conversations.</p>
                <Button type="button" size="sm" variant="outline" onClick={retry}>
                  Try again
                </Button>
              </div>
            ) : (
              <LoadingSkeleton preset="list" label="Loading conversations" />
            )
          ) : (
            <fieldset className="chat-forward-list" disabled={sending}>
              <legend className="sr-only">Forward to</legend>
              {shown?.map((target) => {
                const on = chosen.includes(target.url);
                return (
                  <Label key={target.url} htmlFor={`${id}-${target.url}`}>
                    <Checkbox
                      id={`${id}-${target.url}`}
                      checked={on}
                      disabled={!on && chosen.length >= MAX_FORWARD_TARGETS}
                      onCheckedChange={(checked) =>
                        setChosen((urls) =>
                          checked === true
                            ? [...urls, target.url]
                            : urls.filter((url) => url !== target.url),
                        )
                      }
                    />
                    <RoomAvatar room={target} />
                    <span dir="auto">
                      <RoomName room={target} />
                    </span>
                  </Label>
                );
              })}
            </fieldset>
          )}
          <p className="chat-hint" role="status">
            {targets && !targets.length
              ? "You have no conversations to forward to yet."
              : shown && !shown.length
                ? "No conversations found."
                : chosen.length >= MAX_FORWARD_TARGETS
                  ? `You can forward to ${MAX_FORWARD_TARGETS} conversations at a time.`
                  : ""}
          </p>
          <Label htmlFor={`${id}-comment`}>Add a message (optional)</Label>
          <Input
            dir="auto"
            id={`${id}-comment`}
            autoComplete="off"
            value={comment}
            disabled={sending}
            onChange={(event) => setComment(event.target.value)}
          />
          {stuck && (
            <p className="chat-hint" role="status">
              You're offline. Forwarding files needs a connection.
            </p>
          )}
          {problem && <p role="alert">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={sending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!chosen.length || sending || stuck}>
              {sending
                ? "Forwarding…"
                : chosen.length > 1
                  ? `Forward to ${chosen.length}`
                  : "Forward"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
