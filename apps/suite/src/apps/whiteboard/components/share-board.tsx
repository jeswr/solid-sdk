// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareDialog, wacShareCapabilities } from "../../../shell/share";
import { boardLink } from "../lib/address";
import type { Board } from "../lib/repository";
import { BoardSharingAdapter } from "../lib/sharing";

export function ShareBoard({
  board: { descriptor, blob, title },
  session,
  onClose,
}: {
  board: Board;
  session: PodSession;
  onClose: () => void;
}) {
  const adapter = useMemo(
    () => new BoardSharingAdapter({ descriptor, blob }, session),
    [descriptor, blob, session],
  );
  return (
    <ShareDialog
      open
      onOpenChange={onClose}
      url={descriptor}
      name={title}
      kind="document"
      adapter={adapter}
      caps={wacShareCapabilities}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={boardLink(descriptor)}
      notice={
        <p>
          Viewers can see the board and its pictures. Commenters can leave comments. Editors can
          draw together. Editors you invite by name can add drawings to version history. Only you
          can open it.
        </p>
      }
    />
  );
}
