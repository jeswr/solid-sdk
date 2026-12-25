// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { ChatPage } from "@/apps/chat/components/chat-page";
import { StarredRoute } from "@/apps/chat/components/starred";
export default function StarredPage() {
  return (
    <Suspense>
      <ChatPage>
        <StarredRoute />
      </ChatPage>
    </Suspense>
  );
}
