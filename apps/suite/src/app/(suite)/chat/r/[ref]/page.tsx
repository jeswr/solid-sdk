// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { ChatPage } from "@/apps/chat/components/chat-page";

// Staging sets this literal to false; the web target retains on-demand routes.
export const dynamicParams = true;
export function generateStaticParams() {
  return process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? [{ ref: "__" }] : [];
}

/**
 * The room itself renders in the layout of Chat, which reads the ref from the pathname.
 * This is for the addresses `openRoom` leads to from here.
 */
export default function RoomPage() {
  return <ChatPage />;
}
