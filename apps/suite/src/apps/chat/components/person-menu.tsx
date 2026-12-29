// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@jeswr/suite-ui";
import { Ban, MessageSquare, UserPlus, UserRound } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { sessionToast } from "@/lib/session/session-toast";
import { useChat } from "../state/chat-context";
import { useInContacts } from "../state/contacts";
import { useSetBlocked } from "../state/set-blocked";

/** Opens the direct message with a person, or the form to start one. */
export const messageHref = (webId: string) =>
  `/chat/new?${new URLSearchParams({ with: webId }).toString()}`;

/** `open` mounts only with the menu, so the address book is read when it is needed. */
function ContactItem({ webId, name }: { webId: string; name: string }) {
  const listed = useInContacts(webId, name);
  if (listed === undefined)
    return (
      <DropdownMenuItem disabled>
        <UserRound size={16} aria-hidden="true" /> Looking in Contacts…
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuItem asChild>
      {listed ? (
        <Link href={`/contacts?${new URLSearchParams({ q: listed }).toString()}`}>
          <UserRound size={16} aria-hidden="true" /> Open in Contacts
        </Link>
      ) : (
        <Link href={`/contacts/new?${new URLSearchParams({ name, webid: webId }).toString()}`}>
          <UserPlus size={16} aria-hidden="true" /> Add to contacts
        </Link>
      )}
    </DropdownMenuItem>
  );
}

/**
 * A person's name or avatar as a button that opens what can be done with them. Your own, and an
 * unknown author's, stay plain text. `direct` leaves out Message where it would open the
 * conversation already on screen. `decorative` is a second way into a menu that is already
 * reachable by name: it stays out of the tab order and the accessibility tree.
 */
export function PersonMenu({
  webId,
  name,
  children,
  className = "chat-person",
  direct = false,
  decorative = false,
}: {
  webId: string;
  name: string;
  children: ReactNode;
  className?: string;
  direct?: boolean;
  decorative?: boolean;
}) {
  const { session, blocked, askSafety } = useChat();
  const notify = sessionToast(session);
  const setBlocked = useSetBlocked();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!webId || webId === session.webId) return <>{children}</>;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          className={className}
          {...(decorative ? { tabIndex: -1, "aria-hidden": true } : {})}
        >
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="chat-person-menu"
        aria-label={name}
        onCloseAutoFocus={(event) => {
          if (!decorative) return;
          // Focus must not rest on a button hidden from assistive technology.
          event.preventDefault();
          trigger.current?.closest<HTMLElement>("article")?.focus();
        }}
      >
        {!direct && (
          <DropdownMenuItem asChild>
            <Link href={messageHref(webId)}>
              <MessageSquare size={16} aria-hidden="true" /> Message
            </Link>
          </DropdownMenuItem>
        )}
        <ContactItem webId={webId} name={name} />
        {blocked.ids.has(webId) ? (
          <DropdownMenuItem
            onSelect={() => {
              void setBlocked(webId, false).then(
                () => notify(`${name} is unblocked`),
                () => notify.error("Couldn't unblock. Try again."),
              );
            }}
          >
            <Ban size={16} aria-hidden="true" /> Unblock
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            onSelect={() =>
              askSafety({
                kind: "block",
                webId,
                name,
                returnTo: () =>
                  decorative ? trigger.current?.closest<HTMLElement>("article") : trigger.current,
              })
            }
          >
            <Ban size={16} aria-hidden="true" /> Block
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
