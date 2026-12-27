// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { encodeRef } from "@/lib/refs";
import { DriveShareDialog, type DriveShareDialogProps } from "../../drive/components/drive-share";
import { sharingSaved } from "../hooks/use-shared-label";
import {
  applyDocumentSharing,
  documentGroupTargets,
  loadDocumentSharing,
} from "../lib/sharing/document-sharing";

/** The versions and the log of changes are shared with the document, and hold what was taken out. */
export const SHARE_HISTORY_NOTICE =
  "People with access can also see earlier versions of this document, including text that has since been deleted.";

/** Drive's Share for a document together with the comments, versions and pictures it owns. */
export function ShareDocument({
  url,
  title,
  collabNote,
  onSaved = () => {},
  ...props
}: { url: string; title: string; onSaved?: (() => void) | undefined } & Pick<
  DriveShareDialogProps,
  "session" | "collabNote" | "disabledReason" | "onClose" | "onCloseAutoFocus"
>) {
  return (
    <DriveShareDialog
      {...props}
      item={{ url, name: title || "Untitled document" }}
      kind="document"
      supportsCommenter
      collabNote={[collabNote, SHARE_HISTORY_NOTICE].filter(Boolean).join(" ")}
      link={`/docs/d/${encodeRef(url)}`}
      load={loadDocumentSharing}
      scopedEditor={false}
      apply={applyDocumentSharing}
      groupTargets={documentGroupTargets}
      onSaved={() => {
        sharingSaved(props.session, url);
        onSaved();
      }}
    />
  );
}
