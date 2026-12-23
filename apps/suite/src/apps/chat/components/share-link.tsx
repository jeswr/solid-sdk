// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import type { ChatClient } from "../lib/client";
import { useChat } from "../state/chat-context";

/** Copies the address people open a conversation with, and says so. */
export function copyRoomLink(client: ChatClient, room: string): void {
  void navigator.clipboard.writeText(client.inviteLink(room, location.origin)).then(
    () => toast.success("Link copied"),
    () => toast.error("Couldn't copy the link"),
  );
}

/**
 * Said before someone is added, not after they fail to get in: Chat opens only conversations in
 * the reader's own pod, so an invitation to a person with another pod reaches them but does not
 * open. A demo pod's people are all pretend.
 */
export function OtherPodNote({ people }: { people: readonly string[] }) {
  const { client } = useChat();
  if (!client.notifyAgents || people.every((webId) => client.canOpen(webId))) return null;
  return (
    <p className="chat-hint">
      Chat can only open conversations kept in your own pod for now. People who use a different pod
      get the invitation, but can't open the conversation yet.
    </p>
  );
}
