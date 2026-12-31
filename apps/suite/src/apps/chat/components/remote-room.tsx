// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { OpenSharedLink } from "@/components/open-shared-link";
import { sessionToast } from "@/lib/session/session-toast";
import { AppHeading } from "@/shell/app-frame";
import {
  type ChatClient,
  classifyChatError,
  type JoinedRoom,
  type RoomGrant,
  remoteRefusal,
  remoteRoom,
} from "../lib/client";
import { personLabel } from "../lib/text";
import {
  roomGrantOf,
  useAsync,
  useChat,
  useChatActions,
  useRooms,
  useSolidOsChats,
} from "../state/chat-context";
import { contactName } from "../state/contacts";
import { RoomLink } from "./room-link";

export const roomHost = (url: string): string => new URL(url).host;

/** A person's name from what is already known: their server is not asked. */
export const nameWithoutAsking = (client: ChatClient, webId: string): string =>
  client.knownName(webId) ?? contactName(client, webId) ?? personLabel(webId);

/** The consent for one or more rooms: every address by name, and all of them or none. */
function RoomConsent({ rooms, onOpened }: { rooms: readonly string[]; onOpened?: () => void }) {
  const { client, session } = useChat();
  const grant = roomGrantOf(session);
  // Filled by the clicks below and handed over only once every address was allowed.
  const allowed = useRef(new Map<string, RoomGrant>());
  if (!grant)
    return (
      <p>
        {session.mode === "demo"
          ? "A demo pod can't open conversations in other pods. Sign in with your own account to open this one."
          : "Chat can't open conversations in other pods with this sign-in. Sign in to the suite with your account to open this one."}
      </p>
    );
  return (
    <OpenSharedLink
      grant={async (address) => {
        const held = await grant(address);
        allowed.current.set(address, held);
        return held;
      }}
      addresses={rooms}
      kind={rooms.length === 1 ? "conversation" : "group of conversations"}
      onGranted={() => {
        for (const room of rooms) client.grants.open(room, allowed.current.get(room) as RoomGrant);
        onOpened?.();
      }}
    />
  );
}

/** Who a closed room is said to come from, without asking anyone. */
function Origin({ url, joined }: { url: string; joined: boolean }) {
  const { client, blocked } = useChat();
  const inbox = useAsync(
    useCallback((signal) => client.invitations({ signal }), [client]),
    false,
  );
  if (joined)
    return (
      <p>
        You joined this conversation. Chat asks again each time you sign in or reload, because it
        doesn't keep the permission.
      </p>
    );
  const invitation = inbox.data?.invitations.find(({ room }) => room === url);
  if (!invitation) return <p>Only open it if you trust the person who sent you this link.</p>;
  const { actor, senders } = invitation;
  if (senders)
    return (
      <p>{senders} different people are named as inviting you. Open it only if you expected it.</p>
    );
  if (!actor)
    return <p>You have an invitation to this conversation. It doesn't say who sent it.</p>;
  return (
    <p>
      An invitation says it is from <strong>{nameWithoutAsking(client, actor)}</strong>
      {blocked.ids.has(actor) ? ", whom you blocked" : ""}. Chat can't check who sent it, so open it
      only if you expected it.
    </p>
  );
}

function ClosedRoom({ url, joined }: { url: string; joined: JoinedRoom | undefined }) {
  const { local, outbox, session } = useChat();
  const notify = sessionToast(session);
  const actions = useChatActions();
  const [busy, setBusy] = useState(false);
  const known = local.knownRoom(url);
  const unsent = outbox.some((item) => item.room === url && item.status === "failed");
  return (
    <div className="chat-state chat-consent">
      <AppHeading>{known?.name || "Open a conversation in another pod?"}</AppHeading>
      <p>
        This conversation is kept in a pod at <strong>{roomHost(url)}</strong>, not in yours.
        Nothing has been sent there from this page.
      </p>
      <Origin url={url} joined={joined !== undefined} />
      <p className="chat-hint">
        Whoever runs that pod can see that you opened it, and stores what you write in it. They can
        change or delete it. Your other files stay private.
      </p>
      {unsent && (
        <p role="status">
          You wrote something here that wasn't sent. Open the conversation to send or discard it.
        </p>
      )}
      <RoomConsent rooms={[url]} />
      <div className="chat-consent-actions">
        <RoomLink href="/chat">Not now</RoomLink>
        {joined && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void actions
                .leave(url)
                .then(
                  (undo) =>
                    notify("Removed from your list", {
                      action: {
                        label: "Undo",
                        onClick: () => {
                          void undo().catch(() => notify.error("Couldn't undo"));
                        },
                      },
                    }),
                  () => notify.error("Couldn't remove it"),
                )
                .finally(() => setBusy(false));
            }}
          >
            Remove from my list
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Stands before every room. One in the account's own pod opens; one in another pod asks first,
 * and nothing is requested from that pod, or from anyone it names, until the person agrees.
 */
export function RoomGate({ url, children }: { url: string; children: ReactNode }) {
  const { client } = useChat();
  const rooms = useRooms();
  const own = client.canOpen(url);
  const open = own || client.grants.isOpen(url);
  const asked = useRef(false);
  useEffect(() => {
    if (!open) asked.current = true;
    // The button that opened the room is gone: the reader starts at the conversation.
    else if (asked.current) {
      asked.current = false;
      document.getElementById("main-content")?.focus();
    }
  }, [open]);
  if (open) return children;
  if (!remoteRoom(url, client.storageUrl))
    return <RegisteredRoom url={url} joined={rooms.data?.find((room) => room.url === url)} />;
  if (!rooms.data && rooms.status === "loading")
    return <LoadingSkeleton preset="list" label="Opening conversation" />;
  return <ClosedRoom url={url} joined={rooms.data?.find((room) => room.url === url)} />;
}

/** For any other folder, offer consent only for an exact LongChat link in our index. */
function RegisteredRoom({ url, joined }: { url: string; joined: JoinedRoom | undefined }) {
  const links = useSolidOsChats();
  if (links.status === "loading") return <LoadingSkeleton preset="list" label="Checking link" />;
  if (!links.data?.some((room) => room.remote && room.url === url))
    return (
      <div className="chat-state" role="alert">
        <AppHeading>Chat can't open this address</AppHeading>
        <p>It isn't a conversation in your pod, or one Chat knows how to open in another pod.</p>
        <RoomLink href="/chat">Back to Chat</RoomLink>
      </div>
    );
  return <ClosedRoom url={url} joined={joined} />;
}

/** What went wrong with a room in another pod, and what can be done about it. */
export function RemoteFailure({
  url,
  error,
  retry,
}: {
  url: string;
  error: unknown;
  retry: () => void;
}) {
  const { client } = useChat();
  const host = roomHost(url);
  const category = remoteRefusal(error) === "too-large" ? "too-large" : classifyChatError(error);
  const text =
    category === "reauth" || category === "forbidden"
      ? `${host} didn't let your account in. Ask the person who runs this conversation to add you, or to check you are still a member.`
      : category === "not-found"
        ? `This conversation isn't at ${host} any more. It may have been deleted.`
        : category === "too-large"
          ? "This conversation lists more than Chat can safely open."
          : category === "unreachable"
            ? `${host} isn't answering. Your other conversations still work.`
            : `Chat couldn't read what ${host} sent.`;
  return (
    <div className="chat-remote-failure" role="alert">
      {category === "forbidden" && <strong>You don't have access</strong>}
      <p>{text}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        Try again
      </Button>
      <Button variant="ghost" size="sm" onClick={() => client.grants.close(url)}>
        Stop using my account there
      </Button>
    </div>
  );
}

/** One consent for every joined room that is closed, listing each address. */
export function ReopenRooms({ rooms: joined }: { rooms: readonly string[] }) {
  const { session } = useChat();
  // All open or none, so an address Chat would not open on its own is left out of the group.
  const rooms = joined.filter((room) => remoteRoom(room, session.storageUrl) === room);
  const [asking, setAsking] = useState(false);
  if (rooms.length < 2 || !roomGrantOf(session)) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
        Open all {rooms.length}
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="chat-dialog">
          <DialogHeader>
            <DialogTitle>Open {rooms.length} conversations?</DialogTitle>
            <DialogDescription>
              Each one is kept in another pod. Whoever runs that pod can see that you opened it.
            </DialogDescription>
          </DialogHeader>
          <RoomConsent rooms={rooms} onOpened={() => setAsking(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
