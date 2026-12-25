// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { Ellipsis, Forward, Reply, ReplyAll } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { CREATE_PARAM } from "@/shell/lib/registry";
import { mailErrorMessage, type ReplyMode } from "../lib/client";
import { downloadMessage } from "../state/files";
import { useMail } from "../state/mail-context";
import { useContactPage } from "../state/people";

/** Where a reply, reply-all or forward of a message is composed. */
export function replyHref(iri: string, mode: ReplyMode): string {
  return `/mail/compose?reply=${encodeRef(iri)}&mode=${mode}`;
}

/** What starts a task or an event from a message: its subject, and the way back to it. */
export function takenFrom(subject: string, thread: string): { title: string; description: string } {
  const page = new URL(`/mail/t/${encodeRef(thread)}`, window.location.origin);
  const title = subject === "(No subject)" ? "" : subject;
  return { title, description: `From this email: ${page}` };
}

/**
 * Reply, Reply all and Forward for one message, each opening a prefilled draft, and a menu with
 * what is needed less often. The menu navigates on choice only: a prefetched link would carry the
 * sender's address to the app's own host.
 */
export function ReplyActions({
  iri,
  others,
  sender,
  subject,
  thread,
  details,
  original,
  onPrint,
}: {
  iri: string;
  others: number;
  sender?: { name: string; address?: string } | undefined;
  subject: string;
  /** The conversation it is in. */
  thread: string;
  details: ReactNode;
  /** Where the message is kept as it arrived, when it is. */
  original?: string | undefined;
  /** Prints the conversation. */
  onPrint?: (() => void) | undefined;
}) {
  const router = useRouter();
  const { client } = useMail();
  const downloading = useRef(false);
  const download = async (url: string) => {
    if (downloading.current) return;
    downloading.current = true;
    try {
      await downloadMessage(client, url);
    } catch (error) {
      toast.error(mailErrorMessage(error));
    } finally {
      downloading.current = false;
    }
  };
  const [shown, setShown] = useState(false);
  const email = sender?.address ?? sender?.name;
  const known = email?.includes("@") ? email : undefined;
  const [open, setOpen] = useState(false);
  const contact = useContactPage(known, open);
  const start = (page: string, name: "title" | "name", more = {}) => {
    const { title, description } = takenFrom(subject, thread);
    router.push(`${page}?${new URLSearchParams({ ...more, [name]: title, description })}`);
  };
  return (
    <>
      {shown && details}
      <div className="mail-reply-actions">
        <nav className="mail-reply-actions" aria-label="Answer this message">
          <Button asChild>
            <Link href={replyHref(iri, "reply")}>
              <Reply size={16} className="suite-rtl-mirror" aria-hidden="true" />
              Reply
            </Link>
          </Button>
          {others > 1 && (
            <Button asChild variant="outline">
              <Link href={replyHref(iri, "all")}>
                <ReplyAll size={16} className="suite-rtl-mirror" aria-hidden="true" />
                Reply all
              </Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href={replyHref(iri, "forward")}>
              <Forward size={16} className="suite-rtl-mirror" aria-hidden="true" />
              Forward
            </Link>
          </Button>
        </nav>
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <IconButton label="More about this message" variant="ghost">
              <Ellipsis size={18} aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setShown(!shown)}>
              {shown ? "Hide details" : "Show details"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => start("/tasks/inbox", "title", { [CREATE_PARAM]: "task" })}
            >
              Add to Tasks
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => start("/calendar/e/new", "name")}>
              Create event
            </DropdownMenuItem>
            {known && (
              <>
                {contact ? (
                  <DropdownMenuItem onSelect={() => router.push(contact)}>
                    Open sender in Contacts
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onSelect={() =>
                      router.push(
                        `/contacts/new?${new URLSearchParams({
                          ...(sender?.address ? { name: sender.name } : {}),
                          email: known,
                        })}`,
                      )
                    }
                  >
                    Add sender to Contacts
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() =>
                    router.push(`/mail/search?q=${encodeURIComponent(`from:"${known}"`)}`)
                  }
                >
                  Find mail from this person
                </DropdownMenuItem>
              </>
            )}
            {original && (
              <DropdownMenuItem onSelect={() => void download(original)}>
                Download message
              </DropdownMenuItem>
            )}
            {onPrint && <DropdownMenuItem onSelect={onPrint}>Print conversation</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
