// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import { encodeRef } from "@/lib/refs";
import { DriveShareDialog, type DriveShareDialogProps } from "../../drive/components/drive-share";
import { sharingSaved } from "../hooks/use-shared-label";
import {
  applyDocumentSharing,
  documentGroupTargets,
  loadDocumentSharing,
} from "../lib/sharing/document-sharing";
import { type DocumentChoice, sameChoice, UnconfirmedDocument } from "../lib/sharing/identity";

/** The versions and the log of changes are shared with the document, and hold what was taken out. */
export const SHARE_HISTORY_NOTICE =
  "People with access can also see earlier versions of this document, including text that has since been deleted.";

// Drive binds cancellation to the session's fetch. Docs uses just that session,
// its coordinated snapshot and the selection, including when repairing history.
const saveDocument: NonNullable<DriveShareDialogProps["apply"]> = (session, snapshot, selection) =>
  applyDocumentSharing(session, snapshot, selection);

/** Drive's Share for a document together with the comments, versions and pictures it owns. */
export function ShareDocument({
  url,
  title,
  choice,
  collabNote,
  onSaved = () => {},
  ...props
}: {
  url: string;
  title: string;
  choice?: DocumentChoice | undefined;
  onSaved?: (() => void) | undefined;
} & Pick<
  DriveShareDialogProps,
  "session" | "collabNote" | "disabledReason" | "onClose" | "onCloseAutoFocus"
>) {
  // Reopening the controls after a conflict is still the same choice. A
  // replacement must be opened separately, even when the title also matches.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keep the first selection across live edits and retries
  const load = useMemo(() => {
    let shown = choice;
    return async (session: DriveShareDialogProps["session"], resource: string) => {
      const next = await loadDocumentSharing(session, resource);
      if (shown && !sameChoice(shown, next.identity)) throw new UnconfirmedDocument();
      shown = next.identity;
      return next;
    };
  }, [props.session, url]);
  return (
    <DriveShareDialog
      {...props}
      item={{ url, name: title || "Untitled document" }}
      kind="document"
      supportsCommenter
      collabNote={[collabNote, SHARE_HISTORY_NOTICE].filter(Boolean).join(" ")}
      link={`/docs/d/${encodeRef(url)}`}
      load={load}
      scopedEditor={false}
      apply={saveDocument}
      groupTargets={documentGroupTargets}
      onSaved={() => {
        sharingSaved(props.session, url);
        onSaved();
      }}
    />
  );
}
