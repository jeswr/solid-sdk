// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useSyncExternalStore } from "react";
import { ContactPhotos } from "@/apps/contacts/state/photos";
import type { ChatClient } from "../lib/client";
import { useChat } from "./chat-context";

/** After this, a picture that could not be read is tried again when it next shows. */
export const PHOTO_RETRY_MS = 10 * 60_000;

const kept = new WeakMap<ChatClient, ContactPhotos>();
/** The pictures of the people in Chat, by WebID: each is read once per account and visit. */
export function peoplePhotos(client: ChatClient): ContactPhotos {
  let photos = kept.get(client);
  if (!photos) {
    // Most people have none: do not look again each time their name scrolls by.
    const without = new Map<string, number>();
    photos = new ContactPhotos(
      async (webId, signal) => {
        if (Date.now() - (without.get(webId) ?? -Infinity) < PHOTO_RETRY_MS) return undefined;
        const photo = await client.photo(webId, signal).catch(() => undefined);
        if (!photo && !signal.aborted) without.set(webId, Date.now());
        return photo;
      },
      () => true,
    );
    kept.set(client, photos);
  }
  return photos;
}

/**
 * Somebody's own picture, once their name has been read. This never asks for a profile by itself:
 * where Chat shows a person without asking their host, it shows their initials. Neither does a
 * blocked person's picture show.
 */
export function usePersonPhoto(webId: string | undefined) {
  const { client, blocked } = useChat();
  const photos = peoplePhotos(client);
  const wanted =
    webId !== undefined && client.knownName(webId) !== undefined && !blocked.ids.has(webId)
      ? webId
      : undefined;
  const subscribe = useCallback(
    (listener: () => void) =>
      wanted === undefined ? () => {} : photos.subscribe(wanted, listener),
    [photos, wanted],
  );
  return useSyncExternalStore(
    subscribe,
    () => (wanted === undefined ? undefined : photos.get(wanted)),
    () => undefined,
  );
}
