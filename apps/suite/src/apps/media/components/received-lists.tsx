// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Lists that other people shared: those the reader was told about, and those opened here. */
import { IconButton } from "@jeswr/suite-ui";
import { LayoutList, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { forgetOpenedItem, readOpenedItems } from "@/lib/other-pods/opened-items";
import type { PodSession } from "@/lib/session/pod-session";
import { useSharedItems } from "@/lib/shared/use-shared-items";
import { isSharedList, sharedHref } from "../lib/shared/address";
import { openedKey } from "../lib/shared/open";

const device = () => localStorage;
export function ReceivedLists({ session }: { session: PodSession }) {
  const { items, remove } = useSharedItems(session);
  const key = openedKey(session.webId, session);
  const [opened, setOpened] = useState(() => readOpenedItems(device, key));
  const lists = new Map<string, { name: string; owner?: string }>();
  for (const { url, name } of items)
    if (isSharedList(url) && !url.startsWith(session.storageUrl)) lists.set(url, { name });
  // The name that the list itself had is better than the one in a message about it.
  for (const { url, name, owner } of opened)
    if (isSharedList(url)) lists.set(url, { name, ...(owner ? { owner } : {}) });
  if (!lists.size) return null;
  return (
    <section aria-labelledby="media-received" className="media-received">
      <h2 id="media-received">Shared with you</h2>
      <ul>
        {[...lists].map(([url, { name, owner }]) => (
          <li key={url}>
            <LayoutList size={18} aria-hidden="true" />
            <span className="media-row-main">
              <Link href={sharedHref(url)} className="media-row-title">
                {name || "Untitled list"}
              </Link>
              <span className="media-small">
                {owner ? `${owner} (${new URL(url).host})` : new URL(url).host}
              </span>
            </span>
            <IconButton
              variant="ghost"
              label={`Remove ${name || "this list"} from here`}
              onClick={() => {
                remove(url);
                setOpened(forgetOpenedItem(device, key, url));
              }}
            >
              <X size={16} aria-hidden="true" />
            </IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
