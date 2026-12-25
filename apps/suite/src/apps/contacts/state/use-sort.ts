// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { usePodSessionState } from "@/lib/session/pod-session";

export type ContactSort = "first" | "last";
export const sortKey = (webId: string) => `solid-suite:contacts:sort:${webId}`;

/** Whether the list goes by first or last name, kept in this browser for each account. */
export function useContactSort(): [ContactSort, (sort: ContactSort) => void] {
  const session = usePodSessionState();
  const webId = session.status === "ready" ? session.session.webId : undefined;
  const [sort, setSort] = useState<ContactSort>("first");
  useEffect(() => {
    if (!webId) return;
    try {
      setSort(localStorage.getItem(sortKey(webId)) === "last" ? "last" : "first");
    } catch {
      /* A blocked browser store leaves the usual order. */
    }
  }, [webId]);
  return [
    sort,
    (next) => {
      setSort(next);
      if (!webId) return;
      try {
        if (next === "last") localStorage.setItem(sortKey(webId), next);
        else localStorage.removeItem(sortKey(webId));
      } catch {
        /* The choice still holds until the page is left. */
      }
    },
  ];
}
