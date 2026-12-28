// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import { useOnline } from "@/shell/lib/use-online";

/** Read again, once the connection is back, what is `waiting` because it was away. */
export function useReconnect(waiting: boolean, load: () => void): void {
  const online = useOnline();
  const was = useRef(online);
  useEffect(() => {
    const back = online && !was.current;
    was.current = online;
    if (back && waiting) load();
  }, [online, waiting, load]);
}
