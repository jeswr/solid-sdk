// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, IconButton } from "@jeswr/suite-ui";
import { Users, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { sharedSender } from "@/lib/shared/items";
import { useSharedItems } from "@/lib/shared/use-shared-items";
import { forgetNote, openedNotes } from "../lib/opened-notes";
import { noteHref, noteLink } from "../lib/shared-note";
import { useNotesContext } from "../state/notes-context";

/** Notes other people shared: those opened here before, then those they sent word of. */
export function SharedNotes() {
  const { session } = useNotesContext();
  const inbox = useSharedItems(session);
  const [opened, setOpened] = useState(() => openedNotes(session.webId));
  const known = new Set(opened.map((note) => note.url));
  const sent = inbox.items.filter((item) => {
    if (known.has(item.url)) return false;
    try {
      return noteLink(noteHref(item.url).slice("/notes/n/".length), session.storageUrl).foreign;
    } catch {
      return false;
    }
  });
  const rows = [
    ...opened.map(({ url, title }) => ({ url, name: title, from: url, seen: true })),
    ...sent.map((item) => ({ url: item.url, name: item.name, from: item.url, seen: false })),
  ];
  return (
    <div className="notes-workspace">
      <header className="notes-page-heading">
        <h1>Shared with me</h1>
      </header>
      {inbox.error && (
        <p role="status">
          Couldn't check for newly shared notes.{" "}
          <Button variant="link" onClick={inbox.refresh}>
            Try again
          </Button>
        </p>
      )}
      {rows.length ? (
        <ul className="notes-shared-list" aria-label="Notes shared with you">
          {rows.map(({ url, name, from, seen }) => (
            <li key={url}>
              <Link href={noteHref(url)}>
                <strong dir="auto">{name || "Untitled note"}</strong>
                <span>
                  {sharedSender(from)}
                  {seen ? "" : " · New"}
                </span>
              </Link>
              <IconButton
                label={`Take ${name || "Untitled note"} off this list`}
                variant="ghost"
                onClick={() => {
                  if (seen) {
                    forgetNote(session.webId, url);
                    setOpened(openedNotes(session.webId));
                  }
                  inbox.remove(url);
                }}
              >
                <X size={18} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : inbox.loading ? (
        <p role="status">Looking for shared notes…</p>
      ) : (
        <EmptyState
          variant="first-use"
          icon={<Users size={24} aria-hidden="true" />}
          title="Notes people share with you appear here"
          body="Open the link they send you, and the note stays in this list."
        />
      )}
    </div>
  );
}
