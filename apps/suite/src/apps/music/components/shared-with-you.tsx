// AUTHORED-BY Claude Opus 5.6
"use client";
/** The part of the sidebar with the lists that other people shared. */
import { ListMusic } from "lucide-react";
import Link from "next/link";
import { useRoutePathname } from "@/lib/route-params";
import type { PodSession } from "@/lib/session/pod-session";
import { sharedHref } from "../lib/shared/address";
import { useSharedLists } from "../state/use-shared-lists";

export function SharedWithYou({ session }: { session: PodSession }) {
  const pathname = useRoutePathname();
  const { lists, names } = useSharedLists(session);
  if (!lists.length) return null;
  return (
    <>
      <div className="mus-sidebar-heading">
        <h2 id="mus-shared-with-you">Shared with you</h2>
      </div>
      <ul aria-labelledby="mus-shared-with-you">
        {lists.map(({ url, name, by }) => {
          const href = sharedHref(url);
          const sharer = by && names.get(by);
          return (
            <li key={url}>
              <Link
                href={href}
                aria-current={pathname === href ? "page" : undefined}
                title={sharer ? `${name}, shared by ${sharer}` : name}
              >
                <ListMusic size={16} aria-hidden="true" />
                <span className="mus-truncate">{name}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
