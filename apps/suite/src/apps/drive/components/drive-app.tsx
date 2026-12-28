// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
/**
 * Drive's app frame: the account session, Drive state, the shared suite
 * frame with Drive's sidebar, the details pane, dialogs, preview, upload dock,
 * toasts and Drive-scope keyboard shortcuts (04-drive §8).
 */

import { Button, IconButton, toast } from "@jeswr/suite-ui";
import { Info } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { sampleUrls } from "@/lib/demo-pod/assets";
import { DEMO_ROOT } from "@/lib/demo-pod/constants";
import { getDemoPod } from "@/lib/demo-pod/open";
import { useRoutePathname } from "@/lib/route-params";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { AppSession } from "@/shell/app-session";
import { useCreateIntent } from "@/shell/create-intent";
import { useOnline } from "@/shell/lib/use-online";
import { OFFLINE_PAGE } from "@/shell/sync/offline-words";
import {
  purgeExpired,
  surveyTree,
  type TreeSurvey,
  trashFolderOf,
} from "../lib/operations/operations";
import { DriveFocusBoundary } from "../state/app-focus";
import { DriveProvider, DriveRootDiscoveryError, useDrive } from "../state/drive-context";
import { useUndoOfLeaving } from "../state/leaving";
import { PHONE, useMedia } from "../state/media";
import { claimPurge } from "../state/purge-marker";
import { listingsOf } from "../state/saved-listings";
import { DriveSurvey } from "../state/survey";
import { DriveUiProvider, errorMessage, reportFailure, useDriveUi } from "../state/ui";
import { useDriveSearchItems } from "../state/use-search-items";
import { dropHistory } from "../state/versions";
import { DetailsPane } from "./details";
import { DriveDialogs } from "./dialogs";
import { DownloadDock } from "./download-dock";
import { OfflineItems } from "./offline-items";
import { PlacementOffers } from "./placement-offers";
import { PreviewDialog } from "./preview";
import { isTyping } from "./shortcut-targets";
import { DriveSidebar, NewMenu } from "./sidebar";
import { UploadDock } from "./upload-dock";

/**
 * How far the fixed upload/download docks reach up from the viewport's bottom edge, so the
 * details pane can scroll its last controls (such as Version history) clear of them; the
 * file list keeps its own spacer.
 */
function useDocksClearance() {
  // A callback ref: the frame can mount its children after Drive's first render.
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [clearance, setClearance] = useState(0);
  useEffect(() => {
    if (!element) {
      setClearance(0);
      return;
    }
    const measure = () => {
      const rect = element.getBoundingClientRect();
      setClearance(rect.height > 0 ? Math.max(0, Math.ceil(innerHeight - rect.top)) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      removeEventListener("resize", measure);
    };
  }, [element]);
  return [clearance, setElement] as const;
}

function DriveChrome({ children }: { children: ReactNode }) {
  const { session, client, driveRoot, rootError, retryRoot, changes, invalidate } = useDrive();
  const ui = useDriveUi();
  useUndoOfLeaving(client);
  const demo = session.mode === "demo" && session.storageUrl === DEMO_ROOT;
  const [survey, setSurvey] = useState<TreeSurvey>();
  const [usageFailed, setUsageFailed] = useState(false);
  const surveyed = useMemo(() => ({ survey, failed: usageFailed }), [survey, usageFailed]);
  const [usageAttempt, setUsageAttempt] = useState(0);
  const [newOpen, setNewOpen] = useState(false);
  const { setDetailsOpen, requestUpload, openDialog, currentFolder } = ui;
  const [docksClearance, docksRef] = useDocksClearance();
  const online = useOnline();
  const phone = useMedia(PHONE);

  // Once per session: purge trash older than 30 days (04-drive §4.9).
  useEffect(() => {
    // Never while offline (requiresOnline): this effect runs again on reconnect and purges then.
    if (!driveRoot || !online || !claimPurge(driveRoot)) return;
    void purgeExpired(client, driveRoot)
      .then(
        (result) => {
          for (const warning of result.warnings ?? []) toast.error(warning.message);
          for (const { error } of result.failed)
            reportFailure(error, "Couldn't delete an expired Trash item", client, invalidate);
          if (result.done.length > 0)
            console.debug(`Drive purged ${result.done.length} expired items`);
          return dropHistory(
            { client, driveRoot },
            result.done.map((entry) => entry.url),
          );
        },
        (error: unknown) =>
          reportFailure(error, "Couldn't finish clearing expired Trash", client, invalidate),
      )
      // Purge can finish deletes before its bookkeeping fails. Refresh every
      // Trash subscriber on settlement, including pods without notifications.
      .finally(() => invalidate(trashFolderOf(driveRoot)));
  }, [client, driveRoot, invalidate, online]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: usageAttempt retries the complete measurement
  useEffect(() => {
    if (!driveRoot) return;
    let live = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const surveyDrive = async () => {
      const reading = listingsOf(client).reading(client);
      if (session.mode !== "demo" || session.storageUrl !== DEMO_ROOT)
        return surveyTree(reading, driveRoot);
      // Use the very same markers as Settings, on every measurement. Replacing
      // a sample keeps its name but its new contents now use space.
      const samples = sampleUrls((await getDemoPod()).snapshot().resources);
      return surveyTree(reading, driveRoot, { samples });
    };
    const measure = () => {
      const request = ++generation;
      // Reads every folder, so this is also what makes them all there to look around offline.
      void surveyDrive().then(
        (found) => {
          if (!live || request !== generation) return;
          setSurvey(found);
          setUsageFailed(false);
        },
        () => {
          if (live && request === generation) setUsageFailed(true);
        },
      );
    };
    const unsubscribe = changes.subscribeSubtree(driveRoot, () => {
      // Invalidate pending measurements immediately and coalesce mutation bursts.
      ++generation;
      clearTimeout(timer);
      timer = setTimeout(measure, 200);
    });
    setSurvey(undefined);
    setUsageFailed(false);
    measure();
    return () => {
      live = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [client, driveRoot, changes, usageAttempt, session.mode, session.storageUrl]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isTyping(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      if (event.key === "c") {
        event.preventDefault();
        setNewOpen(true);
      } else if (event.key === "U" && event.shiftKey && currentFolder) {
        event.preventDefault();
        requestUpload(false);
      } else if (event.key === "F" && event.shiftKey && currentFolder) {
        event.preventDefault();
        openDialog({ kind: "new-folder", parent: currentFolder });
      } else if (event.key === "]") {
        event.preventDefault();
        setDetailsOpen((open) => !open);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [currentFolder, requestUpload, openDialog, setDetailsOpen]);
  // The launcher's Upload file and New folder (`?create=…`) act once a folder is open.
  useCreateIntent({
    upload: () => {
      if (!currentFolder) return false;
      requestUpload(false);
      return true;
    },
    folder: () => {
      if (!currentFolder) return false;
      openDialog({ kind: "new-folder", parent: currentFolder });
      return true;
    },
  });

  useDriveSearchItems();
  const searching = useRoutePathname() === "/drive/search";
  const query = useSearchParams().get("q");

  return (
    <AppFrame
      app="drive"
      sidebar={
        <DriveSidebar
          usage={survey?.bytes}
          usagePartial={!demo && survey?.partial === true}
          demoSamples={demo}
          usageFailed={usageFailed}
          onRetryUsage={() => setUsageAttempt((attempt) => attempt + 1)}
          newMenuOpen={newOpen}
          onNewMenuOpenChange={setNewOpen}
        />
      }
      search={{
        placeholder: "Search in Drive",
        action: "/drive/search",
        scopeLabel: "in Drive",
        suggest: true,
        // The box keeps what was searched for, so it can be changed.
        ...(searching ? { query: query ?? "" } : {}),
      }}
      actions={
        // A phone's app bar would give this a row of its own; there it sits beside the heading.
        phone ? undefined : (
          <IconButton
            label={ui.detailsOpen ? "Hide details" : "Show details"}
            variant="ghost"
            onClick={() => setDetailsOpen((open) => !open)}
          >
            <Info aria-hidden="true" size={20} />
          </IconButton>
        )
      }
      details={
        ui.detailsOpen ? (
          <DetailsPane onClose={() => setDetailsOpen(false)} clearance={docksClearance} />
        ) : undefined
      }
      onDetailsClose={() => setDetailsOpen(false)}
    >
      {rootError ? (
        <div className="drv-state" role="alert">
          <AppHeading>Can't open your Drive</AppHeading>
          <p>
            {!online
              ? OFFLINE_PAGE
              : rootError instanceof DriveRootDiscoveryError
                ? rootError.message
                : errorMessage(rootError, "The storage didn't respond.")}
          </p>
          <Button variant="outline" onClick={retryRoot}>
            Retry
          </Button>
          <OfflineItems scope={session} />
        </div>
      ) : (
        <DriveSurvey value={surveyed}>{children}</DriveSurvey>
      )}
      <div className="drv-fab-slot">
        <NewMenu fab />
      </div>
      <div className="drv-docks" ref={docksRef}>
        <DownloadDock />
        <UploadDock />
      </div>
      <DriveDialogs />
      <PlacementOffers session={session} />
      <PreviewDialog />
    </AppFrame>
  );
}

export function DriveApp({ children }: { children: ReactNode }) {
  return (
    <AppSession
      name="Drive"
      className="drv-boot"
      boundary={DriveFocusBoundary}
      signedOut={<p>Sign-in is not available in this preview build.</p>}
    >
      {(session) => (
        <DriveProvider session={session}>
          <DriveUiProvider>
            <DriveChrome>{children}</DriveChrome>
          </DriveUiProvider>
        </DriveProvider>
      )}
    </AppSession>
  );
}
