// AUTHORED-BY Claude Fable 5.2
"use client";
import { useEffect, useState } from "react";

import { type DocumentSort, isDocumentSort } from "../lib/list";

export type ListView = "list" | "grid";
const KEY = "suite.docs.view";
const SORT_KEY = "suite.docs.sort";
/** Local adapter until account preferences are available, like the starred list. */
export function useListView() {
  const [view, setView] = useState<ListView>("list");
  const [sort, setSort] = useState<DocumentSort>("newest");
  useEffect(() => {
    const read = () => {
      try {
        setView(localStorage.getItem(KEY) === "grid" ? "grid" : "list");
        const saved = localStorage.getItem(SORT_KEY);
        setSort(isDocumentSort(saved) ? saved : "newest");
      } catch {
        setView("list");
      }
    };
    read();
    addEventListener("storage", read);
    return () => removeEventListener("storage", read);
  }, []);
  const choose = (next: ListView) => {
    setView(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* Memory-only when storage is unavailable. */
    }
  };
  const chooseSort = (next: DocumentSort) => {
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, next);
    } catch {
      /* Memory-only when storage is unavailable. */
    }
  };
  return { view, choose, sort, chooseSort };
}
