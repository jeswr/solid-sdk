// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { type SharedItem, sharedItemName } from "@jeswr/suite-sdk/shared";
import { AppIcon, Badge, Button } from "@jeswr/suite-ui";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { appLabel, sharedItemHref, sharedSender } from "./items";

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
              <p className="hm-muted">
                {new URL(item.url).host} · {appLabel(item.app)}
                {item.sharedBy ? ` · from ${sharedSender(item.sharedBy)}` : ""}
                {item.fromAnotherPod ? " · not on the sender's pod" : ""}
                {item.sharedAt && Number.isFinite(Date.parse(item.sharedAt)) ? (
                  <>
                    {" "}
                    ·{" "}
                    <time dateTime={item.sharedAt}>
                      {new Date(item.sharedAt).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </time>
                  </>
                ) : (
                  " · Date unknown"
                )}
              </p>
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
