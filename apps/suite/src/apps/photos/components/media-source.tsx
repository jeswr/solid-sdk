// AUTHORED-BY Claude Opus 5.6
"use client";
import { createContext, type ReactNode, useContext } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { usePhotos } from "../state/photos-context";

/** Where pictures are read from: the person's own pod, or someone else's Photos folder. */
export type MediaSource = Pick<PodSession, "fetch" | "storageUrl">;
const Context = createContext<MediaSource | null>(null);

export function MediaSourceProvider({
  source,
  children,
}: {
  source: MediaSource;
  children: ReactNode;
}) {
  return <Context value={source}>{children}</Context>;
}
export function useMediaSource(): MediaSource {
  const shared = useContext(Context);
  const { session } = usePhotos();
  return shared ?? session;
}
