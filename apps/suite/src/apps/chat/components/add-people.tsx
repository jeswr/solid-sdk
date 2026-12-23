// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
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
  PeoplePicker,
  type SharingPerson,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import type { Room } from "../lib/client";
import { ChatModelError, MAX_PEOPLE_PER_ADD } from "../lib/model";
import { useAccessUnchecked, useChat, useChatActions } from "../state/chat-context";
import { useContactPeople } from "../state/contacts";
import { useKnownProfile } from "./new-room";
import { keepPickerFocus } from "./picker-focus";

const UNVERIFIED =
  "Couldn't confirm who has access to this room. Check access to match it to the member list.";

/**
 * The room's Share dialog: its creator adds people, who can then read and post. While the room's
 * access still has to be checked against its member list, it offers only that check; people
 * already chosen are kept and can be added once the check confirms.
 */
export function AddPeopleDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const { client } = useChat();
  const known = useContactPeople();
  const contacts = known.filter((person) => !room.members.includes(person.webId));
  const actions = useChatActions();
  const [people, setPeople] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [running, setRunning] = useState<"add" | "check">();
  const [error, setError] = useState("");
  const marked = useAccessUnchecked(room.url);
  const busy = running !== undefined;
  // An add in progress marks the room itself; the mode it started in holds until it ends.
  const check = busy ? running === "check" : marked;
  const fresh = people.filter((person) => !room.members.includes(person.webId));
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="chat-dialog">
        <DialogHeader>
          <DialogTitle>Add people</DialogTitle>
          <DialogDescription>
            People you add can read this conversation, including earlier messages, and post in it.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            if (check) {
              setRunning("check");
              void actions
                .repairAccess(room.url)
                .then(
                  () => {
                    toast.success("Access now matches the member list");
                    // People chosen before the check stay, ready to be added.
                    if (!people.length) onClose();
                  },
                  () => setError(UNVERIFIED),
                )
                .finally(() => setRunning(undefined));
              return;
            }
            if (query.trim()) {
              setError("Choose “Add person” for the account you typed, or clear it.");
              return;
            }
            setRunning("add");
            void actions
              .addMembers(
                room.url,
                fresh.map((person) => person.webId),
              )
              .then(
                (updated) => {
                  const failed = updated.invitations.filter((item) => !item.delivered).length;
                  toast.success(
                    `Added ${fresh.length} ${fresh.length === 1 ? "person" : "people"}`,
                  );
                  // Without notifyAgents nobody was notified: the link is the only invitation.
                  if (failed || !client.notifyAgents)
                    toast(
                      client.notifyAgents
                        ? `Couldn't notify ${failed} ${failed === 1 ? "person" : "people"}. Share the invite link instead.`
                        : "Share the invite link with the people you added.",
                      {
                        action: {
                          label: "Copy link",
                          onClick: () => {
                            void navigator.clipboard
                              .writeText(client.inviteLink(room.url, location.origin))
                              .then(
                                () => toast.success("Invite link copied"),
                                () => toast.error("Couldn't copy invite link"),
                              );
                          },
                        },
                      },
                    );
                  onClose();
                },
                (failure: unknown) => {
                  const code = failure instanceof ChatModelError ? failure.code : "";
                  setError(
                    code === "access-unverified"
                      ? UNVERIFIED
                      : code === "too-many"
                        ? `Add at most ${MAX_PEOPLE_PER_ADD} people at a time.`
                        : "Couldn't add these people. Try again.",
                  );
                },
              )
              .finally(() => setRunning(undefined));
          }}
        >
          {/* During the check nothing can be chosen, so nothing chosen is dropped. */}
          <fieldset
            className="chat-fieldset"
            disabled={check}
            onPointerDownCapture={keepPickerFocus}
          >
            <PeoplePicker
              contacts={{ people: contacts, state: { kind: "ready" } }}
              value={people}
              onChange={setPeople}
              query={query}
              onQueryChange={setQuery}
              useProfile={useKnownProfile}
            />
          </fieldset>
          {people.length > 0 && !fresh.length && (
            <p className="chat-hint">Everyone you chose is already in this room.</p>
          )}
          {check && !error && <p className="chat-hint">{UNVERIFIED}</p>}
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || (!check && !fresh.length)}>
              {check ? (busy ? "Checking…" : "Check access") : busy ? "Adding…" : "Add people"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
