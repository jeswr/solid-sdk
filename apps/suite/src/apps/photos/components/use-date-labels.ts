// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useMemo, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { dateLabels, localClock } from "../lib/library/dates";

const today = () => localClock(new Date()).slice(0, 10);

/** Date headings that still say "Today" for the right day when Photos is left open overnight. */
export function useDateLabels() {
  const [day, setDay] = useState(today);
  useEffect(() => {
    const check = () => setDay(today());
    // A minute is close enough, and a sleeping device catches up as soon as it is looked at.
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const { locale } = useDateFormat();
  // biome-ignore lint/correctness/useExhaustiveDependencies: another day or language makes new labels
  return useMemo(() => dateLabels(), [day, locale]);
}
