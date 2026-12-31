// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * Drive's Share: the suite's one share dialog (shell/share) over Drive's snapshot adapter.
 * Drive adds the scope-aware folder editor, shown in the dialog's notice when a folder's own
 * and contents access differ, and the notes its snapshots carry.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ShareDialog,
  type ShareDialogProps,
  type ShareKind,
  wacShareCapabilities,
} from "../../../shell/share";
import { clearInside } from "../../../shell/share/inside-access";
import {
  InsideNotices,
  type InsideWalk,
  useInsideAccess,
} from "../../../shell/share/use-inside-access";
import {
  CLOSE_PROFILE,
  holdsProfile,
  PROFILE_STAYS_PUBLIC,
  profileOf,
} from "../../home/lib/permissions/public-profile";
import type { DriveItem } from "../lib/client/client";
import { shareLink } from "../lib/files/urls";
import {
  CONTENTS_DIFFER,
  type loadSharing,
  type SharingSession,
  type SharingSnapshot,
} from "../lib/sharing/adapter";
import { DriveSharingAdapter, type DriveSharingAdapterOptions } from "../lib/sharing/share-adapter";
import { ScopedSharing } from "./share-scoped";

export const SCOPES_DIFFER =
  "This folder's own access differs from the access of the items inside it. Change each below.";
const OUTCOMES = { saved: "Sharing saved", incomplete: "Sharing not saved as chosen" } as const;

export interface DriveShareDialogProps {
  item: Pick<DriveItem, "name" | "url">;
  session: SharingSession;
  /** The app link to copy, relative to this page. */
  link: string;
  kind?: ShareKind;
  supportsCommenter?: boolean;
  collabNote?: string;
  onClose: () => void;
  onSaved: () => void;
  /** Drive's focus restoration, run once the dialog has closed. */
  onCloseAutoFocus?: (event: Event) => void;
  disabledReason?: string | undefined;
  load?: typeof loadSharing;
  apply?: NonNullable<DriveSharingAdapterOptions["apply"]>;
  peopleScope?: ShareDialogProps["peopleScope"];
  changeGroup?: ShareDialogProps["changeGroup"];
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
  // The scoped controls, announcements and outstanding checks belong to one
  // session and one resource, even when the next session has the same WebID.
  const [owner, setOwner] = useState({ session: props.session, serial: 0 });
  if (owner.session !== props.session)
    setOwner({ session: props.session, serial: owner.serial + 1 });
  const focus = useRef(props.onCloseAutoFocus);
  focus.current = props.onCloseAutoFocus;
  // Restore focus on dismissal, not when the account changes.
  useEffect(
    () => () => {
      const restore = focus.current;
      if (restore) setTimeout(() => setTimeout(() => restore(new Event("focus"))));
    },
    [],
  );
  return <ItemSharing key={`${owner.serial}:${props.item.url}`} {...props} />;
}

function ItemSharing(props: DriveShareDialogProps) {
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
  const inside = useInsideAccess(session.active);
  const focusDone = useRef(false);
  const active = useRef<DriveSharingAdapter>(undefined);
  const folder = item.url.endsWith("/");
  const scopes = scopedEditor && folder;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a hand-back or a lost snapshot reloads through a new adapter
  const adapter = useMemo(() => {
    let last: SharingSnapshot | undefined;
    const created: DriveSharingAdapter = new DriveSharingAdapter(session, {
      supportsCommenter: props.supportsCommenter === true,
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
  }, [session, load, apply, item.url, scopes, revision, props.supportsCommenter]);
  useEffect(() => {
    active.current = adapter;
    return () => {
      active.current = undefined;
    };
  }, [adapter]);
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
      invitationSession={session}
      peopleScope={snapshot?.canManage ? props.peopleScope : undefined}
      caps={wacShareCapabilities}
      suiteHref={shareLink(link)}
      // Group grants cover every target of the loaded snapshot, so they wait for one.
      groupSession={snapshot ? session : undefined}
      groupPart={snapshot?.groupPart}
      changeGroup={props.changeGroup}
      groupTargets={snapshot && props.groupTargets ? props.groupTargets(snapshot) : undefined}
      // People, general access and repairs refresh through the adapter's `onChanged`; a group
      // grant is written by the shell's GroupSharing, which reports it here (sst-c92e).
      onSaved={({ change }) => {
        if (change === "group") latest.current.onSaved();
        // A retry changes only the missed documents. The folder adapter has no
        // second write to clear its earlier partial result.
        if (change === "additional" && props.peopleScope) setAnnouncement("");
      }}
      selfWebId={session.webId}
      {...(item.url === profileOf(session.webId) ? { restrictWarning: CLOSE_PROFILE } : {})}
      {...(snapshot?.needsSave && snapshot.canManage
        ? { additionalAction: { label: "Save", run: (signal) => adapter.repair(item.url, signal) } }
        : {})}
      notice={
        <div className="su-stack">
          {props.collabNote && <p>{props.collabNote}</p>}
          {disabledReason && <p role="status">{disabledReason}</p>}
          {snapshot?.notice && <p role="note">{snapshot.notice}</p>}
          {snapshot && (snapshot.contentsDiffer || folder) && !props.peopleScope && (
            <p role="note">{CONTENTS_DIFFER}</p>
          )}
          {snapshot && snapshot.state.link !== "none" && holdsProfile(item.url, session.webId) && (
            <p role="note">{PROFILE_STAYS_PUBLIC}</p>
          )}
          {general?.inherited && (
            <p>
              General access is inherited from {general.sources.join(", ")}. Change it at the
              source.
            </p>
          )}
          {scoped && props.changeGroup && (
            <p role="note">
              Changes in these separate lists leave linked documents alone. To change a document’s
              access, open it in its app.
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
              onNarrowed={(narrowed, unclear) => {
                for (const { agent, reduced } of narrowed) {
                  const walk: InsideWalk = {
                    key: agent.type === "public" ? "public" : agent.id,
                    name: agent.type === "public" ? "anyone with the link" : agent.id,
                    reduced,
                    run: (options) => clearInside([item.url], agent, session, options),
                  };
                  if (unclear) inside.unclear(walk);
                  else void inside.start(walk);
                }
              }}
            />
          )}
          <InsideNotices
            entries={inside.entries}
            onContinue={(walk, before) => void inside.start(walk, before)}
          />
          <p role="status">{announcement}</p>
        </div>
      }
    />
  );
}
