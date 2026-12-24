// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { trimIds } from "@/lib/account-id-set";
import { encodeRef } from "@/lib/refs";
import { classifyChatError, type Invitation, remoteRoom } from "../lib/client";
import { useAsync, useChat } from "../state/chat-context";
import {
  DISMISSALS_CHANGED,
  INVITATIONS_JOINED,
  invitationDismissalKey,
  invitationDismissals,
  MAX_DISMISSALS,
} from "../state/local-state";
import { nameWithoutAsking } from "./remote-room";

/** Unverified rows listed before "Show all"; verified rows are always listed. */
const MAX_UNVERIFIED_SHOWN = 20;
/** How often the inbox is looked at while Chat is on screen. */
const INVITATION_POLL_MS = 120_000;

function senderHost({ actor, senders }: Invitation): string {
  // Several Offers name this room with different senders: none of the claims is singled out.
  if (senders) return `Invitations claim ${senders} different senders`;
  try {
    const url = new URL(actor ?? "");
    return ["https:", "http:"].includes(url.protocol) && url.host
      ? `Invitation claims to be from ${url.host}`
      : "Unknown sender";
  } catch {
    return "Unknown sender";
  }
}
/**
 * Why the inbox could not be read. A listing refused with 401 or 403 rejects (fail closed, never
 * an empty list), so it gets its own wording instead of an invitation-free panel (sst-8z7s).
 */
function failureText(error: unknown): string {
  switch (classifyChatError(error)) {
    case "reauth":
      return "Couldn't load invitations: sign in again to read your inbox.";
    case "forbidden":
      return "Couldn't load invitations: this account isn't allowed to read its inbox.";
    default:
      return "Couldn't load invitations.";
  }
}
/** Host and room slug: short enough to tell rows apart in a button name. */
function roomLabel(room: string): string {
  const url = new URL(room);
  return `${url.host}/${url.pathname.split("/").at(-2)}`;
}
/** Checked rows only: the room exists in the user's pod and lists a claimed sender. */
function InvitationRow({ invitation, dismiss }: { invitation: Invitation; dismiss(): void }) {
  const name =
    invitation.name || `Room invitation (${new URL(invitation.room).pathname.split("/").at(-2)})`;
  return (
    <li className="chat-invitation" data-room={invitation.room} data-verified="true">
      <Link href={`/chat/r/${encodeRef(invitation.room)}`} className="chat-room-link">
        {name}
      </Link>
      <p className="chat-hint">{senderHost(invitation)}</p>
      <div className="chat-invitation-actions">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Dismiss invitation to ${name}`}
          onClick={dismiss}
        >
          Dismiss
        </Button>
        <BlockSender invitation={invitation} />
      </div>
    </li>
  );
}
/**
 * Rows Chat could not check. A room in another pod links to the page that asks before anything is
 * requested from it; an own-pod claim whose room could not be read is no link. Both print host
 * and slug only, never the poster's whole URL.
 */
function UncheckedInvitationRow({
  invitation,
  own,
  dismiss,
}: {
  invitation: Invitation;
  own: boolean;
  dismiss(): void;
}) {
  const { client } = useChat();
  const linked = remoteRoom(invitation.room, client.storageUrl) !== undefined;
  return (
    <li className="chat-invitation" data-room={invitation.room} data-verified="false">
      {linked ? (
        <Link href={`/chat/r/${encodeRef(invitation.room)}`} className="chat-room-link">
          Room invitation ({roomLabel(invitation.room)})
        </Link>
      ) : (
        <span style={{ overflowWrap: "anywhere" }}>
          Room invitation ({roomLabel(invitation.room)}), not checked
        </span>
      )}
      <p className="chat-hint">{senderHost(invitation)}</p>
      <p className="chat-hint">
        {own
          ? "Opens once Chat can check this room in your pod"
          : linked
            ? "Kept in another pod. Chat asks before opening it."
            : "Chat can't open this address"}
      </p>
      <div className="chat-invitation-actions">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Dismiss invitation to ${roomLabel(invitation.room)}`}
          onClick={dismiss}
        >
          Dismiss
        </Button>
        <BlockSender invitation={invitation} />
      </div>
    </li>
  );
}
/** Block the one person an invitation names; several names are nobody in particular. */
function BlockSender({ invitation: { actor } }: { invitation: Invitation }) {
  const { client, session, askSafety } = useChat();
  if (!actor || actor === session.webId || !URL.canParse(actor)) return null;
  const name = nameWithoutAsking(client, actor);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Block ${name}`}
      onClick={(event) => {
        const button = event.currentTarget;
        askSafety({ kind: "block", webId: actor, name, claimed: true, returnTo: () => button });
      }}
    >
      Block
    </Button>
  );
}
/** More than three rows collapse behind their count. */
function Collapsed({ summary, children }: { summary: string; children: ReactNode[] }) {
  const list = <ul>{children}</ul>;
  return children.length > 3 ? (
    <details>
      <summary>
        {children.length} {summary}
      </summary>
      {list}
    </details>
  ) : (
    list
  );
}
export function Invitations() {
  const { client, session, blocked } = useChat();
  const polled = session.mode !== "demo";
  // Sidebar and drawer copies share the client's in-flight scan, room checks included.
  const result = useAsync(
    useCallback((signal) => client.invitations({ signal }), [client]),
    false,
  );
  const store = useMemo(() => invitationDismissals(session.webId), [session.webId]);
  const [dismissals, setDismissals] = useState(() => ({ store, rooms: store.load() }));
  const hidden = dismissals.store === store ? dismissals.rooms : store.load();
  // Held per account, so a revealed list never carries over to another account's rows.
  const [revealed, setShowAll] = useState<string>();
  const showAll = revealed === session.webId;
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nextFocus = useRef<string | null | undefined>(undefined);
  // After the last dismissal, focus lands on the heading; the empty section goes once it leaves.
  const [retainHeading, setRetainHeading] = useState<string>();
  const headingId = useId();
  useEffect(() => {
    const sync = (event: Event) => {
      if (
        event.type === "storage" &&
        (event as StorageEvent).key !== invitationDismissalKey(session.webId)
      )
        return;
      const detail = (event as CustomEvent<{ webId: string; rooms: string[] }>).detail;
      if (event.type === DISMISSALS_CHANGED && detail?.webId !== session.webId) return;
      setDismissals({ store, rooms: detail?.rooms ? new Set(detail.rooms) : store.load() });
    };
    const joined = (event: Event) => {
      if ((event as CustomEvent).detail.webId === session.webId) result.retry();
    };
    window.addEventListener(DISMISSALS_CHANGED, sync);
    window.addEventListener("storage", sync);
    window.addEventListener(INVITATIONS_JOINED, joined);
    return () => {
      window.removeEventListener(DISMISSALS_CHANGED, sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener(INVITATIONS_JOINED, joined);
    };
  }, [session.webId, store, result.retry]);
  useEffect(() => {
    let lastRefresh = Date.now();
    const focus = () => {
      if (Date.now() - lastRefresh < 30_000) return;
      lastRefresh = Date.now();
      result.retry();
    };
    window.addEventListener("focus", focus);
    // Chat left open still finds an invitation that arrives; a demo pod receives none.
    const poll = setInterval(() => {
      if (polled && document.visibilityState === "visible") focus();
    }, INVITATION_POLL_MS);
    return () => {
      window.removeEventListener("focus", focus);
      clearInterval(poll);
    };
  }, [result.retry, polled]);
  // The activated button leaves the page: focus moves to the first revealed row.
  useEffect(() => {
    if (!showAll) return;
    const target = section.current?.querySelector<HTMLElement>(
      ".chat-invitations-more a, .chat-invitations-more button",
    );
    (target ?? section.current?.querySelector<HTMLElement>(".chat-invitations-more"))?.focus();
  }, [showAll]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dismissal commits remove the focused row before focus moves.
  useEffect(() => {
    if (nextFocus.current === undefined) return;
    const row = Array.from(
      section.current?.querySelectorAll<HTMLElement>("[data-room]") ?? [],
    ).find((row) => row.dataset.room === nextFocus.current);
    const collapsed = row?.closest("details")?.open === false;
    const target = (!collapsed && row?.querySelector<HTMLElement>("a, button")) || heading.current;
    target?.focus();
    nextFocus.current = undefined;
  }, [dismissals]);
  // A row is dismissed by the inbox items behind it, so a later Offer for the room shows it
  // again (sst-ndcw F8). A scan that names no items falls back to the room URL.
  const keysFor = (room: string): string[] => {
    const items = result.data?.notifications?.[room];
    return items?.length ? items : [room];
  };
  const latest = useRef(hidden);
  latest.current = hidden;
  // Dismissals apply first, so dismissed rows never take a place in what is shown. A stored
  // room URL (the form saved before item keys) also hides its row until it is migrated below.
  const live =
    result.data?.invitations.filter(
      (invitation) =>
        !(invitation.actor && blocked.ids.has(invitation.actor)) &&
        !hidden.has(invitation.room) &&
        !keysFor(invitation.room).every((key) => hidden.has(key)),
    ) ?? [];
  const unverified = live.filter((invitation) => !invitation.verified);
  const overflow = unverified.slice(MAX_UNVERIFIED_SHOWN);
  const folded = new Set(overflow.map((invitation) => invitation.room));
  const visible = live.filter((invitation) => !folded.has(invitation.room));
  // Only checked rows are links. Unchecked own-pod claims are listed with the other unchecked
  // rows, after every checked one.
  const own = visible.filter((invitation) => invitation.verified);
  const foreign = visible.filter((invitation) => !invitation.verified);
  const rest = showAll ? overflow : [];
  const dismiss = (rooms: string[]) => {
    const rows = Array.from(section.current?.querySelectorAll<HTMLElement>("[data-room]") ?? []);
    const index = rows.findIndex((row) => row.dataset.room === rooms[0]);
    nextFocus.current =
      rows.slice(index + 1).find((row) => !rooms.includes(row.dataset.room as string))?.dataset
        .room ?? null;
    if (nextFocus.current === null) setRetainHeading(session.webId);
    // Keys the current scan still returns are never evicted; only others are trimmed.
    const inScan = new Set(result.data?.invitations.flatMap(({ room }) => keysFor(room)));
    const keys = rooms.flatMap(keysFor);
    const saved = new Set(trimIds([...hidden, ...keys], MAX_DISMISSALS, inScan));
    store.save(saved, inScan);
    commit(saved);
    toast(rooms.length === 1 ? "Invitation dismissed" : `${rooms.length} invitations dismissed`, {
      action: {
        label: "Undo",
        onClick: () => {
          const undone = new Set(keys);
          store.remove?.(undone);
          commit(new Set([...latest.current].filter((key) => !undone.has(key))));
        },
      },
    });
  };
  const commit = (saved: Set<string>) => {
    setDismissals({ store, rooms: saved });
    window.dispatchEvent(
      new CustomEvent(DISMISSALS_CHANGED, { detail: { webId: session.webId, rooms: [...saved] } }),
    );
  };
  // Legacy dismissals name the room URL. The first scan that names the room's inbox items
  // replaces the URL with exactly those items, so an Offer that arrives after the migration
  // brings the row back. Conservative: Offers that arrived between the dismissal and the
  // migration cannot be told apart from the dismissed one, and stay dismissed with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keysFor and commit read this render's scan and store.
  useEffect(() => {
    const notifications = result.data?.notifications ?? {};
    const legacy = new Set(
      result.data?.invitations
        .map(({ room }) => room)
        .filter((room) => hidden.has(room) && notifications[room]?.length),
    );
    if (!legacy.size) return;
    const inScan = new Set(result.data?.invitations.flatMap(({ room }) => keysFor(room)));
    const kept = [...hidden].filter((key) => !legacy.has(key));
    const saved = new Set(
      trimIds([...kept, ...[...legacy].flatMap(keysFor)], MAX_DISMISSALS, inScan),
    );
    store.remove?.(legacy);
    store.save(saved, inScan);
    commit(saved);
  }, [result.data, hidden, store]);
  const failure = result.status === "error" && (
    <p className="chat-hint" role="status">
      {failureText(result.error)}{" "}
      <Button variant="ghost" size="sm" onClick={result.retry}>
        Retry invitations
      </Button>
    </p>
  );
  // Static text only: nothing from the inbox reaches a notice (counts are computed here).
  const notices = [
    result.data?.listingCut && (
      <p key="scan" className="chat-hint" role="status">
        Your inbox is too large to read in full, so some invitations can't be shown. Clearing out
        old inbox items lets the rest show.
      </p>
    ),
    result.data?.truncated && !result.data.listingCut && (
      <p key="scan" className="chat-hint" role="status">
        The inbox scan was cut off, so some invitations may not be shown yet. Each scan reads
        further.{" "}
        <Button variant="ghost" size="sm" onClick={result.retry}>
          Read more
        </Button>
      </p>
    ),
    result.data?.ownUnchecked && (
      <p key="own" className="chat-hint" role="status">
        Invitations to rooms in your pod could not be checked.
      </p>
    ),
    overflow.length > 0 && !showAll && (
      <div key="more">
        {/* The count changes with every dismissal, so it stays out of the live region: the
            announcement is the same sentence throughout and is made once. */}
        <p className="chat-hint">{overflow.length} more unverified invitations are hidden.</p>
        <p className="sr-only" role="status">
          More unverified invitations are hidden.
        </p>
        <Button variant="ghost" size="sm" onClick={() => setShowAll(session.webId)}>
          Show all
        </Button>
      </div>
    ),
  ].filter(Boolean);
  if (!visible.length && !rest.length && retainHeading !== session.webId && !notices.length)
    return failure || null;
  return (
    <section ref={section} aria-labelledby={headingId}>
      <h2 ref={heading} id={headingId} tabIndex={-1} onBlur={() => setRetainHeading(undefined)}>
        Invitations
      </h2>
      {!!own.length && (
        <Collapsed summary="room invitations in your pod">
          {own.map((invitation) => (
            <InvitationRow
              key={invitation.room}
              invitation={invitation}
              dismiss={() => dismiss([invitation.room])}
            />
          ))}
        </Collapsed>
      )}
      {!!foreign.length && (
        <Collapsed summary="invitations that could not be checked">
          {foreign.map((invitation) => (
            <UncheckedInvitationRow
              key={invitation.room}
              invitation={invitation}
              own={client.canOpen(invitation.room)}
              dismiss={() => dismiss([invitation.room])}
            />
          ))}
        </Collapsed>
      )}
      {!!rest.length && (
        <ul
          className="chat-invitations-more"
          tabIndex={-1}
          aria-label="More unverified invitations"
          style={{ maxHeight: "24rem", overflowY: "auto" }}
        >
          {rest.map((invitation) => (
            <UncheckedInvitationRow
              key={invitation.room}
              invitation={invitation}
              own={client.canOpen(invitation.room)}
              dismiss={() => dismiss([invitation.room])}
            />
          ))}
        </ul>
      )}
      {/* After every row it covers, the revealed ones included. */}
      {visible.length + rest.length > 3 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => dismiss([...visible, ...rest].map((invitation) => invitation.room))}
        >
          Dismiss all {visible.length + rest.length} invitations
        </Button>
      )}
      {notices}
      {failure}
    </section>
  );
}
