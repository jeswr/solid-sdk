// AUTHORED-BY Claude Opus 5.6
"use client";
/** Choosing who can open a list, in the suite's own share dialog. */
import { useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { canTell } from "@/lib/shared/tell";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";
import { sharedHref } from "../lib/shared/address";

export function ShareList({
  session,
  folder,
  name,
  onClose,
}: {
  session: PodSession;
  /** It describes the list already, and holds nothing else. */
  folder: string;
  name: string;
  onClose: () => void;
}) {
  const adapter = useMemo(() => new VerifiedWacSharingAdapter(session), [session]);
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={folder}
      name={name}
      kind="folder"
      adapter={adapter}
      caps={wacShareCapabilities}
      roles={["viewer"]}
      selfWebId={session.webId}
      groupSession={session}
      suiteHref={new URL(sharedHref(folder), window.location.href).href}
      notice={
        <ul className="media-share-notice">
          <li>
            They see the list's name, its description, its titles and the notes you wrote on it.
          </li>
          <li>
            Your ratings, reviews, dates, private notes and what you finished stay yours. So do
            covers from your pod: they see a drawn one.
          </li>
          <li>Later changes to this list reach them too, until you stop sharing it.</li>
          {!canTell(session) && <li>They aren't told, so send them the link.</li>}
        </ul>
      }
    />
  );
}
