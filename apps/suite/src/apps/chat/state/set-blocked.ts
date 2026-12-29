// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback } from "react";
import { useChat } from "./chat-context";

/** Block or unblock. Blocking also stops using the account in their direct conversations. */
export function useSetBlocked() {
  const { blocked, client, local, remote } = useChat();
  return useCallback(
    (webId: string, block: boolean, name?: string) => {
      local.setBlockedName(webId, block ? name : undefined);
      if (block) for (const room of remote.directWith(webId)) client.grants.close(room);
      return blocked.set(webId, block);
    },
    [blocked, client, local, remote],
  );
}
