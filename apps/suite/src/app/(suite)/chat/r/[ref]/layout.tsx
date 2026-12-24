// AUTHORED-BY Claude Opus 5.5
import type { ReactNode } from "react";
import { RoomPageRoute } from "@/apps/chat/components/room";

/**
 * The room renders here rather than in its page, so `/chat/r/[ref]` and its thread route
 * `/chat/r/[ref]/t/[msgRef]` share one mounted room: opening a thread never reloads the timeline.
 */
export default function RoomLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <RoomPageRoute />
      {children}
    </>
  );
}
