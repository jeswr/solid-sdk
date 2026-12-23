// AUTHORED-BY Claude Opus 5.6
"use client";
/** Documents: what someone made in Docs, Sheets, Slides and Notes, in one list. */
import { Alert, AlertDescription, type AppSlug, Button } from "@jeswr/suite-ui";
import { FileText, Lock } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DriveClient } from "../lib/client/client";
import {
  type AppDocument,
  appHref,
  appName,
  documentFolders,
  listDocuments,
} from "../lib/documents/documents";
import { loadTitles, withTitles } from "../state/documents";
import { useDrive } from "../state/drive-context";
import { FileBrowser } from "./file-browser";
import { SmallAppIcon } from "./item-icon";

/** Someone waits this long for titles before the list shows without the rest of them. */
const TITLE_WAIT = 2500;

export function DocumentsView() {
  const { client, changes } = useDrive();
  const [found, setFound] = useState<{ client: DriveClient; items: AppDocument[] }>();
  const [error, setError] = useState<unknown>();
  const kept = useRef<{ client: DriveClient; items: AppDocument[] }>(undefined);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick asks for the list again
  useEffect(() => {
    let live = true;
    const before = kept.current?.client === client ? kept.current.items : [];
    if (before.length === 0) setError(undefined);
    const read = async () => {
      const { items, failed } = await listDocuments(client);
      if (!live) return;
      // What an unreadable folder held a moment ago is still the best answer for it.
      const lost = new Set(failed.map(({ folder }) => folder));
      const all = [...items, ...before.filter((item) => lost.has(item.folder))];
      setError(failed[0]?.error);
      if (failed.length > 0 && all.length === 0) return;
      kept.current = { client, items: all };
      const show = () => {
        if (live) setFound({ client, items: withTitles(client, all) });
      };
      const slow = setTimeout(show, TITLE_WAIT);
      await loadTitles(
        client,
        all,
        () => live,
        () => {
          clearTimeout(slow);
          show();
        },
      );
      clearTimeout(slow);
      show();
    };
    read().catch((cause: unknown) => {
      if (live) setError(cause);
    });
    return () => {
      live = false;
    };
  }, [client, tick]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stops = documentFolders(client.storageUrl).map((folder) =>
      changes.subscribeSubtree(folder, () => {
        clearTimeout(timer);
        timer = setTimeout(reload, 300);
      }),
    );
    return () => {
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [changes, client.storageUrl, reload]);
  return (
    <FileBrowser
      title="Documents"
      items={found?.client === client ? found.items : undefined}
      error={error}
      onRetry={reload}
      columns={["app", "modified"]}
      showAppFilter
      empty={{
        title: "No documents yet",
        body: "What you write in Docs, Sheets, Slides and Notes shows up here",
        icon: <FileText size={32} />,
        actions: (
          <Button asChild>
            <Link href="/docs/new">New document</Link>
          </Button>
        ),
      }}
    />
  );
}

/** Why a folder that another app looks after can only be read here, and where to change it. */
export function KeptBanner({ keeper }: { keeper: AppSlug | "suite" }) {
  return (
    <Alert className="drv-banner drv-kept">
      {keeper === "suite" ? (
        <Lock aria-hidden="true" size={16} />
      ) : (
        <SmallAppIcon app={keeper} size={24} />
      )}
      <AlertDescription>
        {keeper === "suite" ? (
          "Your apps keep their settings here. You can look around, but not change anything."
        ) : (
          <p>
            {appName(keeper)} looks after these files. Open them here, or{" "}
            <Link href={appHref(keeper)}>go to {appName(keeper)}</Link> to change them.
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
