// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * Drive's Share: the suite's one share dialog (shell/share) over Drive's snapshot adapter.
 * Drive adds the scope-aware folder editor, shown in the dialog's notice when a folder's own
 * and contents access differ, and the notes its snapshots carry.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ShareDialog, type ShareKind, wacShareCapabilities } from "../../../shell/share";
import type { DriveItem } from "../lib/client/client";
import {
  type applySharing,
  CONTENTS_DIFFER,
  type loadSharing,
  type SharingSession,
  type SharingSnapshot,
} from "../lib/sharing/adapter";
import { DriveSharingAdapter } from "../lib/sharing/share-adapter";
import { ScopedSharing } from "./share-scoped";

export interface DriveShareDialogProps {
  item: Pick<DriveItem, "name" | "url">;
  session: SharingSession;
  /** The app link to copy, relative to this page. */
  link: string;
  kind?: ShareKind;
  onClose: () => void;
  onSaved: () => void;
  /** Drive's focus restoration, run once the dialog has closed. */
  onCloseAutoFocus?: (event: Event) => void;
  disabledReason?: string | undefined;
  load?: typeof loadSharing;
  apply?: typeof applySharing;
  /**
   * Open the scope-aware editor for a Drive folder whose own and contents access differ.
   * Off for an item whose sharing an app coordinates (a Docs document's companions, a Sheets
   * workbook), where per-scope rules would bypass that app's model.
   */
  scopedEditor?: boolean;
  /** Every resource a group grant must cover, from the loaded snapshot; the item by default. */
  groupTargets?: (snapshot: SharingSnapshot) => string[];
}

export function DriveShareDialog(props: DriveShareDialogProps) {
  const { item, session, link, load, apply, scopedEditor = true, disabledReason } = props;
  const latest = useRef(props);
  latest.current = props;
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<SharingSnapshot>();
  const [scoped, setScoped] = useState(false);
  const [scopedSaving, setScopedSaving] = useState(false);
  const [handBack, setHandBack] = useState("");
  const focusDone = useRef(false);
  const folder = item.url.endsWith("/");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a hand-back reloads through a new adapter
  const adapter = useMemo(
    () =>
      new DriveSharingAdapter(session, {
        ...(load ? { load } : {}),
        ...(apply ? { apply } : {}),
        onChanged: () => {
          setHandBack("");
          latest.current.onSaved();
        },
        onSnapshot: (_url, next) => {
          setSnapshot(next);
          if (next) setScoped(false);
        },
        onPartialScope: () => setScoped(scopedEditor && folder),
        blocked: () => latest.current.disabledReason,
      }),
    [session, load, apply, item.url, scopedEditor, folder, revision],
  );
  // Once the scope-aware editor hands back, its controls are gone: focus lands on Done.
  useEffect(() => {
    if (!snapshot || !focusDone.current) return;
    focusDone.current = false;
    const done = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent === "Done",
    );
    done?.focus();
  }, [snapshot]);
  // The dialog unmounts with its item, so Drive restores focus after the shell's own attempt.
  useEffect(
    () => () => {
      const restore = latest.current.onCloseAutoFocus;
      if (restore) setTimeout(() => setTimeout(() => restore(new Event("focus"))));
    },
    [],
  );
  const general = snapshot?.state.general;
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        // Every dismissal route waits for a write in flight, so its outcome stays visible.
        if (!open && !adapter.saving && !scopedSaving) latest.current.onClose();
      }}
      url={item.url}
      name={item.name}
      kind={props.kind ?? (folder ? "folder" : "file")}
      adapter={adapter}
      caps={wacShareCapabilities}
      suiteHref={new URL(link, window.location.href).href}
      groupSession={session}
      groupTargets={snapshot && props.groupTargets ? props.groupTargets(snapshot) : undefined}
      {...(snapshot?.needsSave && snapshot.canManage
        ? { additionalAction: { label: "Save", run: () => adapter.repair(item.url) } }
        : {})}
      notice={
        <div className="su-stack">
          {disabledReason && <p role="status">{disabledReason}</p>}
          {snapshot?.notice && <p role="note">{snapshot.notice}</p>}
          {snapshot && (snapshot.contentsDiffer || folder) && <p role="note">{CONTENTS_DIFFER}</p>}
          {general?.inherited && (
            <p>
              General access is inherited from {general.sources.join(", ")}. Change it at the
              source.
            </p>
          )}
          {scoped && (
            <ScopedSharing
              session={session}
              resource={item.url}
              disabledReason={disabledReason}
              onSaved={() => latest.current.onSaved()}
              onMatched={(message) => {
                setHandBack(message);
                setScoped(false);
                focusDone.current = true;
                setRevision((value) => value + 1);
              }}
              onSavingChange={setScopedSaving}
            />
          )}
          {handBack && <p role="status">{handBack}</p>}
        </div>
      }
    />
  );
}
