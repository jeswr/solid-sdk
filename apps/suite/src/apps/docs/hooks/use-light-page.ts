// AUTHORED-BY Claude Opus 5.6
"use client";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

const KEY = "suite.docs.light-page";
const read = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

/** Whether documents stay light where the suite is dark: a choice of this device. */
export function useLightPage() {
  const dark = useTheme().resolvedTheme === "dark";
  const [light, setLight] = useState(read);
  useEffect(() => {
    const changed = () => setLight(read());
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  const choose = (next: boolean) => {
    setLight(next);
    try {
      localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* Memory-only when storage is unavailable. */
    }
  };
  return { dark, light, choose };
}
