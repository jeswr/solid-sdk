// AUTHORED-BY Claude Opus 5.5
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
import { useChat, useChatActions } from "../state/chat-context";
import { useProfile } from "./chat-app";

/** The room's Share dialog: its creator adds people, who can then read and post. */
export function AddPeopleDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const { client } = useChat();
  const actions = useChatActions();
  const [people, setPeople] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
            if (query.trim()) {
              setError("Add the account ID using the people picker first.");
              return;
            }
            setBusy(true);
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
                  if (failed)
                    toast(
                      `Couldn't notify ${failed} ${failed === 1 ? "person" : "people"}. Share the invite link instead.`,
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
                (failure: unknown) =>
                  setError(
                    failure instanceof ChatModelError && failure.code === "too-many"
                      ? `Add at most ${MAX_PEOPLE_PER_ADD} people at a time.`
                      : "Couldn't add these people. Try again.",
                  ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <PeoplePicker
            contacts={{ people: [], state: { kind: "ready" } }}
            value={people}
            onChange={setPeople}
            query={query}
            onQueryChange={setQuery}
            useProfile={useProfile}
          />
          {people.length > 0 && !fresh.length && (
            <p className="chat-hint">Everyone you chose is already in this room.</p>
          )}
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !fresh.length}>
              {busy ? "Adding…" : "Add people"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
