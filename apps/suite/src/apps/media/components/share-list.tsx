// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
/** Choosing who can open a list, in the suite's own share dialog. */
import { useMemo } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { canTell } from "@/lib/shared/tell";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { VerifiedWacSharingAdapter } from "@/shell/share/verified-wac-adapter";
import { type Choice, sharingSession } from "../lib/shared/access";
import { sharedHref } from "../lib/shared/address";

export function ShareList({
  session,
  folder,
  list,
  records,
  onClose,
}: Choice & {
  session: PodSession;
  /** It describes the list already, and holds nothing else. */
  folder: string;
  onClose: () => void;
}) {
  const scoped = useMemo(
    () => sharingSession(session, folder, { list, records }),
    [session, folder, list, records],
  );
  const adapter = useMemo(() => new VerifiedWacSharingAdapter(scoped), [scoped]);
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={folder}
      name={list.data.title}
      kind="folder"
      adapter={adapter}
      caps={wacShareCapabilities}
      roles={["viewer"]}
      selfWebId={session.webId}
      groupSession={scoped}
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
