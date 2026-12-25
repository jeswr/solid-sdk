// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { ChatPage } from "@/apps/chat/components/chat-page";
export default function NewPage() {
  return (
    <Suspense>
      <ChatPage />
    </Suspense>
  );
}
