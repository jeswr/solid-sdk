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
 * Said before someone is added, so what their pod is asked is no surprise to either side. A demo
 * pod's people are all pretend.
 */
export function OtherPodNote({ people }: { people: readonly string[] }) {
  const { client } = useChat();
  if (!client.notifyAgents || people.every((webId) => client.canOpen(webId))) return null;
  return (
    <p className="chat-hint">
      This conversation is kept in your pod. People who use a different pod are asked before Chat
      opens it with their account.
    </p>
  );
}
