// AUTHORED-BY Codex
"use client";
import { useMemo } from "react";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import { createDocsStore } from "../lib/model";
export function useDocsStore(session: PodSession) {
  return useMemo(
    () =>
      createDocsStore({
        podRoot: session.storageUrl,
        webId: session.webId,
        fetchImpl: appFolderFetch(session, "docs"),
      }),
    [session],
  );
}
