// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * Version history in the details pane (04-drive DRV-13): the storage's
 * versions when it keeps them, else Drive's own copies. Restoring keeps the
 * current content as a new version. Without either, the action is disabled
 * with "Not available on this storage".
 */

import { Button, CapabilityGate, CapabilityProvider, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useState } from "react";
import { DocumentVersionPanel } from "../../../components/document-version-panel";
import type { DriveItem } from "../lib/client/client";
import { formatFileSize } from "../lib/files";
import type { FileVersion, VersionSource } from "../lib/versions";
import { useDrive } from "../state/drive-context";
import { errorMessage } from "../state/ui";
import { useVersionSource } from "../state/version-source";

function VersionList({
  item,
  source,
  close,
}: {
  item: DriveItem;
  source: VersionSource;
  close: () => void;
}) {
  const { session, invalidate } = useDrive();
  const headingId = useId();
  const [versions, setVersions] = useState<FileVersion[]>();
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt reloads the list after a restore
  useEffect(() => {
    let live = true;
    setVersions(undefined);
    setError(undefined);
    source.list(item.url).then(
      (found) => live && setVersions(found),
      (cause: unknown) => {
        if (!live) return;
        setVersions([]);
        setError(errorMessage(cause, "Couldn't load versions."));
      },
    );
    return () => {
      live = false;
    };
  }, [source, item.url, attempt]);

  const restore = async (version: string) => {
    setBusy(true);
    try {
      await source.restore(item.url, version);
      toast.success("Version restored");
      setSelected(undefined);
      invalidate(item.url);
      reload();
    } catch (cause) {
      toast.error(errorMessage(cause, "Couldn't restore this version."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DocumentVersionPanel
      className="drv-version-panel"
      headingId={headingId}
      heading={<h3 id={headingId}>Version history</h3>}
      close={close}
      closeLabel="Close version history"
      listLabel={`Versions of ${item.name}`}
      selectedId={selected}
      choose={setSelected}
      error={error}
      loading={versions === undefined}
      emptyMessage={
        source.kind === "app"
          ? "No saved versions yet. Drive keeps a version when you replace this file."
          : "No saved versions yet."
      }
      entries={(versions ?? []).map((version) => ({
        id: version.url,
        created: version.createdAt.toISOString(),
        ...(version.size !== undefined ? { label: formatFileSize(version.size) } : {}),
        ...(version.author
          ? {
              author: version.author === session.webId ? "You" : version.author,
              authorId: version.author,
            }
          : {}),
      }))}
      restoreAction={
        <Button
          variant="outline"
          size="sm"
          disabled={busy} // The panel shows its restore action only while a version is selected.
          onClick={() => void restore(selected as string)}
        >
          {busy ? "Restoring…" : "Restore this version"}
        </Button>
      }
    />
  );
}

export function VersionHistory({ item }: { item: DriveItem }) {
  const { source, checking } = useVersionSource(item);
  const [open, setOpen] = useState(false);
  if (item.kind !== "file") return null;
  if (open && source)
    return <VersionList item={item} source={source} close={() => setOpen(false)} />;
  return (
    <CapabilityProvider capabilities={{ versioning: checking || source !== undefined }}>
      <CapabilityGate need="versioning" fallback="disabled">
        <Button variant="outline" size="sm" disabled={checking} onClick={() => setOpen(true)}>
          Version history
        </Button>
      </CapabilityGate>
    </CapabilityProvider>
  );
}
