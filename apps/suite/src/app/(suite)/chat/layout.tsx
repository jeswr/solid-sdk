// AUTHORED-BY Codex GPT-6.1-Sol
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ChatApp } from "@/apps/chat/components/chat-app";
import "@/apps/chat/components/chat.css";
import "@/apps/chat/components/chat-message.css";
import "@/apps/chat/components/chat-media.css";
import "@/apps/chat/components/chat-emoji.css";
import "@/apps/chat/components/chat-reactions.css";
import "@/apps/chat/components/chat-forward.css";
import "@/apps/chat/components/chat-starred.css";
import "@/apps/chat/components/chat-past.css";
import "@/apps/chat/components/chat-text.css";
import "@/apps/chat/components/chat-typing.css";
export const metadata: Metadata = { title: "Chat · Solid Suite" };
export default function ChatLayout({ children }: { children: ReactNode }) {
  return <ChatApp>{children}</ChatApp>;
}
