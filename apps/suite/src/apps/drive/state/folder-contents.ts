// AUTHORED-BY Claude Opus 5.6
"use client";
/** What a folder holds, counted when its details are open and again when it changes. */
import { useEffect, useState } from "react";
import type { DriveClient } from "../lib/client/client";
import { surveyTree, type TreeSurvey } from "../lib/operations/operations";
import { useDrive } from "./drive-context";
import { useResourceVersion } from "./resource";

/** Folders read for one count. A larger tree says "more than". */
const FOLDERS_READ = 60;

export type FolderContents = Pick<TreeSurvey, "bytes" | "files" | "folders" | "partial">;

/** `undefined` while counting, `null` when the folder can't be counted. */
export function useFolderContents(url: string | undefined): FolderContents | null | undefined {
  const { client } = useDrive();
  const version = useResourceVersion(url);
  const [result, setResult] = useState<{
    client: DriveClient;
    url: string;
    version: number;
    contents: FolderContents | null;
  }>();
  useEffect(() => {
    if (!url) return;
    let live = true;
    // Moving through a list with the arrow keys counts only where it stops.
    const timer = setTimeout(() => {
      surveyTree(client, url, { maxContainers: FOLDERS_READ, recent: 0 }).then(
        (contents) => {
          if (live) setResult({ client, url, version, contents });
        },
        () => {
          if (live) setResult({ client, url, version, contents: null });
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, url, version]);
  return result?.client === client && result.url === url && result.version === version
    ? result.contents
    : undefined;
}
