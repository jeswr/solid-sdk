// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useSyncExternalStore } from "react";
import { useContactMutations } from "./contacts-context";

const none = () => undefined;
/**
 * A contact's photo to show straight away, when it is in the person's own storage. Undefined for
 * one on another host, which loads only when the person asks for it.
 */
export function useStoredPhoto(url: string | undefined): string | undefined {
  const { photos } = useContactMutations();
  const subscribe = useCallback(
    (listener: () => void) => (url && photos ? photos.subscribe(url, listener) : () => {}),
    [photos, url],
  );
  return useSyncExternalStore(subscribe, () => (url ? photos?.get(url) : undefined), none);
}
/** Whether a photo is in the person's own storage, so that showing it asks no other host. */
export function useHoldsPhoto(url: string | undefined): boolean {
  const { photos } = useContactMutations();
  return url !== undefined && photos?.holds(url) === true;
}
