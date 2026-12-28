// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ReactNode } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { ChatLanding } from "./chat-app";
import { NewRoomPage } from "./new-room";

/**
 * What Chat's pages show, chosen by the address rather than by the page that was loaded, so that
 * `openRoom` can move between them. Conversations themselves are rendered by Chat's layout, and
 * anything else is the loaded page's own.
 */
export function ChatPage({ children = null }: { children?: ReactNode }) {
  const pathname = useRoutePathname();
  if (pathname === "/chat") return <ChatLanding />;
  if (pathname === "/chat/new") return <NewRoomPage />;
  return children;
}
