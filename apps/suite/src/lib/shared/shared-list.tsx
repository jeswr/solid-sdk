// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type SharedItem, sharedItemName } from "@jeswr/suite-sdk/shared";
import { AppIcon, Badge, Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { sharedCalendarHref } from "@/apps/calendar/state/shared-link";
import { useHomeSession } from "@/apps/home/components/home-app";
import { relativeTime } from "@/apps/home/state/presentation";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { resolveDisplayName } from "@/lib/profile/display-name";
import { sharedItemHref, sharedSender, sharedThing } from "./items";

/** The roles the suite sends, with the scope it may add (the inbox cuts a long one short with `…`). */
const ROLE = /^(viewer|commenter|editor|manager|owner)(?: \(direct role on [^()]*[)…])?$/i;

function knownRole(role: string): string | undefined {
  const name = ROLE.exec(role)?.[1]?.toLowerCase();
  return name && name[0]?.toUpperCase() + name.slice(1);
}

/** A whitespace-only name (a URL ending `%20`, say) would leave the link with no accessible name. */
export function rowName(item: SharedItem): string {
  return item.name.trim() || sharedItemName(item.url).trim() || new URL(item.url).hostname;
}

/**
 * Who says they shared it. A real sender is an unchecked claim, so only the address's host is
 * shown and nothing is fetched from it; the demo's people have names in the demo itself.
 */
function Sender({ webId }: { webId: string }) {
  const session = useHomeSession();
  const demo = session.mode === "demo" && isDemoAddress(webId);
  const [name, setName] = useState<string>();
  useEffect(() => {
    if (!demo) return;
    let live = true;
    void resolveDisplayName(session, webId).then((value) => {
      if (live) setName(value);
    });
    return () => {
      live = false;
    };
  }, [demo, session, webId]);
  return demo ? (name ?? "Someone") : sharedSender(webId);
}

/** "Bob Meadow shared a document · 1 hour ago". */
function Story({ item }: { item: SharedItem }) {
  const { mode } = useHomeSession();
  const thing = sharedThing(item);
  const time = item.sharedAt && Number.isFinite(Date.parse(item.sharedAt)) ? item.sharedAt : "";
  return (
    <p className="hm-muted">
      {item.sharedBy ? (
        <>
          <Sender webId={item.sharedBy} /> shared {thing}
        </>
      ) : item.source === "inbox" ? (
        `Someone shared ${thing}`
      ) : (
        `You opened ${thing}`
      )}
      {/* The one mismatch worth naming: a sender announcing something kept somewhere else. */}
      {item.fromAnotherPod && mode !== "demo" ? ` · kept on ${new URL(item.url).host}` : ""}
      {time ? (
        <>
          {" "}
          · <time dateTime={time}>{relativeTime(time, Date.now())}</time>
        </>
      ) : null}
    </p>
  );
}

/**
 * After a Remove, focus moves to the link of the row that took its place (or the row above it
 * when the last row went), so it never falls to the page body (504-F9). When no row is left the
 * list unmounts and its owner places focus.
 */
export function SharedList({
  items,
  remove,
  storageUrl,
}: {
  items: readonly SharedItem[];
  remove?: (url: string) => void;
  storageUrl?: string;
}) {
  const note = useId();
  const list = useRef<HTMLUListElement>(null);
  const [removed, setRemoved] = useState<{ index: number; url: string }>();
  useEffect(() => {
    // Wait for the row to leave: focusing its own link would lose focus again on unmount.
    if (!removed || items.some((item) => item.url === removed.url)) return;
    setRemoved(undefined);
    const links = (list.current as HTMLUListElement).querySelectorAll<HTMLAnchorElement>(
      "a.shared-name",
    );
    links[Math.min(removed.index, links.length - 1)]?.focus();
  }, [items, removed]);
  const claims = items.some((item) => item.sharedBy || item.role);
  return (
    <>
      {claims ? (
        <p id={note} className="hm-muted">
          Senders and roles are what the sharer says. They haven't been checked.
        </p>
      ) : null}
      <ul
        ref={list}
        className="shared-list"
        aria-label="Shared items"
        aria-describedby={claims ? note : undefined}
      >
        {items.map((item, index) => (
          <li key={item.url} className="shared-row">
            <AppIcon app={item.app} size={32} decorative />
            <div className="shared-details">
              <Link href={sharedItemHref(item, storageUrl)} className="shared-name">
                {rowName(item)}
              </Link>
              <Story item={item} />
              {item.app === "calendar" ? (
                <p className="hm-muted">
                  {item.kind === "event" ? (
                    "One event opens as a file in Drive."
                  ) : (
                    <Link href={sharedCalendarHref(item.url)}>Open in Calendar</Link>
                  )}
                </p>
              ) : null}
            </div>
            {item.role ? (
              // Free text from the sender: only the roles we use look like a role.
              knownRole(item.role) ? (
                <Badge variant="secondary">{knownRole(item.role)}</Badge>
              ) : (
                <span className="hm-muted">Says: “{item.role}”</span>
              )
            ) : null}
            {remove ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove ${rowName(item)} from Shared with me`}
                onClick={() => {
                  setRemoved({ index, url: item.url });
                  remove(item.url);
                }}
              >
                Remove
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
