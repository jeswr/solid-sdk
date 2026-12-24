// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";

/**
 * The room is rendered by Chat's own layout (`Chrome` in chat-app.tsx) from the pathname, so
 * `/chat/r/[ref]` and its thread route share one mounted room, and moving between rooms needs no
 * request. The pages below hold what the other addresses show.
 */
export default function RoomLayout({ children }: { children: ReactNode }) {
  return children;
}
