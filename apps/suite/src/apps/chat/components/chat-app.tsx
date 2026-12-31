// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { MessageSquare, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useSearchFocus } from "@/apps/mail/state/search-focus";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { AppFrame, AppHeading, useAppShell } from "@/shell/app-frame";
import { AppSession } from "@/shell/app-session";
import type { LocalSearchItem } from "@/shell/search/local-source";
import { useAppSearchItems } from "@/shell/search/search-context";
import { type ChatClient, classifyChatError, type Room, roomTitle } from "../lib/client";
import { roomSettings } from "../lib/model";
import { personLabel } from "../lib/text";
import {
  ChatProvider,
  useChat,
  useReadPreferences,
  useRoom,
  useRooms,
} from "../state/chat-context";
import { subscribeRemembered, unreachable } from "../state/remembered";
import { searchItems } from "../state/search-items";
import { useChatPreferences } from "../state/settings";
import { useArrivals } from "./arrival";
import { ChatAvatar } from "./avatar";
import { BackgroundWatch, ConversationsNav, ConversationsPage } from "./conversation-list";
import { canRemoveMember, RemoveMember } from "./members";
import { PersonMenu } from "./person-menu";
import { RemoteFailure, roomHost } from "./remote-room";
import { RoomPageRoute } from "./room";
import { RoomAbout } from "./room-about";
import { openRoom, RoomLink } from "./room-link";
import { SafetyDialogs, useHiddenRoom } from "./safety";
import { SharedMedia } from "./shared-media";
import { ChatShortcuts } from "./shortcuts";

export function ChatFailure({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorState
      error={classifyChatError(error)}
      actions={{
        retry,
        reload: retry,
        home: "/chat",
        resolveConflict: retry,
        signIn: retry,
        switchAccount: "/chat",
      }}
    />
  );
}
export function useProfile(webId: string) {
  const { client, session } = useChat();
  const own = webId === session.webId;
  const [loaded, setLoaded] = useState({ webId: "", name: "" });
  useEffect(() => {
    if (!webId || own) return;
    let active = true;
    void client.profile(webId).then((name) => active && setLoaded({ webId, name }));
    return () => {
      active = false;
    };
  }, [client, own, webId]);
  // A name already read shows at once, so names and initials do not flicker between rooms.
  const name = own
    ? session.displayName
    : (client.knownName(webId) ?? (loaded.webId === webId ? loaded.name : ""));
  return { displayName: name, loading: !name && !!webId };
}
/** A person by name; `first` keeps the first word, for a line with little room. */
export function PersonName({ webId, first = false }: { webId: string; first?: boolean }) {
  const { displayName } = useProfile(webId);
  const name = displayName || (webId ? personLabel(webId) : "Unknown author");
  return <>{first && displayName ? name.split(/\s+/)[0] : name}</>;
}
/**
 * One member in the details pane: their profile name, or a plain label while it loads or when
 * the profile has none, never their WebID. Where the host is not already in the label, it is
 * shown under the name so two people with the same name can be told apart.
 */
function MemberRow({ room, webId, actor }: { room: Room; webId: string; actor: string }) {
  const { displayName } = useProfile(webId);
  const colour = room.participants?.find((visit) => visit.webId === webId)?.colour;
  const name = displayName || personLabel(webId);
  const { blocked } = useChat();
  const host = URL.canParse(webId) ? new URL(webId).host : "";
  return (
    <li>
      <div className="chat-member-row">
        {colour && (
          <span
            aria-hidden="true"
            data-chat-colour=""
            style={{ backgroundColor: colour, width: "0.5rem", alignSelf: "stretch" }}
          />
        )}
        <ChatAvatar id={webId} name={name} />
        <div className="chat-member-name">
          <PersonMenu webId={webId} name={name} direct={room.isDirect}>
            <strong>{name}</strong>
          </PersonMenu>
          {webId === actor && <span className="chat-member-host">You</span>}
          {host && !name.includes(host) && <span className="chat-member-host">{host}</span>}
          {blocked.ids.has(webId) && <span className="chat-member-host">Blocked</span>}
        </div>
      </div>
      {canRemoveMember(room, actor, webId) && (
        <RemoveMember room={room} webId={webId} name={name} />
      )}
    </li>
  );
}
export function RoomName({ room }: { room: Room }) {
  const { session } = useChat();
  return room.isDirect ? (
    <PersonName webId={room.members.find((id) => id !== session.webId) ?? session.webId} />
  ) : (
    roomTitle(room)
  );
}
export function ChatEmpty() {
  const inShell = useAppShell();
  return (
    <div className="chat-state">
      <AppHeading {...(inShell ? { className: "sr-only" } : {})}>Chat</AppHeading>
      <h2 className="sr-only">Conversations</h2>
      <EmptyState
        title="No conversations yet"
        body="Message one person or start a room for a group. Your messages live in your pod."
        icon={<MessageSquare aria-hidden="true" />}
        primaryAction={
          <Button asChild>
            <RoomLink href="/chat/new">Start a conversation</RoomLink>
          </Button>
        }
      />
    </div>
  );
}
/** On a phone the frame's button is hidden: there the conversation's name opens the details. */
const focusDetailsToggle = () => {
  for (const opener of document.querySelectorAll<HTMLElement>(
    'button[aria-label="Toggle details pane"], .chat-room-name',
  )) {
    opener.focus();
    if (document.activeElement === opener) return;
  }
};
function Details({ url }: { url: string }) {
  const { client, setDetails, session } = useChat();
  const narrow = useNarrow();
  const pane = useRef<HTMLDivElement>(null);
  // Closing the pane takes the keyboard back to the button that opens it.
  useLayoutEffect(() => {
    const node = pane.current;
    return () => {
      if (node?.contains(document.activeElement)) focusDetailsToggle();
      // On a phone the pane is a dialog, which keeps the focus until it is gone.
      if (narrow)
        setTimeout(() => {
          const at = document.activeElement;
          if (!at || at === document.body || at.closest('[role="dialog"]')) focusDetailsToggle();
        });
    };
  }, [narrow]);
  const room = useRoom(url);
  const failure = (error: unknown, retry: () => void) =>
    client.canOpen(url) ? (
      <ChatFailure error={error} retry={retry} />
    ) : (
      <RemoteFailure url={url} error={error} retry={retry} />
    );
  return (
    <div ref={pane} className="chat-details">
      <div className="chat-details-heading">
        {/* On a phone the pane is a dialog, which already has this as its name and heading. */}
        {narrow ? <p aria-hidden="true">Conversation details</p> : <h2>Conversation details</h2>}
        <IconButton
          label="Close details"
          variant="ghost"
          onClick={() => {
            // Not every browser focuses a button that is clicked.
            focusDetailsToggle();
            setDetails(false);
          }}
        >
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      {room.data && !room.data.isDirect && <RoomAbout room={room.data} />}
      {room.data?.remote && (
        <p className="chat-hint">
          Kept at {roomHost(url)}. Whoever runs that pod can read and change everything in it.
        </p>
      )}
      <h3>{room.data?.solidOs ? "Participants" : "Members"}</h3>
      {room.data?.solidOs && <p className="chat-hint">Others may have access.</p>}
      {room.status === "error" && !room.data ? (
        failure(room.error, room.retry)
      ) : (
        <ul>
          {(room.data?.participants?.map((person) => person.webId) ?? room.data?.members)?.map(
            (webId) => (
              <MemberRow key={webId} room={room.data as Room} webId={webId} actor={session.webId} />
            ),
          )}
        </ul>
      )}
      <SharedMedia
        url={url}
        room={room.data}
        // The same pod not answering is said once, above.
        failure={(error, retry) =>
          !(room.status === "error" && !room.data) && failure(error, retry)
        }
      />
    </div>
  );
}
/** The pod account whose Chat last mounted in this tab: toasts are global and outlive a remount. */
let toastAccount: string | undefined;
/** A toast raised for one pod account must not stay on screen under the next. */
export function useAccountToasts(webId: string, storageUrl: string) {
  useEffect(() => {
    const identity = JSON.stringify([webId, storageUrl]);
    if (toastAccount !== undefined && toastAccount !== identity) toast.dismiss();
    toastAccount = identity;
  }, [webId, storageUrl]);
}
/** Lets the header's box list matching conversations, people and messages while someone types. */
function HeaderSearch() {
  const { client, session, remote, blocked } = useChat();
  const hidden = useHiddenRoom();
  const [found, setFound] = useState<{ client: ChatClient; items: LocalSearchItem[] }>();
  const gather = () => {
    const items = searchItems(client, remote, hidden, blocked.ids);
    if (items) setFound({ client, items });
    return !!items;
  };
  useSearchFocus(gather);
  const latest = useRef(gather);
  useEffect(() => {
    latest.current = gather;
  });
  // What Chat reads while someone is in the box is found too, such as a message sent just before.
  useEffect(
    () =>
      subscribeRemembered(() => {
        if (document.activeElement?.matches("input[data-global-search]")) latest.current();
      }),
    [],
  );
  useAppSearchItems(session.webId, "chat", found?.client === client ? found.items : undefined);
  return null;
}
function Chrome({ children }: { children: ReactNode }) {
  const { client, details, setDetails, currentRoom, session } = useChat();
  // A room in another pod shows nothing beside it until it is open.
  const shown =
    currentRoom && (client.canOpen(currentRoom) || client.grants.isOpen(currentRoom))
      ? currentRoom
      : undefined;
  const inShell = useAppShell();
  // Below that width the list, which listens for new messages, is a page of its own.
  const narrow = useNarrow();
  const pathname = useRoutePathname();
  useArrivals(pathname);
  useAccountToasts(session.webId, session.storageUrl);
  return (
    <AppFrame
      app="chat"
      flush
      search={{
        placeholder: "Search messages",
        action: "/chat/search",
        scopeLabel: "in Chat",
        query: useSearchParams().get("q") ?? "",
        suggest: true,
      }}
      context={!inShell && <span className="chat-app-title">Chat</span>}
      sidebar={<ConversationsNav />}
      details={shown && details ? <Details url={shown} /> : undefined}
      detailsTitle="Conversation details"
      {...(shown ? { detailsOpen: details } : {})}
      onDetailsOpenChange={setDetails}
      onDetailsClose={() => setDetails(false)}
    >
      <HeaderSearch />
      <ChatShortcuts />
      <SafetyDialogs />
      {narrow && pathname !== "/chat" && <BackgroundWatch />}
      {/* A conversation is shown by its address alone, whichever page it was opened from. */}
      {pathname.startsWith("/chat/r/") ? <RoomPageRoute /> : children}
    </AppFrame>
  );
}
export function ChatApp({ children }: { children: ReactNode }) {
  return (
    <AppSession name="Chat" className="chat-state" retry>
      {(session) => (
        <ChatProvider session={session}>
          <Chrome>{children}</Chrome>
        </ChatProvider>
      )}
    </AppSession>
  );
}

const narrowQuery = "(max-width: 1023px)";
const subscribeNarrow = (listener: () => void) => {
  const media = window.matchMedia(narrowQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
/** Below the shell's docked sidebar: the conversation list is a page of its own. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(narrowQuery).matches,
    () => false,
  );
}

/** `/chat`: the list where the sidebar is hidden, the latest conversation beside it otherwise. */
export function ChatLanding() {
  return useNarrow() ? <ConversationsPage /> : <OpenLatestRoom />;
}
function OpenLatestRoom() {
  const rooms = useRooms();
  const preferences = useReadPreferences();
  const settings = useChatPreferences()?.settings;
  const hidden = useHiddenRoom();
  // While the pod can't be reached, what is known of the conversations is enough to open one.
  const known = unreachable(rooms) && !!rooms.data;
  const ready =
    (rooms.status === "ready" || known) &&
    (preferences.status === "ready" || unreachable(preferences));
  const all = rooms.data ?? [];
  // Chat opens at a conversation it can show, not at a question about another pod.
  const readable = all.filter((room) => !("error" in room) && !hidden(room));
  const active = readable.filter((room) => !roomSettings(settings, room.url).archived);
  const joined = active.length
    ? active
    : readable.length
      ? readable
      : all.filter((room) => !hidden(room));
  const mostRecent = [...(preferences.data ?? [])]
    .filter((marker) => joined.some((room) => room.url === marker.roomId))
    .sort((a, b) => (b.lastRead ?? -Infinity) - (a.lastRead ?? -Infinity))[0]?.roomId;
  const target = mostRecent ?? joined[0]?.url;
  useEffect(() => {
    if (ready && target) openRoom(`/chat/r/${encodeRef(target)}`, { replace: true });
  }, [ready, target]);
  if (rooms.status === "error" && !known)
    return <ChatFailure error={rooms.error} retry={rooms.retry} />;
  if (preferences.status === "error" && !ready)
    return <ChatFailure error={preferences.error} retry={preferences.retry} />;
  return ready && !target ? (
    <ChatEmpty />
  ) : (
    <div className="chat-state">
      <LoadingSkeleton preset="list" label="Loading conversations" />
    </div>
  );
}
