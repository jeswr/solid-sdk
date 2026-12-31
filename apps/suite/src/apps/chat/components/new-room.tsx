// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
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
  toast,
  validatePersonEntry,
} from "@jeswr/suite-ui";
import { Square, SquareCheck } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { nameList } from "@/apps/events/lib/format";
import { encodeRef } from "@/lib/refs";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { type CreatedRoom, classifyChatError } from "../lib/client";
import { httpIri } from "../lib/model";
import { personLabel } from "../lib/text";
import { useChat, useReadPreferences, useRooms } from "../state/chat-context";
import { contactName } from "../state/contacts";
import { ChatEmpty, PersonName, useNarrow, useProfile } from "./chat-app";
import { ConversationsPage } from "./conversation-list";
import { emailInstead } from "./email-instead";
import { PeopleNotes, usePickerContacts, WHO_HELP } from "./people-chooser";
import { keepPickerFocus } from "./picker-focus";
import { RoomView } from "./room";
import { openRoom } from "./room-link";
import { copyRoomLink, OtherPodNote } from "./share-link";
import { isFolderShared, SharedFolderNotice, useSharedFolder } from "./who-else";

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
/** The most people a link can put in the form: enough for a group, and a page still quick to load. */
const LINKED_PEOPLE = 50;
/**
 * `/chat/new`; `?with=<account>` opens the direct message with that person, or offers to start it.
 * Given several times, it offers a room with those people.
 */
export function NewRoomPage() {
  const { client, session } = useChat();
  const linked = [
    ...new Set(
      useSearchParams()
        .getAll("with")
        .flatMap((value) => linkedPerson(value, session.webId) ?? []),
    ),
  ].slice(0, LINKED_PEOPLE);
  const partner = linked.length === 1 ? linked[0] : undefined;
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
    if (existing) openRoom(`/chat/r/${encodeRef(existing)}`, { replace: true });
  }, [existing]);
  // Wait for the list rather than show a form for a conversation that may already exist.
  if (existing || (partner && !rooms.data && rooms.status === "loading"))
    return (
      <div className="chat-state">
        <LoadingSkeleton preset="list" label="Opening conversation" />
      </div>
    );
  return (
    <NewConversation key={linked.join(" ")} linked={linked} partner={partner} onShown={setForm} />
  );
}
function NewConversation({
  linked,
  partner,
  onShown,
}: {
  linked: readonly string[];
  partner: string | undefined;
  onShown: (partner: string | undefined) => void;
}) {
  useEffect(() => onShown(partner), [partner, onShown]);
  const { blocked, client, currentRoom, invalidate } = useChat();
  const narrow = useNarrow();
  const accounts = useOptionalAccounts();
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
  // One person is a direct message, which stays between two; more people make a room. A room can
  // also start with nobody or one person, for others to join later.
  const [asRoom, setAsRoom] = useState(false);
  const [solidOs, setSolidOs] = useState(false);
  const [name, setName] = useState("");
  const [people, setPeople] = useState<SharingPerson[]>(() => linked.map((webId) => ({ webId })));
  const [query, setQuery] = useState("");
  const contacts = usePickerContacts(query);
  const typed = query.trim();
  const group = people.length > 1;
  const isRoom = group || asRoom || solidOs;
  // Everybody in it reads the same name, so it includes the person who made it, and the others go
  // by their own profiles: what the person calls them in Contacts is private.
  const usualName = nameList(
    [client.webId, ...people.map(({ webId }) => webId)].map(
      (webId) => client.knownName(webId) || personLabel(webId),
    ),
    4,
  ).slice(0, 200);
  // Somebody from Contacts was shown by the name there, so their own may not have been read yet.
  const [, setNamed] = useState(0);
  useEffect(() => {
    if (!group) return;
    let live = true;
    for (const { webId } of people)
      if (!client.knownName(webId))
        void client.profile(webId).then(
          () => live && setNamed((count) => count + 1),
          () => {},
        );
    return () => {
      live = false;
    };
  }, [client, group, people]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Others could read what is about to be started: the person decides before anything is made.
  const [shared, setShared] = useState<{ failure: unknown; again: boolean }>();
  const closeFolder = useSharedFolder(shared?.failure)?.close;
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
    if (room) openRoom(`/chat/r/${encodeRef(room)}`, { replace: true });
    else openRoom("/chat", { replace: true });
  };
  const notified = created?.invitations.filter((item) => item.delivered).length ?? 0;
  const unreached = (created?.invitations ?? []).filter((item) => !item.delivered);
  const invited = created?.members.filter((member) => member !== client.webId) ?? [];
  // Whoever has to be sent the link: those not reached, or everyone where nothing can be sent.
  const waiting =
    client.notifyAgents && !created?.solidOs ? unreached.map((item) => item.webId) : invited;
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
              {created?.solidOs ? (
                <>
                  Send this link to <PeopleNames webIds={waiting} /> to open in SolidOS.
                </>
              ) : created ? (
                <>
                  {client.notifyAgents
                    ? "Chat couldn't deliver an invitation to "
                    : "This is a demo pod, so nothing has been sent to "}
                  <PeopleNames webIds={waiting} />
                  {". Send them this link by email or message. "}
                  {notified > 0 && "Everyone else has been invited."}
                </>
              ) : (
                "Choose one person for a direct message, or more for a room."
              )}
            </DialogDescription>
          </DialogHeader>
          {created ? (
            <div className="chat-invite">
              <Label htmlFor={`${id}-link`}>Invite link</Label>
              <Input id={`${id}-link`} value={link} readOnly />
              <p>They open it signed in to the account you added; nobody else can use it.</p>
              {!created.solidOs && <OtherPodNote people={invited} />}
              <DialogFooter>
                <Button variant="outline" onClick={() => copyRoomLink(client, created.url)}>
                  Copy invite link
                </Button>
                <Button onClick={close}>Open conversation</Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              onPointerDownCapture={keepPickerFocus}
              onSubmit={(event) => {
                event.preventDefault();
                setError("");
                let chosen = people;
                let added: string | undefined;
                if (typed) {
                  // Whoever is still in the box is one of the people meant.
                  const entry = validatePersonEntry(typed, contacts.people);
                  if (!entry.valid)
                    return setError(
                      contacts.people.length
                        ? "Choose who you mean from the list, or clear what you typed."
                        : entry.message,
                    );
                  const { person } = entry;
                  setQuery("");
                  setShared(undefined);
                  if (!people.some(({ webId }) => webId === person.webId)) {
                    chosen = [...people, person];
                    // One from Contacts was checked by whoever saved it.
                    if (!person.displayName) added = person.webId;
                    setPeople(chosen);
                  }
                  // A direct message would become a room, or they are blocked: the form now says so,
                  // and is sent again.
                  if ((!isRoom && chosen.length > 1) || blocked.ids.has(person.webId)) return;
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
                const start = () =>
                  isRoom
                    ? client.createRoom({
                        name: name.trim() || usualName,
                        members: chosen.map((person) => person.webId),
                        ...(solidOs && { solidOs: true }),
                      })
                    : client.createDirect(chosen[0]?.webId as string);
                const asked = closeFolder !== undefined;
                const make = () => (closeFolder ? closeFolder().then(start) : start());
                void (added ? client.isAccount(added) : Promise.resolve(undefined))
                  // Nothing answers at the address just typed: they see that before it is made.
                  .then((account) => (account === false ? undefined : make()))
                  .then(
                    (room) => {
                      if (!room) return;
                      if (room.registrationFailed && sameAccount())
                        toast("Room saved. Couldn't add it to your private SolidOS list.");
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
                        (!isRoom && rooms.data?.some((joined) => joined.url === room.url))
                      ) {
                        if (delivered)
                          toast.success(delivered === 1 ? "Invitation sent" : "Invitations sent");
                        openRoom(`/chat/r/${encodeRef(room.url)}`, { replace: true });
                      } else setCreated(room);
                    },
                    (failure: unknown) => {
                      if (!mounted.current) return;
                      if (isFolderShared(failure)) return setShared({ failure, again: asked });
                      setShared(undefined);
                      setError(
                        classifyChatError(failure) === "unreachable"
                          ? "Couldn't reach your storage. Check your connection and try again."
                          : "Couldn't create this conversation. Try again.",
                      );
                    },
                  )
                  .finally(() => {
                    if (mounted.current) setBusy(false);
                  });
              }}
            >
              <div>
                <PeoplePicker
                  label="To"
                  openOnFocus={false}
                  contacts={contacts}
                  help={WHO_HELP}
                  instead={emailInstead}
                  value={people}
                  onChange={(chosen) => {
                    setPeople(chosen);
                    setShared(undefined);
                  }}
                  query={query}
                  onQueryChange={setQuery}
                  useProfile={useKnownProfile}
                />
              </div>
              {isRoom && (
                <div>
                  <Label htmlFor={`${id}-name`}>
                    {group ? "Room name (optional)" : "Room name"}
                  </Label>
                  <Input
                    dir="auto"
                    id={`${id}-name`}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={200}
                    required={!group}
                    placeholder={group ? usualName : "e.g. Book club"}
                  />
                </div>
              )}
              {!group && !solidOs && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="chat-as-room"
                  onClick={() => setAsRoom(!asRoom)}
                >
                  {asRoom ? "Make it a direct message" : "Make it a room, so others can join later"}
                </Button>
              )}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={solidOs}
                  aria-describedby={`${id}-solidos-hint`}
                  disabled={busy}
                  onClick={() => setSolidOs(!solidOs)}
                >
                  {solidOs ? <SquareCheck aria-hidden="true" /> : <Square aria-hidden="true" />}
                  Use SolidOS chat
                </Button>
                <p id={`${id}-solidos-hint`} className="chat-hint">
                  {solidOs
                    ? "Share the link yourself. People you add can read and post. Posts from Chat are unsigned."
                    : "Make a room people can also open in SolidOS."}
                </p>
              </div>
              <PeopleNotes people={people} query={query} contacts={contacts} />
              {!solidOs && <OtherPodNote people={people.map((person) => person.webId)} />}
              {shared && <SharedFolderNotice {...shared} />}
              {error && <p role="alert">{error}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={close} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    // Two people in a room without a name would be a direct message.
                    (!typed && (isRoom ? !group && !name.trim() : people.length !== 1))
                  }
                >
                  {busy
                    ? "Creating…"
                    : closeFolder
                      ? `Make private and ${isRoom ? "create" : "start"}`
                      : isRoom
                        ? "Create room"
                        : "Start direct message"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
