// AUTHORED-BY Codex GPT-6.1-Sol
import { Suspense } from "react";
import { ChatPage } from "@/apps/chat/components/chat-page";
import { ChatSearchRoute } from "@/apps/chat/components/search";
export default function SearchPage() {
  return (
    <Suspense>
      <ChatPage>
        <ChatSearchRoute />
      </ChatPage>
    </Suspense>
  );
}
