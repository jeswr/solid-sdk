// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { messageHref } from "../state/search-items";

type LinkedMessage = Parameters<typeof messageHref>[1];

/**
 * The address that opens a message where it was said: a reply in its thread, any other in its
 * conversation. It opens only for people who are in the conversation.
 */
export const messageLink = (
  room: string,
  message: LinkedMessage,
  origin: string = location.origin,
): string => `${origin}${messageHref(room, message)}`;

/** Copies that address, and says so. */
export function copyMessageLink(room: string, message: LinkedMessage): void {
  void navigator.clipboard.writeText(messageLink(room, message)).then(
    () => toast.success("Link copied"),
    () => toast.error("Couldn't copy the link"),
  );
}
