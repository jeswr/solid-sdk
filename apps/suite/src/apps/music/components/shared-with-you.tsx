// AUTHORED-BY Claude Opus 5.6
"use client";
/** The lists that other people shared, in the sidebar and beside one's own playlists. */
import { ListMusic } from "lucide-react";
import Link from "next/link";
import { useRoutePathname } from "@/lib/route-params";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { sharedHref } from "../lib/shared/address";
import { useSharedLists } from "../state/use-shared-lists";
import { PlaylistArtwork } from "./artwork";
import { Card } from "./cards";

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

/** Phones hide the sidebar, so the page of playlists has them too. */
export function SharedPlaylists() {
  const state = usePodSessionState();
  return state.status === "ready" ? <Received session={state.session} /> : null;
}
function Received({ session }: { session: PodSession }) {
  const { lists, names } = useSharedLists(session);
  if (!lists.length) return null;
  return (
    <section className="mus-section mus-section-next" aria-labelledby="mus-received-title">
      <div className="mus-section-head">
        <h2 id="mus-received-title">Shared with you</h2>
      </div>
      <ul className="mus-card-grid" aria-labelledby="mus-received-title">
        {lists.map(({ url, name, by }) => (
          <Card
            key={url}
            href={sharedHref(url)}
            name={name}
            detail={`From ${(by && names.get(by)) ?? new URL(url).host}`}
            tracks={[]}
          >
            <PlaylistArtwork id={url} covers={[]} />
          </Card>
        ))}
      </ul>
    </section>
  );
}
