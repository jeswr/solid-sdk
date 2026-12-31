// AUTHORED-BY Codex GPT-6.1
// AUTHORED-BY Claude Opus 5.5
"use client";

import { isRoleError } from "@jeswr/pod-access/roles";
import { Button } from "@jeswr/suite-ui";
import { CircleHelp, Share2, Users } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { SharingSession } from "../../drive/lib/sharing/adapter";
import { Hint } from "../components/common";
import { ShareDocument } from "../components/share-document";
import { checkDocumentSharing } from "../lib/sharing/document-sharing";
import type { DocumentChoice } from "../lib/sharing/identity";
import { SHARED_UNKNOWN, sharedWith } from "./use-shared-label";

const OWNER_REASON = "Only the owner can change sharing.";

function permissionFailureReason(error: unknown): string | undefined {
  if (error instanceof Error && error.cause !== undefined)
    return permissionFailureReason(error.cause);
  if (isRoleError(error)) {
    if (error.code === "scope") return OWNER_REASON;
    // The SDK's RoleError exposes HTTP status only in this message, not as a field.
    const status = /^Access request failed \((\d{3})\):/.exec(error.message)?.[1];
    if (status === "401" || status === "403") return OWNER_REASON;
    if (status?.startsWith("5")) return undefined;
  } else if (error instanceof TypeError) return undefined; // Fetch network failures.
  return "Sharing is unavailable for this document.";
}

/** Both editor entry points share one dialog and the Drive adapter's permission decision. */
export function useDocumentSharing(
  session: SharingSession,
  resource: string | undefined,
  title: string,
  online: boolean,
  readOnly: boolean,
  live = false,
  choice?: DocumentChoice,
) {
  const [access, setAccess] = useState<{
    session: SharingSession;
    resource: string;
    reason: string | undefined;
    /** Who else can open it, in Drive's words. */
    shared: string | undefined;
    check: () => void;
  }>();
  const [shown, setShown] = useState(false);
  const origin = useRef<HTMLElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: document and account changes dismiss the previous resource's dialog
  useEffect(() => {
    setShown(false);
  }, [session, resource]);
  useEffect(() => {
    let live = true;
    setAccess(undefined);
    if (resource && online && !readOnly) {
      const resolved = (reason: string | undefined, shared?: string) => {
        if (live) setAccess({ session, resource, reason, shared, check });
      };
      // Only the entry point and companion root: the whole tree is checked when the dialog opens.
      const check = () =>
        void checkDocumentSharing(session, resource).then(
          (snapshot) =>
            resolved(
              snapshot.canManage ? undefined : (snapshot.readOnly ?? OWNER_REASON),
              snapshot.shared,
            ),
          (error: unknown) => resolved(permissionFailureReason(error), SHARED_UNKNOWN),
        );
      check();
    }
    return () => {
      live = false;
    };
  }, [session, resource, online, readOnly]);
  const disabledReason = !resource
    ? "Save this document to your pod before sharing."
    : readOnly
      ? "Read-only documents cannot be shared."
      : !online
        ? "Reconnect to manage sharing."
        : access?.session !== session || access.resource !== resource
          ? "Checking sharing permissions…"
          : access.reason;
  const open = () => {
    if (disabledReason) return;
    origin.current = document.activeElement as HTMLElement | null;
    setShown(true);
  };
  const checked =
    access?.session === session && access.resource === resource ? access.shared : undefined;
  const unknown = checked === SHARED_UNKNOWN;
  const shared = unknown ? SHARED_UNKNOWN : sharedWith(checked);
  const reasonId = useId();
  const sharedId = useId();
  const button = (
    <Button
      className="docs-share aria-disabled:opacity-50"
      aria-label="Share"
      aria-haspopup="dialog"
      aria-disabled={!!disabledReason}
      aria-describedby={disabledReason ? reasonId : shared ? sharedId : undefined}
      onClick={open}
    >
      <Share2 aria-hidden="true" />
      <span>Share</span>
    </Button>
  );
  return {
    open,
    disabledReason,
    // The tooltip shows the reason on hover and focus; the description gives it to
    // screen readers on the focused button too.
    button: (
      <>
        {shared && (
          <span
            id={sharedId}
            className="docs-shared-with"
            data-shared={unknown ? "unknown" : true}
            title={unknown ? "Sharing unknown" : `Shared: ${shared}`}
          >
            {unknown ? (
              <CircleHelp size={14} aria-hidden="true" />
            ) : (
              <Users size={14} aria-hidden="true" />
            )}
            <span className="su-sr-only">{unknown ? "Sharing" : "Shared:"}</span> {shared}
          </span>
        )}
        <Hint text={disabledReason}>{button}</Hint>
        {disabledReason && (
          <span id={reasonId} className="su-sr-only">
            {disabledReason}
          </span>
        )}
      </>
    ),
    dialog:
      shown && resource ? (
        <ShareDocument
          url={resource}
          title={title}
          choice={choice}
          collabNote={
            live
              ? "Editors can work together. This tab is connected for live editing."
              : "Editors can work together. Saved changes can take a few seconds to appear."
          }
          session={session}
          disabledReason={disabledReason}
          onSaved={access?.check}
          onClose={() => setShown(false)}
          onCloseAutoFocus={() => origin.current?.focus()}
        />
      ) : null,
  };
}
