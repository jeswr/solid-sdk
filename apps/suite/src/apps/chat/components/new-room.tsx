// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
  PeoplePicker,
  type SharingPerson,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import type { CreatedRoom } from "../lib/client";
import { httpIri } from "../lib/model";
import { useChat, useReadPreferences, useRooms } from "../state/chat-context";
import { contactName, matchingPeople, useContactPeople } from "../state/contacts";
import { ChatEmpty, PersonName, useNarrow, useProfile } from "./chat-app";
import { ConversationsPage } from "./conversation-list";
import { keepPickerFocus } from "./picker-focus";
import { RoomView } from "./room";
import { copyRoomLink, OtherPodNote } from "./share-link";

/** The person a `?with=` link names, or undefined when it names nobody one can write to. */
export function linkedPerson(value: string | null, webId: string): string | undefined {
  try {
    return value && value.length <= 2048 && value !== webId ? httpIri(value) : undefined;
  } catch {
    return undefined;
  }
}
/**
 * People offered from Contacts already have a name: looking up every contact's profile would ask
 * each of their servers.
 */
export function useKnownProfile(webId: string) {
  const { client } = useChat();
  const name = contactName(client, webId);
  const profile = useProfile(name ? "" : webId);
  return name ? { displayName: name, loading: false } : profile;
}
/** "Ana", "Ana and Ben", "Ana, Ben and Cal". */
function PeopleNames({ webIds }: { webIds: readonly string[] }) {
  return webIds.map((webId, index) => (
    <span key={webId}>
      {index > 0 && (index === webIds.length - 1 ? " and " : ", ")}
      <PersonName webId={webId} />
    </span>
  ));
}
/** `/chat/new`; `?with=<account>` opens the direct message with that person, or offers to start it. */
export function NewRoomPage() {
  const { client, session } = useChat();
  const partner = linkedPerson(useSearchParams().get("with"), session.webId);
  const router = useRouter();
  const rooms = useRooms();
  // Once the form is up it stays: the direct message it creates joins the list too, and must not
  // replace the step that shows the link to send.
  const [form, setForm] = useState<string>();
  const existing =
    partner &&
    form !== partner &&
    rooms.data?.find((room) =>
      "error" in room
        ? // A conversation in their pod that has not been opened yet is still the one to use.
          room.known?.partner === partner
        : room.isDirect && room.members.includes(partner) && room.members.includes(client.webId),
    )?.url;
  useEffect(() => {
    if (existing) router.replace(`/chat/r/${encodeRef(existing)}`);
  }, [existing, router]);
  // Wait for the list rather than show a form for a conversation that may already exist.
  if (existing || (partner && !rooms.data && rooms.status === "loading"))
    return <LoadingSkeleton preset="list" label="Opening conversation" />;
  return <NewConversation key={partner} partner={partner} onShown={setForm} />;
}
function NewConversation({
  partner,
  onShown,
}: {
  partner: string | undefined;
  onShown: (partner: string | undefined) => void;
}) {
  useEffect(() => onShown(partner), [partner, onShown]);
  const { client, currentRoom, invalidate } = useChat();
  const narrow = useNarrow();
  const contacts = useContactPeople();
  const accounts = useOptionalAccounts();
  const router = useRouter();
  const preferences = useReadPreferences();
  const rooms = useRooms();
  // Only a room that can be shown: one in another pod may not have been opened yet.
  const readable = rooms.data?.filter((room) => !("error" in room));
  const backgroundRoom =
    (currentRoom && (client.canOpen(currentRoom) || client.grants.isOpen(currentRoom))
      ? currentRoom
      : undefined) ??
    [...(preferences.data ?? [])]
      .filter((marker) => readable?.some((room) => room.url === marker.roomId))
      .sort((a, b) => (b.lastRead ?? -Infinity) - (a.lastRead ?? -Infinity))[0]?.roomId ??
    readable?.[0]?.url;
  const [tab, setTab] = useState(partner ? "dm" : "room");
  const [name, setName] = useState("");
  const [people, setPeople] = useState<SharingPerson[]>(partner ? [{ webId: partner }] : []);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<CreatedRoom>();
  const id = useId();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const close = () => {
    // Below the sidebar's width the list is the page this form was opened from.
    const room = created?.url ?? (narrow ? undefined : backgroundRoom);
    if (room) router.replace(`/chat/r/${encodeRef(room)}`);
    else router.replace("/chat");
  };
  const notified = created?.invitations.filter((item) => item.delivered).length ?? 0;
  const unreached = (created?.invitations ?? []).filter((item) => !item.delivered);
  const invited = created?.members.filter((member) => member !== client.webId) ?? [];
  // Whoever has to be sent the link: those not reached, or everyone where nothing can be sent.
  const waiting = client.notifyAgents ? unreached.map((item) => item.webId) : invited;
  const link =
    created && typeof location !== "undefined"
      ? client.inviteLink(created.url, location.origin)
      : "";
  return (
    <>
      {narrow ? (
        <ConversationsPage />
      ) : backgroundRoom ? (
        <RoomView key={backgroundRoom} url={backgroundRoom} />
      ) : (
        <ChatEmpty />
      )}
      <Dialog open onOpenChange={(open) => !open && !busy && close()}>
        <DialogContent
          className="chat-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById("main-content")?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{created ? "Send them the link" : "New conversation"}</DialogTitle>
            <DialogDescription>
              {created ? (
                <>
                  {client.notifyAgents
                    ? "Chat couldn't deliver an invitation to "
                    : "This is a demo pod, so nothing has been sent to "}
                  <PeopleNames webIds={waiting} />
                  {". Send them this link by email or message. "}
                  {notified > 0 && "Everyone else has been invited."}
                </>
              ) : (
                "Message one person, or start a room for a group."
              )}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <div className="chat-invite">
              <Label htmlFor={`${id}-link`}>Invite link</Label>
              <Input id={`${id}-link`} value={link} readOnly />
              <p>They open it signed in to the account you added; nobody else can use it.</p>
              <OtherPodNote people={invited} />
              <DialogFooter>
                <Button variant="outline" onClick={() => copyRoomLink(client, created.url)}>
                  Copy invite link
                </Button>
                <Button onClick={close}>Open conversation</Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setError("");
                if (query.trim()) {
                  setError("Choose “Add person” for the account you typed, or clear it.");
                  return;
                }
                if (tab === "dm" && people.length !== 1) {
                  setError("Choose exactly one person for a direct message.");
                  return;
                }
                setBusy(true);
                // A creation can outlive sign-out or an account switch; its notice must not
                // reach the next account. Standalone previews have no shell accounts.
                const account = accounts?.active?.id;
                const sessionVersion = accounts?.sessionVersion;
                const sameAccount = () =>
                  !accounts || (!!account && accounts.isActiveAccount(account, sessionVersion));
                // Not cancelled: a creation finishes after unmount, and busy blocks a second
                // submit, so its invitations are never left marked "aborted" (sst-ndcw F17).
                void (
                  tab === "dm"
                    ? client.createDirect(people[0]?.webId as string)
                    : client.createRoom({
                        name: name.trim(),
                        members: people.map((person) => person.webId),
                      })
                )
                  .then(
                    (room) => {
                      const failedInvitations = room.invitations.filter(
                        (invitation) => !invitation.delivered,
                      );
                      const failed = failedInvitations.length;
                      const people = room.members.length - 1;
                      // The form names them and shows the link; this notice is for a person who
                      // has moved on to something else.
                      if (failed && !mounted.current && sameAccount()) {
                        // WebIDs do not advertise their storage here. Only offer a fallback for
                        // accounts within this pod's existing credential boundary.
                        const canShare = failedInvitations.every((invitation) =>
                          client.canOpen(invitation.webId),
                        );
                        toast(
                          `Couldn't notify ${failed} member${failed === 1 ? "" : "s"}.${canShare ? " Share the invite link instead." : ""}`,
                          canShare
                            ? {
                                action: {
                                  label: "Copy link",
                                  onClick: () => copyRoomLink(client, room.url),
                                },
                              }
                            : undefined,
                        );
                      }
                      invalidate();
                      if (!mounted.current) return;
                      const delivered = room.invitations.length;
                      if (
                        !people ||
                        // Everyone was reached: the conversation is ready to use.
                        (delivered > 0 && !failed) ||
                        (tab === "dm" && rooms.data?.some((joined) => joined.url === room.url))
                      ) {
                        if (delivered)
                          toast.success(delivered === 1 ? "Invitation sent" : "Invitations sent");
                        router.replace(`/chat/r/${encodeRef(room.url)}`);
                      } else setCreated(room);
                    },
                    () => {
                      if (mounted.current)
                        setError(
                          "Couldn't create this conversation. Check the details and try again.",
                        );
                    },
                  )
                  .finally(() => {
                    if (mounted.current) setBusy(false);
                  });
              }}
            >
              <Tabs
                value={tab}
                onValueChange={(value) => {
                  setTab(value);
                  setError("");
                }}
              >
                <TabsList aria-label="Conversation type">
                  <TabsTrigger value="room">Room</TabsTrigger>
                  <TabsTrigger value="dm">Direct message</TabsTrigger>
                </TabsList>
                <TabsContent value="room">
                  <Label htmlFor={`${id}-name`}>Room name</Label>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={200}
                    required={tab === "room"}
                    placeholder="e.g. Book club"
                  />
                </TabsContent>
                <TabsContent value="dm">
                  <p className="chat-hint">A conversation between you and one other person.</p>
                </TabsContent>
              </Tabs>
              <div onPointerDownCapture={keepPickerFocus}>
                <PeoplePicker
                  contacts={{ people: matchingPeople(contacts, query), state: { kind: "ready" } }}
                  value={people}
                  onChange={setPeople}
                  query={query}
                  onQueryChange={setQuery}
                  useProfile={useKnownProfile}
                />
              </div>
              <OtherPodNote people={people.map((person) => person.webId)} />
              {error && <p role="alert">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    (tab === "room" && !name.trim()) ||
                    (tab === "dm" && people.length !== 1)
                  }
                >
                  {busy ? "Creating…" : tab === "dm" ? "Start direct message" : "Create room"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
