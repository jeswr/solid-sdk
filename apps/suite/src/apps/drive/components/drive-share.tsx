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

export const SCOPES_DIFFER =
  "This folder's own access differs from the access of the items inside it. Change each below.";
const OUTCOMES = { saved: "Sharing saved", incomplete: "Sharing not saved as chosen" } as const;

/** A snapshot's group grants, to notice a group change on reload. */
function groupKey(snapshot: SharingSnapshot): string {
  return JSON.stringify([
    snapshot.state.groups ?? [],
    snapshot.grants.grants.flatMap(({ agent, role, source }) =>
      agent.type === "group" ? [[agent.id, role, source]] : [],
    ),
  ]);
}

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
  // The snapshot belongs to the adapter that loaded it; a replaced adapter's is never shown.
  const [view, setView] = useState<{ adapter?: DriveSharingAdapter; snapshot?: SharingSnapshot }>(
    {},
  );
  const [scoped, setScoped] = useState(false);
  const [scopedSaving, setScopedSaving] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const focusDone = useRef(false);
  const active = useRef<DriveSharingAdapter>(undefined);
  const folder = item.url.endsWith("/");
  const scopes = scopedEditor && folder;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a hand-back or a lost snapshot reloads through a new adapter
  const adapter = useMemo(() => {
    let last: SharingSnapshot | undefined;
    const created: DriveSharingAdapter = new DriveSharingAdapter(session, {
      ...(load ? { load } : {}),
      ...(apply ? { apply } : {}),
      ...(scopes ? { partialScopeMessage: SCOPES_DIFFER } : {}),
      onChanged: (outcome) => {
        // A write that may have stored access always refreshes Drive's cached access, even when
        // its adapter was replaced mid-write; only the active adapter announces.
        latest.current.onSaved();
        if (active.current !== created) return;
        if (outcome !== "unconfirmed") setAnnouncement(OUTCOMES[outcome]);
      },
      onSnapshot: (_url, next, message) => {
        if (active.current !== created) return;
        if (next) {
          // A group grant reloads the dialog; Drive's cached access must follow it.
          if (last && groupKey(last) !== groupKey(next)) latest.current.onSaved();
          last = next;
          setView({ adapter: created, snapshot: next });
          setScoped(false);
          return;
        }
        const shown = last;
        last = undefined;
        setView({ adapter: created });
        if (message) setAnnouncement(message);
        // Controls over access that can no longer be confirmed are cleared: reload from scratch,
        // which shows Retry if the access still can't be read.
        if (shown) {
          // The next adapter has no snapshot to compare groups against: refresh Drive's cache now.
          latest.current.onSaved();
          setRevision((value) => value + 1);
        }
      },
      onPartialScope: () => {
        if (active.current === created) setScoped(scopes);
      },
      blocked: () => latest.current.disabledReason,
    });
    return created;
  }, [session, load, apply, item.url, scopes, revision]);
  active.current = adapter;
  const snapshot = view.adapter === adapter ? view.snapshot : undefined;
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
      // Group grants cover every target of the loaded snapshot, so they wait for one.
      groupSession={snapshot ? session : undefined}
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
                setAnnouncement(message);
                setScoped(false);
                focusDone.current = true;
                setRevision((value) => value + 1);
              }}
              onSavingChange={setScopedSaving}
            />
          )}
          <p role="status">{announcement}</p>
        </div>
      }
    />
  );
}
