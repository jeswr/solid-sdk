// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import type { DriveClient } from "../lib/client/client";
import { type FolderPlace, listFolders, matchFolders } from "../lib/find/folders";

export interface FolderFinder {
  readonly found: readonly FolderPlace[];
  /** Folders are still being read. */
  readonly searching: boolean;
  /** Some folders were not read, so one may be missing. */
  readonly partial: boolean;
}

/** Folders by name. Nothing is read until something is typed, and then once while it is open. */
export function useFolderFinder(
  client: DriveClient,
  root: string | undefined,
  query: string,
): FolderFinder {
  const [read, setRead] = useState<{
    client: DriveClient;
    root: string;
    folders: readonly FolderPlace[];
    done: boolean;
    partial: boolean;
  }>();
  const wanted = query.trim() !== "";
  useEffect(() => {
    if (!wanted || !root) return;
    const controller = new AbortController();
    const { signal } = controller;
    const show = (folders: readonly FolderPlace[], done: boolean, partial: boolean) => {
      if (!signal.aborted) setRead({ client, root, folders, done, partial });
    };
    listFolders(client, root, { signal, onFound: (folders) => show(folders, false, false) }).then(
      ({ folders, partial }) => show(folders, true, partial),
      () => undefined,
    );
    return () => controller.abort();
  }, [client, root, wanted]);
  const current = read?.client === client && read.root === root ? read : undefined;
  const found = useMemo(() => matchFolders(current?.folders ?? [], query), [current, query]);
  return {
    found,
    searching: wanted && !current?.done,
    partial: current?.partial === true,
  };
}
