// AUTHORED-BY Claude Fable 5.2
"use client";
import { useEffect, useState } from "react";

export type ListView = "list" | "grid";
const KEY = "suite.docs.view";
/** Local adapter until account preferences are available, like the starred list. */
export function useListView() {
  const [view, setView] = useState<ListView>("list");
  useEffect(() => {
    const read = () => {
      try {
        setView(localStorage.getItem(KEY) === "grid" ? "grid" : "list");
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
  return { view, choose };
}
