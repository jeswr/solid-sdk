// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import {
  mergeSharedItems,
  type SharedItem,
  sharedHiddenAt,
  sharedItemsFromInbox,
  visibleSharedItems,
} from "@jeswr/suite-sdk/shared";
import { NS } from "@jeswr/suite-vocab";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useDrivePreferences } from "@/apps/drive/state/prefs";
import { removeSharedProjectForAccount, sharedProjectsKey } from "@/apps/tasks/state/preferences";
import { parseSharedProjects } from "@/apps/tasks/state/preferences-reducer";
import { withdrawAgreement } from "@/lib/other-pods/agreements";
import type { PodSession } from "@/lib/session/pod-session";
import { clearHiddenSharedForAccount, useHiddenSharedItems } from "./hidden";
import { sharedInboxStore } from "./inbox-store";
import { openedSharedItems } from "./items";

function sharedProjects(webId: string): SharedItem[] {
  try {
    return parseSharedProjects(localStorage.getItem(sharedProjectsKey(webId))).map(
      (project): SharedItem => ({
        url: project.url,
        name: project.title,
        app: "tasks",
        kind: "task-list",
        source: "app",
        rdfTypes: [`${NS.WF}Tracker`],
      }),
    );
  } catch {
    return [];
  }
}

/**
 * Shared with me for one session: the session's single inbox read (`sharedInboxStore`), Drive's
 * opened shares and Tasks' shared projects, less local hides. Tasks project changes are local
 * preferences and never re-read the inbox.
 */
export function useSharedItems(session: PodSession) {
  const active = useRef<PodSession | null>(null);
  useLayoutEffect(() => {
    active.current = session;
    return () => {
      active.current = null;
    };
  }, [session]);
  const [prefs] = useDrivePreferences(session.webId);
  const { hidden, remove } = useHiddenSharedItems(session.webId);
  const store = sharedInboxStore(session);
  const read = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [projectsVersion, setProjectsVersion] = useState(0);
  useEffect(() => {
    const bump = () => setProjectsVersion((value) => value + 1);
    const storageChange = (event: StorageEvent) => {
      if (event.key === sharedProjectsKey(session.webId)) bump();
    };
    window.addEventListener("storage", storageChange);
    window.addEventListener("suite-shared-change", bump);
    return () => {
      window.removeEventListener("storage", storageChange);
      window.removeEventListener("suite-shared-change", bump);
    };
  }, [session.webId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the version marks a Tasks change.
  const projects = useMemo(() => sharedProjects(session.webId), [session.webId, projectsVersion]);
  const items = useMemo(
    () =>
      read?.status === "ok"
        ? sharedItemsFromInbox(read.notifications, { storageUrl: session.storageUrl })
        : [],
    [read, session.storageUrl],
  );
  const current = read
    ? {
        items,
        projects,
        ...(read.status === "failed" ? { failure: read.reason } : {}),
        ...(read.status === "ok" && read.truncated ? { truncated: { limit: read.limit } } : {}),
      }
    : undefined;
  const merged = mergeSharedItems(
    current?.items ?? [],
    openedSharedItems(prefs.openedShared),
    current?.projects ?? [],
  );
  return {
    items: visibleSharedItems(merged, hidden),
    loading: !current,
    error: current?.failure !== undefined,
    failure: current?.failure,
    /** No inbox, so nobody can announce what they share. */
    noInbox: read?.status === "none",
    truncated: current?.truncated,
    storageUrl: session.storageUrl,
    /** True when the removal was a local hide, which `restore` can undo. */
    remove: (url: string): boolean => {
      if (active.current !== session) return false;
      withdrawAgreement(session, url);
      // Tasks owns the forget + preference removal flow for its own Shared with me list only;
      // every other record, whatever its app label, is a local hide.
      if (current?.projects.some((project) => project.url === url)) {
        removeSharedProjectForAccount(session.webId, url);
        return false;
      }
      remove(url, sharedHiddenAt(merged.find((item) => item.url === url)));
      return true;
    },
    /**
     * Undo a local hide, though not what `remove` took back: a private item asks again (a Tasks project's removal is Tasks' own flow and is not undone here).
     * It still works once the page is left, but not after switching to another account.
     */
    restore: (url: string) => {
      if (active.current === null || active.current === session)
        clearHiddenSharedForAccount(session.webId, url);
    },
    refresh: () => {
      void store.refresh();
    },
  };
}
