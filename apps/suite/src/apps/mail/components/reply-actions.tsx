// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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

const conversation = (thread: string) =>
  new URL(`/mail/t/${encodeRef(thread)}`, window.location.origin);

/** One paragraph of the sender's own words, with room for a short greeting. */
function excerpt(text: string): string {
  const [first = "", next] = text
    .slice(0, 2000)
    .trim()
    .split(/\n\s*\n/, 2);
  const paragraph = first.length < 40 && next ? `${first} ${next}` : first;
  const line = paragraph.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
  const chars = Array.from(line);
  return chars.length > 160 ? `${chars.slice(0, 159).join("").trimEnd()}…` : line;
}

/** Calendar accepts lists. One sender can suggest at most one guest, never a list of addresses. */
function eventGuest(address: string | undefined): string | undefined {
  if (!address) return undefined;
  if (address.length <= 254 && /^[\w.+!'-]+@[\w-]+(?:\.[\w-]+)+$/.test(address)) return address;
  if (
    address.length > 2000 ||
    !/^https?:\/\//i.test(address) ||
    /[\s\p{Cc}\\?,;]/u.test(address) ||
    !URL.canParse(address)
  )
    return undefined;
  const url = new URL(address);
  return url.username || url.password ? undefined : url.href;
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
  text = "",
  thread,
  details,
  original,
  onPrint,
}: {
  iri: string;
  others: number;
  sender?: { name: string; address?: string } | undefined;
  subject: string;
  /** Plain text without quoted history or a signature. */
  text?: string;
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
  const title = subject === "(No subject)" ? "" : subject;
  const startTask = () => {
    const params = new URLSearchParams({
      [CREATE_PARAM]: "task",
      title,
      description: `From this email: ${conversation(thread)}`,
    });
    router.push(`/tasks/inbox?${params}`);
  };
  const startEvent = () => {
    const name = title
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(?:re\s*:\s*)+/i, "");
    const people = eventGuest(email);
    const params = new URLSearchParams({
      name: Array.from(name).slice(0, 500).join(""),
      ...(people ? { people } : {}),
      text: [excerpt(text), `Open the email: ${conversation(thread)}`].filter(Boolean).join("\n\n"),
    });
    router.push(`/calendar/e/new?${params}`);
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
            <DropdownMenuItem onSelect={startTask}>Add to Tasks</DropdownMenuItem>
            <DropdownMenuItem onSelect={startEvent}>Create event</DropdownMenuItem>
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
