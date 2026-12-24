// AUTHORED-BY Claude Opus 5.6
"use client";
import { encodeRef } from "@/lib/refs";
import { DriveShareDialog, type DriveShareDialogProps } from "../../drive/components/drive-share";
import {
  applyDocumentSharing,
  documentGroupTargets,
  loadDocumentSharing,
} from "../lib/sharing/document-sharing";

/** Drive's Share for a document together with the comments, versions and pictures it owns. */
export function ShareDocument({
  url,
  title,
  ...props
}: { url: string; title: string } & Pick<
  DriveShareDialogProps,
  "session" | "collabNote" | "disabledReason" | "onClose" | "onCloseAutoFocus"
>) {
  return (
    <DriveShareDialog
      {...props}
      item={{ url, name: title || "Untitled document" }}
      kind="document"
      link={`/docs/d/${encodeRef(url)}`}
      load={loadDocumentSharing}
      scopedEditor={false}
      apply={applyDocumentSharing}
      groupTargets={documentGroupTargets}
      onSaved={() => {}}
    />
  );
}
