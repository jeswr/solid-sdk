// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  Switch,
} from "@jeswr/suite-ui";
import { Check, CheckCheck } from "lucide-react";
import { useId, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { personLabel } from "../lib/text";
import { type MessageSeen, type SeenPerson, useReceiptsSetting } from "../state/seen";
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import "./chat-seen.css";

/** How far a message got, in words: also what a screen reader is told. */
export function seenLabel({ status, seen, waiting }: MessageSeen): string {
  if (status === "seen") return "Seen";
  return seen.length ? `Sent, seen by ${seen.length} of ${seen.length + waiting.length}` : "Sent";
}
/**
 * One tick: the pod has the message. Two ticks: everyone it was sent to has seen it. The number of
 * ticks says it without the colour. For the reader's own delivered messages only.
 */
export function MessageTicks({ seen }: { seen: MessageSeen | undefined }) {
  if (!seen) return null;
  const Icon = seen.status === "seen" ? CheckCheck : Check;
  return (
    <span className="chat-ticks" data-seen={seen.status === "seen" ? "" : undefined}>
      <Icon size={14} strokeWidth={2.5} aria-hidden="true" />
      <span className="sr-only">{seenLabel(seen)}</span>
    </span>
  );
}
function Reader({ webId, person }: { webId: string; person?: SeenPerson }) {
  const { displayName } = useProfile(webId);
  const { formatDateTime } = useDateFormat();
  const name = displayName || personLabel(webId);
  return (
    <li>
      <ChatAvatar id={webId} name={name} small />
      <span className="chat-seen-name">{name}</span>
      {person?.at && (
        <time className="chat-seen-time" dateTime={person.at.toISOString()}>
          {person.exact ? "" : "Before "}
          {formatDateTime(person.at)}
        </time>
      )}
    </li>
  );
}
/** Who has seen a message and when, and who has not. */
export function SeenBy({ seen }: { seen: MessageSeen }) {
  const heading = useId();
  if (!seen.seen.length && !seen.waiting.length)
    return (
      <p className="chat-seen-none">
        Your message is in the conversation. Who has seen it isn't shown here.
      </p>
    );
  return (
    <div className="chat-seen">
      <section aria-labelledby={`${heading}-seen`}>
        <h3 id={`${heading}-seen`}>Seen by</h3>
        {seen.seen.length ? (
          <ul>
            {seen.seen.map((person) => (
              <Reader key={person.webId} webId={person.webId} person={person} />
            ))}
          </ul>
        ) : (
          <p>Nobody yet</p>
        )}
      </section>
      {seen.waiting.length > 0 && (
        <section aria-labelledby={`${heading}-waiting`}>
          <h3 id={`${heading}-waiting`}>Not seen yet</h3>
          <ul>
            {seen.waiting.map((webId) => (
              <Reader key={webId} webId={webId} />
            ))}
          </ul>
          <p>People who have turned read receipts off stay in this list.</p>
        </section>
      )}
    </div>
  );
}
/** "Message info" for one of the reader's own messages; open while `seen` is given. */
export function MessageInfoDialog({
  seen,
  onClose,
  returnTo,
}: {
  seen: MessageSeen | undefined;
  onClose: () => void;
  /** Where focus goes when it closes, when what opened it is gone, as a menu item is. */
  returnTo?: (() => HTMLElement | null | undefined) | undefined;
}) {
  return (
    <Dialog open={seen !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="chat-dialog"
        onOpenAutoFocus={(event) => {
          // On the Close button its tooltip would open, and take the first Escape.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          const target = returnTo?.();
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Message info</DialogTitle>
          <DialogDescription className="sr-only">Who has seen your message</DialogDescription>
        </DialogHeader>
        {seen && <SeenBy seen={seen} />}
      </DialogContent>
    </Dialog>
  );
}
/** A row for Chat's settings (`ChatSettingsEntry` children). */
export function ReadReceiptsSwitch() {
  const id = useId();
  const { on, set } = useReceiptsSetting();
  const needsConnection = useNeedsConnection();
  const [busy, setBusy] = useState(false);
  if (on === undefined) return null;
  return (
    <div className="chat-setting">
      <div>
        <Label htmlFor={id}>Read receipts</Label>
        <p className="chat-hint" id={`${id}-hint`}>
          {on
            ? "People see when you've read their messages, and you see when they've read yours."
            : "Nobody sees what you've read, and you don't see what they've read."}
        </p>
      </div>
      <Switch
        id={id}
        checked={on}
        disabled={busy || needsConnection.disabled}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(next) => {
          setBusy(true);
          void set(next).finally(() => setBusy(false));
        }}
      />
    </div>
  );
}
