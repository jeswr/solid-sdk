// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { ShareDialog, wacShareCapabilities } from "../../../shell/share";
import { boardHref } from "../lib/address";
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
      suiteHref={new URL(boardHref(descriptor), window.location.href).href}
      notice={
        <p>
          Viewers can look at the board and its pictures. Commenters can also leave comments on it,
          and editors can draw on it: when two people draw at the same time, both drawings are kept
          and appear within a few seconds.
        </p>
      }
    />
  );
}
