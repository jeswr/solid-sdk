// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export type AddressMode = "push" | "replace" | "back";
/**
 * The address's query string as state. A change shows at once and reaches the address without a
 * page load: "push" adds a step for Back, "replace" does not, and "back" undoes
 * a push of this page, whose earlier address was `next`.
 */
export function useUrlQuery(): [string, (next: string, mode: AddressMode) => void] {
  const params = useSearchParams();
  const address = params?.toString() ?? "";
  const [query, setQuery] = useState(address);
  /** What this page wrote and the router has not reported yet: old news when it does. */
  const written = useRef<string[]>([]);
  useEffect(() => {
    const index = written.current.lastIndexOf(address);
    if (index >= 0) written.current.splice(0, index + 1);
    else setQuery(address);
  }, [address]);
  useEffect(() => {
    const back = () => {
      written.current = [];
      setQuery(new URLSearchParams(location.search).toString());
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  const update = useCallback((next: string, mode: AddressMode) => {
    setQuery(next);
    if (mode === "back") {
      history.back();
      return;
    }
    if (next === new URLSearchParams(location.search).toString()) return;
    written.current.push(next);
    const url = `${location.pathname}${next ? `?${next}` : ""}`;
    if (mode === "push") history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }, []);
  return [query, update];
}
